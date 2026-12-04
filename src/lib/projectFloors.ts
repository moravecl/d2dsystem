/**
 * Patra pudorysneho navrhare v novem formatu (S36).
 *
 * Novy navrh ma patra ve sloupci projects.design_floors (jsonb) BEZ obrazku;
 * obrazek podkladu lezi v ulozisti souboru a patro na nej jen odkazuje
 * (Floor.imagePath). Puvodni navrhy zustavaji v projects.floorplan_url
 * (obrazek jako dlouhy text primo v radku) a v projects.selection_data (piny)
 * a jsou jen ke cteni - nic se neprevadi.
 */
import { supabase } from './supabase';
import type { Floor } from '../hooks/useProjectState';
import { parseWalls } from './designWalls';

export const FLOOR_IMAGE_BUCKET = 'documents';

/** 'new' = patra v design_floors; 'legacy' = puvodni navrh, jen ke cteni. */
export type DesignFormat = 'new' | 'legacy';

/** Znacka v selection_data verze, ze snimek patri novemu formatu. */
export const DESIGN_FORMAT_VERSION = 2;

/** Patro tak, jak se uklada do projects.design_floors (bez obrazku). */
export type StoredFloor = Omit<Floor, 'floorplanImg'>;

export function createFloor(name: string): Floor {
  return { id: crypto.randomUUID(), name, floorplanImg: null };
}

/** Odstrani z pater data obrazku; v databazi zustane jen cesta do uloziste. */
export function toStoredFloors(floors: Floor[]): StoredFloor[] {
  return floors.map((floor) => {
    const { floorplanImg: _img, ...rest } = floor;
    return rest;
  });
}

/** Precte projects.design_floors. Vraci null, kdyz projekt novy navrh nema. */
export function parseStoredFloors(value: unknown): Floor[] | null {
  if (!Array.isArray(value)) return null;
  const floors: Floor[] = [];
  for (const item of value) {
    if (!item || typeof item !== 'object') continue;
    const f = item as Partial<Floor>;
    if (typeof f.id !== 'string' || !f.id) continue;
    floors.push({
      ...(f as Floor),
      name: typeof f.name === 'string' && f.name.trim() ? f.name : 'Patro',
      floorplanImg: null,
      ...(f.walls !== undefined ? { walls: parseWalls(f.walls) } : {}),
    });
  }
  return floors;
}

/** Precte puvodni projects.floorplan_url: pole pater, jediny obrazek, nebo nic. */
export function parseLegacyFloors(floorplanUrl: unknown): Floor[] | string | null {
  if (typeof floorplanUrl !== 'string' || !floorplanUrl) return null;
  try {
    const parsed = JSON.parse(floorplanUrl);
    if (Array.isArray(parsed)) return parsed as Floor[];
    return floorplanUrl;
  } catch {
    return floorplanUrl;
  }
}

function hasPinPlacements(selectionData: unknown): boolean {
  if (!selectionData || typeof selectionData !== 'object' || Array.isArray(selectionData)) return false;
  for (const entry of Object.values(selectionData as Record<string, unknown>)) {
    const placements = (entry as { placements?: unknown } | null)?.placements;
    if (Array.isArray(placements) && placements.length > 0) return true;
  }
  return false;
}

/** Ma projekt puvodni navrh, ktery stoji za to ukazat (podklad, mistnosti, piny)? */
export function legacyDesignHasContent(floorplanUrl: unknown, selectionData: unknown): boolean {
  if (hasPinPlacements(selectionData)) return true;
  const legacy = parseLegacyFloors(floorplanUrl);
  if (typeof legacy === 'string') return legacy.length > 0;
  if (Array.isArray(legacy)) {
    return legacy.some((f) =>
      !!f?.floorplanImg
      || (f?.rooms?.length ?? 0) > 0
      || (f?.objects?.length ?? 0) > 0
      || (f?.cables?.length ?? 0) > 0
      || (f?.dimensions?.length ?? 0) > 0
    );
  }
  return false;
}

export interface DesignSource {
  design_floors?: unknown;
  floorplan_url?: unknown;
  selection_data?: unknown;
}

