/**
 * Vykaz z pudorysu (faze 2 navrhare).
 *
 * Jedna cista funkce: znacky, vybrane produkty a pravidla doplnku dovnitr,
 * polozky po sekcich ven. Bezi pri kazde zmene; vysledek se uklada az
 * s nabidkou, takze pozdejsi zmena pravidla nezmeni uz vystavene nabidky.
 * Zadny pristup do databaze, zadny React.
 */
import type { Material, Product } from '../types/database';
import type { DesignElementType, ProductAssignment } from '../types/designElements';
import type { Floor } from '../hooks/useProjectState';
import type { QuoteItem, QuoteSection } from '../components/catalog/quoteHelpers';
import { polylineLengthM } from '../components/catalog/floorplan/geometry';
import { resolveAssignmentForElement } from './assignmentResolver';
import { PALETTE_DISCIPLINES, disciplineOf, legendCodeOf } from './designDisciplines';
import type { PaletteDiscipline } from './designDisciplines';
import { DEFAULT_WALL_KIND, MAX_GANG, boxKindName, boxLabel, isWallKind, parseHeights, wallKindName } from './designWalls';
import type { StandardHeights, WallKind } from './designWalls';

// ===== Sekce nabidky ========================================================

export type BoqSection = 'devices' | 'frames' | 'mounting' | 'cables' | 'labor';

export const BOQ_SECTIONS: { id: BoqSection; name: string; color: string }[] = [
  { id: 'devices', name: 'Přístroje', color: 'blue' },
  { id: 'frames', name: 'Rámečky a kryty', color: 'teal' },
  { id: 'mounting', name: 'Montážní materiál', color: 'amber' },
  { id: 'cables', name: 'Kabely', color: 'yellow' },
  { id: 'labor', name: 'Práce', color: 'slate' },
];

/** Sekce, do kterych muze pridavat pravidlo (pristroje vznikaji ze znacek). */
export const RULE_SECTIONS = BOQ_SECTIONS.filter((s) => s.id !== 'devices');

export function sectionName(id: BoqSection): string {
  return BOQ_SECTIONS.find((s) => s.id === id)?.name ?? id;
}

// ===== Pravidla doplnku =====================================================

export type RuleTriggerKind = 'element_type' | 'discipline' | 'product' | 'frame_group' | 'circuit' | 'project';
export type RuleQuantityMode = 'per_piece' | 'per_n_pieces' | 'per_meter' | 'percent_of_material' | 'fixed';

export const RULE_TRIGGERS: { id: RuleTriggerKind; name: string }[] = [
  { id: 'discipline', name: 'Obor značek' },
  { id: 'element_type', name: 'Typ značky' },
  { id: 'product', name: 'Konkrétní produkt' },
  { id: 'frame_group', name: 'Vícerámeček' },
  { id: 'circuit', name: 'Okruh' },
  { id: 'project', name: 'Celý projekt' },
];

export const RULE_QUANTITY_MODES: { id: RuleQuantityMode; name: string }[] = [
  { id: 'per_piece', name: 'Na kus' },
  { id: 'per_n_pieces', name: 'Na každých N kusů' },
  { id: 'per_meter', name: 'Na metr kabelu' },
  { id: 'percent_of_material', name: 'Procento z ceny materiálu' },
  { id: 'fixed', name: 'Pevně' },
];

/** Produkt pro jeden druh krabice: podle materiálu stěny a násobnosti. */
export interface RuleVariant {
  wall: WallKind;
  /** Násobnost krabice: 1 až 5 (krabice pro vícerámeček). */
  gang: number;
  product_id: string;
}

/** Doplňující podmínky pravidla (sloupec condition). */
export interface RuleCondition {
  /** Položka se řídí materiálem stěny, na které značka leží (krabice). */
  by_wall?: boolean;
  variants?: RuleVariant[];
}

export interface PricingRule {
  id: string;
  organization_id?: string | null;
  name: string;
  is_active: boolean;
  sort_order: number;
  trigger_kind: RuleTriggerKind;
  /** Slugy znacek, id oboru, id produktu nebo druhy okruhu podle spoustece. */
  trigger_refs: string[];
  section: Exclude<BoqSection, 'devices'>;
  /** Produkt z katalogu; ma prednost pred vlastni cenou. */
  product_id: string | null;
  /** Material z ceniku materialu (kabely, trubky). */
  material_id: string | null;
  unit: string;
  unit_price: number | null;
  unit_cost: number | null;
  /** Jen prace: cas v hodinach na jednotku mnozstvi. */
  time_hours: number | null;
  quantity_mode: RuleQuantityMode;
  quantity: number;
  per_n: number | null;
  /** Klic sablony z vychozi sady, aby se nenacetla dvakrat. */
  template_key: string | null;
  /** Druh podle stěny a produkty pro jednotlivé druhy; null = pravidlo bez podmínek. */
  condition: RuleCondition | null;
  created_at?: string;
  updated_at?: string;
}

export type RuleDraft = Omit<PricingRule, 'id' | 'organization_id' | 'created_at' | 'updated_at'>;

export function emptyRuleDraft(sortOrder = 0): RuleDraft {
  return {
    name: '',
    is_active: true,
    sort_order: sortOrder,
    trigger_kind: 'discipline',
    trigger_refs: [],
    section: 'mounting',
    product_id: null,
    material_id: null,
    unit: 'ks',
    unit_price: null,
    unit_cost: null,
    time_hours: null,
    quantity_mode: 'per_piece',
    quantity: 1,
    per_n: null,
    template_key: null,
    condition: null,
  };
}

/** Bezpecne nacteni podminek pravidla z jsonb; null, kdyz zadne nejsou. */
export function parseRuleCondition(value: unknown): RuleCondition | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const raw = value as Record<string, unknown>;
  const out: RuleCondition = {};
  if (typeof raw.by_wall === 'boolean') out.by_wall = raw.by_wall;
  if (Array.isArray(raw.variants)) {
    const seen = new Set<string>();
    const variants: RuleVariant[] = [];
    for (const item of raw.variants as unknown[]) {
      if (!item || typeof item !== 'object') continue;
      const v = item as Record<string, unknown>;
      const gang = Number(v.gang);
      if (!isWallKind(v.wall) || !Number.isInteger(gang) || gang < 1 || gang > MAX_GANG) continue;
      if (typeof v.product_id !== 'string' || !v.product_id) continue;
      const key = `${v.wall}@${gang}`;
      if (seen.has(key)) continue;
      seen.add(key);
      variants.push({ wall: v.wall, gang, product_id: v.product_id });
    }
    if (variants.length > 0) out.variants = variants;
  }
  return out.by_wall === undefined && !out.variants ? null : out;
}

/**
 * Ridi se polozka pravidla materialem steny? Krabice z vychozi sady ano,
 * i kdyz ji firma nacetla drive, nez tato volba vznikla.
 */
export function ruleByWall(rule: Pick<PricingRule, 'condition' | 'template_key' | 'trigger_kind' | 'quantity_mode' | 'section'>): boolean {
  if (rule.section === 'labor' || rule.quantity_mode !== 'per_piece') return false;
  if (rule.trigger_kind !== 'element_type' && rule.trigger_kind !== 'discipline') return false;
  return rule.condition?.by_wall ?? rule.template_key === 'box_device';
}

const TRIGGER_IDS = new Set<string>(['element_type', 'discipline', 'product', 'frame_group', 'circuit', 'project']);
const QUANTITY_MODE_IDS = new Set<string>(['per_piece', 'per_n_pieces', 'per_meter', 'percent_of_material', 'fixed']);
const RULE_SECTION_IDS = new Set<string>(['frames', 'mounting', 'cables', 'labor']);

/** Radek tabulky design_pricing_rules na pravidlo; cisla z databaze chodi i jako text. */
export function parsePricingRule(row: Record<string, unknown>): PricingRule {
  const num = (value: unknown): number | null => {
    if (value === null || value === undefined || value === '') return null;
    const n = Number(value);
    return Number.isFinite(n) ? n : null;
  };
  const text = (value: unknown): string | null => (typeof value === 'string' && value ? value : null);
  return {
    id: String(row.id ?? ''),
    organization_id: text(row.organization_id),
    name: typeof row.name === 'string' ? row.name : '',
    is_active: row.is_active !== false,
    sort_order: num(row.sort_order) ?? 0,
    trigger_kind: TRIGGER_IDS.has(row.trigger_kind as string) ? row.trigger_kind as RuleTriggerKind : 'project',
    trigger_refs: Array.isArray(row.trigger_refs) ? (row.trigger_refs as unknown[]).filter((r): r is string => typeof r === 'string') : [],
    section: RULE_SECTION_IDS.has(row.section as string) ? row.section as PricingRule['section'] : 'mounting',
    product_id: text(row.product_id),
    material_id: text(row.material_id),
    unit: text(row.unit) ?? 'ks',
    unit_price: num(row.unit_price),
    unit_cost: num(row.unit_cost),
    time_hours: num(row.time_hours),
    quantity_mode: QUANTITY_MODE_IDS.has(row.quantity_mode as string) ? row.quantity_mode as RuleQuantityMode : 'per_piece',
    quantity: num(row.quantity) ?? 0,
    per_n: num(row.per_n),
    template_key: text(row.template_key),
    condition: parseRuleCondition(row.condition),
    created_at: text(row.created_at) ?? undefined,
    updated_at: text(row.updated_at) ?? undefined,
  };
}

