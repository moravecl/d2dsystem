/**
 * Vestavena knihovna schematickych znacek pro pudorysny navrhar
 * (silnoproud, ovladani Loxone, data, zabezpeceni, pozarni signalizace, kamery).
 *
 * Pravidla kresby:
 *  - viewBox "0 0 48 48", znacka je vystredena na (24,24);
 *  - carova kresba: obal (<svg> nebo <g>) nastavuje fill="none", stroke="currentColor",
 *    zaoblene konce a spoje; vnitrni kod nikdy neobsahuje barvu, plne casti maji fill="currentColor";
 *  - pri rotaci 0 je STENA NAHORE: privod zasuvek vede k hornimu okraji boxu, cidlo pohybu
 *    se diva dolu do mistnosti. Editor otaci celou znacku ke stene;
 *  - pismena (TD, EZS, PIR...) jsou soucasti znacky a otaceji se s ni.
 *
 * Znacky jsou vlastni prekresleni jednoduchych geometrickych konvenci, nejde o kopie
 * z databaze IEC ani z knihoven vyrobcu. Retezce jsou staticke a duveryhodne
 * (hlida je test floorplanSymbols.test.ts), proto je lze vkladat primo do SVG.
 */

export type SymbolDiscipline =
  | 'sockets' | 'switches' | 'loxone' | 'lights' | 'distribution'
  | 'data' | 'security' | 'fire' | 'cameras';

export interface FloorplanSymbolDef {
  /** Stabilni id; kde existuje typ prvku v databazi, rovna se jeho slugu. */
  key: string;
  /** Dalsi slugy z databaze, ktere se kresli stejnou znackou. */
  aliases?: string[];
  /** Cesky nazev do palety a legendy. */
  name: string;
  discipline: SymbolDiscipline;
  /** Kratky kod do legendy, jedinecny v cele sade. */
  code: string;
  /** VNITRNI kod SVG pro viewBox "0 0 48 48". */
  svg: string;
  source: 'IEC 60617' | 'česká praxe' | 'zabezpečovací technika' | 'vlastní';
  /** Kratka poznamka do legendy / administrace. */
  note?: string;
}

export const SYMBOL_DISCIPLINES: { id: SymbolDiscipline; name: string }[] = [
  { id: 'sockets', name: 'Zásuvky a vývody' },
  { id: 'switches', name: 'Spínače' },
  { id: 'loxone', name: 'Loxone' },
  { id: 'lights', name: 'Světla' },
  { id: 'distribution', name: 'Rozvody' },
  { id: 'data', name: 'Data a slaboproud' },
  { id: 'security', name: 'Zabezpečení' },
  { id: 'fire', name: 'Požární signalizace' },
  { id: 'cameras', name: 'Kamery' },
];

// ---------------------------------------------------------------------------
// Stavebni kameny kresby (absolutni souradnice v boxu 0..48)
// ---------------------------------------------------------------------------

const BOX = 48;
const DEFAULT_STROKE = 1.8;

/** Cislo na nejvys dve desetinna mista, bez zbytecnych nul. */
const n = (v: number): string => String(Math.round(v * 100) / 100);

const path = (d: string): string => `<path d="${d}"/>`;
/** Plny tvar (trojuhelnik, klin...). */
const solid = (d: string): string => `<path d="${d}" fill="currentColor"/>`;
const circle = (cx: number, cy: number, r: number): string => `<circle cx="${n(cx)}" cy="${n(cy)}" r="${n(r)}"/>`;
const dot = (cx: number, cy: number, r: number): string =>
  `<circle cx="${n(cx)}" cy="${n(cy)}" r="${n(r)}" fill="currentColor"/>`;
const rect = (x: number, y: number, w: number, h: number, rx = 0): string =>
  `<rect x="${n(x)}" y="${n(y)}" width="${n(w)}" height="${n(h)}"${rx ? ` rx="${n(rx)}"` : ''}/>`;
/** Plny obdelnik. */
const bar = (x: number, y: number, w: number, h: number): string =>
  `<rect x="${n(x)}" y="${n(y)}" width="${n(w)}" height="${n(h)}" fill="currentColor"/>`;

const TEXT_ATTRS =
  'font-family="Arial, Helvetica, sans-serif" font-weight="600" text-anchor="middle" fill="currentColor" stroke="none"';

/**
 * Pismena uvnitr znacky. `cy` je svisly stred verzalek: ucari se dopocitava z velikosti pisma,
 * aby vysledek nezavisel na podpore dominant-baseline (PDF, canvas).
 */
const text = (cx: number, cy: number, label: string, size: number): string =>
  `<text x="${n(cx)}" y="${n(cy + size * 0.36)}" font-size="${n(size)}" ${TEXT_ATTRS}>${label}</text>`;

// --- zasuvky ---------------------------------------------------------------

/** Zasuvka: privod od steny, pricka a oblouk otevreny do mistnosti. */
const SOCKET = 'M24 0V20M12 20H36M10 34A14 14 0 0 1 38 34';
/** Sdelovaci zasuvka: privod od steny a dolu otevreny ramecek pro pismena. */
const COMM_SOCKET = 'M24 0V22M12 36V22H36V36';
/** Sikma carka pres privod + pocet vpravo nahore (dvojzasuvka, trojzasuvka...). */
const COUNT_SLASH = 'M18 14L30 6';
const count = (digit: string): string => text(38, 12, digit, 11);

