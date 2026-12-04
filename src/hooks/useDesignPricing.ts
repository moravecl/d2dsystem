import { useCallback, useEffect, useRef, useState } from 'react';
import { supabase } from '../lib/supabase';
import { useOrganization } from '../contexts/OrganizationContext';
import {
  DEFAULT_ORG_PRICING,
  EMPTY_PROJECT_PRICING,
  missingTemplates,
  overrideHasContent,
  parseOrgPricing,
  parsePricingRule,
  parseProjectPricing,
} from '../lib/designPricing';
import type { LineOverride, OrgPricingSettings, PricingRule, ProjectPricing, RuleDraft } from '../lib/designPricing';

export const MISSING_PRICING_MESSAGE =
  'Databáze ještě nemá tabulky pro výkaz a pravidla doplňků. Spusťte v SQL editoru migraci S38 a zkuste to znovu.';

interface DbError { message?: string; code?: string }

/** Chybi tabulka nebo sloupec z migrace S38? */
function isMissingSchema(error: DbError | null | undefined): boolean {
  if (!error) return false;
  const code = error.code ?? '';
  const message = error.message ?? '';
  return code === 'PGRST205' || code === 'PGRST204' || code === '42P01' || code === '42703'
    || /design_pricing/.test(message) && /(does not exist|could not find|schema cache)/i.test(message);
}

function describeError(error: DbError, fallback: string): string {
  return isMissingSchema(error) ? MISSING_PRICING_MESSAGE : (error.message || fallback);
}

const RULE_COLUMNS = [
  'name', 'is_active', 'sort_order', 'trigger_kind', 'trigger_refs', 'section', 'product_id', 'material_id',
  'unit', 'unit_price', 'unit_cost', 'time_hours', 'quantity_mode', 'quantity', 'per_n', 'template_key', 'condition',
] as const;

function ruleRow(draft: RuleDraft): Record<string, unknown> {
  const row: Record<string, unknown> = {};
  for (const column of RULE_COLUMNS) row[column] = draft[column];
  return row;
}

/**
 * Pravidla doplnku a vychozi nastaveni vypoctu firmy. Cist muze kazdy clen
 * firmy (vykaz v projektu), menit jen administrator.
 */
export function usePricingRules() {
  const { organization } = useOrganization();
  const orgId = organization?.id ?? null;
  const [rules, setRules] = useState<PricingRule[]>([]);
  const [settings, setSettings] = useState<OrgPricingSettings>({ ...DEFAULT_ORG_PRICING });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [missingSchema, setMissingSchema] = useState(false);

  const reload = useCallback(async () => {
    setLoading(true);
    setError(null);
    const [rulesRes, settingsRes] = await Promise.all([
      supabase.from('design_pricing_rules').select('*').order('sort_order').order('name'),
      supabase.from('design_pricing_settings').select('*').limit(1).maybeSingle(),
    ]);
    const missing = isMissingSchema(rulesRes.error) || isMissingSchema(settingsRes.error);
    setMissingSchema(missing);
    if (rulesRes.error) {
      setRules([]);
      setError(describeError(rulesRes.error, 'Pravidla se nepodařilo načíst.'));
    } else {
      setRules(((rulesRes.data ?? []) as Record<string, unknown>[]).map(parsePricingRule));
    }
    setSettings(settingsRes.error ? { ...DEFAULT_ORG_PRICING } : parseOrgPricing(settingsRes.data));
    setLoading(false);
  }, []);

  useEffect(() => { void reload(); }, [reload]);

  const saveRule = useCallback(async (draft: RuleDraft, id?: string): Promise<{ error: string | null }> => {
    if (id) {
      const { data, error: err } = await supabase
        .from('design_pricing_rules')
        .update({ ...ruleRow(draft), updated_at: new Date().toISOString() })
        .eq('id', id)
        .select()
        .maybeSingle();
      if (err) return { error: describeError(err, 'Pravidlo se nepodařilo uložit.') };
      if (!data) return { error: 'Pravidlo se nepodařilo uložit. Pravidla může měnit jen administrátor.' };
      const saved = parsePricingRule(data as Record<string, unknown>);
      setRules((prev) => prev.map((r) => (r.id === id ? saved : r)));
      return { error: null };
    }
    const { data, error: err } = await supabase
      .from('design_pricing_rules')
      .insert({ ...ruleRow(draft), ...(orgId ? { organization_id: orgId } : {}) })
      .select()
      .single();
    if (err || !data) return { error: describeError(err ?? {}, 'Pravidlo se nepodařilo založit.') };
    setRules((prev) => [...prev, parsePricingRule(data as Record<string, unknown>)]);
    return { error: null };
  }, [orgId]);

  const removeRule = useCallback(async (id: string): Promise<{ error: string | null }> => {
    const { error: err } = await supabase.from('design_pricing_rules').delete().eq('id', id);
    if (err) return { error: describeError(err, 'Pravidlo se nepodařilo smazat.') };
    setRules((prev) => prev.filter((r) => r.id !== id));
    return { error: null };
  }, []);

  const toggleRule = useCallback(async (id: string, isActive: boolean): Promise<{ error: string | null }> => {
    const { data, error: err } = await supabase
      .from('design_pricing_rules')
      .update({ is_active: isActive, updated_at: new Date().toISOString() })
      .eq('id', id)
      .select('id')
      .maybeSingle();
    if (err) return { error: describeError(err, 'Pravidlo se nepodařilo změnit.') };
    if (!data) return { error: 'Pravidla může měnit jen administrátor.' };
    setRules((prev) => prev.map((r) => (r.id === id ? { ...r, is_active: isActive } : r)));
    return { error: null };
  }, []);

  /** Doplni z vychozi sady pravidla, ktera firma jeste nema. */
  const loadDefaults = useCallback(async (): Promise<{ error: string | null; added: number }> => {
    const missing = missingTemplates(rules);
    if (missing.length === 0) return { error: null, added: 0 };
    const start = rules.reduce((max, r) => Math.max(max, r.sort_order), 0);
    const rows = missing.map((tpl, index) => {
      const { group: _group, ...draft } = tpl;
      void _group;
      return { ...ruleRow({ ...draft, sort_order: start + (index + 1) * 10 }), ...(orgId ? { organization_id: orgId } : {}) };
    });
    const { data, error: err } = await supabase.from('design_pricing_rules').insert(rows).select();
    if (err) return { error: describeError(err, 'Výchozí sadu se nepodařilo načíst.'), added: 0 };
    const added = ((data ?? []) as Record<string, unknown>[]).map(parsePricingRule);
    setRules((prev) => [...prev, ...added]);
    return { error: null, added: added.length };
  }, [rules, orgId]);

  const saveSettings = useCallback(async (next: OrgPricingSettings): Promise<{ error: string | null }> => {
    if (!orgId) return { error: 'Není známa firma, nastavení nejde uložit.' };
    const { error: err } = await supabase
      .from('design_pricing_settings')
      .upsert({ organization_id: orgId, ...next, updated_at: new Date().toISOString() }, { onConflict: 'organization_id' });
    if (err) return { error: describeError(err, 'Nastavení se nepodařilo uložit.') };
    setSettings(next);
    return { error: null };
  }, [orgId]);

  return { rules, settings, loading, error, missingSchema, reload, saveRule, removeRule, toggleRule, loadDefaults, saveSettings };
}

