/**
 * Stav návrhu na stavbě: schválená verze, zvýraznění změn proti ní a uložení
 * verze ze stavby s přepočtem víceprací.
 */
import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  SiteDesignError, baselineElements, computeSiteLineChanges, countSiteVersions, listBaselineCandidates,
  resolveSiteBaseline, saveDesignVersion, setSiteBaseline, syncSiteViceprace,
  type SiteBaseVersion, type SiteBaseline, type SiteVicepraceResult,
} from '../lib/siteDesign/siteData';
import { diffSiteElements, type SiteElementLike, type SiteLineChange } from '../lib/siteDesign/siteDiff';

export type SiteStatus = 'off' | 'loading' | 'ready' | 'needs-baseline' | 'error';

export interface SiteSaveResult {
  version: SiteBaseVersion;
  changes: SiteLineChange[];
  viceprace: SiteVicepraceResult;
}

export function versionTitle(v: { version_number: number; label: string }): string {
  return `V${v.version_number}${v.label ? ` – ${v.label}` : ''}`;
}

export function useSiteDesign(projectId: string | undefined, enabled: boolean, current: SiteElementLike[]) {
  const [status, setStatus] = useState<SiteStatus>(enabled ? 'loading' : 'off');
  const [error, setError] = useState('');
  const [baseline, setBaseline] = useState<SiteBaseline | null>(null);
  const [candidates, setCandidates] = useState<SiteBaseVersion[]>([]);
  const [saving, setSaving] = useState(false);

  const load = useCallback(async () => {
    if (!enabled || !projectId) { setStatus('off'); return; }
    setStatus('loading');
    try {
      const found = await resolveSiteBaseline(projectId);
      if (found) {
        setBaseline(found);
        setStatus('ready');
      } else {
        setCandidates(await listBaselineCandidates(projectId));
        setStatus('needs-baseline');
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Schválenou verzi se nepodařilo načíst.');
      setStatus('error');
    }
  }, [enabled, projectId]);

  useEffect(() => { void load(); }, [load]);

  const base = useMemo(() => (baseline ? baselineElements(baseline) : []), [baseline]);
  // Bez schválené verze není s čím srovnávat: nic se nezvýrazní.
  const diff = useMemo(
    () => (baseline ? diffSiteElements(base, current) : { changes: new Map(), removed: [] }),
    [baseline, base, current],
  );
  const counts = useMemo(() => {
    let added = 0; let changed = 0; let moved = 0;
    for (const kind of diff.changes.values()) {
      if (kind === 'added') added++; else if (kind === 'changed') changed++; else moved++;
    }
    return { added, changed, moved, removed: diff.removed.length };
  }, [diff]);

  const chooseBaseline = useCallback(async (versionId: string) => {
    if (!projectId) return;
    await setSiteBaseline(projectId, versionId);
    await load();
  }, [projectId, load]);

  /** Současný návrh se uloží jako verze a stane se schválenou pro stavbu. */
  const baselineFromCurrent = useCallback(async (userId: string | null) => {
    if (!projectId) return;
    const version = await saveDesignVersion(projectId, 'design', 'Schválená pro realizaci', userId);
    await setSiteBaseline(projectId, version.id);
    await load();
  }, [projectId, load]);

  /** Uloží verzi „Stavba N“ a přepočítá průběžné vícepráce. */
  const saveSiteVersion = useCallback(async (userId: string | null): Promise<SiteSaveResult> => {
    if (!projectId || !baseline) throw new SiteDesignError('Chybí schválená verze návrhu.');
    setSaving(true);
    try {
      const n = (await countSiteVersions(projectId)) + 1;
      const date = new Date().toLocaleDateString('cs-CZ');
      const version = await saveDesignVersion(projectId, 'site', `Stavba ${n} (${date})`, userId);
      const changes = await computeSiteLineChanges(projectId, baseline);
      const viceprace = await syncSiteViceprace({
        projectId,
        changes,
        versionId: version.id,
        versionLabel: version.label,
        baselineLabel: versionTitle(baseline.version),
        userId,
      });
      return { version, changes, viceprace };
    } finally {
      setSaving(false);
    }
  }, [projectId, baseline]);

  return {
    status, error, baseline, candidates, diff, counts, saving,
    reload: load, chooseBaseline, baselineFromCurrent, saveSiteVersion,
  };
}