// --- spinace ---------------------------------------------------------------

const KNOB = 6;

/**
 * Rameno spinace: vychazi z okraje hlavice (kx,ky) ve smeru jednotkoveho vektoru (ux,uy)
 * a konci kolmou carkou; `side` urcuje stranu carky, `ticks` jejich pocet (2 = dvojpolovy).
 */
function arm(kx: number, ky: number, ux: number, uy: number, side: 1 | -1, len = 26, ticks = 1, knob = KNOB): string {
  const tick = `l${n(-7 * uy * side)} ${n(7 * ux * side)}`;
  let d = `M${n(kx + knob * ux)} ${n(ky + knob * uy)}L${n(kx + len * ux)} ${n(ky + len * uy)}${tick}`;
  for (let i = 1; i < ticks; i++) {
    const at = len - 6 * i;
    d += `M${n(kx + at * ux)} ${n(ky + at * uy)}${tick}`;
  }
  return d;
}

/** Zakladni spinac razeni 1 (hlavice vlevo dole, rameno vpravo nahoru); `ticks` = pocet polu. */
const switchOne = (kx = 16, ky = 34, len = 26, ticks = 1): string =>
  circle(kx, ky, KNOB) + path(arm(kx, ky, 0.64, -0.77, 1, len, ticks));

/** Stridavy prepinac (razeni 6): dve protilehla ramena z hlavice uprostred. */
const switchTwoWay = (ticks = 1): string =>
  circle(24, 24, KNOB) + path(arm(24, 24, 0.64, -0.77, 1, 24, ticks) + arm(24, 24, -0.64, 0.77, 1, 24, ticks));

// --- svetla ----------------------------------------------------------------

/** Kriz svetelneho vyvodu se stredem (cx,cy) a polovicni delkou ramene `r`. */
const cross = (cx = 24, cy = 24, r = 9): string =>
  `M${n(cx - r)} ${n(cy - r)}L${n(cx + r)} ${n(cy + r)}M${n(cx - r)} ${n(cy + r)}L${n(cx + r)} ${n(cy - r)}`;

// --- krabice s pismeny, cidla, kamery ---------------------------------------

/** Lezaty obdelnik pristroje s pismeny (ustredna, rozvadec, rekorder). */
const device = (label: string): string => rect(5, 13, 38, 22) + text(24, 24, label, 13);

/** Ctverec hlasice (pozarni signalizace, detektor tristeni skla). */
const DETECTOR_SQUARE = rect(9, 9, 30, 30);

/** Paprsek cidla: plny trojuhelnik s hrotem u cidla, mirici od stredu boxu pod uhlem `deg`. */
function ray(deg: number, from: number, to: number, halfWidth: number): string {
  const a = (deg * Math.PI) / 180;
  const cos = Math.cos(a);
  const sin = Math.sin(a);
  const bx = 24 + to * cos;
  const by = 24 + to * sin;
  return solid(
    `M${n(24 + from * cos)} ${n(24 + from * sin)}` +
      `L${n(bx - halfWidth * sin)} ${n(by + halfWidth * cos)}` +
      `L${n(bx + halfWidth * sin)} ${n(by - halfWidth * cos)}Z`,
  );
}

/** Kamera: ramecek, telo a kuzel objektivu; `dy` posouva celou znacku dolu (misto pro strisku, sipku). */
const camera = (dy = 0): string =>
  rect(7, 13 + dy, 34, 22) + bar(14, 20 + dy, 11, 8) + solid(`M25 ${24 + dy}L33 ${19 + dy}V${29 + dy}Z`);

/** Reproduktor sireny: budic a trychtyr; (x,y) = stred leve hrany budice, `s` = meritko. */
const horn = (x: number, y: number, s = 1): string =>
  path(
    `M${n(x)} ${n(y - 6 * s)}H${n(x + 9 * s)}V${n(y + 6 * s)}H${n(x)}Z` +
      `M${n(x + 9 * s)} ${n(y - 6 * s)}L${n(x + 27 * s)} ${n(y - 16 * s)}V${n(y + 16 * s)}L${n(x + 9 * s)} ${n(y + 6 * s)}`,
  );

/** Svisla vlnovka stoupajiciho koure se stredem (cx,24); `half` = polovina vysky. */
const smoke = (half: number, cx = 24): string =>
  path(`M${n(cx)} ${n(24 - half)}q${n(-half * 0.9)} ${n(half / 2)} 0 ${n(half)}t0 ${n(half)}`);

// --- Loxone ----------------------------------------------------------------

/** Ctvercova deska ovladace rady Touch se zaoblenymi rohy. */
const TOUCH_PLATE = rect(8, 8, 32, 32, 5);

/** Mrizka plnych dotykovych bodu na souradnicich `xs` x `ys`. */
const dotGrid = (xs: number[], ys: number[], r: number): string =>
  ys.map((y) => xs.map((x) => dot(x, y, r)).join('')).join('');

