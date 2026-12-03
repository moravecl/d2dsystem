/**
 * Standardy místností pro průvodce návrhem.
 *
 * Standard říká, co do místnosti daného typu patří: kolik zásuvek, světel,
 * vypínačů, datových zásuvek a čidel, a to ve třech úrovních vybavení a ve
 * variantě s chytrou domácností. Průvodce z něj spočítá kusy a rozmístí značky
 * do půdorysu; projektant je pak jen posune.
 *
 * Sada v tomto souboru je VÝCHOZÍ NÁVRH. Počty má před ostrým používáním
 * projít projektant, stejně jako sadu značek.
 */

export type StandardLevel = 'basic' | 'standard' | 'comfort';

export const STANDARD_LEVELS: { id: StandardLevel; name: string; hint: string }[] = [
  { id: 'basic', name: 'Základ', hint: 'Nutné minimum: zásuvky u stěn, jedno světlo, vypínač u dveří.' },
  { id: 'standard', name: 'Standard', hint: 'Běžné vybavení novostavby včetně dat a televize.' },
  { id: 'comfort', name: 'Komfort', hint: 'Více zásuvek a světelných okruhů, ovládání z více míst, stínění.' },
];

const LEVEL_INDEX: Record<StandardLevel, 0 | 1 | 2> = { basic: 0, standard: 1, comfort: 2 };

/** Obory, které se v návrhu řeší. Uživatel je volí v zadání. */
export type BriefDiscipline = 'power' | 'lighting' | 'data' | 'security' | 'fire' | 'cameras';

export const BRIEF_DISCIPLINES: { id: BriefDiscipline; name: string; hint: string }[] = [
  { id: 'power', name: 'Zásuvky a vývody', hint: 'Zásuvky, vývody pro spotřebiče, sporák, bojler.' },
  { id: 'lighting', name: 'Osvětlení a ovládání', hint: 'Světelné vývody, vypínače, stínění.' },
  { id: 'data', name: 'Data a slaboproud', hint: 'Datové a televizní zásuvky, Wi-Fi, zvonek.' },
  { id: 'security', name: 'Zabezpečení', hint: 'Detektory pohybu, magnetické kontakty, klávesnice.' },
  { id: 'fire', name: 'Požární hlásiče', hint: 'Hlásiče kouře na chodbách a v ložnicích.' },
  { id: 'cameras', name: 'Kamery', hint: 'Kamery se do půdorysu doplňují ručně, průvodce je nerozmisťuje.' },
];

/** Co s prvky, které už ve výkresu jsou nakreslené. */
export type UnderlayMode = 'empty' | 'keep' | 'redo';

export const UNDERLAY_MODES: { id: UnderlayMode; name: string; hint: string }[] = [
  { id: 'empty', name: 'Prázdný půdorys', hint: 'Ve výkresu jsou jen stěny. Průvodce značky navrhne a rozmístí.' },
  { id: 'redo', name: 'Prvky už tam jsou, navrhnout znovu', hint: 'Výkres poslouží jen jako podklad. Průvodce navrhne vlastní značky podle standardu.' },
  { id: 'keep', name: 'Prvky už tam jsou, držet se jich', hint: 'Průvodce nic nerozmístí. Značky doplníte ručně přes ty nakreslené; automatické rozpoznání přijde s AI.' },
];

/** Zadání návrhu: jedno na projekt. */
export interface DesignBrief {
  disciplines: BriefDiscipline[];
  level: StandardLevel;
  smartHome: boolean;
  underlay: UnderlayMode;
}

export const DEFAULT_BRIEF: DesignBrief = {
  disciplines: ['power', 'lighting', 'data'],
  level: 'standard',
  smartHome: false,
  underlay: 'empty',
};

export function parseBrief(value: unknown): DesignBrief {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return { ...DEFAULT_BRIEF };
  const v = value as Record<string, unknown>;
  const known = new Set(BRIEF_DISCIPLINES.map((d) => d.id));
  const disciplines = Array.isArray(v.disciplines)
    ? (v.disciplines.filter((d) => typeof d === 'string' && known.has(d as BriefDiscipline)) as BriefDiscipline[])
    : DEFAULT_BRIEF.disciplines;
  const level = STANDARD_LEVELS.some((l) => l.id === v.level) ? (v.level as StandardLevel) : DEFAULT_BRIEF.level;
  const underlay = UNDERLAY_MODES.some((m) => m.id === v.underlay) ? (v.underlay as UnderlayMode) : DEFAULT_BRIEF.underlay;
  return { disciplines: [...new Set(disciplines)], level, smartHome: v.smartHome === true, underlay };
}