/**
 * Projekt s vyplnenym design_floors je v novem formatu. Projekt bez nej je
 * 'legacy', jen kdyz v puvodnim navrhu neco je; prazdny projekt zacina rovnou
 * v novem formatu.
 */
export function detectDesignFormat(proj: DesignSource): DesignFormat {
  if (Array.isArray(proj.design_floors)) return 'new';
  return legacyDesignHasContent(proj.floorplan_url, proj.selection_data) ? 'legacy' : 'new';
}

/** Je snimek verze z noveho formatu? */
export function isNewFormatVersion(selectionData: unknown): boolean {
  if (!selectionData || typeof selectionData !== 'object') return false;
  return (selectionData as Record<string, unknown>).__designFormat === DESIGN_FORMAT_VERSION;
}

export function newFormatVersionMarker(): Record<string, unknown> {
  return { __designFormat: DESIGN_FORMAT_VERSION };
}

// ── Obrazky podkladu ────────────────────────────────────────────────────────

const imageCache = new Map<string, Promise<string | null>>();

function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as string);
    reader.onerror = () => reject(reader.error ?? new Error('Soubor se nepodařilo přečíst'));
    reader.readAsDataURL(blob);
  });
}

/** Stahne obrazek podkladu z uloziste; vysledek si v ramci relace pamatuje. */
export function loadFloorImage(path: string): Promise<string | null> {
  let pending = imageCache.get(path);
  if (!pending) {
    pending = (async () => {
      const { data, error } = await supabase.storage.from(FLOOR_IMAGE_BUCKET).download(path);
      if (error || !data) return null;
      try {
        return await blobToDataUrl(data);
      } catch {
        return null;
      }
    })();
    imageCache.set(path, pending);
    pending.then((value) => { if (value === null) imageCache.delete(path); });
  }
  return pending;
}

/** Doplni patrum obrazek podle cesty v ulozisti. Patra bez cesty necha byt. */
export async function hydrateFloorImages(floors: Floor[]): Promise<Floor[]> {
  return Promise.all(floors.map(async (floor) => {
    if (floor.floorplanImg || !floor.imagePath) return floor;
    const img = await loadFloorImage(floor.imagePath);
    return { ...floor, floorplanImg: img };
  }));
}

function extensionFor(type: string): string {
  if (type === 'image/png') return 'png';
  if (type === 'image/webp') return 'webp';
  return 'jpg';
}

/** Nahraje obrazek podkladu do uloziste a vrati cestu a obrazek k zobrazeni. */
export async function uploadFloorImage(projectId: string, blob: Blob): Promise<{ path: string; dataUrl: string }> {
  const type = blob.type || 'image/jpeg';
  const path = `floorplans/${projectId}/${crypto.randomUUID()}.${extensionFor(type)}`;
  const { error } = await supabase.storage
    .from(FLOOR_IMAGE_BUCKET)
    .upload(path, blob, { contentType: type, upsert: false });
  if (error) throw new Error(`Půdorys se nepodařilo nahrát: ${error.message}`);
  const dataUrl = await blobToDataUrl(blob);
  imageCache.set(path, Promise.resolve(dataUrl));
  return { path, dataUrl };
}

// ── Ukladani ────────────────────────────────────────────────────────────────

export const MISSING_COLUMN_MESSAGE =
  'Databáze ještě nemá sloupec pro nový návrhář. Spusťte v SQL editoru migraci S36 a zkuste to znovu.';

function describeSaveError(error: { message?: string; code?: string }): string {
  const message = error.message ?? '';
  if (error.code === 'PGRST204' || error.code === '42703' || /design_floors/.test(message)) {
    return MISSING_COLUMN_MESSAGE;
  }
  return message || 'Návrh se nepodařilo uložit.';
}

/** Ulozi patra noveho navrhu. Puvodniho navrhu (floorplan_url) se nedotkne. */
export async function saveDesignFloors(projectId: string, floors: Floor[]): Promise<{ error: string | null }> {
  const { error } = await supabase
    .from('projects')
    .update({ design_floors: toStoredFloors(floors), updated_at: new Date().toISOString() })
    .eq('id', projectId);
  return { error: error ? describeSaveError(error) : null };
}