/** Postava (hlava a ramena) cidla pritomnosti; (cx,headY) = stred hlavy, `s` = meritko. */
const person = (cx: number, headY: number, s = 1): string =>
  dot(cx, headY, 3.2 * s) +
  path(`M${n(cx - 8 * s)} ${n(headY + 14 * s)}A${n(8 * s)} ${n(8 * s)} 0 0 1 ${n(cx + 8 * s)} ${n(headY + 14 * s)}`);

const LOXONE_NOTE = 'značka výrobku Loxone, není z normy';

const FIRE_NOTE = 'pracovní značka do ověření ČSN 34 2710, příloha H';

// ---------------------------------------------------------------------------
// Sada znacek
// ---------------------------------------------------------------------------

export const FLOORPLAN_SYMBOLS: FloorplanSymbolDef[] = [
  // ===== Zasuvky a vyvody ==================================================
  {
    key: 'outlet_single', name: 'Zásuvka', discipline: 'sockets', code: 'Z1', source: 'IEC 60617',
    svg: path(SOCKET),
  },
  {
    key: 'outlet_double', name: 'Dvojzásuvka', discipline: 'sockets', code: 'Z2', source: 'IEC 60617',
    svg: path(SOCKET + COUNT_SLASH) + count('2'),
  },
  {
    key: 'outlet_triple', name: 'Trojzásuvka', discipline: 'sockets', code: 'Z3', source: 'IEC 60617',
    svg: path(SOCKET + COUNT_SLASH) + count('3'),
  },
  {
    key: 'outlet_outdoor', name: 'Zásuvka s víčkem (IP44)', discipline: 'sockets', code: 'Z4', source: 'vlastní',
    note: 'uzavřený oblouk značí víčko',
    svg: path(SOCKET + 'M7 34H41'),
  },
  {
    key: 'outlet_400v', name: 'Zásuvka 400 V', discipline: 'sockets', code: 'Z5', source: 'česká praxe',
    note: 'tři čárky přes přívod značí třífázový vývod',
    svg: path(SOCKET + 'M20 7L28 3M20 12L28 8M20 17L28 13'),
  },
  {
    key: 'outlet_usb', name: 'Zásuvka s USB', discipline: 'sockets', code: 'Z6', source: 'vlastní',
    svg: path(SOCKET) + text(24, 30.3, 'USB', 8.5),
  },
  {
    key: 'outlet_floor', name: 'Podlahová zásuvka', discipline: 'sockets', code: 'Z7', source: 'vlastní',
    svg: rect(6, 6, 36, 36) + path('M24 15V22M15 22H33M13 33A11 11 0 0 1 35 33'),
  },
  {
    key: 'outlet_furniture', name: 'Zásuvka do nábytku', discipline: 'sockets', code: 'Z8', source: 'vlastní',
    svg: path(SOCKET) + text(24, 29.5, 'N', 11),
  },
  {
    key: 'outlet_appliance', name: 'Vývod pro spotřebič', discipline: 'sockets', code: 'Z9', source: 'česká praxe',
    note: 'vidlička: přívod od stěny a tři hroty do místnosti',
    svg: path('M24 0V18M14 34V18H34V34M24 18V34'),
  },
  {
    key: 'outlet_cooker', name: 'Vývod pro sporák', discipline: 'sockets', code: 'Z10', source: 'česká praxe',
    svg: rect(8, 8, 32, 32) + dot(16.5, 17, 3) + dot(31.5, 17, 3) + dot(24, 30.5, 3),
  },
  {
    key: 'outlet_water_heater', name: 'Zásobník teplé vody', discipline: 'sockets', code: 'Z11', source: 'IEC 60617',
    svg: circle(24, 24, 11) + path('M18 15V33M22 13.5V34.5M26 13.5V34.5M30 15V33'),
  },
  {
    key: 'outlet_fan', name: 'Ventilátor', discipline: 'sockets', code: 'Z12', source: 'IEC 60617',
    svg: circle(24, 24, 15) + path('M24 24C20 18 14.5 19.5 14.5 24S20 30 24 24C28 18 33.5 19.5 33.5 24S28 30 24 24Z'),
  },
  {
    key: 'outlet_motor', name: 'Motorový vývod', discipline: 'sockets', code: 'Z13', source: 'IEC 60617',
    svg: circle(24, 24, 13) + text(24, 24, 'M', 15),
  },

  // ===== Spinace ===========================================================
  {
    key: 'switch_single', name: 'Vypínač, řazení 1', discipline: 'switches', code: 'V1', source: 'IEC 60617',
    svg: switchOne(),
  },
  {
    key: 'switch_double', name: 'Dvojpólový vypínač, řazení 2', discipline: 'switches', code: 'V2', source: 'IEC 60617',
    svg: switchOne(16, 34, 26, 2),
  },
  {
    key: 'switch_series', name: 'Sériový přepínač, řazení 5', discipline: 'switches', code: 'V5', source: 'IEC 60617',
    svg: circle(24, 34, KNOB) + path(arm(24, 34, 0.5, -0.87, 1) + arm(24, 34, -0.5, -0.87, -1)),
  },
  {
    key: 'switch_toggle', name: 'Střídavý přepínač, řazení 6', discipline: 'switches', code: 'V6', source: 'IEC 60617',
    svg: switchTwoWay(),
  },
  {
    key: 'switch_double_toggle', name: 'Dvojitý střídavý přepínač, řazení 6+6', discipline: 'switches', code: 'V6+6',
    source: 'česká praxe',
    note: 'dvě čárky na každém rameni značí dva střídavé přepínače v jednom přístroji',
    svg: switchTwoWay(2),
  },
  {
    key: 'switch_cross', name: 'Křížový přepínač, řazení 7', discipline: 'switches', code: 'V7', source: 'IEC 60617',
    svg:
      circle(24, 24, KNOB) +
      path(
        arm(24, 24, 0.6, -0.8, 1, 24) + arm(24, 24, -0.6, 0.8, 1, 24) +
          arm(24, 24, -0.6, -0.8, -1, 24) + arm(24, 24, 0.6, 0.8, -1, 24),
      ),
  },
  {
    key: 'switch_indicator', name: 'Vypínač se signálkou', discipline: 'switches', code: 'V8', source: 'IEC 60617',
    svg: circle(16, 33, 7) + path(cross(16, 33, 4.95) + arm(16, 33, 0.64, -0.77, 1, 26, 1, 7)),
  },
  {
    key: 'push_button', name: 'Tlačítko', discipline: 'switches', code: 'V9', source: 'IEC 60617',
    svg: circle(24, 24, 11) + circle(24, 24, 5),
  },
  {
    key: 'push_button_indicator', name: 'Tlačítko se signálkou', discipline: 'switches', code: 'V10', source: 'IEC 60617',
    svg: circle(24, 24, 11) + circle(24, 24, 6) + path(cross(24, 24, 4.24)),
  },
  {
    key: 'dimmer', name: 'Stmívač', discipline: 'switches', code: 'V11', source: 'IEC 60617',
    svg: circle(16, 34, KNOB) + path('M19.84 29.38L30.72 16.29') + solid('M21 21H39V13Z'),
  },
  {
    key: 'switch_blinds', name: 'Žaluziový spínač', discipline: 'switches', code: 'V12', source: 'vlastní',
    svg: switchOne(12, 34, 20) + solid('M39 9L44.5 18H33.5Z') + solid('M39 39L33.5 30H44.5Z'),
  },
  {
    key: 'switch_motion', name: 'Pohybový spínač', discipline: 'switches', code: 'V13', source: 'vlastní',
    svg: switchOne() + text(35, 37.5, 'PIR', 10),
  },
  {
    key: 'thermostat', name: 'Termostat', discipline: 'switches', code: 'V14', source: 'česká praxe',
    svg: circle(24, 24, 13) + text(24, 24, 't&#xB0;', 15),
  },
  {
    key: 'switch_staircase', name: 'Časový spínač', discipline: 'switches', code: 'V15', source: 'IEC 60617',
    note: 'písmeno t značí časové zpoždění (schodišťový automat)',
    svg: switchOne() + text(36, 36, 't', 14),
  },
  {
    key: 'switch_touch', name: 'Dotykový panel', discipline: 'switches', code: 'V16', source: 'vlastní',
    svg:
      rect(10, 6, 28, 36, 4) +
      dot(18, 15, 2.4) + dot(30, 15, 2.4) + dot(18, 24, 2.4) + dot(30, 24, 2.4) + dot(18, 33, 2.4) + dot(30, 33, 2.4),
  },
  {
    key: 'switch_key', name: 'Klíčový spínač', discipline: 'switches', code: 'V17', source: 'IEC 60617',
    svg: switchOne(14, 32) + circle(29, 40, 3.5) + path('M32.5 40H44M40 40V44M44 40V44'),
  },
  {
    key: 'switch_pull', name: 'Tahový spínač', discipline: 'switches', code: 'V18', source: 'IEC 60617',
    svg: switchOne(16, 24) + path('M16 30V39') + dot(16, 42, 2.8),
  },

  // ===== Loxone ============================================================
  {
    key: 'loxone_touch', name: 'Loxone Touch', discipline: 'loxone', code: 'L1', source: 'vlastní', note: LOXONE_NOTE,
    svg: TOUCH_PLATE + circle(24, 24, 5.5) + dotGrid([15, 33], [15, 33], 2),
  },
  {
    key: 'loxone_touch_pure', name: 'Loxone Touch Pure', discipline: 'loxone', code: 'L2', source: 'vlastní',
    note: LOXONE_NOTE,
    svg: TOUCH_PLATE + rect(17, 17, 14, 14, 2) + path('M24 8V17M24 31V40M8 24H17M31 24H40'),
  },
  {
    key: 'loxone_touch_pure_display', name: 'Loxone Touch Pure Display', discipline: 'loxone', code: 'L3',
    source: 'vlastní', note: LOXONE_NOTE,
    svg: TOUCH_PLATE + rect(13, 15, 22, 18, 1.5) + path('M17 21H31M17 27H26'),
  },
  {
    key: 'loxone_touch_pure_flex', name: 'Loxone Touch Pure Flex', discipline: 'loxone', code: 'L4', source: 'vlastní',
    note: LOXONE_NOTE,
    svg: TOUCH_PLATE + dotGrid([15.5, 24, 32.5], [15.5, 24, 32.5], 1.9),
  },
  {
    key: 'loxone_touch_surface', name: 'Loxone Touch Surface', discipline: 'loxone', code: 'L5', source: 'vlastní',
    note: 'ovladač skrytý pod povrchem, proto jen rohy desky',
    svg: path('M8 15V8H15M33 8H40V15M40 33V40H33M15 40H8V33') + dotGrid([15.5, 24, 32.5], [19, 29], 2),
  },
  {
    key: 'loxone_touch_nightlight', name: 'Loxone Touch Nightlight', discipline: 'loxone', code: 'L6', source: 'vlastní',
    note: LOXONE_NOTE,
    svg: TOUCH_PLATE + solid('M27 14.5A10 10 0 1 0 33.5 28A8 8 0 0 1 27 14.5Z'),
  },
  {
    key: 'loxone_nfc_code_touch', name: 'Loxone NFC Code Touch', discipline: 'loxone', code: 'L7', source: 'vlastní',
    note: LOXONE_NOTE,
    svg: rect(11, 5, 26, 38, 4) + text(24, 13, 'NFC', 8) + dotGrid([17, 24, 31], [22, 28.5, 35], 1.7),
  },
  {
    key: 'loxone_wall_display', name: 'Loxone Wall Display', discipline: 'loxone', code: 'L8', source: 'vlastní',
    note: LOXONE_NOTE,
    svg: rect(4, 11, 40, 26, 3) + rect(8, 15, 32, 18),
  },
  {
    key: 'loxone_presence', name: 'Loxone senzor přítomnosti', discipline: 'loxone', code: 'L9', source: 'vlastní',
    note: LOXONE_NOTE,
    svg: circle(24, 24, 14) + person(24, 18),
  },
  {
    key: 'loxone_motion', name: 'Loxone pohybový senzor', discipline: 'loxone', code: 'L10', source: 'vlastní',
    note: LOXONE_NOTE,
    svg: circle(24, 24, 14) + text(24, 24, 'PIR', 10),
  },
  {
    key: 'loxone_smoke_presence', name: 'Loxone detektor kouře a přítomnosti', discipline: 'loxone', code: 'L11',
    source: 'vlastní',
    note: 'vlevo kouř, vpravo přítomnost osob',
    svg: circle(24, 24, 15) + smoke(7, 16) + person(30, 19.5, 0.7),
  },

  // ===== Svetla ============================================================
  {
    key: 'light_ceiling', name: 'Světelný vývod', discipline: 'lights', code: 'S1', source: 'IEC 60617',
    svg: path(cross()),
  },
  {
    key: 'light_wall', name: 'Nástěnný světelný vývod', discipline: 'lights', code: 'S2', source: 'česká praxe',
    note: 'oblouk přiléhá ke stěně, křížek je uvnitř',
    svg: path('M7 7A17 17 0 0 0 41 7' + cross(24, 14.5, 5.5)),
  },
  {
    key: 'light_linear', name: 'Svítidlo (lineární)', discipline: 'lights', code: 'S3', source: 'IEC 60617',
    svg: path('M6 24H42M6 18V30M42 18V30'),
  },
  {
    key: 'light_emergency', name: 'Nouzové svítidlo', discipline: 'lights', code: 'S4', source: 'IEC 60617',
    svg: path(cross()) + dot(24, 24, 3.5),
  },
  {
    key: 'light_spot', name: 'Bodové svítidlo', discipline: 'lights', code: 'S5', source: 'česká praxe',
    svg: circle(24, 24, 7.5) + path(cross(24, 24, 5.3)),
  },
  {
    key: 'light_recessed', name: 'Zápustné svítidlo', discipline: 'lights', code: 'S6', source: 'vlastní',
    svg: circle(24, 24, 15) + circle(24, 24, 10.5) + path(cross(24, 24, 7.4)),
  },
  {
    key: 'light_pendant', name: 'Závěsné svítidlo', discipline: 'lights', code: 'S7', source: 'vlastní',
    svg: path('M24 6V30' + cross(24, 30)),
  },
  {
    key: 'light_outdoor', name: 'Světlomet / venkovní svítidlo', discipline: 'lights', code: 'S8', source: 'vlastní',
    svg: path(cross(24, 13, 8) + 'M24 24L36 43H12Z'),
  },
  {
    key: 'light_strip', name: 'LED pásek', discipline: 'lights', code: 'S9', source: 'vlastní',
    svg: path('M4 14H11M15 14H22M26 14H33M37 14H44') + text(24, 32.5, 'LED', 12),
  },
  {
    key: 'light_track', name: 'Kolejnicové osvětlení', discipline: 'lights', code: 'S10', source: 'vlastní',
    svg: path('M3 24H45' + cross(11, 24, 5) + cross(24, 24, 5) + cross(37, 24, 5)),
  },
  {
    key: 'light_under_cabinet', name: 'Podlinkové osvětlení', discipline: 'lights', code: 'S11', source: 'vlastní',
    svg: bar(6, 15, 36, 4) + path('M9 29H16M20.5 29H27.5M32 29H39'),
  },
  {
    key: 'light_dimmable', name: 'Stmívatelné svítidlo', discipline: 'lights', code: 'S12', source: 'vlastní',
    svg: path(cross(24, 18)) + solid('M13 41H35V33Z'),
  },

  // ===== Rozvody ===========================================================
  {
    key: 'distribution_board', name: 'Rozvodnice', discipline: 'distribution', code: 'R1', source: 'IEC 60617',
    svg: rect(4, 14, 40, 20) + bar(4, 14, 40, 5),
  },
  {
    key: 'meter_board', name: 'Elektroměrový rozvaděč', discipline: 'distribution', code: 'R2', source: 'česká praxe',
    svg: rect(4, 12, 40, 24) + bar(4, 12, 40, 5) + text(24, 26.5, 'Wh', 12),
  },
  {
    key: 'junction_box', name: 'Krabice', discipline: 'distribution', code: 'R3', source: 'IEC 60617',
    svg: circle(24, 24, 10),
  },
  {
    key: 'branch_box', name: 'Odbočná krabice', discipline: 'distribution', code: 'R4', source: 'IEC 60617',
    svg: circle(24, 24, 10) + dot(24, 24, 3.5),
  },
  {
    key: 'main_earthing_bar', name: 'Hlavní ochranná přípojnice', discipline: 'distribution', code: 'R5',
    source: 'česká praxe',
    svg: bar(6, 10, 36, 5) + path('M24 15V24M14 24H34M17.5 29.5H30.5M21 35H27'),
  },

  // ===== Data a slaboproud =================================================
  {
    key: 'data_rj45', name: 'Datová zásuvka', discipline: 'data', code: 'D1', source: 'česká praxe',
    svg: path(COMM_SOCKET) + text(24, 30, 'TD', 11),
  },
  {
    key: 'data_rj45_dual', name: 'Dvojitá datová zásuvka', discipline: 'data', code: 'D2', source: 'česká praxe',
    svg: path(COMM_SOCKET + COUNT_SLASH) + text(24, 30, 'TD', 11) + count('2'),
  },
  {
    key: 'outlet_antenna', aliases: ['tv_outlet'], name: 'TV zásuvka', discipline: 'data', code: 'D3',
    source: 'IEC 60617',
    svg: path(COMM_SOCKET) + text(24, 30, 'TV', 11),
  },
  {
    key: 'outlet_phone', name: 'Telefonní zásuvka', discipline: 'data', code: 'D4', source: 'IEC 60617',
    svg: path(COMM_SOCKET) + text(24, 30, 'TP', 11),
  },
  {
    key: 'wifi_ap', name: 'Wi-Fi přístupový bod', discipline: 'data', code: 'D5', source: 'vlastní',
    svg:
      dot(24, 33, 3) +
      path('M17.64 26.64A9 9 0 0 1 30.36 26.64M13.39 22.39A15 15 0 0 1 34.61 22.39M9.15 18.15A21 21 0 0 1 38.85 18.15'),
  },
  {
    key: 'patch_panel', name: 'Datový rozvaděč', discipline: 'data', code: 'D6', source: 'vlastní',
    svg: device('DR'),
  },
  {
    key: 'network_switch', aliases: ['poe_switch'], name: 'Switch', discipline: 'data', code: 'D7', source: 'vlastní',
    svg: device('SW'),
  },
  {
    key: 'intercom_indoor', name: 'Domovní telefon', discipline: 'data', code: 'D8', source: 'vlastní',
    svg: rect(10, 6, 28, 36) + path('M16 27A8 8 0 0 1 32 27') + dot(16, 27, 3) + dot(32, 27, 3),
  },
  {
    key: 'intercom_outdoor', name: 'Venkovní tablo', discipline: 'data', code: 'D9', source: 'vlastní',
    svg: rect(11, 5, 26, 38) + path('M17 11.5H31M17 16.5H31M17 21.5H31') + circle(24, 33, 4.5),
  },
  {
    key: 'doorbell_button', name: 'Zvonkové tlačítko', discipline: 'data', code: 'D10', source: 'vlastní',
    svg: circle(24, 24, 14) + path('M16.5 24A7.5 7.5 0 0 1 31.5 24M14 24H34') + dot(24, 28.5, 2),
  },
  {
    key: 'doorbell', name: 'Zvonek', discipline: 'data', code: 'D11', source: 'IEC 60617',
    svg: path('M11 26A13 13 0 0 1 37 26M7 26H41') + dot(24, 32, 3),
  },
  {
    key: 'electric_lock', name: 'Elektrický zámek', discipline: 'data', code: 'D12', source: 'IEC 60617',
    svg: rect(4, 16, 26, 16) + path('M11 26a3 3 0 0 1 6 0a3 3 0 0 1 6 0M30 16L44 32H30'),
  },

  // ===== Zabezpeceni =======================================================
  {
    key: 'eps_control_panel', name: 'Ústředna EZS', discipline: 'security', code: 'E1', source: 'zabezpečovací technika',
    svg: device('EZS'),
  },
  {
    key: 'eps_keypad', name: 'Klávesnice', discipline: 'security', code: 'E2', source: 'zabezpečovací technika',
    svg: rect(11, 14, 26, 20) + solid('M11 34H37V14Z'),
  },
  {
    key: 'eps_motion', name: 'Detektor pohybu', discipline: 'security', code: 'E3', source: 'zabezpečovací technika',
    note: 'hrot je u stěny, paprsky míří do místnosti',
    svg: path('M24 8L33 21H15Z') + solid('M33 25L38 36H32Z') + solid('M24 26L27 38H21Z') + solid('M15 25L16 36H10Z'),
  },
  {
    key: 'eps_motion_ceiling', name: 'Stropní detektor pohybu', discipline: 'security', code: 'E4',
    source: 'zabezpečovací technika',
    svg: circle(24, 24, 8) + [-90, -30, 30, 90, 150, 210].map((deg) => ray(deg, 11, 20, 3)).join(''),
  },
  {
    key: 'eps_magnetic', name: 'Magnetický kontakt', discipline: 'security', code: 'E5', source: 'zabezpečovací technika',
    svg: bar(16, 16, 16, 16),
  },
  {
    key: 'eps_glass_break', name: 'Detektor tříštění skla', discipline: 'security', code: 'E6',
    source: 'zabezpečovací technika',
    svg: DETECTOR_SQUARE + path('M21 9L27.5 19L20 27L27 39'),
  },
  {
    key: 'eps_siren', name: 'Siréna vnitřní', discipline: 'security', code: 'E7', source: 'zabezpečovací technika',
    svg: horn(9, 24),
  },
  {
    key: 'eps_siren_outdoor', name: 'Siréna venkovní', discipline: 'security', code: 'E8', source: 'zabezpečovací technika',
    note: 'blesk značí optickou signalizaci (maják)',
    svg: horn(4, 24, 0.85) + path('M40 8L33 23H42L35 40'),
  },
  {
    key: 'emergency_button', name: 'Tísňové tlačítko', discipline: 'security', code: 'E9', source: 'zabezpečovací technika',
    svg: rect(14, 14, 20, 20) + circle(24, 24, 5),
  },
  {
    key: 'eps_smoke', name: 'Kouřový detektor', discipline: 'security', code: 'E10', source: 'zabezpečovací technika',
    svg: circle(24, 24, 13) + smoke(9),
  },
  {
    key: 'eps_co', name: 'Detektor CO', discipline: 'security', code: 'E11', source: 'zabezpečovací technika',
    svg: circle(24, 24, 13) + text(24, 24, 'CO', 12),
  },

  // ===== Pozarni signalizace ===============================================
  {
    key: 'fire_panel', name: 'Ústředna EPS', discipline: 'fire', code: 'P1', source: 'vlastní', note: FIRE_NOTE,
    svg: device('EPS'),
  },
  {
    key: 'fire_smoke', name: 'Kouřový hlásič', discipline: 'fire', code: 'P2', source: 'vlastní', note: FIRE_NOTE,
    svg: DETECTOR_SQUARE + smoke(10),
  },
  {
    key: 'fire_heat', name: 'Teplotní hlásič', discipline: 'fire', code: 'P3', source: 'vlastní', note: FIRE_NOTE,
    svg: DETECTOR_SQUARE + text(24, 24, 't', 18),
  },
  {
    key: 'fire_call_point', name: 'Tlačítkový hlásič', discipline: 'fire', code: 'P4', source: 'vlastní', note: FIRE_NOTE,
    svg: DETECTOR_SQUARE + dot(24, 24, 5.5),
  },
  {
    key: 'fire_siren', name: 'Siréna EPS', discipline: 'fire', code: 'P5', source: 'vlastní', note: FIRE_NOTE,
    svg: DETECTOR_SQUARE + horn(15, 24, 0.6),
  },

  // ===== Kamery ============================================================
  {
    key: 'camera_indoor', name: 'Kamera', discipline: 'cameras', code: 'K1', source: 'zabezpečovací technika',
    svg: camera(),
  },
  {
    key: 'camera_outdoor', name: 'Venkovní kamera', discipline: 'cameras', code: 'K2', source: 'zabezpečovací technika',
    svg: path('M5 13L24 6L43 13') + camera(4),
  },
  {
    key: 'camera_dome', name: 'Kamera dome', discipline: 'cameras', code: 'K3', source: 'zabezpečovací technika',
    svg: bar(8, 15, 32, 5) + path('M11 20A13 13 0 0 0 37 20') + dot(24, 25.5, 4),
  },
  {
    key: 'camera_ptz', name: 'Otočná kamera', discipline: 'cameras', code: 'K4', source: 'zabezpečovací technika',
    svg: path('M9.83 12.11A18.5 18.5 0 0 1 34.74 8.87') + solid('M39.34 12.72L32.43 11.63L37.05 6.11Z') + camera(6),
  },
  {
    key: 'nvr', name: 'Záznamové zařízení', discipline: 'cameras', code: 'K5', source: 'vlastní',
    svg: device('NVR'),
  },
  {
    key: 'cctv_monitor', name: 'Monitor', discipline: 'cameras', code: 'K6', source: 'vlastní',
    svg: rect(6, 9, 36, 24, 2) + path('M24 33V39M15 39H33'),
  },
];