// ===== Nastaveni vypoctu ====================================================

export type LaborMode = 'per_piece' | 'hourly' | 'lump_sum';
export type CableMode = 'estimate' | 'routes';
export type LumpSumKind = 'fixed' | 'percent';

export const LABOR_MODES: { id: LaborMode; name: string; hint: string }[] = [
  { id: 'per_piece', name: 'Cena za kus', hint: 'Montáž každé značky má cenu v Kč za kus.' },
  { id: 'hourly', name: 'Čas × sazba', hint: 'Každá značka má normu času; v nabídce jsou hodiny krát hodinová sazba.' },
  { id: 'lump_sum', name: 'Paušál', hint: 'Jedna částka za montáž celého projektu.' },
];

export const CABLE_MODES: { id: CableMode; name: string; hint: string }[] = [
  { id: 'estimate', name: 'Odhad na vývod', hint: 'Metry podle pravidel, například 8 m na zásuvku.' },
  { id: 'routes', name: 'Z nakreslených tras', hint: 'Metry z tras nakreslených v půdorysu; patro musí mít měřítko.' },
];

/** Vychozi hodnoty firmy (tabulka design_pricing_settings). */
export interface OrgPricingSettings {
  labor_mode: LaborMode;
  hourly_rate: number | null;
  hourly_cost: number | null;
  lump_sum_kind: LumpSumKind;
  lump_sum_value: number | null;
  cable_mode: CableMode;
}

export const DEFAULT_ORG_PRICING: OrgPricingSettings = {
  labor_mode: 'per_piece',
  hourly_rate: null,
  hourly_cost: null,
  lump_sum_kind: 'fixed',
  lump_sum_value: null,
  cable_mode: 'estimate',
};

export interface LineOverride {
  disabled?: boolean;
  quantity?: number;
  /** Produkt z katalogu, na ktery je doplnek v tomto projektu napojeny. */
  productId?: string;
}

/** Ma prepsani radku jeste nejaky obsah? Prazdne se neuklada. */
export function overrideHasContent(override: LineOverride | null | undefined): boolean {
  return !!override && (override.disabled === true || override.quantity !== undefined || !!override.productId);
}

/** Volby jednoho projektu (sloupec projects.design_pricing). Null = vychozi firmy. */
export interface ProjectPricing {
  seriesId: string | null;
  colorName: string | null;
  laborMode: LaborMode | null;
  hourlyRate: number | null;
  lumpSumKind: LumpSumKind | null;
  lumpSumValue: number | null;
  cableMode: CableMode | null;
  /** Material sten, ktere nejsou v pudorysu nakreslene; null = zdena stena. */
  wallKind: WallKind | null;
  /** Standardni vysky osazeni podle oboru znacek (cm od podlahy). */
  heights: StandardHeights;
  overrides: Record<string, LineOverride>;
}

export const EMPTY_PROJECT_PRICING: ProjectPricing = {
  seriesId: null,
  colorName: null,
  laborMode: null,
  hourlyRate: null,
  lumpSumKind: null,
  lumpSumValue: null,
  cableMode: null,
  wallKind: null,
  heights: {},
  overrides: {},
};

const LABOR_MODE_IDS = new Set<string>(LABOR_MODES.map((m) => m.id));
const CABLE_MODE_IDS = new Set<string>(CABLE_MODES.map((m) => m.id));

function numOrNull(value: unknown): number | null {
  if (value === null || value === undefined || value === '') return null;
  const n = typeof value === 'number' ? value : Number(value);
  return Number.isFinite(n) ? n : null;
}

function strOrNull(value: unknown): string | null {
  return typeof value === 'string' && value.trim() ? value : null;
}

/** Bezpecne nacteni voleb projektu z jsonb; cokoli neplatneho se zahodi. */
export function parseProjectPricing(value: unknown): ProjectPricing {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return { ...EMPTY_PROJECT_PRICING, heights: {}, overrides: {} };
  const raw = value as Record<string, unknown>;
  const overrides: Record<string, LineOverride> = {};
  if (raw.overrides && typeof raw.overrides === 'object' && !Array.isArray(raw.overrides)) {
    for (const [key, entry] of Object.entries(raw.overrides as Record<string, unknown>)) {
      if (!entry || typeof entry !== 'object') continue;
      const e = entry as Record<string, unknown>;
      const out: LineOverride = {};
      if (e.disabled === true) out.disabled = true;
      const qty = numOrNull(e.quantity);
      if (qty !== null && qty >= 0) out.quantity = qty;
      if (typeof e.productId === 'string' && e.productId) out.productId = e.productId;
      if (overrideHasContent(out)) overrides[key] = out;
    }
  }
  const laborMode = typeof raw.laborMode === 'string' && LABOR_MODE_IDS.has(raw.laborMode) ? raw.laborMode as LaborMode : null;
  const cableMode = typeof raw.cableMode === 'string' && CABLE_MODE_IDS.has(raw.cableMode) ? raw.cableMode as CableMode : null;
  const lumpSumKind = raw.lumpSumKind === 'fixed' || raw.lumpSumKind === 'percent' ? raw.lumpSumKind : null;
  return {
    seriesId: strOrNull(raw.seriesId),
    colorName: strOrNull(raw.colorName),
    laborMode,
    hourlyRate: numOrNull(raw.hourlyRate),
    lumpSumKind,
    lumpSumValue: numOrNull(raw.lumpSumValue),
    cableMode,
    wallKind: isWallKind(raw.wallKind) ? raw.wallKind : null,
    heights: parseHeights(raw.heights),
    overrides,
  };
}

/** Nastaveni firmy z radku tabulky; chybejici radek dava vychozi hodnoty. */
export function parseOrgPricing(row: unknown): OrgPricingSettings {
  if (!row || typeof row !== 'object') return { ...DEFAULT_ORG_PRICING };
  const raw = row as Record<string, unknown>;
  return {
    labor_mode: typeof raw.labor_mode === 'string' && LABOR_MODE_IDS.has(raw.labor_mode) ? raw.labor_mode as LaborMode : 'per_piece',
    hourly_rate: numOrNull(raw.hourly_rate),
    hourly_cost: numOrNull(raw.hourly_cost),
    lump_sum_kind: raw.lump_sum_kind === 'percent' ? 'percent' : 'fixed',
    lump_sum_value: numOrNull(raw.lump_sum_value),
    cable_mode: typeof raw.cable_mode === 'string' && CABLE_MODE_IDS.has(raw.cable_mode) ? raw.cable_mode as CableMode : 'estimate',
  };
}

/** Nastaveni, se kterym se pocita: volba projektu, jinak vychozi firmy. */
export interface EffectivePricing {
  seriesId: string | null;
  colorName: string | null;
  laborMode: LaborMode;
  hourlyRate: number;
  hourlyCost: number;
  lumpSumKind: LumpSumKind;
  lumpSumValue: number;
  cableMode: CableMode;
  /** Material sten, ktere nejsou v pudorysu nakreslene. */
  wallKind: WallKind;
  overrides: Record<string, LineOverride>;
}

export function resolvePricing(project: ProjectPricing, org: OrgPricingSettings): EffectivePricing {
  return {
    seriesId: project.seriesId,
    colorName: project.colorName,
    laborMode: project.laborMode ?? org.labor_mode,
    hourlyRate: project.hourlyRate ?? org.hourly_rate ?? 0,
    hourlyCost: org.hourly_cost ?? 0,
    lumpSumKind: project.lumpSumKind ?? org.lump_sum_kind,
    lumpSumValue: project.lumpSumValue ?? org.lump_sum_value ?? 0,
    cableMode: project.cableMode ?? org.cable_mode,
    wallKind: project.wallKind ?? DEFAULT_WALL_KIND,
    overrides: project.overrides,
  };
}

// ===== Vstup vypoctu ========================================================

export interface BoqElement {
  id: string;
  element_type_id: string;
  floor_id: string | null;
  room_id: string | null;
  quantity: number;
  /** Material nakreslene steny, na ktere znacka lezi; bez hodnoty plati vychozi material projektu. */
  wallKind?: WallKind | null;
}

export interface BoqGroup {
  id: string;
  frame_size: number;
  orientation: 'horizontal' | 'vertical' | null;
  design_series_id: string | null;
  color_name: string | null;
  label?: string | null;
  slots: { element_id: string | null }[];
}