/** Znacky, ktere patri k danym patrum (novy navrh a puvodni navrh se nemichaji). */
export function onFloors<T extends { floor_id: string | null }>(items: T[], floors: { id: string }[]): T[] {
  const ids = new Set(floors.map((f) => f.id));
  return items.filter((item) => item.floor_id !== null && ids.has(item.floor_id));
}

/**
 * Id pater noveho navrhu. null = projekt novy navrh nema (nebo databaze jeste
 * nema sloupec design_floors): vsechny znacky pak patri puvodnimu navrhu.
 */
export async function fetchActiveFloorIds(projectId: string): Promise<Set<string> | null> {
  const { data, error } = await supabase.from('projects').select('design_floors').eq('id', projectId).maybeSingle();
  if (error || !data) return null;
  const floors = parseStoredFloors(data.design_floors);
  return floors ? new Set(floors.map((f) => f.id)) : null;
}

/**
 * Patra platneho navrhu: novy navrh ma prednost, jinak puvodni. Puvodni patra
 * nesou obrazek primo v sobe; novym se dotahne z uloziste jen s `images: true`.
 */
export async function fetchDesignFloors(
  projectId: string,
  opts: { images?: boolean } = {},
): Promise<{ floors: Floor[]; format: DesignFormat }> {
  const { data: proj, error } = await supabase.from('projects').select('design_floors').eq('id', projectId).maybeSingle();
  const stored = error || !proj ? null : parseStoredFloors(proj.design_floors);
  if (stored) {
    return { floors: opts.images ? await hydrateFloorImages(stored) : stored, format: 'new' };
  }
  const { data: legacy } = await supabase.from('projects').select('floorplan_url').eq('id', projectId).maybeSingle();
  const parsed = parseLegacyFloors(legacy?.floorplan_url);
  return { floors: Array.isArray(parsed) ? parsed : [], format: 'legacy' };
}

/**
 * Znacky a montazni skupiny platneho navrhu. Jakmile projekt ma novy navrh,
 * plati jen to, co lezi na jeho patrech; znacky puvodniho navrhu zustavaji
 * v databazi jen ke cteni a do nabidky ani do souhrnu se uz nepocitaji.
 */
export function onActiveFloors<T extends { floor_id: string | null }>(
  items: T[],
  activeFloorIds: ReadonlySet<string> | null,
): T[] {
  if (!activeFloorIds) return items;
  return items.filter((item) => item.floor_id !== null && activeFloorIds.has(item.floor_id));
}

// ── Snimky verzi ────────────────────────────────────────────────────────────

export interface DesignVersionListItem {
  id: string;
  label: string;
  version_number: number;
  created_at: string;
}

/**
 * Verze z puvodniho navrhare (bez verzi noveho navrhu) pro portal klienta,
 * ktery zatim umi zobrazit jen puvodni navrh. Format se cte primo z JSON
 * sloupce, aby se nestahovaly cele snimky.
 */
export async function fetchLegacyDesignVersions(projectId: string): Promise<DesignVersionListItem[]> {
  const withFormat = await supabase
    .from('design_versions')
    .select('id, label, version_number, created_at, design_format:selection_data->__designFormat')
    .eq('project_id', projectId)
    .order('version_number', { ascending: false });
  if (!withFormat.error) {
    return ((withFormat.data ?? []) as unknown as (DesignVersionListItem & { design_format?: unknown })[])
      .filter((row) => Number(row.design_format) !== DESIGN_FORMAT_VERSION)
      .map(({ id, label, version_number, created_at }) => ({ id, label, version_number, created_at }));
  }
  const plain = await supabase
    .from('design_versions')
    .select('id, label, version_number, created_at')
    .eq('project_id', projectId)
    .order('version_number', { ascending: false });
  return (plain.data ?? []) as DesignVersionListItem[];
}

