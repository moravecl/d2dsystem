/**
 * Návrh na stavbě: co se změnilo proti schválené verzi.
 *
 * - značky přidané, posunuté nebo změněné a odebrané (zvýraznění v plánu),
 * - řádky výkazu s jiným množstvím (vícepráce a méněpráce).
 */
import type { Boq, BoqLine } from '../designPricing';

export interface SiteElementLike {
  id: string;
  element_type_id: string;
  floor_id: string | null;
  x: number;
  y: number;
  quantity?: number | null;
  rotation?: number | null;
  params?: unknown;
  circuit_id?: string | null;
  mounting_height?: string | number | null;
  label?: string | null;
}

export type SiteElementChange = 'added' | 'moved' | 'changed';

export interface SiteElementDiff {
  /** Změna u značky, která v plánu je (podle id). */
  changes: Map<string, SiteElementChange>;
  /** Značky ze schválené verze, které na stavbě ubyly. */
  removed: SiteElementLike[];
}

/** Posun menší než tohle (podíl šířky listu) se za posun nepočítá. */
const MOVE_TOLERANCE = 0.002;

function sameValue(a: unknown, b: unknown): boolean {
  return JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
}

export function diffSiteElements(base: SiteElementLike[], current: SiteElementLike[]): SiteElementDiff {
  const baseById = new Map(base.map((el) => [el.id, el]));
  const changes = new Map<string, SiteElementChange>();
  for (const el of current) {
    const was = baseById.get(el.id);
    if (!was) { changes.set(el.id, 'added'); continue; }
    const changed = was.element_type_id !== el.element_type_id
      || (Number(was.quantity) || 1) !== (Number(el.quantity) || 1)
      || !sameValue(was.params, el.params)
      || (was.circuit_id ?? null) !== (el.circuit_id ?? null)
      || String(was.mounting_height ?? '') !== String(el.mounting_height ?? '')
      || was.floor_id !== el.floor_id;
    if (changed) { changes.set(el.id, 'changed'); continue; }
    if (Math.abs(was.x - el.x) > MOVE_TOLERANCE || Math.abs(was.y - el.y) > MOVE_TOLERANCE) {
      changes.set(el.id, 'moved');
    }
  }
  const currentIds = new Set(current.map((el) => el.id));
  const removed = base.filter((el) => !currentIds.has(el.id));
  return { changes, removed };
}

export interface SiteLineChange {
  key: string;
  name: string;
  code: string;
  unit: string;
  unitPrice: number;
  productId: string | null;
  baseQuantity: number;
  quantity: number;
  /** Kladné = vícepráce, záporné = méněpráce. */
  delta: number;
}

const round3 = (n: number) => Math.round(n * 1000) / 1000;

export const UNASSIGNED_SUFFIX = ' (bez produktu, doplňte cenu)';

/**
 * Řádky výkazu pro srovnání: materiál a práce a navíc značky bez produktu
 * (výkaz je mezi řádky nemá, na stavbě se ale přidávají taky). Ty mají cenu 0
 * a v návrhu víceprací je potřeba ji doplnit.
 */
export function siteComparableLines(boq: Pick<Boq, 'lines' | 'rows'>): BoqLine[] {
  const extra: BoqLine[] = boq.rows
    .filter((row) => row.unassignedCount > 0)
    .map((row) => ({
      key: `unassigned@${row.typeId}`,
      section: 'devices',
      origin: 'device',
      name: `${row.name}${UNASSIGNED_SUFFIX}`,
      code: row.code,
      unit: 'ks',
      quantity: row.unassignedCount,
      autoQuantity: row.unassignedCount,
      unitPrice: 0,
      unitCost: 0,
      productId: null,
      materialId: null,
      ruleId: null,
      parentTypeId: row.typeId,
      reason: '',
      disabled: false,
      overridden: false,
      canDisable: false,
      canOverrideQuantity: false,
      canLinkProduct: false,
      overrideProductId: null,
      missingPrice: true,
      missingCost: true,
    }));
  return [...boq.lines, ...extra];
}
const effective = (line: BoqLine) => (line.disabled ? 0 : line.quantity);