// ---------------------------------------------------------------------------
// Vyhledavani
// ---------------------------------------------------------------------------

const SYMBOL_INDEX: Map<string, FloorplanSymbolDef> = (() => {
  const index = new Map<string, FloorplanSymbolDef>();
  // nejdriv klice, aby alias nikdy neprebil skutecnou znacku
  for (const def of FLOORPLAN_SYMBOLS) index.set(def.key, def);
  for (const def of FLOORPLAN_SYMBOLS) {
    for (const alias of def.aliases ?? []) if (!index.has(alias)) index.set(alias, def);
  }
  return index;
})();

/** Znacka podle klice nebo aliasu (slug typu prvku z databaze). */
export function getSymbol(keyOrSlug: string | null | undefined): FloorplanSymbolDef | undefined {
  if (!keyOrSlug) return undefined;
  return SYMBOL_INDEX.get(keyOrSlug);
}

export function getSymbolsByDiscipline(d: SymbolDiscipline): FloorplanSymbolDef[] {
  return FLOORPLAN_SYMBOLS.filter((s) => s.discipline === d);
}

// ---------------------------------------------------------------------------
// Obecna znacka pro typ bez vlastni kresby
// ---------------------------------------------------------------------------

/**
 * Text do SVG: znaky XML a vse mimo ASCII jako ciselne entity, takze vysledek prezije btoa() i jakekoli kodovani.
 * Entity jsou sestnactkove (&#x10C;): desitkovy zapis (&#268;) by vypadal jako barva "#268".
 */
