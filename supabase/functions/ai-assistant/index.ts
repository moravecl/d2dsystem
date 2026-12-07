// ai-assistant: mozek sekce AI Asistent.
//
// Akce (body.action):
//   summarize_emails {date_from, date_to, only_unassigned?}
//     -> Opus 5: shrnuti posty za obdobi + navrhy akci napric systemem
//   classify_emails {}
//     -> Haiku 4.5: navrhy prirazeni nepriraznych e-mailu k projektum
//   read_floorplan {step: "locate" | "rooms", image_base64, width, height, floor_name?}
//     -> Opus 5.5: cteni pudorysu pro pruvodce navrhem. "locate" najde na
//        listu pudorys, "rooms" z jeho vyrezu vycte mistnosti, steny, dvere a okna.
//        Obrazek posila prohlizec, nikam se neuklada.
//   read_invoice {part?: "all" | "header" | "items", file_base64?, media_type?, file_name?,
//                 page_text?, page?, pages?}
//     -> Sonnet 5.5: vytezeni prijate faktury (hlavicka, ucet, castky, polozky).
//        Dlouhou fakturu prohlizec cte po castech: "header" z celeho PDF a
//        "items" pro kazdou stranu zvlast (text strany nebo jeji obrazek).
//        Soubor posila prohlizec, funkce ho nikam neuklada.
//
// Asistent nic NEZAPISUJE do dat - vraci navrhy (ProposedAction[]),
// ktere uzivatel schvali v UI a zapis probehne pod jeho uctem (RLS).
// Kazde volani se loguje do ai_runs (tokeny + odhad ceny).
//
// Env: ANTHROPIC_API_KEY (dashboard -> Edge Functions -> Secrets).

import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient, type SupabaseClient } from "npm:@supabase/supabase-js@2";
import Anthropic from "npm:@anthropic-ai/sdk";

const ALLOWED_ORIGINS = [
  "https://dev.housesmart.cz",
  "http://localhost:5173",
];

function corsHeadersFor(req: Request): Record<string, string> {
  const origin = req.headers.get("Origin") ?? "";
  return {
    "Access-Control-Allow-Origin": ALLOWED_ORIGINS.includes(origin)
      ? origin
      : ALLOWED_ORIGINS[0],
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Access-Control-Allow-Headers":
      "Content-Type, Authorization, X-Client-Info, Apikey",
  };
}

// mix modelu dle rozhodnuti: Opus 5 na shrnuti/analyzy, Haiku na trideni
const MODEL_SMART = "claude-opus-5";
const MODEL_FAST = "claude-haiku-4-5";
// cteni vykresu: obrazek ve velkem rozliseni, souradnice v bodech obrazku
const MODEL_VISION = "claude-opus-5-5";
// vytezeni faktur: opis udaju z dokladu, staci levnejsi model
const MODEL_INVOICE = "claude-sonnet-5-5";
const PRICE_PER_MTOK: Record<string, { input: number; output: number }> = {
  [MODEL_SMART]: { input: 5, output: 25 },
  [MODEL_FAST]: { input: 1, output: 5 },
  [MODEL_VISION]: { input: 4, output: 20 },
  [MODEL_INVOICE]: { input: 2, output: 10 },
};

// mensi davka = odpoved do ~pul minuty; delsi obdobi se zkrati na
// nejnovejsi zpravy (UI to u vysledku prizna)
const MAX_EMAILS_SUMMARY = 40;
const SNIPPET_CHARS = 400;
const CLASSIFY_BATCH = 25;

interface OrgContext {
  projects: { id: string; name: string; client: string; status: string }[];
  assets: { id: string; name: string }[];
}

function textSnippet(e: { body_text: string; body_html: string }): string {
  const t = e.body_text || e.body_html.replace(/<[^>]+>/g, " ");
  return t.replace(/\s+/g, " ").trim().slice(0, SNIPPET_CHARS);
}

// model vraci JSON v textu - vytahnout nejvnejsi objekt a naparsovat
function extractJson(text: string): unknown {
  const start = text.indexOf("{");
  const end = text.lastIndexOf("}");
  if (start === -1 || end === -1 || end <= start) {
    throw new Error("Odpověď modelu neobsahuje JSON");
  }
  return JSON.parse(text.slice(start, end + 1));
}

async function loadOrgContext(supabase: SupabaseClient, orgId: string): Promise<OrgContext> {
  const [projectsRes, assetsRes] = await Promise.all([
    supabase
      .from("projects")
      .select("id, name, project_name, status, clients(name)")
      .eq("organization_id", orgId)
      .not("status", "in", "(completed,cancelled)")
      .order("updated_at", { ascending: false })
      .limit(100),
    supabase
      .from("assets")
      .select("id, name")
      .eq("organization_id", orgId)
      .order("name")
      .limit(100),
  ]);
  return {
    projects: (projectsRes.data ?? []).map((p: {
      id: string; name: string; project_name: string; status: string;
      clients: { name: string } | null;
    }) => ({
      id: p.id,
      name: p.project_name || p.name,
      client: p.clients?.name ?? "",
      status: p.status,
    })),
    assets: (assetsRes.data ?? []) as { id: string; name: string }[],
  };
}

