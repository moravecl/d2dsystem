/**
 * Návrh na stavbě: schválená verze, uložení verze ze stavby a průběžný návrh
 * víceprací (migrace S43).
 */
import { supabase } from '../supabase';
import { computeBoq } from '../designPricing';
import { boqDataFromSnapshot, boqInputFrom, loadBoqData } from '../designBoqLoader';
import { fetchDesignSnapshot, snapshotElements } from '../projectFloors';
import {
  committedFromItems, diffBoqLines, itemsAmount, siteComparableLines, siteVicepraceItems,
  type SiteElementLike, type SiteLineChange, type SiteVicepraceItem,
} from './siteDiff';

export interface SiteBaseVersion {
  id: string;
  version_number: number;
  label: string;
  created_at: string;
  kind: string;
}

export interface SiteBaseline {
  version: SiteBaseVersion & { selection_data: unknown; floorplan_data: unknown };
  /** Odkud se vzala: uložená u projektu, nebo ze schválené nabídky. */
  source: 'stored' | 'quote';
}

const VERSION_COLUMNS = 'id, version_number, label, created_at, kind, selection_data, floorplan_data';

export class SiteDesignError extends Error {}

function isMissingColumn(error: { code?: string; message?: string } | null): boolean {
  return !!error && (error.code === '42703' || error.code === 'PGRST204' || /column .* does not exist|Could not find/.test(error.message ?? ''));
}

const MIGRATION_HINT = 'Databáze ještě nemá úpravy pro návrh na stavbě (migrace S43).';

async function loadVersion(id: string): Promise<SiteBaseline['version'] | null> {
  const { data } = await supabase.from('design_versions').select(VERSION_COLUMNS).eq('id', id).maybeSingle();
  return (data as SiteBaseline['version'] | null) ?? null;
}

/**
 * Schválená verze pro stavbu: uložená u projektu, jinak verze, ze které
 * vznikla schválená nabídka (a ta se u projektu uloží). Null = je potřeba ji
 * vybrat ručně.
 */
export async function resolveSiteBaseline(projectId: string): Promise<SiteBaseline | null> {
  const { data: proj, error } = await supabase.from('projects').select('site_base_version_id').eq('id', projectId).maybeSingle();
  if (error) {
    if (isMissingColumn(error)) throw new SiteDesignError(MIGRATION_HINT);
    throw new SiteDesignError('Projekt se nepodařilo načíst.');
  }
  const storedId = (proj as { site_base_version_id?: string | null } | null)?.site_base_version_id;
  if (storedId) {
    const version = await loadVersion(storedId);
    if (version) return { version, source: 'stored' };
  }

  const { data: quotes } = await supabase
    .from('project_quotes')
    .select('id, status, source_metadata, updated_at, created_at')
    .eq('project_id', projectId)
    .eq('status', 'approved')
    .order('updated_at', { ascending: false });
  for (const q of (quotes ?? []) as { source_metadata?: { designVersionId?: string } | null }[]) {
    const versionId = q.source_metadata?.designVersionId;
    if (!versionId) continue;
    const version = await loadVersion(versionId);
    if (!version) continue;
    await setSiteBaseline(projectId, version.id);
    return { version, source: 'quote' };
  }
  return null;
}

export async function setSiteBaseline(projectId: string, versionId: string): Promise<void> {
  const { error } = await supabase.from('projects').update({ site_base_version_id: versionId }).eq('id', projectId);
  if (error) throw new SiteDesignError(isMissingColumn(error) ? MIGRATION_HINT : `Schválenou verzi se nepodařilo uložit: ${error.message}`);
}

/** Verze návrhu, ze kterých jde schválenou vybrat ručně (nejnovější první). */
export async function listBaselineCandidates(projectId: string): Promise<SiteBaseVersion[]> {
  const { data } = await supabase
    .from('design_versions')
    .select('id, version_number, label, created_at, kind')
    .eq('project_id', projectId)
    .order('created_at', { ascending: false });
  return ((data ?? []) as SiteBaseVersion[]).filter((v) => (v.kind ?? 'design') === 'design');
}

/** Uloží současný návrh jako verzi; kind 'site' = úprava v realizaci. */
export async function saveDesignVersion(projectId: string, kind: 'design' | 'site', label: string, userId: string | null): Promise<SiteBaseVersion> {
  const snapshot = await fetchDesignSnapshot(projectId);
  if (!snapshot) throw new SiteDesignError('Návrh se nepodařilo načíst, verze se neuložila.');
  const { data: last } = await supabase
    .from('design_versions')
    .select('version_number')
    .eq('project_id', projectId)
    .order('version_number', { ascending: false })
    .limit(1)
    .maybeSingle();
  const nextNumber = ((last as { version_number?: number } | null)?.version_number ?? 0) + 1;
  const { data, error } = await supabase
    .from('design_versions')
    .insert({
      project_id: projectId,
      version_number: nextNumber,
      label,
      description: '',
      kind,
      selection_data: snapshot.selectionData,
      floorplan_data: snapshot.floorplanData,
      created_by: userId,
    })
    .select('id, version_number, label, created_at, kind')
    .single();
  if (error || !data) {
    throw new SiteDesignError(isMissingColumn(error) ? MIGRATION_HINT : `Verzi se nepodařilo uložit: ${error?.message ?? ''}`);
  }
  return data as SiteBaseVersion;
}