const escapeXml = (s: string): string =>
  Array.from(s)
    .map((ch) => {
      const cp = ch.codePointAt(0) ?? 0;
      return cp < 0x20 || cp > 0x7e || '&<>"\''.includes(ch) ? `&#x${cp.toString(16).toUpperCase()};` : ch;
    })
    .join('');

/** Obecna nahradni znacka pro typ bez kresby: obdelnik s nejvys tremi pismeny. Vraci vnitrni kod pro viewBox 0 0 48 48. */
export function genericSymbolSvg(abbrev: string): string {
  const letters = Array.from((abbrev ?? '').trim()).slice(0, 3);
  const frame = rect(4, 11, 40, 26, 3);
  if (letters.length === 0) return frame;
  const size = letters.length === 3 ? 13 : letters.length === 2 ? 15 : 17;
  return frame + text(24, 24, escapeXml(letters.join('')), size);
}

/** Predlozky a spojky, ktere se do zkratky nepocitaji ("Vyvod pro spotrebic" -> VS). */
const ABBREV_SKIP = new Set([
  'a', 'i', 'k', 'o', 's', 'u', 'v', 'z', 'do', 'ke', 'ku', 'na', 'od', 'po', 'se', 've', 'za', 'ze', 'pro', 'pod', 'nad',
]);