export interface BoqSeriesLink {
  design_series_id: string;
  product_id: string;
  role_key: string;
  is_default: boolean;
  priority: number;
}

export interface BoqInput {
  elements: BoqElement[];
  types: DesignElementType[];
  assignments: ProductAssignment[];
  products: Product[];
  materials: Material[];
  groups: BoqGroup[];
  seriesLinks: BoqSeriesLink[];
  /** Vychozi (doporucene) produkty znacky, prvni ma prednost. */
  defaultProductIds: (typeId: string) => string[];
  rules: PricingRule[];
  pricing: EffectivePricing;
  /** Patra navrhu: nazvy mistnosti, okruhy a nakreslene trasy. */
  floors: Floor[];
}

// ===== Vystup vypoctu =======================================================

export type DeviceSource = 'exception' | 'room' | 'type' | 'series' | 'default' | 'none';

export const DEVICE_SOURCE_LABELS: Record<DeviceSource, string> = {
  exception: 'výjimka u značky',
  room: 'přiřazení místnosti',
  type: 'výběr produktu ke značce',
  series: 'designová řada',
  default: 'výchozí produkt značky',
  none: 'bez produktu',
};

export type BoqLineOrigin = 'device' | 'frame' | 'rule' | 'route' | 'labor';

export interface BoqLine {
  /** Stabilni klic radku; pod nim se uklada vypnuti a prepsane mnozstvi. */
  key: string;
  section: BoqSection;
  origin: BoqLineOrigin;
  name: string;
  code: string;
  unit: string;
  quantity: number;
  /** Mnozstvi pred prepsanim v projektu. */
  autoQuantity: number;
  unitPrice: number;
  unitCost: number;
  productId: string | null;
  materialId: string | null;
  ruleId: string | null;
  /** Typ znacky, pod kterym se radek ve vykazu ukaze; null = spolecna polozka. */
  parentTypeId: string | null;
  /** Odkud se polozka vzala, napr. "1 ks na kus · 12 ks". */
  reason: string;
  disabled: boolean;
  overridden: boolean;
  /** Lze v projektu vypnout. */
  canDisable: boolean;
  /** Lze v projektu prepsat mnozstvi. */
  canOverrideQuantity: boolean;
  /** Doplnek lze v projektu napojit na produkt z katalogu. */
  canLinkProduct: boolean;
  /** Produkt, na ktery je radek v projektu napojeny; null = polozka podle pravidla. */
  overrideProductId: string | null;
  missingPrice: boolean;
  missingCost: boolean;
}

export interface BoqElementRow {
  id: string;
  quantity: number;
  floorId: string | null;
  floorName: string | null;
  roomId: string | null;
  roomName: string | null;
  productId: string | null;
  source: DeviceSource;
  groupId: string | null;
}

export interface BoqTypeRow {
  typeId: string;
  slug: string;
  name: string;
  code: string;
  discipline: PaletteDiscipline;
  count: number;
  /** Produkt platny pro cely typ (bez vyjimek) a odkud se vzal. */
  typeProductId: string | null;
  typeSource: DeviceSource;
  /** Kolik kusu typu nema zadny produkt. */
  unassignedCount: number;
  elements: BoqElementRow[];
  /** Pristroje a doplnky patrici k tomuto typu. */
  lines: BoqLine[];
}

export type BoqWarningKind =
  | 'no_product' | 'missing_product' | 'series_no_device' | 'no_price' | 'no_cost'
  | 'group_no_series' | 'series_no_frame' | 'routes_empty' | 'routes_no_scale'
  | 'no_hourly_rate' | 'rule_no_time' | 'no_lump_sum' | 'box_no_variant';

export interface BoqWarning {
  kind: BoqWarningKind;
  severity: 'error' | 'warning' | 'info';
  message: string;
  typeId?: string;
  lineKey?: string;
  ruleId?: string;
}

export interface BoqTotals {
  selling: number;
  cost: number;
  /** Prodejni cena materialu (vse krome prace). */
  materialSelling: number;
  materialCost: number;
  bySection: Record<BoqSection, { selling: number; cost: number; count: number }>;
}

export interface Boq {
  rows: BoqTypeRow[];
  /** Polozky, ktere nepatri k jednomu typu znacky. */
  projectLines: BoqLine[];
  /** Vsechny radky vcetne vypnutych. */
  lines: BoqLine[];
  totals: BoqTotals;
  warnings: BoqWarning[];
  stats: { totalPieces: number; unassignedPieces: number; typesWithoutProduct: number };
}

// ===== Pomocne funkce =======================================================

const PIECE_UNITS = new Set(['ks', 'kpl', 'bal', 'sada', 'pár']);

/** Zaokrouhleni mnozstvi podle jednotky: kusy nahoru na cele, metry na desetiny. */
export function roundQuantity(value: number, unit: string): number {
  if (!Number.isFinite(value) || value <= 0) return 0;
  const u = unit.trim().toLowerCase();
  if (PIECE_UNITS.has(u)) return Math.ceil(value - 1e-9);
  if (u === 'm') return Math.round(value * 10) / 10;
  return Math.round(value * 100) / 100;
}

export function formatQuantity(value: number): string {
  return value.toLocaleString('cs-CZ', { maximumFractionDigits: 2 });
}

const money = (value: number): number => Math.round(value * 100) / 100;

/** Klic role krytu v mapovani designove rady (pristroj ma roli = slug znacky). */
export function coverRoleKey(slug: string): string {
  return `${slug}__cover`;
}

export function frameRoleKey(frameSize: number, orientation: 'horizontal' | 'vertical' | null): string {
  if (frameSize <= 1) return 'frame_1';
  return `frame_${frameSize}_${orientation ?? 'horizontal'}`;
}

function frameLabel(frameSize: number, orientation: 'horizontal' | 'vertical' | null): string {
  if (frameSize <= 1) return 'Rámeček 1R';
  return `Rámeček ${frameSize}R ${orientation === 'vertical' ? 'svislý' : 'vodorovný'}`;
}

function withColor(name: string, color: string | null): string {
  return color ? `${name} – ${color}` : name;
}

/** Slovni popis, kdy se pravidlo pouzije. */
export function describeTrigger(rule: Pick<PricingRule, 'trigger_kind' | 'trigger_refs'>, lookup: {
  typeName?: (slug: string) => string | undefined;
  productName?: (id: string) => string | undefined;
} = {}): string {
  const refs = rule.trigger_refs ?? [];
  switch (rule.trigger_kind) {
    case 'discipline': {
      if (refs.length === 0) return 'Každá značka';
      const names = refs.map((id) => PALETTE_DISCIPLINES.find((d) => d.id === id)?.name ?? id);
      return `Obor: ${names.join(', ')}`;
    }
    case 'element_type': {
      if (refs.length === 0) return 'Každá značka';
      return `Značka: ${refs.map((slug) => lookup.typeName?.(slug) ?? slug).join(', ')}`;
    }
    case 'product':
      return refs.length === 0 ? 'Produkt: nevybrán' : `Produkt: ${refs.map((id) => lookup.productName?.(id) ?? 'neznámý').join(', ')}`;
    case 'frame_group':
      return 'Každý vícerámeček';
    case 'circuit':
      return 'Každý okruh';
    case 'project':
      return 'Celý projekt';
    default:
      return '';
  }
}

/** Slovni popis mnozstvi pravidla, napr. "8 m na kus". */
export function describeQuantity(rule: Pick<PricingRule, 'quantity_mode' | 'quantity' | 'per_n' | 'unit'>): string {
  const q = formatQuantity(rule.quantity);
  switch (rule.quantity_mode) {
    case 'per_piece': return `${q} ${rule.unit} na kus`;
    case 'per_n_pieces': return `${q} ${rule.unit} na každých ${formatQuantity(rule.per_n ?? 1)} ks`;
    case 'per_meter': return `${q} ${rule.unit} na metr kabelu`;
    case 'percent_of_material': return `${q} % z ceny materiálu`;
    case 'fixed': return `${q} ${rule.unit} pevně`;
    default: return '';
  }
}

interface ItemPricing {
  name: string;
  code: string;
  unit: string;
  unitPrice: number;
  unitCost: number;
  productId: string | null;
  materialId: string | null;
  missingPrice: boolean;
  missingCost: boolean;
}

// ===== Vypocet ==============================================================