// ── Typy místností ──────────────────────────────────────────────────────────

export type RoomKind =
  | 'living' | 'kitchen' | 'dining' | 'bedroom' | 'kids' | 'office'
  | 'bathroom' | 'wc' | 'hall' | 'stairs' | 'utility' | 'laundry'
  | 'closet' | 'pantry' | 'garage' | 'terrace' | 'other';

export const ROOM_KINDS: { id: RoomKind; name: string; words: string[] }[] = [
  { id: 'living', name: 'Obývací pokoj', words: ['obyv', 'obyt', 'living', 'pokoj s kuch'] },
  { id: 'kitchen', name: 'Kuchyně', words: ['kuchy', 'kk', 'kuch'] },
  { id: 'dining', name: 'Jídelna', words: ['jidel'] },
  { id: 'bedroom', name: 'Ložnice', words: ['lozn', 'pokoj pro hosty', 'host'] },
  { id: 'kids', name: 'Dětský pokoj', words: ['dets', 'deti'] },
  { id: 'office', name: 'Pracovna', words: ['pracov', 'kancel', 'studov'] },
  { id: 'bathroom', name: 'Koupelna', words: ['koupel', 'sprch'] },
  { id: 'wc', name: 'WC', words: ['wc', 'zachod', 'toalet'] },
  { id: 'hall', name: 'Chodba, předsíň', words: ['chodb', 'predsi', 'zadver', 'hala', 'vstup'] },
  { id: 'stairs', name: 'Schodiště', words: ['schod'] },
  { id: 'utility', name: 'Technická místnost', words: ['techn', 'kotel', 'tm'] },
  { id: 'laundry', name: 'Prádelna', words: ['pradel', 'susar'] },
  { id: 'closet', name: 'Šatna', words: ['satn'] },
  { id: 'pantry', name: 'Komora, spíž', words: ['komor', 'spiz', 'sklad', 'uklid'] },
  { id: 'garage', name: 'Garáž, dílna', words: ['garaz', 'diln'] },
  { id: 'terrace', name: 'Terasa, balkon', words: ['teras', 'balk', 'lodzi', 'zaprazi'] },
  { id: 'other', name: 'Jiná místnost', words: [] },
];

export function roomKindName(kind: RoomKind | null | undefined): string {
  return ROOM_KINDS.find((k) => k.id === kind)?.name ?? 'Jiná místnost';
}

function plain(text: string): string {
  return text.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim();
}

/**
 * Odhadne typ místnosti z jejího názvu ("1.03 Obývací pokoj" → living).
 * Dětský pokoj a pokoj pro hosty mají přednost před obecným "pokoj".
 */
/**
 * Typ místnosti podle názvu. V přísném režimu (popisky vyčtené z výkresu) musí
 * slovo názvu klíčovým slovem začínat, aby "elektrotechnická zařízení" nebyla
 * technická místnost a "skladba podlahy" sklad.
 */
export function guessRoomKind(name: string | null | undefined, strict = false): RoomKind | null {
  const text = plain(name ?? '');
  if (!text) return null;
  // Krátké zkratky se berou jen jako celé slovo, jinak by "tm" chytilo "tmavá komora".
  const words = text.split(/[^a-z0-9]+/).filter(Boolean);
  if (strict && words.some((w) => w.startsWith('skladb'))) return null;
  const has = (w: string) => {
    if (w.length <= 2) return words.includes(w);
    if (!strict || w.includes(' ')) return text.includes(w);
    return words.some((word) => word.startsWith(w));
  };
  const order: RoomKind[] = [
    'kids', 'bathroom', 'wc', 'kitchen', 'dining', 'bedroom', 'office', 'stairs',
    'laundry', 'utility', 'closet', 'pantry', 'garage', 'terrace', 'hall', 'living',
  ];
  for (const id of order) {
    const def = ROOM_KINDS.find((k) => k.id === id);
    if (!def) continue;
    if (def.words.some(has)) return id;
  }
  if (strict ? words.some((w) => w.startsWith('pokoj')) : text.includes('pokoj')) return 'bedroom';
  return null;
}

/**
 * Výchozí odhad počtu oken podle typu místnosti. Okna se z výkresu zatím
 * nečtou, uživatel počet v seznamu místností opraví.
 */