/** Sloupce znacky, ktere se ukladaji do snimku verze a pri obnove vraceji. */
const ELEMENT_SNAPSHOT_COLUMNS = [
  'id', 'project_id', 'element_type_id', 'floor_id', 'room_id', 'x', 'y', 'rotation',
  'label', 'note', 'circuit_id', 'mounting_height', 'quantity', 'params', 'sort_order',
] as const;

const ASSIGNMENT_SNAPSHOT_COLUMNS = [
  'id', 'project_id', 'org_id', 'scope', 'scope_ref_id', 'element_type_id', 'product_id',
  'assignment_type', 'quantity_override', 'notes', 'offer_variant_id',
] as const;

const GROUP_SNAPSHOT_COLUMNS = [
  'id', 'project_id', 'organization_id', 'floor_id', 'room_id', 'x', 'y', 'rotation', 'frame_size',
  'orientation', 'design_series_id', 'color_name', 'modules', 'label', 'notes',
] as const;

const SLOT_SNAPSHOT_COLUMNS = [
  'id', 'mounting_group_id', 'organization_id', 'slot_index', 'element_id', 'module_name', 'product_id',
] as const;

function pickColumns(row: Record<string, unknown>, columns: readonly string[]): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const col of columns) {
    if (row[col] !== undefined) out[col] = row[col];
  }
  return out;
}

function snapshotRows(value: unknown): Record<string, unknown>[] | null {
  if (!Array.isArray(value)) return null;
  return value.filter((e): e is Record<string, unknown> => !!e && typeof e === 'object' && typeof (e as { id?: unknown }).id === 'string');
}

export interface DesignSnapshot {
  /**
   * Uklada se do design_versions.selection_data: znacka formatu, umistene
   * znacky a od faze 2 take prirazeni produktu, viceramecky a volby vykazu.
   */
  selectionData: Record<string, unknown>;
  /** Uklada se do design_versions.floorplan_data: patra bez obrazku. */
  floorplanData: unknown[];
}

function pickElementColumns(row: Record<string, unknown>, projectId: string): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const col of ELEMENT_SNAPSHOT_COLUMNS) {
    if (row[col] !== undefined) out[col] = row[col];
  }
  out.project_id = projectId;
  return out;
}

/** Znacky ulozene ve snimku noveho formatu. */
export function snapshotElements(selectionData: unknown): Record<string, unknown>[] {
  if (!isNewFormatVersion(selectionData)) return [];
  const elements = (selectionData as Record<string, unknown>).elements;
  if (!Array.isArray(elements)) return [];
  return elements.filter((e): e is Record<string, unknown> => !!e && typeof e === 'object' && typeof (e as { id?: unknown }).id === 'string');
}

/**
 * Snimek noveho navrhu tak, jak je ted v databazi: patra a znacky na nich.
 * Vraci null, kdyz projekt novy navrh nema (nebo databaze jeste nema sloupec).
 */
export async function fetchDesignSnapshot(projectId: string): Promise<DesignSnapshot | null> {
  const { data: proj, error } = await supabase.from('projects').select('design_floors').eq('id', projectId).maybeSingle();
  if (error || !proj) return null;
  const floors = parseStoredFloors(proj.design_floors);
  if (!floors) return null;
  const { data: rows, error: rowsError } = await supabase
    .from('project_design_elements')
    .select(ELEMENT_SNAPSHOT_COLUMNS.join(','))
    .eq('project_id', projectId);
  if (rowsError) return null;
  const elements = onFloors((rows ?? []) as unknown as { floor_id: string | null }[], floors);
  return {
    selectionData: { ...newFormatVersionMarker(), elements, ...(await fetchPricingSnapshot(projectId, floors)) },
    floorplanData: toStoredFloors(floors),
  };
}

/**
 * Prirazeni produktu, viceramecky a volby vykazu k danemu navrhu. Cokoli se
 * nepodari nacist (napr. databaze jeste nema sloupec), ve snimku proste chybi
 * a pri obnove se pak nemeni.
 */