export function computeBoq(input: BoqInput): Boq {
  const { elements, types, assignments, products, materials, groups, seriesLinks, rules, pricing, floors } = input;

  const typeById = new Map(types.map((t) => [t.id, t]));
  const productById = new Map(products.map((p) => [p.id, p]));
  const materialById = new Map(materials.map((m) => [m.id, m]));
  const materialByName = new Map(materials.map((m) => [m.name, m]));
  const productKindMap = new Map(products.map((p) => [p.id, p.kind]));
  const warnings: BoqWarning[] = [];
  const warned = new Set<string>();
  const warn = (w: BoqWarning, dedupeKey?: string) => {
    const key = dedupeKey ?? `${w.kind}|${w.message}`;
    if (warned.has(key)) return;
    warned.add(key);
    warnings.push(w);
  };

  const roomNames = new Map<string, string>();
  const floorNames = new Map<string, string>();
  for (const floor of floors) {
    floorNames.set(floor.id, floor.name);
    for (const room of floor.rooms ?? []) roomNames.set(room.id, room.name);
  }

  // --- Mapovani designovych rad ---------------------------------------------
  const linksBySeries = new Map<string, BoqSeriesLink[]>();
  for (const link of seriesLinks) {
    const list = linksBySeries.get(link.design_series_id);
    if (list) list.push(link); else linksBySeries.set(link.design_series_id, [link]);
  }
  const linkedProduct = (seriesId: string | null, role: string): Product | null => {
    if (!seriesId) return null;
    const candidates = (linksBySeries.get(seriesId) ?? [])
      .filter((l) => l.role_key === role && productById.has(l.product_id))
      .sort((a, b) => (Number(b.is_default) - Number(a.is_default)) || (b.priority - a.priority));
    return candidates.length > 0 ? productById.get(candidates[0].product_id) ?? null : null;
  };

  // --- Produkt pro znacku ---------------------------------------------------
  interface Resolved { product: Product | null; source: DeviceSource; seriesId: string | null }

  const fromAssigned = (productId: string, type: DesignElementType, source: DeviceSource): Resolved | null => {
    const product = productById.get(productId);
    if (!product) {
      warn({
        kind: 'missing_product', severity: 'warning', typeId: type.id,
        message: `Produkt přiřazený ke značce „${type.name}“ už v katalogu není.`,
      }, `missing_product|${type.id}|${productId}`);
      return null;
    }
    if (product.kind === 'design_series') {
      const device = linkedProduct(product.id, type.slug);
      if (!device) {
        warn({
          kind: 'series_no_device', severity: 'warning', typeId: type.id,
          message: `Řada „${product.name}“ nemá přístroj pro značku „${type.name}“.`,
        }, `series_no_device|${type.id}|${product.id}`);
        return { product: null, source: 'none', seriesId: product.id };
      }
      return { product: device, source, seriesId: product.id };
    }
    return { product, source, seriesId: null };
  };

  const fallbackFor = (type: DesignElementType): Resolved => {
    const seriesDevice = linkedProduct(pricing.seriesId, type.slug);
    if (seriesDevice) return { product: seriesDevice, source: 'series', seriesId: pricing.seriesId };
    for (const id of input.defaultProductIds(type.id)) {
      const product = productById.get(id);
      if (product && product.kind !== 'design_series') return { product, source: 'default', seriesId: null };
    }
    return { product: null, source: 'none', seriesId: null };
  };

  const resolveElement = (el: BoqElement, type: DesignElementType): Resolved => {
    const resolved = resolveAssignmentForElement({
      elementId: el.id,
      elementTypeId: el.element_type_id,
      roomId: el.room_id,
      assignments,
      productKindMap,
    });
    if (resolved.effectiveProductId) {
      const source: DeviceSource = resolved.sourceLevel === 'element' ? 'exception'
        : resolved.sourceLevel === 'room' ? 'room' : 'type';
      const assigned = fromAssigned(resolved.effectiveProductId, type, source);
      if (assigned) return assigned;
    }
    return fallbackFor(type);
  };

  const resolveTypeLevel = (type: DesignElementType): Resolved => {
    const typeAssignment = assignments.find((a) => a.scope === 'project' && a.element_type_id === type.id && a.product_id)
      ?? assignments.find((a) => a.scope === 'project' && a.element_type_id === null && a.product_id);
    if (typeAssignment?.product_id) {
      const assigned = fromAssigned(typeAssignment.product_id, type, 'type');
      if (assigned) return assigned;
    }
    return fallbackFor(type);
  };

  // --- Skupiny (viceramecky) ------------------------------------------------
  const elementIds = new Set(elements.map((e) => e.id));
  const groupOfElement = new Map<string, BoqGroup>();
  const liveGroups: BoqGroup[] = [];
  for (const group of groups) {
    const members = group.slots.map((s) => s.element_id).filter((id): id is string => !!id && elementIds.has(id));
    if (members.length === 0) continue;
    liveGroups.push(group);
    for (const id of members) groupOfElement.set(id, group);
  }

  // --- Radky po typech ------------------------------------------------------
  const disciplineOrder = new Map(PALETTE_DISCIPLINES.map((d, i) => [d.id, i]));
  const rowByType = new Map<string, BoqTypeRow>();
  const seriesOfElement = new Map<string, string>();
  const piecesByProduct = new Map<string, number>();
  const deviceCounts = new Map<string, { type: DesignElementType; product: Product; source: DeviceSource; count: number }>();
  let totalPieces = 0;
  let unassignedPieces = 0;

  for (const el of elements) {
    const type = typeById.get(el.element_type_id);
    if (!type) continue;
    const qty = el.quantity > 0 ? el.quantity : 1;
    totalPieces += qty;

    let row = rowByType.get(type.id);
    if (!row) {
      const typeLevel = resolveTypeLevel(type);
      row = {
        typeId: type.id,
        slug: type.slug,
        name: type.name,
        code: legendCodeOf(type),
        discipline: disciplineOf(type),
        count: 0,
        typeProductId: typeLevel.product?.id ?? null,
        typeSource: typeLevel.source,
        unassignedCount: 0,
        elements: [],
        lines: [],
      };
      rowByType.set(type.id, row);
    }

    const resolved = resolveElement(el, type);
    row.count += qty;
    row.elements.push({
      id: el.id,
      quantity: qty,
      floorId: el.floor_id,
      floorName: el.floor_id ? floorNames.get(el.floor_id) ?? null : null,
      roomId: el.room_id,
      roomName: el.room_id ? roomNames.get(el.room_id) ?? null : null,
      productId: resolved.product?.id ?? null,
      source: resolved.source,
      groupId: groupOfElement.get(el.id)?.id ?? null,
    });

    if (!resolved.product) {
      row.unassignedCount += qty;
      unassignedPieces += qty;
      continue;
    }
    if (resolved.seriesId) seriesOfElement.set(el.id, resolved.seriesId);
    piecesByProduct.set(resolved.product.id, (piecesByProduct.get(resolved.product.id) ?? 0) + qty);
    const key = `${type.id}@${resolved.product.id}`;
    const entry = deviceCounts.get(key);
    if (entry) {
      entry.count += qty;
      // Zdroj radku: kdyz se kusy lisi, plati ten "nejobecnejsi" (vyber k typu).
      if (entry.source !== resolved.source && (resolved.source === 'type' || resolved.source === 'series' || resolved.source === 'default')) {
        entry.source = resolved.source;
      }
    } else {
      deviceCounts.set(key, { type, product: resolved.product, source: resolved.source, count: qty });
    }
  }

  const rows = [...rowByType.values()].sort((a, b) => {
    const da = disciplineOrder.get(a.discipline) ?? 99;
    const db = disciplineOrder.get(b.discipline) ?? 99;
    if (da !== db) return da - db;
    const ta = typeById.get(a.typeId)?.sort_order ?? 0;
    const tb = typeById.get(b.typeId)?.sort_order ?? 0;
    if (ta !== tb) return ta - tb;
    return a.name.localeCompare(b.name, 'cs');
  });

  for (const row of rows) {
    if (row.unassignedCount > 0) {
      warn({
        kind: 'no_product', severity: 'warning', typeId: row.typeId,
        message: `Značka „${row.name}“ nemá produkt (${formatQuantity(row.unassignedCount)} ks).`,
      }, `no_product|${row.typeId}`);
    }
  }

  // --- Sestaveni radku ------------------------------------------------------
  const lines: BoqLine[] = [];
  const projectLines: BoqLine[] = [];

  const pushLine = (input: Omit<BoqLine, 'canLinkProduct' | 'overrideProductId'> & { canLinkProduct?: boolean }) => {
    const line: BoqLine = { ...input, canLinkProduct: input.canLinkProduct ?? false, overrideProductId: null };
    const override = pricing.overrides[line.key];
    if (override) {
      // Napojeni na produkt jen pro tento projekt: nazev a ceny se vezmou z katalogu.
      const linked = override.productId && line.canLinkProduct ? productById.get(override.productId) : undefined;
      if (linked && linked.kind !== 'design_series') {
        const price = Number(linked.price) || 0;
        const cost = Number(linked.purchase_price) || 0;
        line.name = linked.name;
        line.code = linked.code ?? '';
        line.unitPrice = price;
        line.unitCost = cost;
        line.productId = linked.id;
        line.materialId = null;
        line.missingPrice = price <= 0;
        line.missingCost = cost <= 0;
        line.overrideProductId = linked.id;
      }
      if (override.disabled && line.canDisable) line.disabled = true;
      if (override.quantity !== undefined && line.canOverrideQuantity && override.quantity !== line.autoQuantity) {
        line.quantity = override.quantity;
        line.overridden = true;
      }
    }
    lines.push(line);
    const row = line.parentTypeId ? rowByType.get(line.parentTypeId) : undefined;
    if (row) row.lines.push(line); else projectLines.push(line);

    if (line.disabled || line.quantity <= 0) return;
    if (line.missingPrice) {
      warn({
        kind: 'no_price', severity: 'warning', lineKey: line.key, ruleId: line.ruleId ?? undefined,
        message: `Položka „${line.name}“ nemá cenu.`,
      }, `no_price|${line.ruleId ?? line.productId ?? line.materialId ?? line.name}`);
    } else if (line.missingCost) {
      warn({
        kind: 'no_cost', severity: 'info', lineKey: line.key, ruleId: line.ruleId ?? undefined,
        message: `Položka „${line.name}“ nemá nákupní cenu, marže vyjde vyšší.`,
      }, `no_cost|${line.ruleId ?? line.productId ?? line.materialId ?? line.name}`);
    }
  };

  const productPricing = (product: Product, nameSuffix: string | null = null): ItemPricing => {
    const price = Number(product.price) || 0;
    const cost = Number(product.purchase_price) || 0;
    return {
      name: withColor(product.name, nameSuffix),
      code: product.code ?? '',
      unit: 'ks',
      unitPrice: price,
      unitCost: cost,
      productId: product.id,
      materialId: null,
      missingPrice: price <= 0,
      missingCost: cost <= 0,
    };
  };

  const materialPricing = (material: Material): ItemPricing => {
    const price = Number(material.price_per_unit) || 0;
    const cost = Number(material.purchase_price) || 0;
    return {
      name: material.name,
      code: '',
      unit: material.unit || 'm',
      unitPrice: price,
      unitCost: cost,
      productId: null,
      materialId: material.id,
      missingPrice: price <= 0,
      missingCost: cost <= 0,
    };
  };

  // Pristroje
  for (const [key, entry] of deviceCounts) {
    const item = productPricing(entry.product);
    pushLine({
      key: `device@${key}`,
      section: 'devices',
      origin: 'device',
      ...item,
      quantity: entry.count,
      autoQuantity: entry.count,
      ruleId: null,
      parentTypeId: entry.type.id,
      reason: DEVICE_SOURCE_LABELS[entry.source],
      disabled: false,
      overridden: false,
      canDisable: false,
      canOverrideQuantity: false,
    });
  }

  // Ramecky: skupiny a samostatne pristroje z rady
  interface FrameCount { seriesId: string; size: number; orientation: 'horizontal' | 'vertical' | null; color: string | null; groups: number; singles: number }
  const frameCounts = new Map<string, FrameCount>();
  const addFrame = (seriesId: string, size: number, orientation: 'horizontal' | 'vertical' | null, color: string | null, kind: 'group' | 'single', count: number) => {
    const role = frameRoleKey(size, orientation);
    const key = `${seriesId}@${role}@${color ?? ''}`;
    let entry = frameCounts.get(key);
    if (!entry) {
      entry = { seriesId, size, orientation: size <= 1 ? null : (orientation ?? 'horizontal'), color, groups: 0, singles: 0 };
      frameCounts.set(key, entry);
    }
    if (kind === 'group') entry.groups += count; else entry.singles += count;
  };

  for (const group of liveGroups) {
    const memberSeries = group.slots
      .map((s) => (s.element_id ? seriesOfElement.get(s.element_id) : undefined))
      .find((id): id is string => !!id);
    const seriesId = group.design_series_id ?? memberSeries ?? pricing.seriesId;
    if (!seriesId || !productById.has(seriesId)) {
      warn({
        kind: 'group_no_series', severity: 'warning',
        message: `Vícerámeček${group.label ? ` „${group.label}“` : ''} nemá designovou řadu, rámeček se nezapočítá.`,
      }, `group_no_series|${group.id}`);
      continue;
    }
    addFrame(seriesId, Math.max(1, group.frame_size || 1), group.orientation, group.color_name ?? pricing.colorName, 'group', 1);
  }
  for (const el of elements) {
    if (groupOfElement.has(el.id)) continue;
    const seriesId = seriesOfElement.get(el.id);
    if (!seriesId) continue;
    addFrame(seriesId, 1, null, pricing.colorName, 'single', el.quantity > 0 ? el.quantity : 1);
  }

  const sortedFrames = [...frameCounts.entries()].sort(([, a], [, b]) => a.size - b.size || (a.color ?? '').localeCompare(b.color ?? '', 'cs'));
  for (const [key, entry] of sortedFrames) {
    const series = productById.get(entry.seriesId);
    if (!series) continue;
    const role = frameRoleKey(entry.size, entry.orientation);
    const frameProduct = linkedProduct(entry.seriesId, role);
    const count = entry.groups + entry.singles;
    const label = frameLabel(entry.size, entry.orientation);
    let item: ItemPricing;
    if (frameProduct) {
      item = productPricing(frameProduct, entry.color);
    } else {
      const framePrices = (series.frame_prices as Record<string, number> | null) ?? {};
      const price = Number(framePrices[String(entry.size)]) || 0;
      item = {
        name: withColor(`${label} – ${series.brand ? `${series.brand} ` : ''}${series.name}`, entry.color),
        code: series.code ?? '',
        unit: 'ks',
        unitPrice: price,
        unitCost: 0,
        productId: null,
        materialId: null,
        missingPrice: price <= 0,
        missingCost: true,
      };
      warn({
        kind: 'series_no_frame', severity: 'warning', lineKey: `frame@${key}`,
        message: `Řada „${series.name}“ nemá přiřazený produkt pro ${label.toLowerCase()}.`,
      }, `series_no_frame|${entry.seriesId}|${role}`);
    }
    const parts: string[] = [];
    if (entry.singles > 0) parts.push(`${formatQuantity(entry.singles)}× samostatný přístroj`);
    if (entry.groups > 0) parts.push(`${formatQuantity(entry.groups)}× vícerámeček`);
    pushLine({
      key: `frame@${key}`,
      section: 'frames',
      origin: 'frame',
      ...item,
      quantity: count,
      autoQuantity: count,
      ruleId: null,
      parentTypeId: null,
      reason: `designová řada: ${parts.join(', ')}`,
      disabled: false,
      overridden: false,
      canDisable: true,
      canOverrideQuantity: true,
    });
  }

  // Kryty: role "<slug>__cover" v mapovani rady
  const coverCounts = new Map<string, { type: DesignElementType; product: Product; count: number }>();
  for (const el of elements) {
    const seriesId = seriesOfElement.get(el.id);
    const type = typeById.get(el.element_type_id);
    if (!seriesId || !type) continue;
    const cover = linkedProduct(seriesId, coverRoleKey(type.slug));
    if (!cover) continue;
    const key = `${type.id}@${cover.id}`;
    const entry = coverCounts.get(key);
    const qty = el.quantity > 0 ? el.quantity : 1;
    if (entry) entry.count += qty; else coverCounts.set(key, { type, product: cover, count: qty });
  }
  for (const [key, entry] of coverCounts) {
    pushLine({
      key: `cover@${key}`,
      section: 'frames',
      origin: 'frame',
      ...productPricing(entry.product, pricing.colorName),
      quantity: entry.count,
      autoQuantity: entry.count,
      ruleId: null,
      parentTypeId: entry.type.id,
      reason: 'designová řada: kryt k přístroji',
      disabled: false,
      overridden: false,
      canDisable: true,
      canOverrideQuantity: true,
    });
  }

  // --- Pravidla doplnku -----------------------------------------------------
  const activeRules = rules.filter((r) => r.is_active).sort((a, b) => a.sort_order - b.sort_order || a.name.localeCompare(b.name, 'cs'));

  const rulePricing = (rule: PricingRule): ItemPricing => {
    const product = rule.product_id ? productById.get(rule.product_id) : undefined;
    if (product) return { ...productPricing(product), unit: rule.unit || 'ks' };
    const material = rule.material_id ? materialById.get(rule.material_id) : undefined;
    if (material) return materialPricing(material);
    const price = Number(rule.unit_price) || 0;
    const cost = Number(rule.unit_cost) || 0;
    return {
      name: rule.name,
      code: '',
      unit: rule.unit || 'ks',
      unitPrice: price,
      unitCost: cost,
      productId: null,
      materialId: null,
      missingPrice: price <= 0,
      // U prace a sluzeb naklad nebyva znamy; neoznacuje se jako chyba.
      missingCost: rule.section !== 'labor' && cost <= 0,
    };
  };

  const pushRuleLine = (rule: PricingRule, scope: string, baseQuantity: number, reason: string, parentTypeId: string | null) => {
    if (baseQuantity <= 0) return;
    let item = rulePricing(rule);
    let auto = roundQuantity(baseQuantity, item.unit);
    let key = `${rule.id}@${scope}`;
    let fullReason = reason;
    const isLabor = rule.section === 'labor';

    if (isLabor && pricing.laborMode === 'hourly') {
      const hours = Number(rule.time_hours) || 0;
      if (hours > 0) {
        auto = roundQuantity(baseQuantity * hours, 'h');
        key = `${key}@h`;
        fullReason = `${reason} × ${formatQuantity(hours)} h`;
        item = {
          ...item,
          unit: 'h',
          unitPrice: pricing.hourlyRate,
          unitCost: pricing.hourlyCost,
          missingPrice: pricing.hourlyRate <= 0,
          missingCost: false,
        };
        if (pricing.hourlyRate <= 0) {
          warn({ kind: 'no_hourly_rate', severity: 'warning', message: 'Není zadaná hodinová sazba práce.' }, 'no_hourly_rate');
        }
      } else if (rule.trigger_kind !== 'project') {
        warn({
          kind: 'rule_no_time', severity: 'info', ruleId: rule.id,
          message: `Pravidlo „${rule.name}“ nemá čas na kus, počítá se cenou za kus.`,
        }, `rule_no_time|${rule.id}`);
      }
    }
    if (auto <= 0) return;

    pushLine({
      key,
      section: rule.section,
      origin: isLabor ? 'labor' : 'rule',
      ...item,
      quantity: auto,
      autoQuantity: auto,
      ruleId: rule.id,
      parentTypeId,
      reason: fullReason,
      disabled: false,
      overridden: false,
      canDisable: true,
      canOverrideQuantity: true,
      canLinkProduct: !isLabor,
    });
  };

  /**
   * Krabice podle steny: druh urcuje material steny, na ktere znacka lezi,
   * nasobnost viceramecek. Pro kazdy druh ma pravidlo vlastni produkt; kdyz
   * vicenasobna krabice toho druhu neni, pocita se krabice na kazdy pristroj.
   */
  const pushBoxLines = (rule: PricingRule, quantity: number, unitLabel: string) => {
    const typeIds = new Set(matchingRows(rule).map((r) => r.typeId));
    if (typeIds.size === 0) return;
    const variants = new Map<string, Product>();
    for (const variant of rule.condition?.variants ?? []) {
      const product = productById.get(variant.product_id);
      if (product) variants.set(`${variant.wall}@${variant.gang}`, product);
    }
    const kindOf = (el: BoqElement): WallKind => el.wallKind ?? pricing.wallKind;
    const elementById = new Map(elements.map((e) => [e.id, e]));

    const multi = new Map<string, { kind: WallKind; gang: number; count: number }>();
    const inMulti = new Set<string>();
    for (const group of liveGroups) {
      const members = group.slots
        .map((s) => (s.element_id ? elementById.get(s.element_id) : undefined))
        .filter((el): el is BoqElement => !!el && typeIds.has(el.element_type_id));
      if (members.length === 0) continue;
      const gang = Math.max(1, group.frame_size || 1);
      const kind = kindOf(members[0]);
      if (gang < 2 || gang > MAX_GANG || !variants.has(`${kind}@${gang}`)) continue;
      const key = `${kind}@${gang}`;
      const entry = multi.get(key);
      if (entry) entry.count += 1; else multi.set(key, { kind, gang, count: 1 });
      for (const el of members) inMulti.add(el.id);
    }

    const singles = new Map<string, { typeId: string; kind: WallKind; count: number }>();
    for (const el of elements) {
      if (!typeIds.has(el.element_type_id) || inMulti.has(el.id)) continue;
      const kind = kindOf(el);
      const key = `${el.element_type_id}@${kind}`;
      const qty = el.quantity > 0 ? el.quantity : 1;
      const entry = singles.get(key);
      if (entry) entry.count += qty; else singles.set(key, { typeId: el.element_type_id, kind, count: qty });
    }

    const boxItem = (kind: WallKind, gang: number): ItemPricing => {
      const product = variants.get(`${kind}@${gang}`);
      if (product) return { ...productPricing(product), unit: rule.unit || 'ks' };
      const item = rulePricing(rule);
      if (kind === DEFAULT_WALL_KIND) return item;
      warn({
        kind: 'box_no_variant', severity: 'warning', ruleId: rule.id,
        message: `Pravidlo „${rule.name}“ nemá produkt pro krabici ${boxKindName(kind)}; počítá se cenou výchozí položky.`,
      }, `box_no_variant|${rule.id}|${kind}`);
      return { ...item, name: `${rule.name} – ${boxKindName(kind)}`, code: '', productId: null, materialId: null };
    };

    const pushBox = (key: string, item: ItemPricing, base: number, reason: string, parentTypeId: string | null) => {
      const auto = roundQuantity(base, item.unit);
      if (auto <= 0) return;
      pushLine({
        key,
        section: rule.section,
        origin: 'rule',
        ...item,
        quantity: auto,
        autoQuantity: auto,
        ruleId: rule.id,
        parentTypeId,
        reason,
        disabled: false,
        overridden: false,
        canDisable: true,
        canOverrideQuantity: true,
        canLinkProduct: true,
      });
    };

    for (const row of rows) {
      for (const entry of singles.values()) {
        if (entry.typeId !== row.typeId) continue;
        // Zdena stena drzi puvodni klic radku, aby zustala ulozena prepsani.
        const key = entry.kind === DEFAULT_WALL_KIND ? `${rule.id}@${row.typeId}` : `${rule.id}@${row.typeId}@${entry.kind}`;
        pushBox(key, boxItem(entry.kind, 1), entry.count * quantity,
          `${formatQuantity(quantity)} ${unitLabel} na kus · ${formatQuantity(entry.count)} ks · ${wallKindName(entry.kind).toLowerCase()}`, row.typeId);
      }
    }
    for (const entry of [...multi.values()].sort((a, b) => a.kind.localeCompare(b.kind) || a.gang - b.gang)) {
      pushBox(`${rule.id}@gang${entry.gang}@${entry.kind}`, boxItem(entry.kind, entry.gang), entry.count * quantity,
        `krabice ${boxLabel(entry.kind, entry.gang)} · ${formatQuantity(entry.count)}× vícerámeček`, null);
    }
  };

  const matchingRows = (rule: PricingRule): BoqTypeRow[] => {
    const refs = new Set(rule.trigger_refs ?? []);
    if (rule.trigger_kind === 'element_type') return rows.filter((r) => refs.size === 0 || refs.has(r.slug));
    if (rule.trigger_kind === 'discipline') return rows.filter((r) => refs.size === 0 || refs.has(r.discipline));
    return [];
  };

  const circuitCount = (rule: PricingRule): number => {
    const refs = new Set(rule.trigger_refs ?? []);
    let count = 0;
    for (const floor of floors) {
      for (const circuit of floor.circuits ?? []) {
        if (refs.size === 0 || refs.has(circuit.type)) count++;
      }
    }
    return count;
  };

  const deferredPerMeter: PricingRule[] = [];
  const deferredPercent: PricingRule[] = [];

  for (const rule of activeRules) {
    if (rule.quantity_mode === 'per_meter') { deferredPerMeter.push(rule); continue; }
    if (rule.quantity_mode === 'percent_of_material') { deferredPercent.push(rule); continue; }
    // Trasy nahrazuji odhad kabelu; paušál nahrazuje montaz po kusech.
    if (rule.section === 'cables' && pricing.cableMode === 'routes') continue;
    if (rule.section === 'labor' && pricing.laborMode === 'lump_sum' && rule.trigger_kind !== 'project') continue;

    const quantity = Number(rule.quantity) || 0;
    if (quantity <= 0) continue;
    const perType = rule.trigger_kind === 'element_type' || rule.trigger_kind === 'discipline';
    const unitLabel = rule.product_id || !rule.material_id ? (rule.unit || 'ks') : (materialById.get(rule.material_id)?.unit ?? rule.unit ?? 'm');

    let base = 0;
    if (perType) base = matchingRows(rule).reduce((sum, row) => sum + row.count, 0);
    else if (rule.trigger_kind === 'product') base = (rule.trigger_refs ?? []).reduce((sum, id) => sum + (piecesByProduct.get(id) ?? 0), 0);
    else if (rule.trigger_kind === 'frame_group') base = liveGroups.length;
    else if (rule.trigger_kind === 'circuit') base = circuitCount(rule);
    else base = totalPieces > 0 ? 1 : 0;
    if (base <= 0) continue;

    if (rule.quantity_mode === 'per_piece') {
      if (perType && ruleByWall(rule)) {
        pushBoxLines(rule, quantity, unitLabel);
      } else if (perType) {
        for (const row of matchingRows(rule)) {
          pushRuleLine(rule, row.typeId, row.count * quantity,
            `${formatQuantity(quantity)} ${unitLabel} na kus · ${formatQuantity(row.count)} ks`, row.typeId);
        }
      } else {
        const what = rule.trigger_kind === 'frame_group' ? 'vícerámeček'
          : rule.trigger_kind === 'circuit' ? 'okruh'
          : rule.trigger_kind === 'product' ? 'kus produktu' : 'projekt';
        pushRuleLine(rule, 'project', base * quantity,
          `${formatQuantity(quantity)} ${unitLabel} na ${what} · ${formatQuantity(base)}×`, null);
      }
    } else if (rule.quantity_mode === 'per_n_pieces') {
      const n = Number(rule.per_n) > 0 ? Number(rule.per_n) : 1;
      pushRuleLine(rule, 'project', Math.ceil(base / n - 1e-9) * quantity,
        `${formatQuantity(quantity)} ${unitLabel} na každých ${formatQuantity(n)} ks · ${formatQuantity(base)} ks`, null);
    } else {
      pushRuleLine(rule, 'project', quantity, 'pevně za projekt', null);
    }
  }

  // Trasy nakreslene v pudorysu. Kabely (elektro) se z nich berou jen pri
  // pocitani podle tras; potrubi a ostatni rozvody vzdy, odhad na vyvod pro ne neni.
  {
    const routesMode = pricing.cableMode === 'routes';
    const meters = new Map<string, { meters: number; electric: boolean }>();
    const floorsWithoutScale = new Set<string>();
    let drawnElectric = 0;
    for (const floor of floors) {
      for (const cable of floor.cables ?? []) {
        if (!cable.materialName || cable.points.length < 2) continue;
        const circuit = (floor.circuits ?? []).find((c) => c.id === cable.circuitId);
        const electric = (circuit?.type ?? 'electric') === 'electric';
        if (electric) {
          if (!routesMode) continue;
          drawnElectric++;
        }
        if (!floor.scale) { floorsWithoutScale.add(floor.name); continue; }
        const entry = meters.get(cable.materialName) ?? { meters: 0, electric };
        entry.meters += polylineLengthM(cable.points, floor.scale);
        meters.set(cable.materialName, entry);
      }
    }
    if (routesMode && drawnElectric === 0 && totalPieces > 0) {
      warn({
        kind: 'routes_empty', severity: 'warning',
        message: 'V půdorysu nejsou nakreslené žádné trasy, kabely ve výkazu chybí. Nakreslete trasy, nebo přepněte na odhad.',
      });
    }
    for (const name of floorsWithoutScale) {
      warn({
        kind: 'routes_no_scale', severity: 'warning',
        message: `Patro „${name}“ nemá měřítko, jeho trasy nejdou přepočítat na metry.`,
      });
    }
    for (const [name, entry] of [...meters.entries()].sort(([a], [b]) => a.localeCompare(b, 'cs'))) {
      const material = materialByName.get(name);
      const auto = roundQuantity(entry.meters, 'm');
      if (auto <= 0) continue;
      const item: ItemPricing = material ? { ...materialPricing(material), unit: 'm' } : {
        name, code: '', unit: 'm', unitPrice: 0, unitCost: 0, productId: null, materialId: null, missingPrice: true, missingCost: true,
      };
      pushLine({
        key: `route@${name}`,
        section: entry.electric ? 'cables' : 'mounting',
        origin: 'route',
        ...item,
        quantity: auto,
        autoQuantity: auto,
        ruleId: null,
        parentTypeId: null,
        reason: 'z nakreslených tras',
        disabled: false,
        overridden: false,
        canDisable: true,
        canOverrideQuantity: true,
        canLinkProduct: true,
      });
    }
  }

  const live = (line: BoqLine) => !line.disabled && line.quantity > 0;

  // Na metr kabelu
  if (deferredPerMeter.length > 0) {
    const cableMeters = lines
      .filter((l) => live(l) && l.section === 'cables' && l.unit.trim().toLowerCase() === 'm')
      .reduce((sum, l) => sum + l.quantity, 0);
    for (const rule of deferredPerMeter) {
      if (rule.section === 'labor' && pricing.laborMode === 'lump_sum' && rule.trigger_kind !== 'project') continue;
      const quantity = Number(rule.quantity) || 0;
      if (quantity <= 0 || cableMeters <= 0) continue;
      pushRuleLine(rule, 'project', cableMeters * quantity,
        `${formatQuantity(quantity)} ${rule.unit || 'ks'} na metr kabelu · ${formatQuantity(cableMeters)} m`, null);
    }
  }

  const sumMaterial = () => {
    let selling = 0;
    let cost = 0;
    for (const line of lines) {
      if (!live(line) || line.section === 'labor') continue;
      selling += line.quantity * line.unitPrice;
      cost += line.quantity * line.unitCost;
    }
    return { selling, cost };
  };

  // Procento z ceny materialu (zaklad nezahrnuje jina procentni pravidla)
  if (deferredPercent.length > 0 && totalPieces > 0) {
    const base = sumMaterial();
    for (const rule of deferredPercent) {
      const percent = Number(rule.quantity) || 0;
      if (percent <= 0 || base.selling <= 0) continue;
      const price = money(base.selling * percent / 100);
      const cost = money(base.cost * percent / 100);
      pushLine({
        key: `${rule.id}@project`,
        section: rule.section,
        origin: rule.section === 'labor' ? 'labor' : 'rule',
        name: rule.name,
        code: '',
        unit: 'kpl',
        unitPrice: price,
        unitCost: rule.section === 'labor' ? 0 : cost,
        productId: null,
        materialId: null,
        missingPrice: price <= 0,
        missingCost: false,
        quantity: 1,
        autoQuantity: 1,
        ruleId: rule.id,
        parentTypeId: null,
        reason: `${formatQuantity(percent)} % z ceny materiálu`,
        disabled: false,
        overridden: false,
        canDisable: true,
        canOverrideQuantity: false,
      });
    }
  }

  // Paušál za montaz
  if (pricing.laborMode === 'lump_sum' && totalPieces > 0) {
    const value = pricing.lumpSumValue;
    const price = pricing.lumpSumKind === 'percent' ? money(sumMaterial().selling * value / 100) : money(value);
    if (value <= 0) {
      warn({ kind: 'no_lump_sum', severity: 'warning', message: 'Není zadaná výše paušálu za montáž.' }, 'no_lump_sum');
    }
    pushLine({
      key: 'labor@lump',
      section: 'labor',
      origin: 'labor',
      name: 'Montážní práce (paušál)',
      code: '',
      unit: 'kpl',
      unitPrice: price,
      unitCost: 0,
      productId: null,
      materialId: null,
      missingPrice: price <= 0,
      missingCost: false,
      quantity: 1,
      autoQuantity: 1,
      ruleId: null,
      parentTypeId: null,
      reason: pricing.lumpSumKind === 'percent' ? `${formatQuantity(value)} % z ceny materiálu` : 'paušál za projekt',
      disabled: false,
      overridden: false,
      canDisable: false,
      canOverrideQuantity: false,
    });
  }

  // --- Soucty ---------------------------------------------------------------
  const bySection = Object.fromEntries(BOQ_SECTIONS.map((s) => [s.id, { selling: 0, cost: 0, count: 0 }])) as BoqTotals['bySection'];
  let selling = 0;
  let cost = 0;
  let materialSelling = 0;
  let materialCost = 0;
  for (const line of lines) {
    if (!live(line)) continue;
    const lineSelling = line.quantity * line.unitPrice;
    const lineCost = line.quantity * line.unitCost;
    bySection[line.section].selling += lineSelling;
    bySection[line.section].cost += lineCost;
    bySection[line.section].count += 1;
    selling += lineSelling;
    cost += lineCost;
    if (line.section !== 'labor') { materialSelling += lineSelling; materialCost += lineCost; }
  }
  for (const section of BOQ_SECTIONS) {
    bySection[section.id].selling = money(bySection[section.id].selling);
    bySection[section.id].cost = money(bySection[section.id].cost);
  }

  return {
    rows,
    projectLines,
    lines,
    totals: {
      selling: money(selling),
      cost: money(cost),
      materialSelling: money(materialSelling),
      materialCost: money(materialCost),
      bySection,
    },
    warnings,
    stats: {
      totalPieces,
      unassignedPieces,
      typesWithoutProduct: rows.filter((r) => r.unassignedCount > 0).length,
    },
  };
}

