import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import {
  AlertTriangle, ArrowLeft, Check, ChevronDown, ChevronRight, FileText, Info, Layers, Package, Settings2,
} from 'lucide-react';
import { supabase } from '../../lib/supabase';
import { useHeader } from '../../contexts/HeaderContext';
import { useOrganization } from '../../contexts/OrganizationContext';
import { useToast } from '../../components/ui/Toast';
import { useBoq } from '../../hooks/useBoq';
import { useDesignVersions } from '../../hooks/useDesignVersions';
import { MISSING_PRICING_MESSAGE } from '../../hooks/useDesignPricing';
import DesignWorkflowStepper, { type WorkflowStep } from '../../components/editor/DesignWorkflowStepper';
import ElementTypeGlyph from '../../components/editor/ElementTypeGlyph';
import BoqLineRow from '../../components/boq/BoqLineRow';
import ProductPickerModal from '../../components/boq/ProductPickerModal';
import {
  BOQ_SECTIONS, CABLE_MODES, DEVICE_SOURCE_LABELS, LABOR_MODES,
  boqToQuoteSections, boqUnassignedItems, formatQuantity,
} from '../../lib/designPricing';
import type { BoqLine, BoqSection, BoqTypeRow, BoqWarning } from '../../lib/designPricing';
import { disciplineName } from '../../lib/designDisciplines';
import { DEFAULT_WALL_KIND, WALL_KINDS, boxKindName, isWallKind } from '../../lib/designWalls';
import { fetchDesignSnapshot } from '../../lib/projectFloors';
import { saveQuoteDirectly } from '../../lib/quoteDirectSave';
import { calcItemTotal, calcSectionTotal } from '../../components/catalog/quoteHelpers';
import { formatKc, formatKcRounded, plural } from '../../lib/money';
import { getCategoryColor } from '../../types/designElements';
import type { Product } from '../../types/database';

type Tab = 'boq' | 'quote';

type PickerTarget =
  | { kind: 'type'; row: BoqTypeRow }
  | { kind: 'element'; row: BoqTypeRow; elementId: string; label: string };

interface LastQuote {
  version: number;
  created_at: string;
  total_selling: number | null;
}

function parseNumber(text: string): number | null {
  const trimmed = text.trim();
  if (!trimmed) return null;
  const value = Number(trimmed.replace(/\s/g, '').replace(',', '.'));
  return Number.isFinite(value) && value >= 0 ? value : null;
}

/** Ciselne pole, ktere se ulozi az pri opusteni; prazdne = vychozi hodnota firmy. */
function NumberField({ value, placeholder, suffix, label, onCommit }: {
  value: number | null;
  placeholder?: string;
  suffix: string;
  label: string;
  onCommit: (value: number | null) => void;
}) {
  const [text, setText] = useState(value === null ? '' : formatQuantity(value));
  useEffect(() => { setText(value === null ? '' : formatQuantity(value)); }, [value]);
  return (
    <label className="inline-flex items-center gap-2 text-xs text-slate-400">
      <span>{label}</span>
      <input
        value={text}
        onChange={(e) => setText(e.target.value)}
        onBlur={() => {
          const parsed = parseNumber(text);
          if (text.trim() && parsed === null) { setText(value === null ? '' : formatQuantity(value)); return; }
          if (parsed !== value) onCommit(parsed);
        }}
        onKeyDown={(e) => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur(); }}
        inputMode="decimal"
        placeholder={placeholder}
        className="w-24 px-2 py-1.5 rounded-lg bg-white/[0.06] border border-white/10 text-sm text-right text-white placeholder-slate-500 focus:outline-none focus:ring-2 focus:ring-blue-500/30"
      />
      <span>{suffix}</span>
    </label>
  );
}

function Segmented<T extends string>({ options, value, isDefault, onChange, label }: {
  options: { id: T; name: string; hint: string }[];
  value: T;
  isDefault: boolean;
  onChange: (value: T) => void;
  label: string;
}) {
  return (
    <div role="radiogroup" aria-label={label} className="inline-flex flex-wrap gap-1">
      {options.map((option) => (
        <button
          key={option.id}
          type="button"
          role="radio"
          aria-checked={value === option.id}
          title={option.hint}
          onClick={() => onChange(option.id)}
          className={`px-3 py-1.5 rounded-lg text-xs font-extrabold transition ${
            value === option.id
              ? 'bg-blue-600 text-white'
              : 'bg-white/[0.06] text-slate-400 hover:text-white hover:bg-white/[0.1]'
          }`}
        >
          {option.name}
          {value === option.id && isDefault && <span className="ml-1 font-medium opacity-70">(výchozí)</span>}
        </button>
      ))}
    </div>
  );
}

const WARNING_STYLE: Record<BoqWarning['severity'], string> = {
  error: 'bg-red-500/10 border-red-500/20 text-red-300',
  warning: 'bg-amber-500/10 border-amber-500/20 text-amber-300',
  info: 'bg-white/[0.03] border-white/10 text-slate-300',
};