async function logRun(
  supabase: SupabaseClient,
  orgId: string,
  userId: string,
  action: string,
  model: string,
  inputTokens: number,
  outputTokens: number,
  note: string,
) {
  const price = PRICE_PER_MTOK[model] ?? { input: 0, output: 0 };
  const cost = (inputTokens * price.input + outputTokens * price.output) / 1_000_000;
  const costUsd = Math.round(cost * 10000) / 10000;
  await supabase.from("ai_runs").insert({
    organization_id: orgId,
    user_id: userId,
    action,
    model,
    input_tokens: inputTokens,
    output_tokens: outputTokens,
    cost_usd: costUsd,
    note,
  });
  return costUsd;
}

// ------------------------------------------------------------
// Shrnuti posty za obdobi + navrhy akci (Opus 5)
// ------------------------------------------------------------

const SUMMARY_SYSTEM = `Jsi AI asistent stavební firmy v systému HouseSmart (CRM, projekty, úkoly, majetek, servis). Dostaneš přehled příchozích e-mailů za období a kontext firmy (projekty, majetek).

Vrať POUZE platný JSON (žádný jiný text) v této struktuře:
{
  "summary": "Přehledné shrnutí pošty v češtině. Odstavce odděluj prázdným řádkem, odrážky začínej '- '. Seřaď od nejdůležitějšího: co vyžaduje reakci, termíny, peníze, problémy. U každé podstatné věci uveď odesílatele.",
  "actions": [
    { "type": "create_task", "title": "...", "description": "...", "due_date": "YYYY-MM-DD nebo null", "project_id": "id projektu z kontextu nebo null", "source_email_id": "id e-mailu" },
    { "type": "create_event", "title": "...", "description": "...", "start_date": "YYYY-MM-DD", "start_time": "HH:MM nebo null", "end_date": "YYYY-MM-DD nebo null", "location": "", "project_id": null, "source_email_id": "..." },
    { "type": "assign_email", "email_id": "...", "project_id": "...", "reason": "proč" },
    { "type": "create_due_item", "asset_id": "id majetku z kontextu nebo null", "asset_name": "název, když si nejsi jistý id", "due_type": "insurance|revision|stk|service|warranty|other", "label": "např. Pojistka Ford Transit", "due_date": "YYYY-MM-DD", "source_email_id": "..." },
    { "type": "create_lead", "name": "...", "email": "...", "phone": "", "message": "shrnutí poptávky", "source_email_id": "..." }
  ]
}

Pravidla pro akce: navrhuj jen to, co z e-mailů skutečně plyne. Schůzky, workshopy, školení, zkoušky a jiné události s konkrétním datem patří do kalendáře (create_event) — každý termín zvlášť; když z nich navíc plyne něco k vyřízení (např. poslat dokument do určitého data), navrhni k tomu i úkol. Pojistky/revize k majetku, nové poptávky od neznámých odesílatelů, zjevně špatně nepřiřazené e-maily. ID projektů a majetku ber VÝHRADNĚ z dodaného kontextu; když nenajdeš jistou shodu, dej null. Žádné akce nevymýšlej do počtu — klidně vrať prázdné pole.

Pokud dostaneš seznam DŘÍVE NAVRŽENÝCH AKCÍ, nenavrhuj znovu nic, co se s nimi věcně shoduje (stejný úkol, stejná událost, stejný termín) — bez ohledu na to, zda byly provedeny.`;