async function fetchPricingSnapshot(projectId: string, floors: { id: string }[]): Promise<Record<string, unknown>> {
  const out: Record<string, unknown> = {};
  const [assignmentsRes, groupsRes, pricingRes] = await Promise.all([
    supabase.from('product_assignments').select('*').eq('project_id', projectId),
    supabase.from('mounting_groups').select('*').eq('project_id', projectId),
    supabase.from('projects').select('design_pricing').eq('id', projectId).maybeSingle(),
  ]);
  if (!assignmentsRes.error) {
    out.assignments = ((assignmentsRes.data ?? []) as Record<string, unknown>[]).map((row) => pickColumns(row, ASSIGNMENT_SNAPSHOT_COLUMNS));
  }
  if (!groupsRes.error) {
    const groups = onFloors((groupsRes.data ?? []) as unknown as ({ id: string; floor_id: string | null } & Record<string, unknown>)[], floors);
    const groupIds = groups.map((g) => g.id);
    const slotsRes = groupIds.length > 0
      ? await supabase.from('mounting_group_slots').select('*').in('mounting_group_id', groupIds)
      : { data: [], error: null };
    if (!slotsRes.error) {
      out.mountingGroups = groups.map((row) => pickColumns(row, GROUP_SNAPSHOT_COLUMNS));
      out.mountingGroupSlots = ((slotsRes.data ?? []) as Record<string, unknown>[]).map((row) => pickColumns(row, SLOT_SNAPSHOT_COLUMNS));
    }
  }
  if (!pricingRes.error && pricingRes.data) {
    out.pricing = (pricingRes.data as { design_pricing?: unknown }).design_pricing ?? null;
  }
  return out;
}

/** Co vsechno snimek verze obsahuje (pro popis ve vyberu verze). */
export function snapshotContents(selectionData: unknown): { elements: number; assignments: number | null; groups: number | null } {
  const raw = (selectionData && typeof selectionData === 'object' ? selectionData : {}) as Record<string, unknown>;
  return {
    elements: snapshotElements(selectionData).length,
    assignments: snapshotRows(raw.assignments)?.length ?? null,
    groups: snapshotRows(raw.mountingGroups)?.length ?? null,
  };
}

/**
 * Vrati novy navrh do stavu ze snimku: patra i znacky. Znacky, ktere ve snimku
 * nejsou, se smazou; ostatni se obnovi se stejnym id, takze prirazeni produktu
 * k nim zustanou. Puvodniho navrhu (floorplan_url) se nedotkne.
 */
export async function restoreDesignSnapshot(
  projectId: string,
  selectionData: unknown,
  floorplanData: unknown,
): Promise<{ error: string | null }> {
  if (!isNewFormatVersion(selectionData)) {
    return { error: 'Verze z původního návrháře nejde obnovit do nového návrhu.' };
  }
  const floors = parseStoredFloors(floorplanData);
  if (!floors || floors.length === 0) return { error: 'Verze neobsahuje žádné patro.' };
  const wanted = snapshotElements(selectionData).map((row) => pickElementColumns(row, projectId));
  const keep = new Set(wanted.map((row) => row.id as string));

  const { data: proj } = await supabase.from('projects').select('design_floors').eq('id', projectId).maybeSingle();
  const currentFloors = parseStoredFloors(proj?.design_floors) ?? [];
  const { data: current, error: readError } = await supabase
    .from('project_design_elements')
    .select('id, floor_id')
    .eq('project_id', projectId);
  if (readError) return { error: readError.message };

  // Nejdriv znacky (nejspis selze tady, napr. kdyz typ znacky uz neexistuje),
  // teprve potom patra a mazani, aby se pri chybe nic nerozbilo.
  if (wanted.length > 0) {
    const { error } = await supabase.from('project_design_elements').upsert(wanted, { onConflict: 'id' });
    if (error) return { error: `Značky se nepodařilo obnovit: ${error.message}` };
  }
  const saved = await saveDesignFloors(projectId, floors);
  if (saved.error) return saved;

  const removable = onFloors((current ?? []) as { id: string; floor_id: string | null }[], [...currentFloors, ...floors])
    .filter((row) => !keep.has(row.id))
    .map((row) => row.id);
  if (removable.length > 0) {
    const { error } = await supabase.from('project_design_elements').delete().in('id', removable);
    if (error) return { error: `Přebytečné značky se nepodařilo odstranit: ${error.message}` };
  }
  return restorePricingSnapshot(projectId, selectionData as Record<string, unknown>, [...currentFloors, ...floors]);
}