export function defaultWindowCount(kind: RoomKind | null | undefined): number {
  if (kind === 'living') return 2;
  if (kind === 'kitchen' || kind === 'dining' || kind === 'bedroom' || kind === 'kids' || kind === 'office') return 1;
  return 0;
}

export function isRoomKind(value: unknown): value is RoomKind {
  return typeof value === 'string' && ROOM_KINDS.some((k) => k.id === value);
}

export function isStandardLevel(value: unknown): value is StandardLevel {
  return typeof value === 'string' && STANDARD_LEVELS.some((l) => l.id === value);
}

// ── Šablony ─────────────────────────────────────────────────────────────────

/** Počet kusů: pevný, nebo podle plochy (jeden kus na `per` m², v mezích). */
export type Qty = number | { per: number; min: number; max?: number };

/** Kam se značka v místnosti umístí. */
export type PlaceKind =
  | 'door'      // na stěnu vedle dveří (vypínač, ovladač, termostat)
  | 'walls'     // rovnoměrně po stěnách (zásuvky)
  | 'ceiling'   // do plochy stropu (světla, stropní čidla)
  | 'corner'    // do rohu naproti dveřím (detektor pohybu)
  | 'doorway';  // přímo na dveře (magnetický kontakt)

export interface StandardItemDef {
  /** Klíč značky ze sady v floorplanSymbols.ts. */
  symbol: string;
  discipline: BriefDiscipline;
  place: PlaceKind;
  /** Počty pro úrovně Základ, Standard, Komfort. */
  qty: [Qty, Qty, Qty];
  /** Jen s chytrou domácností, nebo jen bez ní. Bez hodnoty platí vždy. */
  mode?: 'smart' | 'classic';
  /** Počet se násobí počtem oken místnosti (stínění, kontakty). */
  perWindow?: boolean;
}

const area = (per: number, min: number, max?: number): Qty => ({ per, min, ...(max ? { max } : {}) });

function it(
  symbol: string,
  discipline: BriefDiscipline,
  place: PlaceKind,
  qty: [Qty, Qty, Qty],
  extra: Pick<StandardItemDef, 'mode' | 'perWindow'> = {},
): StandardItemDef {
  return { symbol, discipline, place, qty, ...extra };
}

/** Společné části pobytových místností: ovládání, stínění, zabezpečení. */
function livingControls(doorSwitch: [string, string, string], doorQty: [Qty, Qty, Qty]): StandardItemDef[] {
  const perLevel = doorSwitch.map((symbol, i) => {
    const qty: [Qty, Qty, Qty] = [0, 0, 0];
    qty[i] = doorQty[i];
    return it(symbol, 'lighting', 'door', qty, { mode: 'classic' });
  });
  // Stejná značka ve více úrovních se sloučí do jedné položky.
  const merged = new Map<string, StandardItemDef>();
  for (const item of perLevel) {
    const prev = merged.get(item.symbol);
    if (!prev) { merged.set(item.symbol, item); continue; }
    prev.qty = prev.qty.map((q, i) => (item.qty[i] !== 0 ? item.qty[i] : q)) as [Qty, Qty, Qty];
  }
  return [
    ...merged.values(),
    it('loxone_touch', 'lighting', 'door', [1, 1, 1], { mode: 'smart' }),
    it('loxone_presence', 'lighting', 'ceiling', [0, 1, 1], { mode: 'smart' }),
    it('switch_blinds', 'lighting', 'door', [0, 0, 1], { mode: 'classic' }),
    it('outlet_motor', 'lighting', 'walls', [0, 1, 1], { mode: 'smart', perWindow: true }),
    it('thermostat', 'lighting', 'door', [0, 0, 1], { mode: 'classic' }),
    it('eps_motion', 'security', 'corner', [1, 1, 1]),
    it('eps_magnetic', 'security', 'walls', [0, 1, 1], { perWindow: true }),
  ];
}

