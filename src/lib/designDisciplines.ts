/**
 * Obory palety pudorysneho navrhare a prirazeni typu znacek k nim.
 * Prvni vlna (elektro, data, zabezpeceni, EPS, kamery) ma kreslene znacky
 * v knihovne floorplanSymbols; vytapeni, voda a plyn zatim pouzivaji puvodni
 * ikony a jsou v jednom oboru.
 */
import type { DesignElementType } from '../types/designElements';
import { abbreviate, getSymbol, SYMBOL_DISCIPLINES } from './floorplanSymbols';
import type { FloorplanSymbolDef, SymbolDiscipline } from './floorplanSymbols';

export type PaletteDiscipline = SymbolDiscipline | 'hvac_water' | 'other';

export const PALETTE_DISCIPLINES: { id: PaletteDiscipline; name: string }[] = [
  ...SYMBOL_DISCIPLINES,
  { id: 'hvac_water', name: 'Vytápění a voda' },
  { id: 'other', name: 'Ostatní' },
];

const DISCIPLINE_IDS = new Set<string>(PALETTE_DISCIPLINES.map((d) => d.id));

/** Kresba znacky pro typ: podle symbol_key, jinak podle slugu. */
export function symbolForType(type: Pick<DesignElementType, 'slug' | 'symbol_key'>): FloorplanSymbolDef | undefined {
  return getSymbol(type.symbol_key) ?? getSymbol(type.slug);
}

const ELEKTRO_SUBCATEGORIES: Record<string, PaletteDiscipline> = {
  sockets: 'sockets',
  switches: 'switches',
  lighting: 'lights',
  distribution: 'distribution',
  control: 'switches',
};

const CATEGORY_DISCIPLINES: Record<string, PaletteDiscipline> = {
  data: 'data',
  slaboproud: 'data',
  camera: 'cameras',
  eps: 'security',
  hvac: 'hvac_water',
  water: 'hvac_water',
  gas: 'hvac_water',
};

export function disciplineOf(type: Pick<DesignElementType, 'slug' | 'symbol_key' | 'discipline' | 'category' | 'subcategory'>): PaletteDiscipline {
  if (type.discipline && DISCIPLINE_IDS.has(type.discipline)) return type.discipline as PaletteDiscipline;
  const symbol = symbolForType(type);
  if (symbol) return symbol.discipline;
  if (type.category === 'elektro') return ELEKTRO_SUBCATEGORIES[type.subcategory ?? ''] ?? 'other';
  return CATEGORY_DISCIPLINES[type.category] ?? 'other';
}

export function disciplineName(id: PaletteDiscipline): string {
  return PALETTE_DISCIPLINES.find((d) => d.id === id)?.name ?? id;
}

/** Kratky kod do legendy: z databaze, z knihovny, jinak zkratka nazvu. */
export function legendCodeOf(type: Pick<DesignElementType, 'slug' | 'symbol_key' | 'legend_code' | 'name'>): string {
  if (type.legend_code && type.legend_code.trim()) return type.legend_code.trim();
  return symbolForType(type)?.code ?? abbreviate(type.name);
}

/**
 * Typy nabizene v palete. Vynecha vypnute typy a z typu, ktere kresli stejnou
 * znacku (napr. "TV / SAT zasuvka" v datech i v elektru), necha jediny:
 * prednost ma typ firmy pred spolecnym a typ, jehoz slug je primo klicem znacky.
 * Typ uz pouzity v projektu se nevynecha nikdy.
 */
export function paletteTypes(types: DesignElementType[], usedTypeIds: ReadonlySet<string> = new Set()): DesignElementType[] {
  const rank = (t: DesignElementType, symbolKey: string): number =>
    (t.org_id ? 0 : 2) + (t.slug === symbolKey ? 0 : 1);

  const bestBySymbol = new Map<string, DesignElementType>();
  for (const type of types) {
    if (type.is_active === false) continue;
    const symbol = symbolForType(type);
    if (!symbol) continue;
    const current = bestBySymbol.get(symbol.key);
    if (!current || rank(type, symbol.key) < rank(current, symbol.key)) bestBySymbol.set(symbol.key, type);
  }

  return types.filter((type) => {
    if (usedTypeIds.has(type.id)) return true;
    if (type.is_active === false) return false;
    const symbol = symbolForType(type);
    if (!symbol) return true;
    return bestBySymbol.get(symbol.key)?.id === type.id;
  });
}

export interface DisciplineCount {
  id: PaletteDiscipline;
  name: string;
  count: number;
}

/** Soucty umistenych znacek po oborech, v poradi palety; obory s nulou vynecha. */
export function countByDiscipline(
  elements: { element_type_id: string; quantity: number }[],
  typeById: (id: string) => DesignElementType | undefined,
): DisciplineCount[] {
  const counts = new Map<PaletteDiscipline, number>();
  for (const el of elements) {
    const type = typeById(el.element_type_id);
    if (!type) continue;
    const d = disciplineOf(type);
    counts.set(d, (counts.get(d) ?? 0) + (el.quantity || 1));
  }
  return PALETTE_DISCIPLINES
    .map((d) => ({ id: d.id, name: d.name, count: counts.get(d.id) ?? 0 }))
    .filter((d) => d.count > 0);
}

/**
 * Barva znacky na bilem vykresu. Barvy kategorii jsou ladene na tmave pozadi
 * aplikace a na papire by byly bledé, proto se ztmavi; neplatna barva dava
 * vychozi tmavou.
 */
export function inkColor(hex: string | null | undefined, factor = 0.68): string {
  const match = /^#?([0-9a-f]{3}|[0-9a-f]{6})$/i.exec((hex ?? '').trim());
  if (!match) return '#0f172a';
  const full = match[1].length === 3 ? match[1].split('').map((c) => c + c).join('') : match[1];
  const channel = (index: number) => Math.round(parseInt(full.slice(index, index + 2), 16) * factor)
    .toString(16).padStart(2, '0');
  return `#${channel(0)}${channel(2)}${channel(4)}`;
}
