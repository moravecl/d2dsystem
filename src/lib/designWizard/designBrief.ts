/**
 * Uložení zadání návrhu (obory, úroveň, chytrá domácnost) u projektu.
 *
 * Zadání žije ve sloupci projects.design_brief (migrace S41). Dokud migrace
 * v databázi není, průvodce funguje dál: zadání si pamatuje prohlížeč a
 * uživatel dostane upozornění, že se mezi zařízeními nepřenese.
 */
import { supabase } from '../supabase';
import { DEFAULT_BRIEF, parseBrief, type DesignBrief } from './roomStandards';

export const MISSING_BRIEF_COLUMN_MESSAGE =
  'Zadání se zatím ukládá jen v tomto prohlížeči. Aby se ukládalo k projektu, spusťte v SQL editoru migraci S41.';

const localKey = (projectId: string) => `d2d-design-brief:${projectId}`;

function isMissingColumn(error: { message?: string; code?: string }): boolean {
  return error.code === 'PGRST204' || error.code === '42703' || /design_brief/.test(error.message ?? '');
}

function readLocal(projectId: string): DesignBrief | null {
  try {
    const raw = localStorage.getItem(localKey(projectId));
    return raw ? parseBrief(JSON.parse(raw)) : null;
  } catch {
    return null;
  }
}

function writeLocal(projectId: string, brief: DesignBrief): void {
  try {
    localStorage.setItem(localKey(projectId), JSON.stringify(brief));
  } catch {
    // Plné nebo zakázané úložiště prohlížeče: zadání zůstane jen v paměti stránky.
  }
}

export interface LoadedBrief {
  brief: DesignBrief;
  /** Projekt už zadání má (uložené v databázi nebo v prohlížeči). */
  exists: boolean;
  /** Databáze sloupec nemá, ukládá se jen do prohlížeče. */
  localOnly: boolean;
}

export async function loadDesignBrief(projectId: string): Promise<LoadedBrief> {
  const { data, error } = await supabase.from('projects').select('design_brief').eq('id', projectId).maybeSingle();
  if (error) {
    const local = readLocal(projectId);
    return { brief: local ?? { ...DEFAULT_BRIEF }, exists: local !== null, localOnly: isMissingColumn(error) };
  }
  const stored = (data as { design_brief?: unknown } | null)?.design_brief;
  if (stored && typeof stored === 'object') return { brief: parseBrief(stored), exists: true, localOnly: false };
  const local = readLocal(projectId);
  return { brief: local ?? { ...DEFAULT_BRIEF }, exists: local !== null, localOnly: false };
}

export async function saveDesignBrief(projectId: string, brief: DesignBrief): Promise<{ error: string | null; localOnly: boolean }> {
  writeLocal(projectId, brief);
  const { error } = await supabase
    .from('projects')
    .update({ design_brief: brief, updated_at: new Date().toISOString() })
    .eq('id', projectId);
  if (!error) return { error: null, localOnly: false };
  if (isMissingColumn(error)) return { error: null, localOnly: true };
  return { error: error.message || 'Zadání se nepodařilo uložit.', localOnly: false };
}