export default function DesignBoqPage() {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const highlightRuleId = searchParams.get('pravidlo');
  const { setConfig } = useHeader();
  const { isAdmin } = useOrganization();
  const { toast } = useToast();

  const {
    data, boq, effective, loading, loadError, missingSchema, pricing, pricingSaveError,
    updatePricing, setOverride, flushPricing, setProduct,
  } = useBoq(id);
  const { createVersion, loading: versionsLoading } = useDesignVersions(id, { details: false });

  const [projectName, setProjectName] = useState<string>('');
  const [lastQuote, setLastQuote] = useState<LastQuote | null>(null);
  const [quotesCount, setQuotesCount] = useState(0);
  const [tab, setTab] = useState<Tab>('boq');
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  const [picker, setPicker] = useState<PickerTarget | null>(null);
  const [linking, setLinking] = useState<BoqLine | null>(null);
  const [showAllWarnings, setShowAllWarnings] = useState(false);
  const [confirmQuote, setConfirmQuote] = useState(false);
  const [saving, setSaving] = useState(false);
  const [colorText, setColorText] = useState('');

  useEffect(() => {
    if (!id) return;
    supabase.from('projects').select('name').eq('id', id).maybeSingle().then(({ data: proj }) => setProjectName(proj?.name ?? ''));
    supabase
      .from('project_quotes')
      .select('version, created_at, total_selling', { count: 'exact' })
      .eq('project_id', id)
      .order('created_at', { ascending: false })
      .limit(1)
      .then(({ data: rows, count }) => {
        setQuotesCount(count ?? rows?.length ?? 0);
        setLastQuote(((rows ?? [])[0] as LastQuote | undefined) ?? null);
      });
  }, [id]);

  useEffect(() => {
    setConfig({
      breadcrumbs: [
        { label: 'Projekty', href: '/projekty' },
        { label: projectName || '…', href: id ? `/projekty/${id}` : undefined },
        { label: 'Výkaz a nabídka' },
      ],
    });
    return () => setConfig({ breadcrumbs: [] });
  }, [setConfig, projectName, id]);

  useEffect(() => { setColorText(pricing.colorName ?? ''); }, [pricing.colorName]);
  useEffect(() => { if (pricingSaveError) toast(pricingSaveError, 'error'); }, [pricingSaveError, toast]);

  const productById = useMemo(() => new Map((data?.products ?? []).map((p) => [p.id, p])), [data?.products]);
  const typeById = useMemo(() => new Map((data?.types ?? []).map((t) => [t.id, t])), [data?.types]);
  const seriesOptions = useMemo(
    () => (data?.products ?? [])
      .filter((p) => p.kind === 'design_series')
      .sort((a, b) => `${a.brand ?? ''} ${a.name}`.localeCompare(`${b.brand ?? ''} ${b.name}`, 'cs')),
    [data?.products],
  );

  /** Produkty nabizene pro znacku: pristroj z rady projektu, vychozi a ostatni vhodne. */
  const offeredFor = useCallback((row: BoqTypeRow): string[] => {
    if (!data) return [];
    const out: string[] = [];
    const push = (productId: string | undefined) => { if (productId && !out.includes(productId) && productById.has(productId)) out.push(productId); };
    if (effective.seriesId) {
      const links = data.seriesLinks
        .filter((l) => l.design_series_id === effective.seriesId && l.role_key === row.slug)
        .sort((a, b) => (Number(b.is_default) - Number(a.is_default)) || (b.priority - a.priority));
      push(links[0]?.product_id);
    }
    for (const productId of data.recommended.get(row.typeId) ?? []) push(productId);
    for (const productId of data.compatible.get(row.typeId) ?? []) push(productId);
    return out;
  }, [data, effective.seriesId, productById]);

  const sections = useMemo(() => (boq ? boqToQuoteSections(boq) : []), [boq]);
  const projectLinesBySection = useMemo(() => {
    const map = new Map<BoqSection, BoqLine[]>();
    for (const line of boq?.projectLines ?? []) {
      const list = map.get(line.section);
      if (list) list.push(line); else map.set(line.section, [line]);
    }
    return map;
  }, [boq]);

  const rowsByDiscipline = useMemo(() => {
    const groups: { discipline: string; rows: BoqTypeRow[] }[] = [];
    for (const row of boq?.rows ?? []) {
      const last = groups[groups.length - 1];
      if (last && last.discipline === row.discipline) last.rows.push(row);
      else groups.push({ discipline: row.discipline, rows: [row] });
    }
    return groups;
  }, [boq]);

  const highlightRule = highlightRuleId ? data?.rules.find((r) => r.id === highlightRuleId) : undefined;
  const highlightCount = highlightRuleId ? (boq?.lines.filter((l) => l.ruleId === highlightRuleId).length ?? 0) : 0;

  const toggleExpanded = (typeId: string) => setExpanded((prev) => {
    const next = new Set(prev);
    if (next.has(typeId)) next.delete(typeId); else next.add(typeId);
    return next;
  });

  const focusType = (typeId: string) => {
    setTab('boq');
    window.setTimeout(() => {
      document.getElementById(`boq-row-${typeId}`)?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }, 50);
  };

  const handlePick = async (product: Product | null) => {
    if (!picker) return;
    const target = picker.kind === 'type'
      ? { kind: 'type' as const, typeId: picker.row.typeId }
      : { kind: 'element' as const, elementId: picker.elementId };
    setPicker(null);
    const { error } = await setProduct(target, product?.id ?? null);
    if (error) toast(`Produkt se nepodařilo uložit: ${error}`, 'error');
  };

  /** Napojí doplněk na produkt jen v tomto projektu; null napojení zruší. */
  const handleLink = (product: Product | null) => {
    if (!linking) return;
    const current = pricing.overrides[linking.key] ?? {};
    const { productId: _old, ...rest } = current;
    void _old;
    setOverride(linking.key, product ? { ...rest, productId: product.id } : rest);
    setLinking(null);
  };

  const handleCreateQuote = async () => {
    if (!id || !boq) return;
    setConfirmQuote(false);
    setSaving(true);
    try {
      await flushPricing();
      const { data: session } = await supabase.auth.getSession();
      const userId = session?.session?.user?.id ?? null;

      // Snimek navrhu, ze ktereho nabidka vznikla: pozdejsi zmena pudorysu ji nezmeni.
      let versionMeta: { designVersionId?: string; designVersionNumber?: number } = {};
      const snapshot = await fetchDesignSnapshot(id);
      if (snapshot) {
        const version = await createVersion({
          note: `Nabídka z půdorysu ${new Date().toLocaleDateString('cs-CZ')}`,
          selectionData: snapshot.selectionData,
          floorplanData: snapshot.floorplanData,
        });
        if (version) versionMeta = { designVersionId: version.id, designVersionNumber: version.version_number };
      }

      const unassigned = boqUnassignedItems(boq);
      const { error } = await saveQuoteDirectly({
        projectId: id,
        userId,
        sections: boqToQuoteSections(boq),
        globalDiscount: 0,
        note: unassigned.length > 0
          ? `Nabídka vytvořená z půdorysu. ${plural(unassigned.length, 'značka', 'značky', 'značek')} bez produktu.`
          : 'Nabídka vytvořená z půdorysu.',
        sourceType: 'manual',
        sourceMeta: {
          sourceType: 'manual',
          ...versionMeta,
          designPricing: { laborMode: effective.laborMode, cableMode: effective.cableMode, seriesId: effective.seriesId, colorName: effective.colorName },
        },
        unassignedItems: unassigned.length > 0 ? unassigned : undefined,
      });
      if (error) {
        toast(`Nabídku se nepodařilo vytvořit: ${error}`, 'error');
        return;
      }
      toast('Nabídka vytvořena');
      navigate(`/projekty/${id}?tab=quotes`);
    } finally {
      setSaving(false);
    }
  };

  if (loading) {
    return (
      <div className="min-h-screen bg-gradient-to-br from-slate-900 via-slate-800 to-slate-900 flex items-center justify-center">
        <div className="animate-spin rounded-full h-8 w-8 border-2 border-blue-500 border-t-transparent" />
      </div>
    );
  }

  if (loadError || !data || !boq) {
    return (
      <div className="min-h-screen bg-gradient-to-br from-slate-900 via-slate-800 to-slate-900 flex items-center justify-center p-6">
        <div className="max-w-md text-center">
          <AlertTriangle className="w-10 h-10 text-amber-400 mx-auto mb-3" />
          <h1 className="text-lg font-extrabold text-white mb-2">Výkaz se nepodařilo načíst</h1>
          <p className="text-sm text-slate-400 mb-4">{loadError ?? 'Zkuste stránku načíst znovu.'}</p>
          <button onClick={() => navigate(`/projekty/${id}`)} className="px-4 py-2 rounded-xl bg-white/[0.08] text-white font-bold text-sm hover:bg-white/[0.12] transition">
            Zpět na projekt
          </button>
        </div>
      </div>
    );
  }

  const hasMarks = boq.stats.totalPieces > 0;
  const liveLines = boq.lines.filter((l) => !l.disabled && l.quantity > 0);
  const canCreate = hasMarks && liveLines.length > 0 && !saving && !versionsLoading;
  const margin = boq.totals.selling - boq.totals.cost;
  const marginPercent = boq.totals.selling > 0 ? (margin / boq.totals.selling) * 100 : 0;
  const completedSteps = new Set<WorkflowStep>();
  if (hasMarks) completedSteps.add('design');
  if (hasMarks && boq.stats.unassignedPieces === 0) completedSteps.add('assign');
  if (quotesCount > 0) completedSteps.add('quote');
  const blocking = boq.warnings.filter((w) => w.severity !== 'info');
  const visibleWarnings = showAllWarnings ? boq.warnings : boq.warnings.slice(0, 4);
  const quoteChanged = lastQuote && Math.abs((lastQuote.total_selling ?? 0) - boq.totals.selling) > 0.5;

  const renderTypeRow = (row: BoqTypeRow) => {
    const type = typeById.get(row.typeId);
    const product = row.typeProductId ? productById.get(row.typeProductId) : undefined;
    const isOpen = expanded.has(row.typeId);
    const exceptions = row.elements.filter((e) => e.source === 'exception' || e.source === 'room').length;
    const deviceTotal = row.lines.filter((l) => l.origin === 'device').reduce((sum, l) => sum + l.quantity * l.unitPrice, 0);
    const color = type ? getCategoryColor(type.category) : '#6b7280';

    return (
      <div key={row.typeId} id={`boq-row-${row.typeId}`} className="rounded-2xl border border-white/10 bg-white/[0.02] overflow-hidden">
        <div className="flex flex-wrap items-center gap-3 px-3 sm:px-4 py-3">
          <button
            type="button"
            onClick={() => toggleExpanded(row.typeId)}
            aria-expanded={isOpen}
            aria-label={isOpen ? `Sbalit značky typu ${row.name}` : `Rozbalit značky typu ${row.name}`}
            className="p-1 rounded-lg hover:bg-white/[0.06] text-slate-400"
          >
            {isOpen ? <ChevronDown className="w-4 h-4" /> : <ChevronRight className="w-4 h-4" />}
          </button>
          <div className="w-9 h-9 rounded-lg flex items-center justify-center shrink-0" style={{ backgroundColor: color }}>
            {type ? <ElementTypeGlyph type={type} size={20} className="text-white" /> : <Layers className="w-4 h-4 text-white" />}
          </div>
          <div className="min-w-0 flex-1 basis-40">
            <div className="font-extrabold text-white truncate">
              <span className="text-slate-400 font-bold mr-1.5">{row.code}</span>{row.name}
            </div>
            <div className="text-xs text-slate-500">
              {formatQuantity(row.count)} ks
              {exceptions > 0 && ` · ${plural(exceptions, 'výjimka', 'výjimky', 'výjimek')}`}
              {row.unassignedCount > 0 && <span className="text-amber-400"> · {formatQuantity(row.unassignedCount)} ks bez produktu</span>}
            </div>
          </div>

          <button
            type="button"
            onClick={() => setPicker({ kind: 'type', row })}
            className={`flex items-center gap-2 max-w-full sm:max-w-xs px-3 py-1.5 rounded-lg border text-left text-xs font-bold transition ${
              product
                ? 'bg-white/[0.04] border-white/10 text-white hover:bg-white/[0.08]'
                : 'bg-amber-500/10 border-amber-500/30 text-amber-300 hover:bg-amber-500/20'
            }`}
          >
            <Package className="w-3.5 h-3.5 shrink-0" />
            <span className="truncate">{product ? product.name : 'Vybrat produkt'}</span>
            {product && row.typeSource !== 'type' && (
              <span className="shrink-0 px-1.5 py-0.5 rounded bg-white/[0.08] text-[10px] font-bold text-slate-300">
                {row.typeSource === 'series' ? 'z řady' : row.typeSource === 'default' ? 'výchozí' : DEVICE_SOURCE_LABELS[row.typeSource]}
              </span>
            )}
            <ChevronDown className="w-3 h-3 shrink-0 text-slate-400" />
          </button>

          <div className="w-28 text-right shrink-0">
            <div className="font-extrabold text-white tabular-nums">{formatKc(deviceTotal)}</div>
            {product && <div className="text-[11px] text-slate-500 tabular-nums">{formatKc(product.price)} / ks</div>}
          </div>
        </div>

        {row.lines.length > 0 && (
          <div className="px-2 pb-2 sm:pl-12">
            {row.lines.map((line) => (
              <BoqLineRow key={line.key} line={line} highlighted={!!highlightRuleId && line.ruleId === highlightRuleId} onOverride={setOverride} onLink={setLinking} />
            ))}
          </div>
        )}

        {isOpen && (
          <div className="border-t border-white/5 bg-black/10 px-3 sm:px-4 py-2">
            <div className="text-[11px] font-bold uppercase tracking-wider text-slate-500 mb-1">Značky v půdorysu</div>
            {row.elements.map((el) => {
              const elProduct = el.productId ? productById.get(el.productId) : undefined;
              const place = [el.floorName, el.roomName ?? 'bez místnosti'].filter(Boolean).join(' · ');
              return (
                <div key={el.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-1.5 border-b border-white/5 last:border-b-0 text-sm">
                  <div className="min-w-0 flex-1 basis-40 text-slate-300 truncate">
                    {place}{el.quantity > 1 && <span className="text-slate-500"> · {formatQuantity(el.quantity)} ks</span>}
                    {el.groupId && <span className="text-teal-400/80"> · ve vícerámečku</span>}
                  </div>
                  <div className={`min-w-0 max-w-xs truncate text-xs ${elProduct ? 'text-slate-300' : 'text-amber-400'}`}>
                    {elProduct ? elProduct.name : 'bez produktu'}
                    {el.source === 'exception' && <span className="ml-1.5 px-1.5 py-0.5 rounded bg-blue-500/20 text-[10px] font-bold text-blue-300">výjimka</span>}
                    {el.source === 'room' && <span className="ml-1.5 px-1.5 py-0.5 rounded bg-white/[0.08] text-[10px] font-bold text-slate-300">podle místnosti</span>}
                  </div>
                  <button
                    type="button"
                    onClick={() => setPicker({ kind: 'element', row, elementId: el.id, label: place })}
                    className="text-xs font-bold text-blue-400 hover:text-blue-300"
                  >
                    {el.source === 'exception' ? 'Změnit' : 'Jiný produkt'}
                  </button>
                </div>
              );
            })}
          </div>
        )}
      </div>
    );
  };

  return (
    <div className="min-h-screen bg-gradient-to-br from-slate-900 via-slate-800 to-slate-900">
      <div className="sticky top-0 z-40 bg-slate-900/95 backdrop-blur border-b border-white/10">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
          <div className="flex items-center justify-between gap-3 h-16">
            <div className="flex items-center gap-3 min-w-0">
              <button onClick={() => navigate(`/projekty/${id}/navrh`)} aria-label="Zpět do půdorysu" title="Zpět do půdorysu" className="p-2 rounded-lg hover:bg-white/[0.06] transition">
                <ArrowLeft className="w-5 h-5 text-slate-400" />
              </button>
              <div className="min-w-0">
                <h1 className="text-lg font-extrabold text-white truncate">Výkaz a nabídka</h1>
                <p className="text-xs text-slate-400 truncate">{projectName}</p>
              </div>
            </div>

            <div className="hidden lg:block">
              <DesignWorkflowStepper
                currentStep="assign"
                onStepClick={(step) => {
                  if (step === 'design') navigate(`/projekty/${id}/navrh`);
                  else if (step === 'quote') navigate(`/projekty/${id}?tab=quotes`);
                }}
                completedSteps={completedSteps}
                unassignedCount={boq.stats.typesWithoutProduct}
                canProceed={{ design: true, assign: true, summary: false, quote: quotesCount > 0 }}
                compact
              />
            </div>

            <button
              onClick={() => (blocking.length > 0 ? setConfirmQuote(true) : void handleCreateQuote())}
              disabled={!canCreate}
              className="flex items-center gap-2 px-4 py-2 rounded-xl bg-emerald-600 text-white font-extrabold text-sm hover:bg-emerald-700 transition disabled:opacity-50 disabled:cursor-not-allowed shrink-0"
            >
              {saving
                ? <div className="animate-spin rounded-full h-4 w-4 border-2 border-white border-t-transparent" />
                : <FileText className="w-4 h-4" />}
              Vytvořit nabídku
            </button>
          </div>
        </div>
      </div>

      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-6 space-y-5">
        {missingSchema && (
          <div className="flex items-start gap-3 px-4 py-3 rounded-xl bg-amber-500/10 border border-amber-500/20 text-sm text-amber-200">
            <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
            <span>{MISSING_PRICING_MESSAGE} Do té doby výkaz obsahuje jen přístroje a rámečky a volby se neuloží.</span>
          </div>
        )}

        {highlightRuleId && (
          <div className="flex flex-wrap items-center gap-3 px-4 py-3 rounded-xl bg-blue-500/10 border border-blue-500/20 text-sm text-blue-200">
            <Info className="w-4 h-4 shrink-0" />
            <span className="flex-1">
              {highlightRule
                ? highlightCount > 0
                  ? `Pravidlo „${highlightRule.name}“ přidává do tohoto výkazu ${plural(highlightCount, 'řádek', 'řádky', 'řádků')} (zvýrazněno modře).`
                  : `Pravidlo „${highlightRule.name}“ do tohoto výkazu nic nepřidává.`
                : 'Pravidlo k vyzkoušení se nenašlo.'}
            </span>
            <Link to="/admin/pricing-rules" className="font-bold underline underline-offset-2">Zpět na pravidla</Link>
          </div>
        )}

        {!hasMarks ? (
          <div className="text-center py-16">
            <Layers className="w-12 h-12 text-slate-600 mx-auto mb-4" />
            <h2 className="text-lg font-bold text-white mb-2">V půdorysu nejsou žádné značky</h2>
            <p className="text-sm text-slate-400 mb-6">Výkaz se sestaví ze značek umístěných v půdorysu.</p>
            <button onClick={() => navigate(`/projekty/${id}/navrh`)} className="px-4 py-2 rounded-xl bg-blue-600 text-white font-bold text-sm hover:bg-blue-700 transition">
              Otevřít půdorys
            </button>
          </div>
        ) : (
          <>
            {/* Nastaveni vykazu */}
            <section className="rounded-2xl border border-white/10 bg-white/[0.02] p-4 sm:p-5">
              <div className="flex items-center justify-between gap-3 mb-4">
                <h2 className="flex items-center gap-2 text-sm font-extrabold text-white">
                  <Settings2 className="w-4 h-4 text-slate-400" /> Nastavení výkazu
                </h2>
                {isAdmin && (
                  <Link to="/admin/pricing-rules" className="text-xs font-bold text-blue-400 hover:text-blue-300">Pravidla doplňků</Link>
                )}
              </div>
              <div className="grid gap-5 sm:grid-cols-2 xl:grid-cols-4">
                <div>
                  <div className="text-xs font-bold uppercase tracking-wider text-slate-500 mb-2">Designová řada</div>
                  <select
                    value={pricing.seriesId ?? ''}
                    onChange={(e) => updatePricing({ seriesId: e.target.value || null })}
                    aria-label="Designová řada pro celý projekt"
                    className="w-full px-3 py-2 rounded-lg bg-white/[0.06] border border-white/10 text-sm text-white focus:outline-none focus:ring-2 focus:ring-blue-500/30"
                  >
                    <option value="" className="bg-slate-800">Bez řady</option>
                    {seriesOptions.map((series) => (
                      <option key={series.id} value={series.id} className="bg-slate-800">
                        {[series.brand, series.name].filter(Boolean).join(' ')}
                      </option>
                    ))}
                  </select>
                  <input
                    value={colorText}
                    onChange={(e) => setColorText(e.target.value)}
                    onBlur={() => { const next = colorText.trim() || null; if (next !== pricing.colorName) updatePricing({ colorName: next }); }}
                    onKeyDown={(e) => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur(); }}
                    placeholder="Barva, například bílá"
                    aria-label="Barva designové řady"
                    className="mt-2 w-full px-3 py-2 rounded-lg bg-white/[0.06] border border-white/10 text-sm text-white placeholder-slate-500 focus:outline-none focus:ring-2 focus:ring-blue-500/30"
                  />
                  <p className="mt-2 text-xs text-slate-500">
                    {seriesOptions.length === 0
                      ? 'V katalogu není žádná designová řada.'
                      : 'Řada určí přístroje, rámečky a kryty značek, které do ní patří.'}
                  </p>
                </div>

                <div>
                  <div className="text-xs font-bold uppercase tracking-wider text-slate-500 mb-2">Práce</div>
                  <Segmented
                    label="Způsob počítání práce"
                    options={LABOR_MODES}
                    value={effective.laborMode}
                    isDefault={pricing.laborMode === null}
                    onChange={(laborMode) => updatePricing({ laborMode })}
                  />
                  <div className="mt-2 flex flex-wrap items-center gap-3">
                    {effective.laborMode === 'hourly' && (
                      <NumberField
                        label="Sazba"
                        suffix="Kč/h"
                        value={pricing.hourlyRate}
                        placeholder={data.settings.hourly_rate !== null ? formatQuantity(data.settings.hourly_rate) : '0'}
                        onCommit={(hourlyRate) => updatePricing({ hourlyRate })}
                      />
                    )}
                    {effective.laborMode === 'lump_sum' && (
                      <>
                        <div role="radiogroup" aria-label="Druh paušálu" className="inline-flex gap-1">
                          {([['fixed', 'Částka'], ['percent', '% z materiálu']] as const).map(([kind, name]) => (
                            <button
                              key={kind}
                              type="button"
                              role="radio"
                              aria-checked={effective.lumpSumKind === kind}
                              onClick={() => updatePricing({ lumpSumKind: kind })}
                              className={`px-2.5 py-1.5 rounded-lg text-xs font-bold transition ${
                                effective.lumpSumKind === kind ? 'bg-slate-600 text-white' : 'bg-white/[0.04] text-slate-400 hover:text-white'
                              }`}
                            >
                              {name}
                            </button>
                          ))}
                        </div>
                        <NumberField
                          label="Výše"
                          suffix={effective.lumpSumKind === 'percent' ? '%' : 'Kč'}
                          value={pricing.lumpSumValue}
                          placeholder={data.settings.lump_sum_value !== null ? formatQuantity(data.settings.lump_sum_value) : '0'}
                          onCommit={(lumpSumValue) => updatePricing({ lumpSumValue })}
                        />
                      </>
                    )}
                  </div>
                  <p className="mt-2 text-xs text-slate-500">{LABOR_MODES.find((m) => m.id === effective.laborMode)?.hint}</p>
                </div>

                <div>
                  <div className="text-xs font-bold uppercase tracking-wider text-slate-500 mb-2">Kabely</div>
                  <Segmented
                    label="Způsob počítání kabelů"
                    options={CABLE_MODES}
                    value={effective.cableMode}
                    isDefault={pricing.cableMode === null}
                    onChange={(cableMode) => updatePricing({ cableMode })}
                  />
                  <p className="mt-2 text-xs text-slate-500">{CABLE_MODES.find((m) => m.id === effective.cableMode)?.hint}</p>
                  {effective.cableMode === 'routes' && (
                    <button onClick={() => navigate(`/projekty/${id}/navrh`)} className="mt-1 text-xs font-bold text-blue-400 hover:text-blue-300">
                      Kreslit trasy v půdorysu (Další nástroje → Trasy)
                    </button>
                  )}
                </div>

                <div>
                  <div className="text-xs font-bold uppercase tracking-wider text-slate-500 mb-2">Stěny a krabice</div>
                  <select
                    value={pricing.wallKind ?? DEFAULT_WALL_KIND}
                    onChange={(e) => updatePricing({ wallKind: isWallKind(e.target.value) && e.target.value !== DEFAULT_WALL_KIND ? e.target.value : null })}
                    aria-label="Materiál stěn v projektu"
                    className="w-full px-3 py-2 rounded-lg bg-white/[0.06] border border-white/10 text-sm text-white focus:outline-none focus:ring-2 focus:ring-blue-500/30"
                  >
                    {WALL_KINDS.map((kind) => (
                      <option key={kind.id} value={kind.id} className="bg-slate-800">{kind.name}</option>
                    ))}
                  </select>
                  <p className="mt-2 text-xs text-slate-500">
                    Krabice {boxKindName(effective.wallKind)}. Platí pro stěny, které nejsou v půdorysu nakreslené jinak.
                  </p>
                  <button onClick={() => navigate(`/projekty/${id}/navrh`)} className="mt-1 text-left text-xs font-bold text-blue-400 hover:text-blue-300">
                    Nakreslit odlišné stěny v půdorysu (nástroj Stěny)
                  </button>
                </div>
              </div>
            </section>

            {/* Soucty */}
            <section className="grid grid-cols-2 lg:grid-cols-5 gap-3">
              <div className="rounded-2xl border border-white/10 bg-white/[0.02] p-4">
                <div className="text-2xl font-extrabold text-white">{formatQuantity(boq.stats.totalPieces)}</div>
                <div className="text-xs text-slate-500">značek v půdorysu</div>
              </div>
              <div className="rounded-2xl border border-white/10 bg-white/[0.02] p-4">
                <div className={`text-2xl font-extrabold ${boq.stats.unassignedPieces > 0 ? 'text-amber-400' : 'text-emerald-400'}`}>
                  {formatQuantity(boq.stats.unassignedPieces)}
                </div>
                <div className="text-xs text-slate-500">bez produktu</div>
              </div>
              <div className="rounded-2xl border border-white/10 bg-white/[0.02] p-4">
                <div className="text-2xl font-extrabold text-white tabular-nums">{formatKcRounded(boq.totals.materialSelling)}</div>
                <div className="text-xs text-slate-500">materiál bez DPH</div>
              </div>
              <div className="rounded-2xl border border-white/10 bg-white/[0.02] p-4">
                <div className="text-2xl font-extrabold text-white tabular-nums">{formatKcRounded(boq.totals.bySection.labor.selling)}</div>
                <div className="text-xs text-slate-500">práce bez DPH</div>
              </div>
              <div className="col-span-2 lg:col-span-1 rounded-2xl border border-emerald-500/30 bg-emerald-500/10 p-4">
                <div className="text-2xl font-extrabold text-emerald-300 tabular-nums">{formatKcRounded(boq.totals.selling)}</div>
                <div className="text-xs text-emerald-200/70">
                  celkem bez DPH · marže {formatKcRounded(margin)} ({marginPercent.toLocaleString('cs-CZ', { maximumFractionDigits: 0 })} %)
                </div>
              </div>
            </section>

            {/* Upozorneni */}
            {boq.warnings.length > 0 && (
              <section className="space-y-1.5" aria-label="Upozornění k výkazu">
                {visibleWarnings.map((warning, index) => (
                  <div key={`${warning.kind}-${index}`} className={`flex items-start gap-2 px-3 py-2 rounded-lg border text-xs ${WARNING_STYLE[warning.severity]}`}>
                    {warning.severity === 'info' ? <Info className="w-4 h-4 shrink-0" /> : <AlertTriangle className="w-4 h-4 shrink-0" />}
                    <span className="flex-1">{warning.message}</span>
                    {warning.typeId && (
                      <button type="button" onClick={() => focusType(warning.typeId!)} className="font-bold underline underline-offset-2 shrink-0">Ukázat</button>
                    )}
                    {warning.ruleId && isAdmin && (
                      <Link to={`/admin/pricing-rules?pravidlo=${warning.ruleId}`} className="font-bold underline underline-offset-2 shrink-0">Upravit pravidlo</Link>
                    )}
                  </div>
                ))}
                {boq.warnings.length > 4 && (
                  <button type="button" onClick={() => setShowAllWarnings((v) => !v)} className="text-xs font-bold text-slate-400 hover:text-white">
                    {showAllWarnings ? 'Zobrazit méně' : `Zobrazit všech ${boq.warnings.length} upozornění`}
                  </button>
                )}
              </section>
            )}

            {data.rules.length === 0 && !missingSchema && (
              <div className="flex flex-wrap items-center gap-3 px-4 py-3 rounded-xl bg-white/[0.03] border border-white/10 text-sm text-slate-300">
                <Info className="w-4 h-4 shrink-0 text-slate-400" />
                <span className="flex-1">Firma zatím nemá žádná pravidla doplňků, výkaz proto obsahuje jen přístroje a rámečky.</span>
                {isAdmin
                  ? <Link to="/admin/pricing-rules" className="font-bold text-blue-400 hover:text-blue-300">Nastavit pravidla</Link>
                  : <span className="text-xs text-slate-500">Pravidla nastavuje administrátor.</span>}
              </div>
            )}

            {/* Zalozky */}
            <div role="tablist" aria-label="Výkaz a náhled nabídky" className="flex items-center gap-1 border-b border-white/10">
              {([['boq', 'Výkaz'], ['quote', 'Náhled nabídky']] as const).map(([key, label]) => (
                <button
                  key={key}
                  role="tab"
                  aria-selected={tab === key}
                  onClick={() => setTab(key)}
                  className={`px-4 py-2 text-sm font-extrabold border-b-2 -mb-px transition ${
                    tab === key ? 'border-blue-500 text-white' : 'border-transparent text-slate-400 hover:text-white'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>

            {tab === 'boq' && (
              <div className="space-y-6">
                {rowsByDiscipline.map((group) => (
                  <section key={group.discipline}>
                    <h3 className="text-xs font-bold uppercase tracking-wider text-slate-400 mb-2">
                      {disciplineName(group.discipline as BoqTypeRow['discipline'])}
                      <span className="ml-2 text-slate-600">{formatQuantity(group.rows.reduce((sum, r) => sum + r.count, 0))} ks</span>
                    </h3>
                    <div className="space-y-2">{group.rows.map(renderTypeRow)}</div>
                  </section>
                ))}

                {boq.projectLines.length > 0 && (
                  <section>
                    <h3 className="text-xs font-bold uppercase tracking-wider text-slate-400 mb-2">Společné položky projektu</h3>
                    <div className="rounded-2xl border border-white/10 bg-white/[0.02] p-2 space-y-2">
                      {BOQ_SECTIONS.filter((s) => projectLinesBySection.has(s.id)).map((section) => (
                        <div key={section.id}>
                          <div className="px-3 pt-1 text-[11px] font-bold uppercase tracking-wider text-slate-500">{section.name}</div>
                          {(projectLinesBySection.get(section.id) ?? []).map((line) => (
                            <BoqLineRow key={line.key} line={line} showSection={false} highlighted={!!highlightRuleId && line.ruleId === highlightRuleId} onOverride={setOverride} onLink={setLinking} />
                          ))}
                        </div>
                      ))}
                    </div>
                  </section>
                )}
                <p className="text-xs text-slate-500">
                  Vypnutí položky, přepsané množství a napojení na produkt platí jen pro tento projekt; pravidla se tím nemění.
                </p>
              </div>
            )}

            {tab === 'quote' && (
              <div className="space-y-4">
                {lastQuote && (
                  <div className="flex items-start gap-2 px-4 py-3 rounded-xl bg-white/[0.03] border border-white/10 text-sm text-slate-300">
                    <Info className="w-4 h-4 shrink-0 mt-0.5 text-slate-400" />
                    <span>
                      Poslední nabídka projektu: verze {lastQuote.version} z {new Date(lastQuote.created_at).toLocaleDateString('cs-CZ')}
                      {lastQuote.total_selling !== null && ` na ${formatKcRounded(lastQuote.total_selling)}`}.
                      {quoteChanged ? ' Výkaz se od ní liší. ' : ' '}
                      Hotovou nabídku pozdější změna půdorysu nezmění; tlačítkem Vytvořit nabídku vznikne nová.
                    </span>
                  </div>
                )}
                {sections.length === 0 ? (
                  <div className="text-center py-10 text-sm text-slate-400">Výkaz zatím neobsahuje žádnou položku s produktem.</div>
                ) : sections.map((section, sectionIndex) => (
                  <div key={sectionIndex} className="rounded-2xl border border-white/10 bg-white/[0.02] overflow-hidden">
                    <div className="flex items-center justify-between px-4 py-2.5 bg-white/[0.03]">
                      <h3 className="font-extrabold text-white">{section.name}</h3>
                      <span className="font-extrabold text-white tabular-nums">{formatKc(calcSectionTotal(section))}</span>
                    </div>
                    <div className="overflow-x-auto">
                      <table className="w-full text-sm">
                        <thead>
                          <tr className="text-left text-[11px] uppercase tracking-wider text-slate-500">
                            <th className="px-4 py-1.5 font-bold">Položka</th>
                            <th className="px-2 py-1.5 font-bold text-right">Množství</th>
                            <th className="px-2 py-1.5 font-bold text-right">Cena / j.</th>
                            <th className="px-4 py-1.5 font-bold text-right">Celkem</th>
                          </tr>
                        </thead>
                        <tbody>
                          {section.items.map((item, itemIndex) => (
                            <tr key={itemIndex} className="border-t border-white/5">
                              <td className="px-4 py-1.5 text-slate-200">
                                {item.name}{item.code && <span className="ml-2 text-xs text-slate-500">{item.code}</span>}
                              </td>
                              <td className="px-2 py-1.5 text-right text-slate-300 tabular-nums whitespace-nowrap">{formatQuantity(item.quantity)} {item.unit}</td>
                              <td className="px-2 py-1.5 text-right text-slate-400 tabular-nums whitespace-nowrap">{formatKc(item.sellingPrice)}</td>
                              <td className="px-4 py-1.5 text-right font-bold text-white tabular-nums whitespace-nowrap">{formatKc(calcItemTotal(item))}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </div>
                ))}
                {boq.stats.unassignedPieces > 0 && (
                  <p className="text-xs text-amber-300">
                    {formatQuantity(boq.stats.unassignedPieces)} ks značek bez produktu bude v nabídce uvedeno pod čarou bez ceny.
                  </p>
                )}
                <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-emerald-500/30 bg-emerald-500/10 px-4 py-3">
                  <div>
                    <div className="text-xs text-emerald-200/70">Celkem bez DPH</div>
                    <div className="text-xl font-extrabold text-emerald-300 tabular-nums">{formatKc(boq.totals.selling)}</div>
                  </div>
                  <button
                    onClick={() => (blocking.length > 0 ? setConfirmQuote(true) : void handleCreateQuote())}
                    disabled={!canCreate}
                    className="flex items-center gap-2 px-4 py-2 rounded-xl bg-emerald-600 text-white font-extrabold text-sm hover:bg-emerald-700 transition disabled:opacity-50 disabled:cursor-not-allowed"
                  >
                    <FileText className="w-4 h-4" /> Vytvořit nabídku
                  </button>
                </div>
              </div>
            )}
          </>
        )}
      </div>

      {confirmQuote && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4" role="dialog" aria-modal="true" aria-label="Vytvořit nabídku s upozorněními">
          <div className="absolute inset-0 bg-black/60" onClick={() => setConfirmQuote(false)} />
          <div className="relative bg-slate-800 rounded-2xl border border-white/10 w-full max-w-md p-6">
            <div className="flex items-center gap-3 mb-3">
              <div className="w-10 h-10 rounded-full bg-amber-500/20 flex items-center justify-center shrink-0">
                <AlertTriangle className="w-5 h-5 text-amber-500" />
              </div>
              <div>
                <h3 className="font-extrabold text-white">Výkaz má upozornění</h3>
                <p className="text-sm text-slate-400">{plural(blocking.length, 'věc', 'věci', 'věcí')} k dořešení</p>
              </div>
            </div>
            <ul className="mb-5 space-y-1 max-h-48 overflow-auto text-sm text-slate-300 list-disc pl-5">
              {blocking.slice(0, 8).map((warning, index) => <li key={index}>{warning.message}</li>)}
              {blocking.length > 8 && <li>… a další {blocking.length - 8}</li>}
            </ul>
            <p className="text-sm text-slate-400 mb-5">
              Nabídku lze vytvořit i tak. Značky bez produktu budou uvedeny pod čarou bez ceny a položky bez ceny s nulou.
            </p>
            <div className="flex gap-3">
              <button onClick={() => setConfirmQuote(false)} className="flex-1 px-4 py-2 rounded-xl bg-white/[0.06] text-slate-300 font-bold text-sm hover:bg-white/[0.08] transition">
                Zpět k výkazu
              </button>
              <button onClick={() => void handleCreateQuote()} className="flex-1 flex items-center justify-center gap-2 px-4 py-2 rounded-xl bg-emerald-600 text-white font-bold text-sm hover:bg-emerald-700 transition">
                <Check className="w-4 h-4" /> Přesto vytvořit
              </button>
            </div>
          </div>
        </div>
      )}

      {linking && (
        <ProductPickerModal
          title={`Produkt pro položku ${linking.name}`}
          subtitle="Platí jen pro tento projekt. Název a ceny se vezmou z katalogu."
          products={data.products}
          currentId={linking.overrideProductId ?? linking.productId}
          clearLabel={linking.overrideProductId ? 'Zrušit napojení a počítat podle pravidla' : undefined}
          onClear={() => handleLink(null)}
          onSelect={(product) => handleLink(product)}
          onClose={() => setLinking(null)}
        />
      )}

      {picker && (
        <ProductPickerModal
          title={picker.kind === 'type' ? `Produkt pro značku ${picker.row.name}` : `Výjimka: ${picker.row.name}`}
          subtitle={picker.kind === 'type'
            ? `Platí pro všech ${formatQuantity(picker.row.count)} ks v projektu`
            : picker.label}
          products={data.products}
          offeredIds={offeredFor(picker.row)}
          currentId={picker.kind === 'type'
            ? picker.row.typeProductId
            : picker.row.elements.find((e) => e.id === picker.elementId)?.productId ?? null}
          clearLabel={picker.kind === 'type'
            ? (picker.row.typeSource === 'type' ? 'Zrušit výběr a použít řadu nebo výchozí produkt' : undefined)
            : (picker.row.elements.find((e) => e.id === picker.elementId)?.source === 'exception' ? 'Zrušit výjimku' : undefined)}
          onClear={() => void handlePick(null)}
          onSelect={(product) => void handlePick(product)}
          onClose={() => setPicker(null)}
        />
      )}
    </div>
  );
}