async function summarizeEmails(
  anthropic: Anthropic,
  supabase: SupabaseClient,
  orgId: string,
  userId: string,
  params: { date_from?: string; date_to?: string; only_unassigned?: boolean },
) {
  const from = params.date_from ?? new Date(Date.now() - 7 * 86_400_000).toISOString();
  const to = params.date_to ?? new Date().toISOString();

  let query = supabase
    .from("emails")
    .select("id, from_email, from_name, subject, body_text, body_html, received_at, project_id, assignment_status")
    .eq("organization_id", orgId)
    .gte("received_at", from)
    .lte("received_at", to)
    .order("received_at", { ascending: false })
    .limit(MAX_EMAILS_SUMMARY + 1);
  if (params.only_unassigned) query = query.eq("assignment_status", "unassigned");

  const { data: emails, error } = await query;
  if (error) throw new Error(error.message);
  if (!emails || emails.length === 0) {
    return { summary: "V zadaném období nejsou žádné e-maily.", actions: [], emails_count: 0 };
  }
  const truncated = emails.length > MAX_EMAILS_SUMMARY;
  const list = emails.slice(0, MAX_EMAILS_SUMMARY);

  const ctx = await loadOrgContext(supabase, orgId);
  const projectName = (id: string | null) => ctx.projects.find((p) => p.id === id)?.name ?? "";

  const digest = list.map((e, i) =>
    `[${i + 1}] id=${e.id}\nod: ${e.from_name || ""} <${e.from_email}>\npředmět: ${e.subject}\npřijato: ${e.received_at}\nprojekt: ${projectName(e.project_id) || "(nepřiřazeno)"}\ntext: ${textSnippet(e)}`,
  ).join("\n\n");

  // deduplikace: akce z poslednich shrnuti se posilaji modelu, aby
  // stejnou vec nenavrhoval znovu (i kdyz se obdobi prekryvaji)
  const { data: prevSummaries } = await supabase
    .from("ai_summaries")
    .select("actions")
    .eq("organization_id", orgId)
    .order("created_at", { ascending: false })
    .limit(3);
  const prevActionLines: string[] = [];
  for (const s of prevSummaries ?? []) {
    for (const a of (s.actions ?? []) as Record<string, unknown>[]) {
      const label = a.title ?? a.label ?? a.name ?? a.reason ?? "";
      if (label) prevActionLines.push(`- [${a.type}] ${label}${a.status === "executed" ? " (provedeno)" : ""}`);
    }
  }

  const contextBlock =
    `PROJEKTY (id | název | klient | stav):\n${ctx.projects.map((p) => `${p.id} | ${p.name} | ${p.client} | ${p.status}`).join("\n")}\n\n` +
    `MAJETEK (id | název):\n${ctx.assets.map((a) => `${a.id} | ${a.name}`).join("\n")}` +
    (prevActionLines.length > 0
      ? `\n\nDŘÍVE NAVRŽENÉ AKCE (nenavrhuj znovu):\n${prevActionLines.slice(0, 60).join("\n")}`
      : "");

  const response = await anthropic.messages.create({
    model: MODEL_SMART,
    max_tokens: 8000,
    // stredni usili: shrnuti posty nepotrebuje dlouhe premysleni a
    // odpoved prijde nekolikanasobne rychleji
    output_config: { effort: "medium" },
    system: SUMMARY_SYSTEM,
    messages: [{
      role: "user",
      content: `Dnešní datum: ${new Date().toISOString().slice(0, 10)}\n\n${contextBlock}\n\nE-MAILY (${list.length}${truncated ? ", zkráceno na nejnovějších " + MAX_EMAILS_SUMMARY : ""}):\n\n${digest}`,
    }],
  });

  const textBlock = response.content.find((b) => b.type === "text");
  const parsed = extractJson(textBlock?.type === "text" ? textBlock.text : "") as {
    summary?: string; actions?: unknown[];
  };
  const actions = (Array.isArray(parsed.actions) ? parsed.actions : [])
    .map((a) => ({ ...(a as Record<string, unknown>), status: "proposed" }));

  await logRun(supabase, orgId, userId, "summarize_emails", MODEL_SMART,
    response.usage.input_tokens, response.usage.output_tokens,
    `${list.length} e-mailů, ${from.slice(0, 10)}–${to.slice(0, 10)}`);

  // ulozit do historie (prirustkova analyza + rozbaleni na strance)
  const { data: summaryRow } = await supabase
    .from("ai_summaries")
    .insert({
      organization_id: orgId,
      user_id: userId,
      date_from: from,
      date_to: to,
      emails_count: list.length,
      summary: parsed.summary ?? "",
      actions,
    })
    .select("id")
    .single();

  return {
    summary: parsed.summary ?? "",
    actions,
    summary_id: summaryRow?.id ?? null,
    emails_count: list.length,
    truncated,
  };
}

// ------------------------------------------------------------
// Trideni nepriraznych e-mailu (Haiku 4.5)
// ------------------------------------------------------------

const CLASSIFY_SYSTEM = `Třídíš příchozí e-maily stavební firmy k projektům. Dostaneš seznam projektů (s klienty) a dávku e-mailů.

Vrať POUZE platný JSON: {"proposals": [{"email_id": "...", "project_id": "id z kontextu nebo null", "confidence": 0.0-1.0, "reason": "krátké české zdůvodnění"}]}

Přiřazuj podle odesílatele, jmen v textu, adres staveb, čísel nabídek a souvislostí. Když žádný projekt rozumně nesedí, dej project_id null a reason vysvětli (např. spam, newsletter, dodavatelská faktura bez projektu). Confidence pod 0.5 znamená spíš hádání — používej střízlivě.`;