/**
 * Zkratka z ceskeho nazvu, nejvys tri velka pismena, diakritika zustava:
 * vice slov -> pocatecni pismena ('Rekuperační jednotka' -> 'RJ'), jedno slovo -> prvni tri pismena ('Vodoměr' -> 'VOD').
 */
export function abbreviate(name: string): string {
  const words = (name ?? '').match(/[\p{L}\p{N}]+/gu) ?? [];
  if (words.length === 0) return '';
  const significant = words.filter((w) => !ABBREV_SKIP.has(w.toLowerCase()));
  const used = significant.length > 0 ? significant : words;
  const raw = used.length === 1 ? used[0] : used.map((w) => Array.from(w)[0]).join('');
  return Array.from(raw.toUpperCase()).slice(0, 3).join('');
}

// ---------------------------------------------------------------------------
// Samostatne SVG (export do HTML/PDF, kresleni na canvas)
// ---------------------------------------------------------------------------

/** Barva se vklada do atributu, proto jen bezpecne znaky (nazev, #hex, rgb()/hsl()). */
const SAFE_COLOR = /^[#\w(),.%\s/-]+$/;

/**
 * Kompletni samostatny retezec <svg ...>…</svg> (export do HTML/PDF, kresleni na canvas).
 * Konkretni barva se propise primo do kodu misto currentColor, takze vysledek nezavisi
 * na tom, jestli cilovy vykreslovac currentColor umi.
 */
export function symbolSvgString(
  inner: string,
  opts?: { size?: number; color?: string; rotation?: number; strokeWidth?: number },
): string {
  const size = Number.isFinite(opts?.size) && (opts?.size as number) > 0 ? (opts?.size as number) : 24;
  const strokeWidth =
    Number.isFinite(opts?.strokeWidth) && (opts?.strokeWidth as number) > 0 ? (opts?.strokeWidth as number) : DEFAULT_STROKE;
  const rotation = Number.isFinite(opts?.rotation) ? (opts?.rotation as number) : 0;
  const requested = opts?.color?.trim();
  const color = requested && SAFE_COLOR.test(requested) ? requested : 'currentColor';

  const body = color === 'currentColor' ? inner : inner.replace(/currentColor/g, color);
  const content = rotation % 360 !== 0 ? `<g transform="rotate(${n(rotation)} ${BOX / 2} ${BOX / 2})">${body}</g>` : body;

  return (
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${BOX} ${BOX}" width="${n(size)}" height="${n(size)}" ` +
    `fill="none" stroke="${color}" stroke-width="${n(strokeWidth)}" stroke-linecap="round" stroke-linejoin="round">` +
    `${content}</svg>`
  );
}