// ===== Prevod na nabidku ====================================================

/**
 * Sekce nabidky z vykazu: Pristroje, Ramecky a kryty, Montazni material,
 * Kabely, Prace. Vypnute radky se vynechaji, stejne polozky se sectou.
 */
export function boqToQuoteSections(
  boq: Boq,
  newId: () => string = () => crypto.randomUUID(),
): QuoteSection[] {
  const sections: QuoteSection[] = [];
  for (const section of BOQ_SECTIONS) {
    const merged = new Map<string, QuoteItem>();
    for (const line of boq.lines) {
      if (line.section !== section.id || line.disabled || line.quantity <= 0) continue;
      const identity = line.productId ?? line.materialId ?? line.name;
      const key = `${identity}|${line.name}|${line.unit}|${line.unitPrice}|${line.unitCost}`;
      const existing = merged.get(key);
      if (existing) {
        existing.quantity = Math.round((existing.quantity + line.quantity) * 100) / 100;
        continue;
      }
      merged.set(key, {
        id: newId(),
        code: line.code,
        name: line.name,
        unit: line.unit,
        quantity: line.quantity,
        sellingPrice: line.unitPrice,
        costPrice: line.unitCost,
        ...(line.productId ? { productId: line.productId } : {}),
        ...(line.origin !== 'device' ? { isAutoMaterial: true } : {}),
      });
    }
    if (merged.size === 0) continue;
    sections.push({
      id: newId(),
      name: section.name,
      items: [...merged.values()],
      trade: 'electric',
      color: section.color,
    });
  }
  return sections;
}