export const ROOM_STANDARDS: Record<RoomKind, StandardItemDef[]> = {
  living: [
    it('outlet_double', 'power', 'walls', [area(7, 3, 6), area(5, 4, 8), area(4, 5, 10)]),
    it('light_ceiling', 'lighting', 'ceiling', [1, area(16, 1, 3), area(12, 2, 4)]),
    it('light_wall', 'lighting', 'walls', [0, 0, 2]),
    ...livingControls(['switch_single', 'switch_series', 'switch_toggle'], [1, 1, 2]),
    it('data_rj45', 'data', 'walls', [1, 0, 0]),
    it('data_rj45_dual', 'data', 'walls', [0, 1, 2]),
    it('outlet_antenna', 'data', 'walls', [1, 1, 1]),
    it('wifi_ap', 'data', 'ceiling', [0, 0, 1]),
  ],
  kitchen: [
    it('outlet_double', 'power', 'walls', [3, 4, 6]),
    it('outlet_appliance', 'power', 'walls', [3, 4, 5]),
    it('outlet_cooker', 'power', 'walls', [1, 1, 1]),
    it('light_ceiling', 'lighting', 'ceiling', [1, 1, 2]),
    it('light_under_cabinet', 'lighting', 'walls', [0, 1, 1]),
    ...livingControls(['switch_single', 'switch_series', 'switch_series'], [1, 1, 1]),
    it('data_rj45', 'data', 'walls', [0, 0, 1]),
  ],
  dining: [
    it('outlet_double', 'power', 'walls', [2, 3, 4]),
    it('light_ceiling', 'lighting', 'ceiling', [1, 1, 1]),
    it('light_pendant', 'lighting', 'ceiling', [0, 0, 1]),
    ...livingControls(['switch_single', 'switch_single', 'switch_series'], [1, 1, 1]),
  ],
  bedroom: [
    it('outlet_double', 'power', 'walls', [area(6, 3, 5), area(5, 4, 6), area(4, 5, 8)]),
    it('light_ceiling', 'lighting', 'ceiling', [1, 1, 1]),
    it('light_wall', 'lighting', 'walls', [0, 0, 2]),
    ...livingControls(['switch_single', 'switch_toggle', 'switch_toggle'], [1, 2, 3]),
    it('data_rj45', 'data', 'walls', [0, 1, 0]),
    it('data_rj45_dual', 'data', 'walls', [0, 0, 1]),
    it('outlet_antenna', 'data', 'walls', [0, 1, 1]),
    it('fire_smoke', 'fire', 'ceiling', [0, 1, 1]),
  ],
  kids: [
    it('outlet_double', 'power', 'walls', [area(6, 3, 5), area(5, 4, 6), area(4, 5, 8)]),
    it('light_ceiling', 'lighting', 'ceiling', [1, 1, 1]),
    ...livingControls(['switch_single', 'switch_single', 'switch_toggle'], [1, 1, 2]),
    it('data_rj45', 'data', 'walls', [0, 1, 0]),
    it('data_rj45_dual', 'data', 'walls', [0, 0, 1]),
    it('outlet_antenna', 'data', 'walls', [0, 0, 1]),
    it('fire_smoke', 'fire', 'ceiling', [0, 1, 1]),
  ],
  office: [
    it('outlet_double', 'power', 'walls', [3, 4, 6]),
    it('light_ceiling', 'lighting', 'ceiling', [1, 1, 2]),
    ...livingControls(['switch_single', 'switch_single', 'switch_series'], [1, 1, 1]),
    it('data_rj45', 'data', 'walls', [1, 0, 0]),
    it('data_rj45_dual', 'data', 'walls', [0, 1, 2]),
  ],
  bathroom: [
    it('outlet_outdoor', 'power', 'walls', [1, 2, 3]),
    it('outlet_appliance', 'power', 'walls', [0, 1, 1]),
    it('outlet_fan', 'power', 'ceiling', [1, 1, 1]),
    it('light_ceiling', 'lighting', 'ceiling', [1, 1, 2]),
    it('light_wall', 'lighting', 'walls', [0, 1, 1]),
    it('switch_single', 'lighting', 'door', [1, 0, 0], { mode: 'classic' }),
    it('switch_series', 'lighting', 'door', [0, 1, 1], { mode: 'classic' }),
    it('loxone_touch', 'lighting', 'door', [1, 1, 1], { mode: 'smart' }),
    it('loxone_presence', 'lighting', 'ceiling', [0, 1, 1], { mode: 'smart' }),
    it('thermostat', 'lighting', 'door', [0, 0, 1], { mode: 'classic' }),
  ],
  wc: [
    it('outlet_single', 'power', 'walls', [0, 0, 1]),
    it('outlet_fan', 'power', 'ceiling', [1, 1, 1]),
    it('light_ceiling', 'lighting', 'ceiling', [1, 1, 1]),
    it('switch_single', 'lighting', 'door', [1, 1, 0], { mode: 'classic' }),
    it('switch_motion', 'lighting', 'ceiling', [0, 0, 1], { mode: 'classic' }),
    it('loxone_motion', 'lighting', 'ceiling', [1, 1, 1], { mode: 'smart' }),
  ],
  hall: [
    it('outlet_single', 'power', 'walls', [1, area(8, 1, 3), area(6, 2, 4)]),
    it('light_ceiling', 'lighting', 'ceiling', [1, area(8, 1, 3), area(6, 1, 4)]),
    it('switch_toggle', 'lighting', 'door', [2, 2, 2], { mode: 'classic' }),
    it('loxone_touch', 'lighting', 'door', [1, 1, 2], { mode: 'smart' }),
    it('loxone_motion', 'lighting', 'ceiling', [0, 1, 1], { mode: 'smart' }),
    it('wifi_ap', 'data', 'ceiling', [0, 1, 1]),
    it('intercom_indoor', 'data', 'door', [0, 1, 1]),
    it('eps_keypad', 'security', 'door', [1, 1, 1]),
    it('eps_motion', 'security', 'corner', [1, 1, 1]),
    it('eps_magnetic', 'security', 'doorway', [1, 1, 1]),
    it('fire_smoke', 'fire', 'ceiling', [1, 1, 1]),
  ],
  stairs: [
    it('outlet_single', 'power', 'walls', [0, 1, 1]),
    it('light_ceiling', 'lighting', 'ceiling', [1, 1, 1]),
    it('light_wall', 'lighting', 'walls', [0, 0, 2]),
    it('switch_toggle', 'lighting', 'door', [2, 2, 2], { mode: 'classic' }),
    it('loxone_motion', 'lighting', 'ceiling', [1, 1, 1], { mode: 'smart' }),
    it('fire_smoke', 'fire', 'ceiling', [0, 1, 1]),
  ],
  utility: [
    it('outlet_double', 'power', 'walls', [1, 2, 3]),
    it('outlet_appliance', 'power', 'walls', [1, 2, 2]),
    it('outlet_water_heater', 'power', 'walls', [1, 1, 1]),
    it('distribution_board', 'power', 'walls', [1, 1, 1]),
    it('light_ceiling', 'lighting', 'ceiling', [1, 1, 1]),
    it('switch_single', 'lighting', 'door', [1, 1, 1], { mode: 'classic' }),
    it('loxone_motion', 'lighting', 'ceiling', [1, 1, 1], { mode: 'smart' }),
    it('patch_panel', 'data', 'walls', [0, 1, 1]),
  ],
  laundry: [
    it('outlet_outdoor', 'power', 'walls', [1, 2, 2]),
    it('outlet_appliance', 'power', 'walls', [1, 2, 2]),
    it('light_ceiling', 'lighting', 'ceiling', [1, 1, 1]),
    it('switch_single', 'lighting', 'door', [1, 1, 1], { mode: 'classic' }),
    it('loxone_motion', 'lighting', 'ceiling', [1, 1, 1], { mode: 'smart' }),
  ],
  closet: [
    it('outlet_single', 'power', 'walls', [0, 1, 1]),
    it('light_ceiling', 'lighting', 'ceiling', [1, 1, 1]),
    it('switch_single', 'lighting', 'door', [1, 1, 0], { mode: 'classic' }),
    it('switch_motion', 'lighting', 'ceiling', [0, 0, 1], { mode: 'classic' }),
    it('loxone_motion', 'lighting', 'ceiling', [1, 1, 1], { mode: 'smart' }),
  ],
  pantry: [
    it('outlet_single', 'power', 'walls', [0, 1, 1]),
    it('light_ceiling', 'lighting', 'ceiling', [1, 1, 1]),
    it('switch_single', 'lighting', 'door', [1, 1, 1], { mode: 'classic' }),
    it('loxone_motion', 'lighting', 'ceiling', [1, 1, 1], { mode: 'smart' }),
  ],
  garage: [
    it('outlet_double', 'power', 'walls', [1, 2, 3]),
    it('outlet_400v', 'power', 'walls', [0, 1, 1]),
    it('outlet_motor', 'power', 'ceiling', [1, 1, 1]),
    it('light_linear', 'lighting', 'ceiling', [1, area(12, 1, 4), area(9, 2, 6)]),
    it('switch_single', 'lighting', 'door', [1, 0, 0], { mode: 'classic' }),
    it('switch_toggle', 'lighting', 'door', [0, 2, 2], { mode: 'classic' }),
    it('loxone_motion', 'lighting', 'ceiling', [1, 1, 1], { mode: 'smart' }),
    it('data_rj45', 'data', 'walls', [0, 0, 1]),
    it('eps_motion', 'security', 'corner', [1, 1, 1]),
    it('eps_magnetic', 'security', 'doorway', [1, 1, 1]),
    it('fire_heat', 'fire', 'ceiling', [0, 1, 1]),
  ],
  terrace: [
    it('outlet_outdoor', 'power', 'walls', [1, 1, 2]),
    it('light_outdoor', 'lighting', 'walls', [1, 1, 2]),
    it('eps_siren_outdoor', 'security', 'walls', [0, 0, 1]),
  ],
  other: [
    it('outlet_double', 'power', 'walls', [1, 2, 3]),
    it('light_ceiling', 'lighting', 'ceiling', [1, 1, 1]),
    it('switch_single', 'lighting', 'door', [1, 1, 1], { mode: 'classic' }),
    it('loxone_touch', 'lighting', 'door', [1, 1, 1], { mode: 'smart' }),
  ],
};

