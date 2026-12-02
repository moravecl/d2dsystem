import { useState, useEffect, useCallback } from 'react';
import { supabase } from '../lib/supabase';
import { useAuth } from '../contexts/AuthContext';

export interface DesignVersion {
  id: string;
  project_id: string;
  version_number: number;
  label: string;
  description: string;
  selection_data: Record<string, unknown>;
  floorplan_data: unknown[];
  created_at: string;
  created_by: string | null;
}

/** Sloupce seznamu verzi bez obsahu (snimek navrhu ma u velkych projektu jednotky MB). */
const VERSION_LIST_COLUMNS = 'id, project_id, version_number, label, description, created_at, created_by';

interface UseDesignVersionsOptions {
  /**
   * false = nacist jen seznam verzi bez jejich obsahu (selection_data a
   * floorplan_data jsou pak prazdne). Obsah se docte, jakmile je poprve
   * potreba (napr. pri otevreni historie verzi), a uz zustane nacteny.
   */
  details?: boolean;
}

export function useDesignVersions(projectId: string | null | undefined, options: UseDesignVersionsOptions = {}) {
  const { user } = useAuth();
  const wantsDetails = options.details ?? true;
  const [versions, setVersions] = useState<DesignVersion[]>([]);
  const [loading, setLoading] = useState(true);
  const [fetched, setFetched] = useState(false);
  const [detailed, setDetailed] = useState(wantsDetails);
  const [loadedDetailed, setLoadedDetailed] = useState(false);

  useEffect(() => {
    if (wantsDetails) setDetailed(true);
  }, [wantsDetails]);

  useEffect(() => {
    if (!projectId) {
      setLoading(false);
      return;
    }
    let cancelled = false;
    setLoading(true);
    supabase
      .from('design_versions')
      .select(detailed ? '*' : VERSION_LIST_COLUMNS)
      .eq('project_id', projectId)
      .order('created_at', { ascending: false })
      .then(({ data }) => {
        if (cancelled) return;
        const rows = (data ?? []) as unknown as Partial<DesignVersion>[];
        setVersions(rows.map((row) => ({ selection_data: {}, floorplan_data: [], ...row }) as DesignVersion));
        setLoadedDetailed(detailed);
        setLoading(false);
        setFetched(true);
      });
    return () => { cancelled = true; };
  }, [projectId, detailed]);

  const createVersion = useCallback(async (params: {
    note: string;
    selectionData: Record<string, unknown>;
    floorplanData: unknown[];
  }) => {
    if (!projectId) return null;
    const nextNumber = versions.length > 0 ? Math.max(...versions.map(v => v.version_number)) + 1 : 1;
    const { data, error } = await supabase
      .from('design_versions')
      .insert({
        project_id: projectId,
        version_number: nextNumber,
        label: params.note,
        description: '',
        selection_data: params.selectionData,
        floorplan_data: params.floorplanData,
        created_by: user?.id ?? null,
      })
      .select()
      .single();
    if (error || !data) return null;
    setVersions(prev => [data as DesignVersion, ...prev]);
    return data as DesignVersion;
  }, [projectId, versions, user]);

  const loadVersion = useCallback(async (versionId: string): Promise<DesignVersion | null> => {
    const { data, error } = await supabase
      .from('design_versions')
      .select('*')
      .eq('id', versionId)
      .maybeSingle();
    if (error || !data) return null;
    return data as DesignVersion;
  }, []);

  const updateVersion = useCallback(async (versionId: string, params: {
    selectionData: Record<string, unknown>;
    floorplanData: unknown[];
  }) => {
    const { data, error } = await supabase
      .from('design_versions')
      .update({
        selection_data: params.selectionData,
        floorplan_data: params.floorplanData,
      })
      .eq('id', versionId)
      .select()
      .single();
    if (error || !data) return null;
    setVersions(prev => prev.map(v => v.id === versionId ? data as DesignVersion : v));
    return data as DesignVersion;
  }, []);

  // Dokud se obsah verzi dotahuje, seznam se tvari jako nacitany (jinak by se verze ukazaly bez obsahu).
  return { versions, loading: loading || (wantsDetails && !loadedDetailed && !!projectId), fetched, createVersion, loadVersion, updateVersion };
}