/** Znacky bez produktu do poznamky pod carou nabidky. */
export function boqUnassignedItems(boq: Boq): { elementId: string; elementTypeName: string; quantity: number; roomName: string | null }[] {
  const out: { elementId: string; elementTypeName: string; quantity: number; roomName: string | null }[] = [];
  for (const row of boq.rows) {
    for (const el of row.elements) {
      if (el.productId) continue;
      out.push({ elementId: el.id, elementTypeName: row.name, quantity: el.quantity, roomName: el.roomName });
    }
  }
  return out;
}

// ===== Vychozi sada pravidel ================================================

export interface RuleTemplate extends RuleDraft {
  template_key: string;
  /** Skupina ve vychozi sade, jen pro prehled v administraci. */
  group: string;
}

function template(
  key: string, group: string, name: string, section: PricingRule['section'],
  trigger_kind: RuleTriggerKind, trigger_refs: string[],
  quantity_mode: RuleQuantityMode, quantity: number, unit: string,
  extra: Partial<Omit<RuleDraft, 'template_key'>> = {},
): RuleTemplate {
  return {
    ...emptyRuleDraft(), template_key: key, group, name, section, trigger_kind, trigger_refs, quantity_mode, quantity, unit, ...extra,
  };
}

/**
 * Vychozi sada: doplnky, ktere se do nabidek obvykle dopisuji rucne.
 * Mnozstvi jsou vychozi odhad k uprave, ceny si firma doplni sama
 * (nebo pravidlo navaze na produkt ze sveho katalogu).
 */