/** Řádky výkazu, jejichž množství se proti schválené verzi změnilo. */
export function diffBoqLines(base: BoqLine[], current: BoqLine[]): SiteLineChange[] {
  const baseByKey = new Map<string, BoqLine>();
  for (const line of base) baseByKey.set(line.key, line);
  const out: SiteLineChange[] = [];
  const seen = new Set<string>();
  for (const line of current) {
    seen.add(line.key);
    const was = baseByKey.get(line.key);
    const baseQuantity = was ? effective(was) : 0;
    const quantity = effective(line);
    const delta = round3(quantity - baseQuantity);
    if (Math.abs(delta) < 1e-6) continue;
    out.push({
      key: line.key, name: line.name, code: line.code, unit: line.unit,
      unitPrice: line.unitPrice || was?.unitPrice || 0, productId: line.productId,
      baseQuantity, quantity, delta,
    });
  }
  for (const was of base) {
    if (seen.has(was.key)) continue;
    const baseQuantity = effective(was);
    if (baseQuantity === 0) continue;
    out.push({
      key: was.key, name: was.name, code: was.code, unit: was.unit, unitPrice: was.unitPrice,
      productId: was.productId, baseQuantity, quantity: 0, delta: round3(-baseQuantity),
    });
  }
  return out;
}

export interface SiteVicepraceItem {
  line_key: string;
  name: string;
  unit: string;
  /** Vždy kladné; méněpráce má zápornou cenu za jednotku. */
  quantity: number;
  unit_price: number;
  sort_order: number;
}

export const LESS_WORK_PREFIX = 'Méněpráce: ';

/** Co už je v dřívějších návrzích víceprací ze stavby (množství se znaménkem). */
export interface CommittedLine {
  quantity: number;
  name: string;
  unit: string;
  /** Kladná cena za jednotku. */
  unitPrice: number;
}

/** Název řádku bez předpony méněprací. */
export function baseItemName(name: string): string {
  return name.startsWith(LESS_WORK_PREFIX) ? name.slice(LESS_WORK_PREFIX.length) : name;
}

/** Dřívější položky ze stavby sečtené po řádcích výkazu. */
export function committedFromItems(items: { line_key: string | null; name: string; unit: string; quantity: number; unit_price: number }[]): Map<string, CommittedLine> {
  const out = new Map<string, CommittedLine>();
  for (const it of items) {
    if (!it.line_key) continue;
    const sign = it.unit_price < 0 ? -1 : 1;
    const prev = out.get(it.line_key);
    const qty = sign * Number(it.quantity || 0);
    out.set(it.line_key, {
      quantity: round3((prev?.quantity ?? 0) + qty),
      name: prev?.name ?? baseItemName(it.name),
      unit: prev?.unit ?? it.unit,
      unitPrice: prev?.unitPrice ?? Math.abs(Number(it.unit_price || 0)),
    });
  }
  return out;
}

/**
 * Položky průběžného návrhu víceprací: rozdíl proti schválené verzi bez toho,
 * co už je v dřívějších (odeslaných nebo schválených) návrzích ze stavby.
 */
export function siteVicepraceItems(
  changes: SiteLineChange[],
  committed: Map<string, CommittedLine>,
  includeLessWork: boolean,
): SiteVicepraceItem[] {
  const items: SiteVicepraceItem[] = [];
  const push = (key: string, name: string, unit: string, unitPrice: number, open: number) => {
    if (Math.abs(open) < 1e-6) return;
    if (open < 0 && !includeLessWork) return;
    items.push({
      line_key: key,
      name: open > 0 ? name : `${LESS_WORK_PREFIX}${name}`,
      unit: unit || 'ks',
      quantity: Math.abs(open),
      unit_price: open > 0 ? unitPrice : -unitPrice,
      sort_order: 0,
    });
  };
  for (const change of changes) {
    push(change.key, change.name, change.unit, change.unitPrice, round3(change.delta - (committed.get(change.key)?.quantity ?? 0)));
  }
  // Změna odeslaná dřív, která se na stavbě zase vrátila (řádek už v rozdílu není).
  const changed = new Set(changes.map((c) => c.key));
  for (const [key, line] of committed) {
    if (changed.has(key)) continue;
    push(key, line.name, line.unit, line.unitPrice, round3(-line.quantity));
  }
  // Vícepráce napřed, méněpráce za nimi.
  items.sort((a, b) => Number(a.unit_price < 0) - Number(b.unit_price < 0));
  return items.map((item, i) => ({ ...item, sort_order: i }));
}

export function itemsAmount(items: { quantity: number; unit_price: number }[]): number {
  return Math.round(items.reduce((s, it) => s + it.quantity * it.unit_price, 0) * 100) / 100;
}