async function classifyEmails(
  anthropic: Anthropic,
  supabase: SupabaseClient,
  orgId: string,
  userId: string,
) {
  const { data: emails, error } = await supabase
    .from("emails")
    .select("id, from_email, from_name, subject, body_text, body_html, received_at")
    .eq("organization_id", orgId)
    .eq("assignment_status", "unassigned")
    .order("received_at", { ascending: false })
    .limit(CLASSIFY_BATCH);
  if (error) throw new Error(error.message);
  if (!emails || emails.length === 0) return { proposals: [], emails_count: 0 };

  const ctx = await loadOrgContext(supabase, orgId);
  const contextBlock =
    `PROJEKTY (id | název | klient | stav):\n${ctx.projects.map((p) => `${p.id} | ${p.name} | ${p.client} | ${p.status}`).join("\n")}`;
  const digest = emails.map((e, i) =>
    `[${i + 1}] id=${e.id}\nod: ${e.from_name || ""} <${e.from_email}>\npředmět: ${e.subject}\ntext: ${textSnippet(e)}`,
  ).join("\n\n");

  const response = await anthropic.messages.create({
    model: MODEL_FAST,
    max_tokens: 4000,
    system: CLASSIFY_SYSTEM,
    messages: [{ role: "user", content: `${contextBlock}\n\nE-MAILY (${emails.length}):\n\n${digest}` }],
  });

  const textBlock = response.content.find((b) => b.type === "text");
  const parsed = extractJson(textBlock?.type === "text" ? textBlock.text : "") as {
    proposals?: { email_id: string; project_id: string | null; confidence: number; reason: string }[];
  };
  const valid = new Set(emails.map((e) => e.id));
  const projectIds = new Set(ctx.projects.map((p) => p.id));
  const proposals = (parsed.proposals ?? []).filter((p) =>
    valid.has(p.email_id) && (p.project_id === null || projectIds.has(p.project_id)));

  await logRun(supabase, orgId, userId, "classify_emails", MODEL_FAST,
    response.usage.input_tokens, response.usage.output_tokens,
    `${emails.length} e-mailů`);

  return { proposals, emails_count: emails.length };
}

// ------------------------------------------------------------
// Cteni pudorysu pro pruvodce navrhem (Opus 5.5)
// ------------------------------------------------------------

// vetsi obrazek API stejne zmensi a souradnice by pak nesedely na body
const FLOORPLAN_MAX_SIDE = 2576;
// base64 obrazku do 5 MB
const FLOORPLAN_MAX_CHARS = 6_900_000;

const ROOM_KIND_IDS = [
  "living", "kitchen", "dining", "bedroom", "kids", "office", "bathroom", "wc", "hall",
  "stairs", "utility", "laundry", "closet", "pantry", "garage", "terrace", "other",
];

const POINT_SCHEMA = {
  type: "object",
  properties: { x: { type: "integer" }, y: { type: "integer" } },
  required: ["x", "y"],
  additionalProperties: false,
};

const OPENING_SCHEMA = {
  type: "object",
  properties: {
    x: { type: "integer" },
    y: { type: "integer" },
    width_cm: { anyOf: [{ type: "integer" }, { type: "null" }] },
  },
  required: ["x", "y", "width_cm"],
  additionalProperties: false,
};

const LOCATE_SCHEMA = {
  type: "object",
  properties: {
    found: { type: "boolean" },
    x0: { type: "integer" },
    y0: { type: "integer" },
    x1: { type: "integer" },
    y1: { type: "integer" },
    note: { type: "string" },
  },
  required: ["found", "x0", "y0", "x1", "y1", "note"],
  additionalProperties: false,
};

const ROOMS_SCHEMA = {
  type: "object",
  properties: {
    rooms: {
      type: "array",
      items: {
        type: "object",
        properties: {
          name: { type: "string" },
          kind: { type: "string", enum: ROOM_KIND_IDS },
          label_x: { type: "integer" },
          label_y: { type: "integer" },
          area_m2: { anyOf: [{ type: "number" }, { type: "null" }] },
          outline: { type: "array", items: POINT_SCHEMA },
        },
        required: ["name", "kind", "label_x", "label_y", "area_m2", "outline"],
        additionalProperties: false,
      },
    },
    walls: {
      type: "array",
      items: {
        type: "object",
        properties: { points: { type: "array", items: POINT_SCHEMA } },
        required: ["points"],
        additionalProperties: false,
      },
    },
    doors: { type: "array", items: OPENING_SCHEMA },
    windows: { type: "array", items: OPENING_SCHEMA },
    note: { type: "string" },
  },
  required: ["rooms", "walls", "doors", "windows", "note"],
  additionalProperties: false,
};

const COORDS_RULE = "Souřadnice udávej v bodech obrázku jako celá čísla: x zleva, y shora, levý horní roh je 0,0.";

const LOCATE_SYSTEM = `Pomáháš projektantovi elektroinstalací. Dostaneš obrázek celého listu stavebního výkresu. Na listu bývá půdorys podlaží a kolem něj legendy, tabulky, razítko, poznámky, někdy i řezy a pohledy.

Najdi půdorys podlaží a vrať obdélník, který ho celý obsahuje: obvodové stěny včetně oken a venkovních dveří, bez legend, tabulek a razítka. Kóty kolem půdorysu být uvnitř nemusí. Když je na listu víc půdorysů, vyber ten, který odpovídá názvu podlaží od uživatele; bez názvu ten největší.

${COORDS_RULE} x0,y0 je levý horní a x1,y1 pravý dolní roh obdélníku. Když na listu žádný půdorys není, vrať found false, souřadnice 0 a do note česky jednou větou napiš, co na listu je. Jinak nech note prázdné.`;