// ── Výpočet ─────────────────────────────────────────────────────────────────

export function resolveQty(qty: Qty, areaM2: number | null): number {
  if (typeof qty === 'number') return Math.max(0, Math.round(qty));
  // Bez měřítka nebo obrysu se plocha nezná; pak platí spodní mez.
  if (areaM2 === null || !(areaM2 > 0)) return qty.min;
  const byArea = Math.ceil(areaM2 / qty.per);
  return Math.min(qty.max ?? Infinity, Math.max(qty.min, byArea));
}

export interface RoomInput {
  kind: RoomKind | null | undefined;
  /** Úroveň místnosti; bez hodnoty platí úroveň ze zadání. */
  level?: StandardLevel | null;
  areaM2: number | null;
  windowCount?: number | null;
  /** Ruční úpravy počtů: klíč značky → počet kusů. */
  overrides?: Record<string, number> | null;
}

export interface RoomItem {
  symbol: string;
  discipline: BriefDiscipline;
  place: PlaceKind;
  qty: number;
  /** Počet podle standardu, před ruční úpravou. */
  standardQty: number;
  /** Kus na každé okno. */
  perWindow?: boolean;
}

/**
 * Značky pro jednu místnost. Vrací i položky s nulou, pokud je uživatel ručně
 * vynuloval nebo pokud je standard na jiné úrovni má; seznam tak ukáže, co jde
 * přidat. Položky mimo zvolené obory a mimo režim (chytrá / klasická) vynechá.
 */