/**
 * Vrati prirazeni produktu, viceramecky a volby vykazu do stavu ze snimku.
 * Starsi snimky (faze 1) tyto casti nemaji; co ve snimku neni, zustane, jak je.
 */
async function restorePricingSnapshot(
  projectId: string,
  snapshot: Record<string, unknown>,
  designFloors: { id: string }[],
): Promise<{ error: string | null }> {
  const assignments = snapshotRows(snapshot.assignments);
  if (assignments) {
    const wanted = assignments.map((row) => ({ ...pickColumns(row, ASSIGNMENT_SNAPSHOT_COLUMNS), project_id: projectId }));
    const keep = new Set(wanted.map((row) => (row as { id?: unknown }).id as string));
    const { data: current, error: readError } = await supabase.from('product_assignments').select('id').eq('project_id', projectId);
    if (readError) return { error: `Přiřazení produktů se nepodařilo obnovit: ${readError.message}` };
    if (wanted.length > 0) {
      const { error } = await supabase.from('product_assignments').upsert(wanted, { onConflict: 'id' });
      if (error) return { error: `Přiřazení produktů se nepodařilo obnovit: ${error.message}` };
    }
    const extra = ((current ?? []) as { id: string }[]).map((row) => row.id).filter((id) => !keep.has(id));
    if (extra.length > 0) {
      const { error } = await supabase.from('product_assignments').delete().in('id', extra);
      if (error) return { error: `Novější přiřazení produktů se nepodařilo odstranit: ${error.message}` };
    }
  }

  const groups = snapshotRows(snapshot.mountingGroups);
  const slots = snapshotRows(snapshot.mountingGroupSlots);
  if (groups && slots) {
    const wantedGroups = groups.map((row) => ({ ...pickColumns(row, GROUP_SNAPSHOT_COLUMNS), project_id: projectId }));
    const keep = new Set(wantedGroups.map((row) => (row as { id?: unknown }).id as string));
    const { data: current, error: readError } = await supabase.from('mounting_groups').select('id, floor_id').eq('project_id', projectId);
    if (readError) return { error: `Vícerámečky se nepodařilo obnovit: ${readError.message}` };
    if (wantedGroups.length > 0) {
      const { error } = await supabase.from('mounting_groups').upsert(wantedGroups, { onConflict: 'id' });
      if (error) return { error: `Vícerámečky se nepodařilo obnovit: ${error.message}` };
      const wantedSlots = slots
        .filter((row) => keep.has(row.mounting_group_id as string))
        .map((row) => pickColumns(row, SLOT_SNAPSHOT_COLUMNS));
      const { error: clearError } = await supabase.from('mounting_group_slots').delete().in('mounting_group_id', [...keep]);
      if (clearError) return { error: `Vícerámečky se nepodařilo obnovit: ${clearError.message}` };
      if (wantedSlots.length > 0) {
        const { error: slotError } = await supabase.from('mounting_group_slots').insert(wantedSlots);
        if (slotError) return { error: `Pozice ve vícerámečcích se nepodařilo obnovit: ${slotError.message}` };
      }
    }
    const extra = onFloors((current ?? []) as { id: string; floor_id: string | null }[], designFloors)
      .map((row) => row.id)
      .filter((id) => !keep.has(id));
    if (extra.length > 0) {
      const { error } = await supabase.from('mounting_groups').delete().in('id', extra);
      if (error) return { error: `Novější vícerámečky se nepodařilo odstranit: ${error.message}` };
    }
  }

  if ('pricing' in snapshot) {
    const { error } = await supabase.from('projects').update({ design_pricing: snapshot.pricing ?? null }).eq('id', projectId);
    // Databaze bez sloupce design_pricing (pred migraci S38) neni duvod obnovu shodit.
    if (error && error.code !== 'PGRST204' && error.code !== '42703') {
      return { error: `Volby výkazu se nepodařilo obnovit: ${error.message}` };
    }
  }
  return { error: null };
}