const ROOMS_SYSTEM = `Pomáháš projektantovi elektroinstalací. Dostaneš výřez stavebního výkresu s půdorysem jednoho podlaží. Vyčti z něj místnosti, stěny, dveře a okna. Výsledek se použije jako podklad pro rozmístění zásuvek, světel a vypínačů, takže záleží na tom, aby obrysy seděly na stěny.

${COORDS_RULE}

Místnosti:
- Každou místnost podlaží uveď jednou: obytné místnosti, chodby, koupelny, WC, komory, technické místnosti, schodiště, garáž. Terasu nebo balkon jen tehdy, když je ve výkresu popsaná.
- name: název z popisku ve výkresu tak, jak je napsaný (například „Obývací pokoj“, „Wc+sk“), bez čísla místnosti. Když popisek chybí, pojmenuj místnost podle zařízení, které v ní je nakreslené.
- kind: typ z nabídky; když žádný nesedí, other.
- label_x, label_y: bod bezpečně uvnitř místnosti na volné podlaze, dál od stěn a dveří.
- area_m2: plocha napsaná ve výkresu u popisku nebo v legendě místností. Když tam není, null; neodhaduj ji.
- outline: obrys místnosti po vnitřním líci stěn, rohy popořadě po obvodu. Místnost tvaru L má šest rohů. Dveře a okna obrys nepřerušují. Dvě místnosti propojené širokým průchodem bez dveří uveď zvlášť, když má každá svůj popisek; hranici veď v místě průchodu.

Stěny:
- Každou stěnu podlaží, obvodovou i vnitřní příčku, uveď jako lomenou čáru v ose stěny (uprostřed její tloušťky), body popořadě. Rovná stěna má dva body, stěna s rohem tři.
- Stěny, které na sebe navazují (roh, napojení příčky do stěny), ať končí přesně v bodě, kde se potkávají. Obvodové stěny mohou tvořit jednu uzavřenou čáru, která končí v prvním bodě.
- V místě dveří stěnu přeruš: čára skončí na jedné straně dveřního otvoru a další začne na druhé. Okna stěnu nepřerušují.
- Nezahrnuj zábradlí, schodišťová ramena, kuchyňskou linku, nábytek, zařizovací předměty ani kóty.

Dveře: střed dveřního otvoru v ose stěny. Dveře mezi dvěma místnostmi uveď jednou, vchodové dveře také. width_cm je šířka podle kóty nebo popisu (800 znamená 80), jinak null.

Okna: střed okna v ose obvodové stěny, width_cm stejně jako u dveří.

Nezahrnuj kóty, legendy, razítko, řezy ani nábytek. Co z výkresu spolehlivě vyčíst nejde, vynech a do note česky jednou až dvěma větami napiš, co chybí. Když je všechno v pořádku, nech note prázdné.`;

async function readFloorplan(
  anthropic: Anthropic,
  supabase: SupabaseClient,
  orgId: string,
  userId: string,
  params: {
    step?: string; image_base64?: string; media_type?: string;
    width?: number; height?: number; floor_name?: string;
  },
) {
  const step = params.step === "locate" ? "locate" : params.step === "rooms" ? "rooms" : null;
  if (!step) throw new Error("Neznámý krok čtení výkresu");
  const image = typeof params.image_base64 === "string" ? params.image_base64 : "";
  if (!image) throw new Error("Chybí obrázek výkresu");
  if (image.length > FLOORPLAN_MAX_CHARS) throw new Error("Obrázek výkresu je příliš velký");
  const mediaType = params.media_type === "image/png" ? "image/png" : "image/jpeg";
  const width = Math.round(Number(params.width));
  const height = Math.round(Number(params.height));
  if (!(width > 0 && height > 0) || Math.max(width, height) > FLOORPLAN_MAX_SIDE) {
    throw new Error("Obrázek výkresu má neplatné rozměry");
  }
  const floorName = typeof params.floor_name === "string" ? params.floor_name.slice(0, 60) : "";

  const task = step === "locate"
    ? `Obrázek má ${width} × ${height} bodů.${floorName ? ` Název podlaží: ${floorName}.` : ""} Najdi půdorys.`
    : `Obrázek má ${width} × ${height} bodů.${floorName ? ` Název podlaží: ${floorName}.` : ""} Vyčti místnosti, stěny, dveře a okna.`;

  // streamovane: cteni velkeho vykresu trva desitky sekund
  const response = await anthropic.messages.stream({
    model: MODEL_VISION,
    max_tokens: step === "locate" ? 4000 : 32000,
    output_config: {
      effort: step === "locate" ? "low" : "medium",
      format: { type: "json_schema", schema: step === "locate" ? LOCATE_SCHEMA : ROOMS_SCHEMA },
    },
    system: step === "locate" ? LOCATE_SYSTEM : ROOMS_SYSTEM,
    messages: [{
      role: "user",
      content: [
        { type: "image", source: { type: "base64", media_type: mediaType, data: image } },
        { type: "text", text: task },
      ],
    }],
  }).finalMessage();

  const costUsd = await logRun(supabase, orgId, userId, "read_floorplan", MODEL_VISION,
    response.usage.input_tokens, response.usage.output_tokens,
    `${step}${floorName ? `, ${floorName}` : ""}, ${width}×${height}`);

  if (response.stop_reason === "refusal") {
    throw new Error("AI tento výkres odmítla zpracovat");
  }
  if (response.stop_reason === "max_tokens") {
    throw new Error("Výkres je na jedno čtení příliš složitý, odpověď se nevešla");
  }
  const textBlock = response.content.find((b) => b.type === "text");
  const result = JSON.parse(textBlock?.type === "text" ? textBlock.text : "") as Record<string, unknown>;

  return { step, result, cost_usd: costUsd };
}