export const DEFAULT_RULE_TEMPLATES: RuleTemplate[] = [
  // Krabice a svorky
  template('box_device', 'Krabice a svorky', 'Přístrojová krabice', 'mounting', 'discipline', ['sockets', 'switches', 'loxone', 'data'], 'per_piece', 1, 'ks', { condition: { by_wall: true } }),
  template('box_light', 'Krabice a svorky', 'Krabice pro světelný vývod', 'mounting', 'discipline', ['lights'], 'per_piece', 1, 'ks'),
  template('terminals', 'Krabice a svorky', 'Svorky (bezšroubové)', 'mounting', 'discipline', ['sockets', 'switches', 'lights'], 'per_piece', 3, 'ks'),
  template('box_lid', 'Krabice a svorky', 'Víčko krabice', 'mounting', 'element_type', ['junction_box', 'branch_box'], 'per_piece', 1, 'ks'),
  // Trubky, listy, ulozny material
  template('conduit', 'Trubky, lišty, úložný materiál', 'Ohebná trubka', 'mounting', 'project', [], 'per_meter', 0.3, 'm'),
  template('clips', 'Trubky, lišty, úložný materiál', 'Příchytky kabelu', 'mounting', 'project', [], 'per_meter', 2, 'ks'),
  template('plaster', 'Trubky, lišty, úložný materiál', 'Sádra a kotvicí materiál', 'mounting', 'discipline', ['sockets', 'switches', 'lights', 'data', 'loxone'], 'per_n_pieces', 1, 'bal', { per_n: 20 }),
  // Rozvadec a jisteni
  template('breaker_sockets', 'Rozvaděč a jištění', 'Jistič zásuvkového okruhu B16', 'mounting', 'discipline', ['sockets'], 'per_n_pieces', 1, 'ks', { per_n: 8 }),
  template('breaker_lights', 'Rozvaděč a jištění', 'Jistič světelného okruhu B10', 'mounting', 'discipline', ['lights'], 'per_n_pieces', 1, 'ks', { per_n: 10 }),
  template('rcd', 'Rozvaděč a jištění', 'Proudový chránič', 'mounting', 'discipline', ['sockets'], 'per_n_pieces', 1, 'ks', { per_n: 24 }),
  template('board_small', 'Rozvaděč a jištění', 'Propojovací lišty a popisy rozvaděče', 'mounting', 'project', [], 'fixed', 1, 'kpl'),
  // Kabely (odhad na vyvod)
  template('cable_sockets', 'Kabely', 'Kabel CYKY-J 3×2,5', 'cables', 'discipline', ['sockets'], 'per_piece', 8, 'm'),
  template('cable_lights', 'Kabely', 'Kabel CYKY-J 3×1,5', 'cables', 'discipline', ['lights', 'switches'], 'per_piece', 6, 'm'),
  template('cable_data', 'Kabely', 'Kabel UTP Cat6', 'cables', 'discipline', ['data', 'cameras'], 'per_piece', 15, 'm'),
  template('cable_security', 'Kabely', 'Kabel pro zabezpečení', 'cables', 'discipline', ['security', 'fire'], 'per_piece', 10, 'm'),
  template('cable_bus', 'Kabely', 'Sběrnicový kabel', 'cables', 'discipline', ['loxone'], 'per_piece', 8, 'm'),
  // Drobny material, doprava, revize
  template('small_material', 'Drobný materiál, doprava, revize', 'Drobný montážní materiál', 'mounting', 'project', [], 'percent_of_material', 3, 'kpl'),
  template('transport', 'Drobný materiál, doprava, revize', 'Doprava', 'labor', 'project', [], 'fixed', 1, 'kpl'),
  template('inspection', 'Drobný materiál, doprava, revize', 'Výchozí revize elektroinstalace', 'labor', 'project', [], 'fixed', 1, 'kpl'),
  // Prace
  template('labor_sockets', 'Práce', 'Montáž zásuvky nebo vývodu', 'labor', 'discipline', ['sockets'], 'per_piece', 1, 'ks', { time_hours: 0.25 }),
  template('labor_switches', 'Práce', 'Montáž vypínače nebo ovladače', 'labor', 'discipline', ['switches', 'loxone'], 'per_piece', 1, 'ks', { time_hours: 0.25 }),
  template('labor_lights', 'Práce', 'Montáž světelného vývodu', 'labor', 'discipline', ['lights'], 'per_piece', 1, 'ks', { time_hours: 0.3 }),
  template('labor_data', 'Práce', 'Montáž datové zásuvky', 'labor', 'discipline', ['data'], 'per_piece', 1, 'ks', { time_hours: 0.3 }),
  template('labor_security', 'Práce', 'Montáž prvku zabezpečení nebo kamery', 'labor', 'discipline', ['security', 'fire', 'cameras'], 'per_piece', 1, 'ks', { time_hours: 0.5 }),
];

