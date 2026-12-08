/**
 * Nacteni vsech podkladu pro vykaz z pudorysu jednim tahem: znacky platneho
 * navrhu, prirazeni, viceramecky, mapovani rad, pravidla doplnku a volby
 * projektu. Pouziva obrazovka vykazu, souhrn v detailu projektu i tvorba
 * nabidky.
 */
import { supabase } from './supabase';
import type { Material, Product } from '../types/database';
import type { DesignElementType, ProductAssignment } from '../types/designElements';
import type { Floor } from '../hooks/useProjectState';
import { fetchDesignFloors, parseStoredFloors, snapshotElements } from './projectFloors';
import { wallKindAt } from './designWalls';
import type { DesignFormat } from './projectFloors';
import {
  DEFAULT_ORG_PRICING,
  computeBoq,
  parseOrgPricing,
  parsePricingRule,
  parseProjectPricing,
  resolvePricing,
} from './designPricing';
import type {
  Boq, BoqElement, BoqGroup, BoqInput, BoqSeriesLink, OrgPricingSettings, PricingRule, ProjectPricing,
} from './designPricing';

export interface BoqData {
  floors: Floor[];
  format: DesignFormat;
  elements: BoqElement[];
  types: DesignElementType[];
  assignments: ProductAssignment[];
  products: Product[];
  materials: Material[];
  groups: BoqGroup[];
  seriesLinks: BoqSeriesLink[];
  /** Produkty nabizene pro znacku: doporucene (vychozi) a ostatni vhodne. */
  recommended: Map<string, string[]>;
  compatible: Map<string, string[]>;
  rules: PricingRule[];
  settings: OrgPricingSettings;
  pricing: ProjectPricing;
  /** Databaze jeste nema tabulky z migrace S38; vykaz bezi bez pravidel. */
  missingSchema: boolean;
}

interface LoadOptions {
  /** Uz nactene ciselniky, aby se nestahovaly znovu. */
  products?: Product[];
  materials?: Material[];
}

function isMissingSchema(error: { code?: string; message?: string } | null): boolean {
  if (!error) return false;
  return error.code === 'PGRST205' || error.code === 'PGRST204' || error.code === '42P01' || error.code === '42703';
}

export async function loadBoqData(projectId: string, options: LoadOptions = {}): Promise<BoqData> {
  const [
    design, elementsRes, typesRes, assignmentsRes, productsRes, materialsRes,
    groupsRes, linksRes, compatRes, rulesRes, settingsRes, pricingRes,
  ] = await Promise.all([
    fetchDesignFloors(projectId),
    supabase.from('project_design_elements').select('id, element_type_id, floor_id, room_id, quantity, x, y').eq('project_id', projectId),
    supabase.from('design_element_types').select('*').order('sort_order'),
    supabase.from('product_assignments').select('*').eq('project_id', projectId).order('created_at'),
    options.products ? Promise.resolve({ data: options.products, error: null })
      : supabase.from('products').select('*').eq('is_active', true).order('sort_order'),
    options.materials ? Promise.resolve({ data: options.materials, error: null })
      : supabase.from('materials').select('*').eq('is_active', true).order('trade').order('sort_order'),
    supabase.from('mounting_groups').select('*').eq('project_id', projectId),
    supabase.from('design_series_product_links').select('design_series_id, product_id, role_key, is_default, priority'),
    supabase.from('element_type_product_compatibility').select('element_type_id, product_id, compatibility_type').order('created_at'),
    supabase.from('design_pricing_rules').select('*').order('sort_order').order('name'),
    supabase.from('design_pricing_settings').select('*').limit(1).maybeSingle(),
    supabase.from('projects').select('design_pricing').eq('id', projectId).maybeSingle(),
  ]);

  // Jakmile projekt ma novy navrh, plati jen znacky a skupiny na jeho patrech.
  const floorIds = new Set(design.floors.map((f) => f.id));
  const onDesign = <T extends { floor_id: string | null }>(items: T[]): T[] =>
    design.format === 'new' ? items.filter((item) => item.floor_id !== null && floorIds.has(item.floor_id)) : items;

  // Material steny u znacky: podle nejblizsi nakreslene steny na jejim patre.
  const floorById = new Map(design.floors.map((f) => [f.id, f]));
  const elements: BoqElement[] = onDesign((elementsRes.data ?? []) as (BoqElement & { x: number | null; y: number | null })[])
    .map(({ x, y, ...el }) => ({
      ...el,
      quantity: Number(el.quantity) || 1,
      wallKind: el.floor_id && x !== null && y !== null
        ? wallKindAt(floorById.get(el.floor_id), { x: Number(x), y: Number(y) })
        : null,
    }));

  const groupRows = onDesign((groupsRes.data ?? []) as (Record<string, unknown> & { id: string; floor_id: string | null })[]);
  let groups: BoqGroup[] = [];
  if (groupRows.length > 0) {
    const { data: slots } = await supabase
      .from('mounting_group_slots')
      .select('mounting_group_id, element_id, slot_index')
      .in('mounting_group_id', groupRows.map((g) => g.id))
      .order('slot_index');
    const slotsByGroup = new Map<string, { element_id: string | null }[]>();
    for (const slot of (slots ?? []) as { mounting_group_id: string; element_id: string | null }[]) {
      const list = slotsByGroup.get(slot.mounting_group_id);
      if (list) list.push({ element_id: slot.element_id }); else slotsByGroup.set(slot.mounting_group_id, [{ element_id: slot.element_id }]);
    }
    groups = groupRows.map((g) => ({
      id: g.id,
      frame_size: Number(g.frame_size) || 1,
      orientation: g.orientation === 'vertical' ? 'vertical' : g.orientation === 'horizontal' ? 'horizontal' : null,
      design_series_id: (g.design_series_id as string | null) ?? null,
      color_name: (g.color_name as string | null) ?? null,
      label: (g.label as string | null) ?? null,
      slots: slotsByGroup.get(g.id) ?? [],
    }));
  }

  const recommended = new Map<string, string[]>();
  const compatible = new Map<string, string[]>();
  for (const row of (compatRes.data ?? []) as { element_type_id: string; product_id: string; compatibility_type: string }[]) {
    const target = row.compatibility_type === 'recommended' ? recommended : row.compatibility_type === 'compatible' ? compatible : null;
    if (!target) continue;
    const list = target.get(row.element_type_id);
    if (list) list.push(row.product_id); else target.set(row.element_type_id, [row.product_id]);
  }

  return {
    floors: design.floors,
    format: design.format,
    elements,
    types: (typesRes.data ?? []) as DesignElementType[],
    assignments: (assignmentsRes.data ?? []) as ProductAssignment[],
    products: (productsRes.data ?? []) as Product[],
    materials: (materialsRes.data ?? []) as Material[],
    groups,
    seriesLinks: (linksRes.data ?? []) as BoqSeriesLink[],
    recommended,
    compatible,
    rules: rulesRes.error ? [] : ((rulesRes.data ?? []) as Record<string, unknown>[]).map(parsePricingRule),
    settings: settingsRes.error ? { ...DEFAULT_ORG_PRICING } : parseOrgPricing(settingsRes.data),
    pricing: parseProjectPricing(pricingRes.error ? null : pricingRes.data?.design_pricing),
    missingSchema: isMissingSchema(rulesRes.error) || isMissingSchema(settingsRes.error) || isMissingSchema(pricingRes.error),
  };
}