// ------------------------------------------------------------
// Vytezeni prijate faktury (Sonnet 5.5)
// ------------------------------------------------------------

// base64 souboru do 10 MB
const INVOICE_MAX_CHARS = 14_000_000;
const INVOICE_MEDIA_TYPES = ["application/pdf", "image/jpeg", "image/png", "image/webp"];

const NULLABLE_NUMBER = { anyOf: [{ type: "number" }, { type: "null" }] };

const INVOICE_ITEM_SCHEMA = {
  type: "object",
  properties: {
    description: { type: "string" },
    code: { type: "string" },
    quantity: NULLABLE_NUMBER,
    unit: { type: "string" },
    unit_price_without_vat: NULLABLE_NUMBER,
    vat_rate: NULLABLE_NUMBER,
    total_without_vat: NULLABLE_NUMBER,
  },
  required: ["description", "code", "quantity", "unit", "unit_price_without_vat", "vat_rate", "total_without_vat"],
  additionalProperties: false,
};

const INVOICE_SCHEMA = {
  type: "object",
  properties: {
    document_type: {
      type: "string",
      enum: ["invoice", "advance_invoice", "credit_note", "receipt", "proforma", "other"],
    },
    supplier: {
      type: "object",
      properties: {
        name: { type: "string" },
        ico: { type: "string" },
        dic: { type: "string" },
        address: { type: "string" },
      },
      required: ["name", "ico", "dic", "address"],
      additionalProperties: false,
    },
    customer: {
      type: "object",
      properties: { name: { type: "string" }, ico: { type: "string" } },
      required: ["name", "ico"],
      additionalProperties: false,
    },
    invoice_number: { type: "string" },
    variable_symbol: { type: "string" },
    constant_symbol: { type: "string" },
    specific_symbol: { type: "string" },
    issue_date: { type: "string" },
    taxable_date: { type: "string" },
    due_date: { type: "string" },
    currency: { type: "string" },
    payment_method: {
      type: "string",
      enum: ["bank_transfer", "cash", "card", "cash_on_delivery", "already_paid", "other"],
    },
    bank_account: { type: "string" },
    iban: { type: "string" },
    swift: { type: "string" },
    total_without_vat: NULLABLE_NUMBER,
    vat_amount: NULLABLE_NUMBER,
    total_amount: NULLABLE_NUMBER,
    advance_deducted: NULLABLE_NUMBER,
    amount_to_pay: NULLABLE_NUMBER,
    items: { type: "array", items: INVOICE_ITEM_SCHEMA },
    note: { type: "string" },
  },
  required: [
    "document_type", "supplier", "customer", "invoice_number", "variable_symbol",
    "constant_symbol", "specific_symbol", "issue_date", "taxable_date", "due_date",
    "currency", "payment_method", "bank_account", "iban", "swift", "total_without_vat",
    "vat_amount", "total_amount", "advance_deducted", "amount_to_pay", "items", "note",
  ],
  additionalProperties: false,
};

// Hlavicka bez polozek: u dlouhych faktur se polozky ctou po stranach zvlast.
const INVOICE_HEADER_SCHEMA = {
  ...INVOICE_SCHEMA,
  properties: Object.fromEntries(Object.entries(INVOICE_SCHEMA.properties).filter(([k]) => k !== "items")),
  required: INVOICE_SCHEMA.required.filter((k) => k !== "items"),
};

const INVOICE_ITEMS_SCHEMA = {
  type: "object",
  properties: {
    items: { type: "array", items: INVOICE_ITEM_SCHEMA },
    note: { type: "string" },
  },
  required: ["items", "note"],
  additionalProperties: false,
};

const INVOICE_ITEM_RULES = `Položky: každý řádek dokladu, který je zboží nebo služba, ve stejném pořadí.
- description text řádku (i když pokračuje na dalším řádku), code katalogové číslo nebo kód zboží, když je uveden.
- quantity a unit (ks, m, hod, kpl, …).
- unit_price_without_vat cena za jednotku bez DPH, total_without_vat celkem za řádek bez DPH, obojí před slevou na celý doklad. Když doklad uvádí jen ceny s DPH, spočítej ceny bez DPH podle sazby a do note to napiš.
- vat_rate sazba DPH v procentech (21, 12, 0). Neplátce DPH má sazbu 0.
- Slevu na celý doklad (například „Průměrná sleva 10 %“) uveď jako samostatnou položku se zápornou částkou bez DPH, množství 1.
- Nejsou to položky: recyklační příspěvek uvedený pod zbožím (je součástí ceny), dodací list, mezisoučet, zaokrouhlení, odečet zálohy, rozpis DPH.`;

