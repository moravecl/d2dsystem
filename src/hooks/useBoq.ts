import { useCallback, useEffect, useMemo, useState } from 'react';
import { supabase } from '../lib/supabase';
import type { ProductAssignment } from '../types/designElements';
import { boqInputFrom, loadBoqData } from '../lib/designBoqLoader';
import type { BoqData } from '../lib/designBoqLoader';
import { DEFAULT_ORG_PRICING, computeBoq, resolvePricing } from '../lib/designPricing';
import { useProjectPricing } from './useDesignPricing';

/**
 * Vykaz jednoho projektu k uprave: nactena data, prubezne pocitany vykaz
 * a zmeny, ktere se hned ukladaji (produkt k typu znacky, vyjimka u znacky,
 * volby vypoctu, vypnute a prepsane polozky).
 */
export function useBoq(projectId: string | undefined) {
  const [data, setData] = useState<BoqData | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const projectPricing = useProjectPricing(projectId);

  const reload = useCallback(async () => {
    if (!projectId) { setLoading(false); return; }
    setLoading(true);
    setLoadError(null);
    try {
      setData(await loadBoqData(projectId));
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : 'Výkaz se nepodařilo načíst.');
    } finally {
      setLoading(false);
    }
  }, [projectId]);

  useEffect(() => { void reload(); }, [reload]);

  const effective = useMemo(
    () => resolvePricing(projectPricing.pricing, data?.settings ?? DEFAULT_ORG_PRICING),
    [projectPricing.pricing, data?.settings],
  );

  const boq = useMemo(
    () => (data ? computeBoq(boqInputFrom(data, projectPricing.pricing)) : null),
    [data, projectPricing.pricing],
  );

  /**
   * Nastavi nebo zrusi (productId = null) prirazeni produktu: k typu znacky
   * v celem projektu, nebo jako vyjimku u jedne znacky.
   */
  const setProduct = useCallback(async (
    target: { kind: 'type'; typeId: string } | { kind: 'element'; elementId: string },
    productId: string | null,
  ): Promise<{ error: string | null }> => {
    if (!projectId || !data) return { error: 'Výkaz není načtený.' };
    const scope = target.kind === 'type' ? 'project' : 'element';
    const scopeRefId = target.kind === 'type' ? null : target.elementId;
    const elementTypeId = target.kind === 'type' ? target.typeId : null;
    const existing = data.assignments.find(
      (a) => a.scope === scope && a.scope_ref_id === scopeRefId && a.element_type_id === elementTypeId,
    );

    if (productId === null) {
      if (!existing) return { error: null };
      const { error } = await supabase.from('product_assignments').delete().eq('id', existing.id);
      if (error) return { error: error.message };
      setData((prev) => (prev ? { ...prev, assignments: prev.assignments.filter((a) => a.id !== existing.id) } : prev));
      return { error: null };
    }

    if (existing) {
      const { data: row, error } = await supabase
        .from('product_assignments')
        .update({ product_id: productId, assignment_type: 'manual', updated_at: new Date().toISOString() })
        .eq('id', existing.id)
        .select()
        .maybeSingle();
      if (error) return { error: error.message };
      if (!row) return { error: 'Přiřazení se nepodařilo uložit.' };
      setData((prev) => (prev ? { ...prev, assignments: prev.assignments.map((a) => (a.id === existing.id ? row as ProductAssignment : a)) } : prev));
      return { error: null };
    }

    const { data: row, error } = await supabase
      .from('product_assignments')
      .insert({
        project_id: projectId,
        scope,
        scope_ref_id: scopeRefId,
        element_type_id: elementTypeId,
        product_id: productId,
        assignment_type: 'manual',
      })
      .select()
      .single();
    if (error || !row) return { error: error?.message ?? 'Přiřazení se nepodařilo uložit.' };
    setData((prev) => (prev ? { ...prev, assignments: [...prev.assignments, row as ProductAssignment] } : prev));
    return { error: null };
  }, [projectId, data]);

  return {
    data,
    boq,
    effective,
    loading: loading || projectPricing.loading,
    loadError,
    missingSchema: (data?.missingSchema ?? false) || projectPricing.missingSchema,
    pricing: projectPricing.pricing,
    pricingSaveError: projectPricing.saveError,
    updatePricing: projectPricing.update,
    setOverride: projectPricing.setOverride,
    flushPricing: projectPricing.flush,
    setProduct,
    reload,
  };
}