export function roomItems(room: RoomInput, brief: DesignBrief): RoomItem[] {
  const kind: RoomKind = room.kind ?? 'other';
  const level = room.level ?? brief.level;
  const idx = LEVEL_INDEX[level];
  const windows = Math.max(0, Math.round(room.windowCount ?? 0));
  const overrides = room.overrides ?? {};
  const active = new Set(brief.disciplines);
  const out = new Map<string, RoomItem>();

  for (const def of ROOM_STANDARDS[kind] ?? ROOM_STANDARDS.other) {
    if (!active.has(def.discipline)) continue;
    if (def.mode === 'smart' && !brief.smartHome) continue;
    if (def.mode === 'classic' && brief.smartHome) continue;
    let qty = resolveQty(def.qty[idx], room.areaM2);
    if (def.perWindow) qty *= windows;
    const prev = out.get(def.symbol);
    if (prev) { prev.standardQty += qty; continue; }
    out.set(def.symbol, {
      symbol: def.symbol, discipline: def.discipline, place: def.place, qty, standardQty: qty,
      ...(def.perWindow ? { perWindow: true } : {}),
    });
  }

  for (const item of out.values()) {
    const manual = overrides[item.symbol];
    item.qty = typeof manual === 'number' && Number.isFinite(manual) && manual >= 0
      ? Math.round(manual)
      : item.standardQty;
  }
  return [...out.values()];
}

/** Součet kusů přes místnosti: klíč značky → počet. */
export function totalsBySymbol(rooms: RoomItem[][]): Map<string, number> {
  const totals = new Map<string, number>();
  for (const items of rooms) {
    for (const item of items) {
      if (item.qty > 0) totals.set(item.symbol, (totals.get(item.symbol) ?? 0) + item.qty);
    }
  }
  return totals;
}

export function totalPieces(items: RoomItem[]): number {
  return items.reduce((sum, item) => sum + item.qty, 0);
}