const INVOICE_SYSTEM = `Vytěžuješ přijaté faktury pro účetní evidenci české firmy. Dostaneš doklad od dodavatele (PDF nebo fotografii) a vrátíš jeho údaje přesně tak, jak jsou na dokladu. Nic nedopočítávej ani neodhaduj, kromě výslovně uvedených případů. Co na dokladu není nebo nejde spolehlivě přečíst, nech prázdné ("" nebo null).

Hlavička:
- document_type: invoice pro fakturu (daňový doklad), advance_invoice pro zálohovou fakturu, credit_note pro dobropis nebo opravný daňový doklad, receipt pro účtenku nebo paragon, proforma pro proformu, other pro cokoli jiného.
- supplier je dodavatel (prodávající, kdo fakturu vystavil), customer odběratel (kupující). Firmu, jejíž údaje dostaneš v zadání, ber jako odběratele.
- ico jen číslice (8 míst), dic včetně předpony země (CZ12345678). address jedním řádkem: ulice, PSČ město.
- Data ve tvaru YYYY-MM-DD: issue_date datum vystavení, taxable_date datum uskutečnění zdanitelného plnění (DUZP), due_date datum splatnosti.
- variable_symbol, constant_symbol, specific_symbol jen číslice, jak jsou na dokladu. Když variabilní symbol chybí a číslo faktury je čistě číselné, nech variable_symbol prázdný.
- currency kód ISO 4217 (CZK, EUR).
- payment_method podle způsobu úhrady na dokladu; already_paid, když je doklad označený jako uhrazený (například zaplaceno kartou, zálohou, nic k úhradě).

Účet dodavatele:
- bank_account český tvar předčíslí-číslo/kód banky (například 19-2000145399/0800) bez mezer, iban bez mezer velkými písmeny, swift kód BIC. Když je na dokladu jen jeden z tvarů, druhý nech prázdný.
- Když je na dokladu víc účtů, vezmi ten v měně faktury, případně první uvedený. Čísla opisuj znak po znaku, jsou to peníze.

Částky jako čísla s desetinnou tečkou, bez mezer a měny:
- total_without_vat základ daně celkem, vat_amount DPH celkem, total_amount celková částka dokladu včetně DPH.
- advance_deducted odečtená záloha (kladné číslo), jinak null.
- amount_to_pay částka k úhradě, jak je na dokladu (po odečtení záloh a po zaokrouhlení).
- U dobropisu jsou částky záporné, když jsou tak na dokladu.

${INVOICE_ITEM_RULES}

note: česky jednou až dvěma větami, co je na dokladu nejisté nebo nečitelné, případně že doklad není faktura. Když je všechno v pořádku, nech note prázdné.`;

const INVOICE_ITEMS_SYSTEM = `Vytěžuješ položky přijaté faktury pro účetní evidenci české firmy. Dostaneš jednu stranu dlouhé faktury: její text vytažený z PDF (řádky shora dolů, sloupce oddělené mezerami) nebo její obrázek. Vypiš jen položky z této strany, přesně jak jsou na dokladu; čísla opisuj znak po znaku. Hlavičku faktury, součty a rozpis DPH nevypisuj, ty se čtou zvlášť.

${INVOICE_ITEM_RULES}

Když položka začíná na konci strany a pokračuje na další, uveď ji na straně, kde jsou její částky. Když strana žádné položky nemá, vrať prázdný seznam.

note: česky jednou větou, co je na straně nejisté. Když je všechno v pořádku, nech note prázdné.`;

// Text jedne strany do 40 tisic znaku
const INVOICE_PAGE_TEXT_MAX = 40_000;