function rowsOf(value: unknown): Record<string, unknown>[] | null {
  if (!Array.isArray(value)) return null;
  return value.filter((e): e is Record<string, unknown> => !!e && typeof e === 'object' && typeof (e as { id?: unknown }).id === 'string');
}

/**
 * Podklady vykazu pro ulozenou verzi navrhu: znacky, patra, prirazeni,
 * viceramecky a volby projektu ze snimku, ciselniky (typy, produkty,
 * pravidla) z aktualne nactenych dat. Co starsi snimek nema, vezme se
 * z aktualniho stavu.
 */
export function boqDataFromSnapshot(live: BoqData, selectionData: unknown, floorplanData: unknown): BoqData {
  const floors = parseStoredFloors(floorplanData) ?? [];
  const floorIds = new Set(floors.map((f) => f.id));
  const floorById = new Map(floors.map((f) => [f.id, f]));
  const raw = (selectionData && typeof selectionData === 'object' ? selectionData : {}) as Record<string, unknown>;

  const elements: BoqElement[] = snapshotElements(selectionData)
    .filter((row) => typeof row.floor_id === 'string' && floorIds.has(row.floor_id))
    .map((row) => {
      const floorId = row.floor_id as string;
      const x = Number(row.x);
      const y = Number(row.y);
      return {
        id: row.id as string,
        element_type_id: String(row.element_type_id ?? ''),
        floor_id: floorId,
        room_id: (row.room_id as string | null) ?? null,
        quantity: Number(row.quantity) || 1,
        wallKind: Number.isFinite(x) && Number.isFinite(y) ? wallKindAt(floorById.get(floorId), { x, y }) : null,
      };
    });

  const assignments = rowsOf(raw.assignments) as unknown as ProductAssignment[] | null;
  const groupRows = rowsOf(raw.mountingGroups);
  const slotRows = rowsOf(raw.mountingGroupSlots) ?? [];
  const groups: BoqGroup[] | null = groupRows
    ? groupRows
      .filter((g) => typeof g.floor_id === 'string' && floorIds.has(g.floor_id))
      .map((g) => ({
        id: g.id as string,
        frame_size: Number(g.frame_size) || 1,
        orientation: g.orientation === 'vertical' ? 'vertical' : g.orientation === 'horizontal' ? 'horizontal' : null,
        design_series_id: (g.design_series_id as string | null) ?? null,
        color_name: (g.color_name as string | null) ?? null,
        label: (g.label as string | null) ?? null,
        slots: slotRows
          .filter((slot) => slot.mounting_group_id === g.id)
          .sort((a, b) => Number(a.slot_index) - Number(b.slot_index))
          .map((slot) => ({ element_id: (slot.element_id as string | null) ?? null })),
      }))
    : null;

  return {
    ...live,
    floors,
    format: 'new',
    elements,
    assignments: assignments ?? live.assignments,
    groups: groups ?? live.groups,
    pricing: 'pricing' in raw ? parseProjectPricing(raw.pricing) : live.pricing,
  };
}

/** Vstup vypoctu z nactenych dat; volby projektu lze podstrcit (rozpracovane zmeny). */
export function boqInputFrom(data: BoqData, pricing: ProjectPricing = data.pricing): BoqInput {
  return {
    elements: data.elements,
    types: data.types,
    assignments: data.assignments,
    products: data.products,
    materials: data.materials,
    groups: data.groups,
    seriesLinks: data.seriesLinks,
    defaultProductIds: (typeId) => data.recommended.get(typeId) ?? [],
    rules: data.rules,
    pricing: resolvePricing(pricing, data.settings),
    floors: data.floors,
  };
}

/** Vykaz projektu tak, jak je ted v databazi. */
export async function loadBoq(projectId: string, options: LoadOptions = {}): Promise<{ data: BoqData; boq: Boq }> {
  const data = await loadBoqData(projectId, options);
  return { data, boq: computeBoq(boqInputFrom(data)) };
}