/** Volby vykazu jednoho projektu (sloupec projects.design_pricing). */
export function useProjectPricing(projectId: string | undefined) {
  const [pricing, setPricing] = useState<ProjectPricing>({ ...EMPTY_PROJECT_PRICING, heights: {}, overrides: {} });
  const [loading, setLoading] = useState(true);
  const [missingSchema, setMissingSchema] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const latest = useRef<ProjectPricing>(pricing);
  // Zapisy jdou za sebou, aby starsi ulozeni neprepsalo novejsi.
  const queue = useRef<Promise<void>>(Promise.resolve());

  useEffect(() => {
    if (!projectId) { setLoading(false); return; }
    let cancelled = false;
    setLoading(true);
    supabase.from('projects').select('design_pricing').eq('id', projectId).maybeSingle().then(({ data, error }) => {
      if (cancelled) return;
      setMissingSchema(isMissingSchema(error));
      const parsed = parseProjectPricing(error ? null : data?.design_pricing);
      latest.current = parsed;
      setPricing(parsed);
      setLoading(false);
    });
    return () => { cancelled = true; };
  }, [projectId]);

  const persist = useCallback((next: ProjectPricing) => {
    if (!projectId) return;
    latest.current = next;
    setPricing(next);
    queue.current = queue.current.then(async () => {
      // Mezitim prisla novejsi zmena: ulozi se az ta.
      if (latest.current !== next) return;
      const { error } = await supabase
        .from('projects')
        .update({ design_pricing: next, updated_at: new Date().toISOString() })
        .eq('id', projectId);
      setSaveError(error ? describeError(error, 'Volby výkazu se nepodařilo uložit.') : null);
      if (isMissingSchema(error)) setMissingSchema(true);
    });
  }, [projectId]);

  const update = useCallback((patch: Partial<Omit<ProjectPricing, 'overrides'>>) => {
    persist({ ...latest.current, ...patch });
  }, [persist]);

  /** Vypnuti nebo prepsani jednoho radku vykazu; null prepsani zrusi. */
  const setOverride = useCallback((key: string, override: LineOverride | null) => {
    const overrides = { ...latest.current.overrides };
    if (!overrideHasContent(override)) delete overrides[key];
    else overrides[key] = override as LineOverride;
    persist({ ...latest.current, overrides });
  }, [persist]);

  /** Pocka na dokonceni rozpracovanych zapisu (pred vytvorenim nabidky). */
  const flush = useCallback(() => queue.current, []);

  return { pricing, loading, missingSchema, saveError, update, setOverride, flush };
}