async function readInvoice(
  anthropic: Anthropic,
  supabase: SupabaseClient,
  orgId: string,
  userId: string,
  params: {
    part?: string; file_base64?: string; media_type?: string; file_name?: string;
    page_text?: string; page?: number; pages?: number;
  },
) {
  // all: cely doklad najednou; header: hlavicka bez polozek; items: polozky jedne strany
  const part = params.part === "header" || params.part === "items" ? params.part : "all";
  const fileName = typeof params.file_name === "string" ? params.file_name.slice(0, 120) : "";
  const pageText = typeof params.page_text === "string" ? params.page_text : "";
  const page = Math.max(1, Math.round(Number(params.page) || 1));
  const pages = Math.max(page, Math.round(Number(params.pages) || page));

  const data = typeof params.file_base64 === "string" ? params.file_base64 : "";
  if (data.length > INVOICE_MAX_CHARS) throw new Error("Soubor faktury je příliš velký (nejvýš 10 MB)");
  const mediaType = INVOICE_MEDIA_TYPES.includes(String(params.media_type)) ? String(params.media_type) : "";
  if (part === "items") {
    if (!pageText && !data) throw new Error("Chybí text nebo obrázek strany faktury");
    if (pageText.length > INVOICE_PAGE_TEXT_MAX) throw new Error("Text strany faktury je příliš dlouhý");
    if (data && (!mediaType || mediaType === "application/pdf")) throw new Error("Stranu faktury je potřeba poslat jako obrázek");
  } else {
    if (!data) throw new Error("Chybí soubor faktury");
    if (!mediaType) throw new Error("Fakturu je potřeba nahrát jako PDF nebo obrázek (JPG, PNG)");
  }

  let companyLine = "";
  if (part !== "items") {
    const { data: company } = await supabase
      .from("company_info")
      .select("company_name, company_id, tax_id")
      .eq("organization_id", orgId)
      .limit(1)
      .maybeSingle();
    companyLine = company
      ? `Odběratel (naše firma): ${company.company_name || "?"}, IČO ${company.company_id || "?"}, DIČ ${company.tax_id || "?"}.`
      : "Údaje naší firmy nejsou vyplněné.";
  }

  const content: Anthropic.ContentBlockParam[] = [];
  if (data) {
    content.push(mediaType === "application/pdf"
      ? { type: "document", source: { type: "base64", media_type: "application/pdf", data } }
      : { type: "image", source: { type: "base64", media_type: mediaType as "image/jpeg" | "image/png" | "image/webp", data } });
  }
  if (part === "items") {
    content.push({
      type: "text",
      text: `Strana ${page} z ${pages}.${pageText ? `\n\nText strany:\n${pageText}` : ""}\n\nVypiš položky z této strany.`,
    });
  } else if (part === "header") {
    content.push({ type: "text", text: `${companyLine} Vytěž údaje z hlavičky a součtů přiloženého dokladu. Položky nevypisuj, čtou se zvlášť.` });
  } else {
    content.push({ type: "text", text: `${companyLine} Vytěž údaje z přiloženého dokladu.` });
  }

  const response = await anthropic.messages.stream({
    model: MODEL_INVOICE,
    max_tokens: part === "header" ? 4000 : 16000,
    output_config: {
      effort: "low",
      format: {
        type: "json_schema",
        schema: part === "items" ? INVOICE_ITEMS_SCHEMA : part === "header" ? INVOICE_HEADER_SCHEMA : INVOICE_SCHEMA,
      },
    },
    system: part === "items" ? INVOICE_ITEMS_SYSTEM : INVOICE_SYSTEM,
    messages: [{ role: "user", content }],
  }).finalMessage();

  const costUsd = await logRun(supabase, orgId, userId, "read_invoice", MODEL_INVOICE,
    response.usage.input_tokens, response.usage.output_tokens,
    `${part}${part === "items" ? ` ${page}/${pages}` : ""}${fileName ? `, ${fileName}` : ""}`);

  if (response.stop_reason === "refusal") throw new Error("AI tento doklad odmítla zpracovat");
  if (response.stop_reason === "max_tokens") throw new Error("Doklad má příliš mnoho položek, odpověď se nevešla");
  const textBlock = response.content.find((b) => b.type === "text");
  const result = JSON.parse(textBlock?.type === "text" ? textBlock.text : "") as Record<string, unknown>;

  return { part, page, result, cost_usd: costUsd };
}

// ------------------------------------------------------------
// HTTP handler
// ------------------------------------------------------------

Deno.serve(async (req: Request) => {
  const corsHeaders = corsHeadersFor(req);
  if (req.method === "OPTIONS") {
    return new Response(null, { status: 200, headers: corsHeaders });
  }
  const json = (body: unknown, status = 200) =>
    new Response(JSON.stringify(body), {
      status,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });

  try {
    if (!Deno.env.get("ANTHROPIC_API_KEY")) {
      return json({ error: "Chybí ANTHROPIC_API_KEY v nastavení funkce" }, 500);
    }

    const authHeader = req.headers.get("Authorization");
    if (!authHeader) return json({ error: "Unauthorized" }, 401);

    const supabase = createClient(
      Deno.env.get("SUPABASE_URL")!,
      Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
    );
    const anonClient = createClient(
      Deno.env.get("SUPABASE_URL")!,
      Deno.env.get("SUPABASE_ANON_KEY")!,
      { global: { headers: { Authorization: authHeader } } },
    );
    const { data: { user } } = await anonClient.auth.getUser();
    if (!user) return json({ error: "Unauthorized" }, 401);

    const { data: membership } = await supabase
      .from("organization_members")
      .select("organization_id")
      .eq("user_id", user.id)
      .limit(1)
      .maybeSingle();
    if (!membership) return json({ error: "No organization membership" }, 403);
    const orgId = membership.organization_id;

    const anthropic = new Anthropic({ apiKey: Deno.env.get("ANTHROPIC_API_KEY")! });

    const payload = await req.json().catch(() => ({}));
    switch (payload.action) {
      case "summarize_emails":
        return json({ ok: true, ...(await summarizeEmails(anthropic, supabase, orgId, user.id, payload)) });
      case "classify_emails":
        return json({ ok: true, ...(await classifyEmails(anthropic, supabase, orgId, user.id)) });
      case "read_floorplan":
        return json({ ok: true, ...(await readFloorplan(anthropic, supabase, orgId, user.id, payload)) });
      case "read_invoice":
        return json({ ok: true, ...(await readInvoice(anthropic, supabase, orgId, user.id, payload)) });
      default:
        return json({ error: `Neznámá akce: ${payload.action}` }, 400);
    }
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Internal error";
    console.error("ai-assistant:", msg);
    return new Response(JSON.stringify({ error: msg }), {
      status: 500,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  }
});