/** Sablony vychozi sady, ktere firma jeste nema nactene. */
export function missingTemplates(existing: Pick<PricingRule, 'template_key'>[]): RuleTemplate[] {
  const have = new Set(existing.map((r) => r.template_key).filter((k): k is string => !!k));
  return DEFAULT_RULE_TEMPLATES.filter((t) => !have.has(t.template_key));
}

/** Je pravidlo pripravene k pouziti, tedy ma z ceho vzit cenu? */
export function ruleHasPrice(rule: PricingRule, lookup: { hasProduct: (id: string) => boolean; hasMaterial: (id: string) => boolean }): boolean {
  if (rule.quantity_mode === 'percent_of_material') return true;
  if (rule.product_id && lookup.hasProduct(rule.product_id)) return true;
  if (rule.material_id && lookup.hasMaterial(rule.material_id)) return true;
  if ((Number(rule.unit_price) || 0) > 0) return true;
  return rule.section === 'labor' && (Number(rule.time_hours) || 0) > 0;
}

/** Pravidla, ktera se tykaji jedne znacky (zalozka "Co se k ni pridava"). */
export function rulesForType(rules: PricingRule[], type: DesignElementType): PricingRule[] {
  const discipline = disciplineOf(type);
  return rules.filter((rule) => {
    const refs = rule.trigger_refs ?? [];
    if (rule.trigger_kind === 'element_type') return refs.length === 0 || refs.includes(type.slug);
    if (rule.trigger_kind === 'discipline') return refs.length === 0 || refs.includes(discipline);
    return false;
  });
}