/** Počet verzí ze stavby (pro název „Stavba N“). */
export async function countSiteVersions(projectId: string): Promise<number> {
  const { count } = await supabase
    .from('design_versions')
    .select('id', { count: 'exact', head: true })
    .eq('project_id', projectId)
    .eq('kind', 'site');
  return count ?? 0;
}

/** Značky schválené verze pro zvýraznění změn v plánu. */
export function baselineElements(baseline: SiteBaseline): SiteElementLike[] {
  return snapshotElements(baseline.version.selection_data).map((row) => ({
    id: row.id as string,
    element_type_id: String(row.element_type_id ?? ''),
    floor_id: (row.floor_id as string | null) ?? null,
    x: Number(row.x) || 0,
    y: Number(row.y) || 0,
    quantity: Number(row.quantity) || 1,
    rotation: Number(row.rotation) || 0,
    params: row.params ?? null,
    circuit_id: (row.circuit_id as string | null) ?? null,
    mounting_height: (row.mounting_height as string | null) ?? null,
    label: (row.label as string | null) ?? null,
  }));
}

/** Řádky výkazu, které se proti schválené verzi změnily (podle současného stavu v databázi). */
export async function computeSiteLineChanges(projectId: string, baseline: SiteBaseline): Promise<SiteLineChange[]> {
  const live = await loadBoqData(projectId);
  const current = computeBoq(boqInputFrom(live));
  const baseData = boqDataFromSnapshot(live, baseline.version.selection_data, baseline.version.floorplan_data);
  const base = computeBoq(boqInputFrom(baseData));
  return diffBoqLines(siteComparableLines(base), siteComparableLines(current));
}

export interface SiteVicepraceResult {
  vicepraceId: string | null;
  items: SiteVicepraceItem[];
  amount: number;
}

export const SITE_VICEPRACE_TITLE = 'Vícepráce ze stavby';

/**
 * Průběžný návrh víceprací ze stavby: jeden rozpracovaný (stav Koncept) na
 * projekt. Obsahuje rozdíl proti schválené verzi bez toho, co už je
 * v dřívějších návrzích ze stavby, které byly odeslány ke schválení.
 */
export async function syncSiteViceprace(opts: {
  projectId: string;
  changes: SiteLineChange[];
  versionId: string;
  versionLabel: string;
  baselineLabel: string;
  userId: string | null;
}): Promise<SiteVicepraceResult> {
  const { data: rows, error } = await supabase
    .from('viceprace')
    .select('id, status, created_at')
    .eq('project_id', opts.projectId)
    .eq('source', 'site_design')
    .order('created_at', { ascending: false });
  if (error) throw new SiteDesignError(isMissingColumn(error) ? MIGRATION_HINT : `Vícepráce se nepodařilo načíst: ${error.message}`);
  const list = (rows ?? []) as { id: string; status: string }[];
  const draft = list.find((v) => v.status === 'draft') ?? null;
  const sentIds = list.filter((v) => v.status !== 'draft' && v.status !== 'rejected').map((v) => v.id);

  let committed = new Map();
  if (sentIds.length > 0) {
    const { data: sentItems } = await supabase
      .from('viceprace_items')
      .select('line_key, name, unit, quantity, unit_price')
      .in('viceprace_id', sentIds);
    committed = committedFromItems((sentItems ?? []) as { line_key: string | null; name: string; unit: string; quantity: number; unit_price: number }[]);
  }

  const items = siteVicepraceItems(opts.changes, committed, true);
  const amount = itemsAmount(items);
  const description = `Změny materiálu z návrhu na stavbě (${opts.versionLabel}) proti schválené verzi ${opts.baselineLabel}. Návrh se při každém uložení na stavbě přepočítá; ke schválení ho pošlete změnou stavu.`;

  if (items.length === 0) {
    if (draft) {
      await supabase.from('viceprace_items').delete().eq('viceprace_id', draft.id);
      await supabase.from('viceprace').delete().eq('id', draft.id);
    }
    return { vicepraceId: null, items, amount: 0 };
  }

  let vicepraceId = draft?.id ?? null;
  if (vicepraceId) {
    const { error: upError } = await supabase.from('viceprace').update({
      amount, description, design_version_id: opts.versionId, updated_at: new Date().toISOString(),
    }).eq('id', vicepraceId);
    if (upError) throw new SiteDesignError(`Vícepráce se nepodařilo upravit: ${upError.message}`);
    const { error: delError } = await supabase.from('viceprace_items').delete().eq('viceprace_id', vicepraceId);
    if (delError) throw new SiteDesignError(`Položky víceprací se nepodařilo upravit: ${delError.message}`);
  } else {
    const { data: created, error: insError } = await supabase.from('viceprace').insert({
      project_id: opts.projectId,
      title: SITE_VICEPRACE_TITLE,
      description,
      requested_by: 'Úpravy na stavbě',
      status: 'draft',
      amount,
      source: 'site_design',
      design_version_id: opts.versionId,
      created_by: opts.userId,
    }).select('id').single();
    if (insError || !created) throw new SiteDesignError(`Vícepráce se nepodařilo založit: ${insError?.message ?? ''}`);
    vicepraceId = (created as { id: string }).id;
  }
  const { error: itemsError } = await supabase.from('viceprace_items').insert(
    items.map((it) => ({ ...it, viceprace_id: vicepraceId })),
  );
  if (itemsError) throw new SiteDesignError(`Položky víceprací se nepodařilo uložit: ${itemsError.message}`);
  return { vicepraceId, items, amount };
}
