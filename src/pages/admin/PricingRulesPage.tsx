import { useEffect, useMemo, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import {
  AlertTriangle, Check, Download, FlaskConical, Package, Pencil, Plus, Search, Trash2, X,
} from 'lucide-react';
import { supabase } from '../../lib/supabase';
import { useToast } from '../../components/ui/Toast';
import { useCatalogData } from '../../hooks/useCatalogData';
import { useMaterials } from '../../hooks/useMaterials';
import { useDesignElementTypes } from '../../hooks/useDesignElementTypes';
import { usePricingRules } from '../../hooks/useDesignPricing';
import ProductPickerModal from '../../components/boq/ProductPickerModal';
import {
  CABLE_MODES, LABOR_MODES, RULE_QUANTITY_MODES, RULE_SECTIONS, RULE_TRIGGERS,
  describeQuantity, describeTrigger, emptyRuleDraft, formatQuantity, missingTemplates, ruleByWall, ruleHasPrice, sectionName,
} from '../../lib/designPricing';
import type {
  OrgPricingSettings, PricingRule, RuleDraft, RuleQuantityMode, RuleTriggerKind, RuleVariant,
} from '../../lib/designPricing';
import { MAX_GANG, WALL_KINDS, boxLabel } from '../../lib/designWalls';
import type { WallKind } from '../../lib/designWalls';
import { PALETTE_DISCIPLINES, disciplineOf, legendCodeOf } from '../../lib/designDisciplines';
import { formatKc, plural } from '../../lib/money';
import type { Material, Product } from '../../types/database';
import type { DesignElementType } from '../../types/designElements';
import { useListState } from '../../hooks/useListState';
import type { FilterSchema } from '../../lib/listState';
import ListToolbar from '../../components/ui/list/ListToolbar';
import EmptyState from '../../components/ui/list/EmptyState';

/** Filtry seznamu uložené v adrese stránky (např. /admin/pricing-rules?sekce=labor&bezceny=1). */
const RULE_FILTERS = {
  q: { type: 'string' },
  sekce: { type: 'string' },
  obor: { type: 'string' },
  bezceny: { type: 'boolean' },
} satisfies FilterSchema;
const FILTER_SELECT = 'px-3 py-2.5 text-sm font-medium rounded-xl border border-white/10 bg-white/[0.04] text-white focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500/50';

const CIRCUIT_TYPES = [
  { id: 'electric', name: 'Elektro' },
  { id: 'water', name: 'Voda' },
  { id: 'heating', name: 'Topení' },
  { id: 'recuperation', name: 'Rekuperace' },
];

const UNITS = ['ks', 'm', 'kpl', 'bal', 'h'];

const INPUT = 'w-full px-3 py-2 rounded-xl border border-white/10 bg-white/[0.06] text-sm text-white placeholder-slate-500 focus:outline-none focus:ring-2 focus:ring-blue-500/30';
const LABEL = 'block text-xs font-bold text-slate-400 uppercase tracking-wider mb-1.5';

function toNumber(text: string): number | null {
  const trimmed = text.trim();
  if (!trimmed) return null;
  const value = Number(trimmed.replace(/\s/g, '').replace(',', '.'));
  return Number.isFinite(value) && value >= 0 ? value : null;
}

function numberText(value: number | null | undefined): string {
  return value === null || value === undefined ? '' : formatQuantity(value);
}

function Toggle({ checked, onChange, label, disabled }: { checked: boolean; onChange: (next: boolean) => void; label: string; disabled?: boolean }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      title={label}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      className={`relative w-9 h-5 rounded-full transition shrink-0 disabled:opacity-50 ${checked ? 'bg-emerald-500' : 'bg-white/15'}`}
    >
      <span className={`absolute top-0.5 left-0.5 w-4 h-4 rounded-full bg-white transition-transform ${checked ? 'translate-x-4' : ''}`} />
    </button>
  );
}

function Chips<T extends string>({ options, selected, onToggle, label }: {
  options: { id: T; name: string }[];
  selected: string[];
  onToggle: (id: T) => void;
  label: string;
}) {
  return (
    <div role="group" aria-label={label} className="flex flex-wrap gap-1.5">
      {options.map((option) => {
        const on = selected.includes(option.id);
        return (
          <button
            key={option.id}
            type="button"
            aria-pressed={on}
            onClick={() => onToggle(option.id)}
            className={`px-2.5 py-1 rounded-lg text-xs font-bold transition ${
              on ? 'bg-blue-600 text-white' : 'bg-white/[0.06] text-slate-400 hover:text-white hover:bg-white/[0.1]'
            }`}
          >
            {option.name}
          </button>
        );
      })}
    </div>
  );
}

type ItemSource = 'product' | 'material' | 'own';

interface RuleModalProps {
  rule: PricingRule | null;
  nextSortOrder: number;
  products: Product[];
  materials: Material[];
  types: DesignElementType[];
  onSave: (draft: RuleDraft, id?: string) => Promise<{ error: string | null }>;
  onClose: () => void;
}

function RuleModal({ rule, nextSortOrder, products, materials, types, onSave, onClose }: RuleModalProps) {
  const { toast } = useToast();
  const initial = useMemo<RuleDraft>(() => {
    if (!rule) return emptyRuleDraft(nextSortOrder);
    const { id: _id, organization_id: _org, created_at: _created, updated_at: _updated, ...draft } = rule;
    void _id; void _org; void _created; void _updated;
    return draft;
  }, [rule, nextSortOrder]);

  const [draft, setDraft] = useState<RuleDraft>(initial);
  const [source, setSource] = useState<ItemSource>(initial.product_id ? 'product' : initial.material_id ? 'material' : 'own');
  const [quantityText, setQuantityText] = useState(numberText(initial.quantity));
  const [perNText, setPerNText] = useState(numberText(initial.per_n));
  const [priceText, setPriceText] = useState(numberText(initial.unit_price));
  const [costText, setCostText] = useState(numberText(initial.unit_cost));
  const [timeText, setTimeText] = useState(numberText(initial.time_hours));
  const [typeSearch, setTypeSearch] = useState('');
  const [picker, setPicker] = useState<'item' | 'trigger' | null>(null);
  const [byWall, setByWall] = useState(initial.condition?.by_wall ?? initial.template_key === 'box_device');
  const [variants, setVariants] = useState<RuleVariant[]>(initial.condition?.variants ?? []);
  const [variantPicker, setVariantPicker] = useState<{ wall: WallKind; gang: number } | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const productById = useMemo(() => new Map(products.map((p) => [p.id, p])), [products]);
  const patch = (changes: Partial<RuleDraft>) => setDraft((prev) => ({ ...prev, ...changes }));
  const toggleRef = (ref: string) => patch({
    trigger_refs: draft.trigger_refs.includes(ref) ? draft.trigger_refs.filter((r) => r !== ref) : [...draft.trigger_refs, ref],
  });

  const isPercent = draft.quantity_mode === 'percent_of_material';
  const isLabor = draft.section === 'labor';
  const itemProduct = draft.product_id ? productById.get(draft.product_id) : undefined;
  // Druh podle stěny dává smysl jen u materiálu počítaného na kus značky (krabice).
  const wallCapable = !isPercent && !isLabor && draft.quantity_mode === 'per_piece'
    && (draft.trigger_kind === 'element_type' || draft.trigger_kind === 'discipline');
  const variantFor = (wall: WallKind, gang: number) => variants.find((v) => v.wall === wall && v.gang === gang);
  const setVariant = (wall: WallKind, gang: number, productId: string | null) => setVariants((prev) => {
    const rest = prev.filter((v) => !(v.wall === wall && v.gang === gang));
    return productId ? [...rest, { wall, gang, product_id: productId }] : rest;
  });

  const visibleTypes = useMemo(() => {
    const q = typeSearch.trim().toLowerCase();
    return types
      .filter((t) => t.is_active !== false || draft.trigger_refs.includes(t.slug))
      .filter((t) => !q || t.name.toLowerCase().includes(q) || legendCodeOf(t).toLowerCase().includes(q))
      .sort((a, b) => Number(draft.trigger_refs.includes(b.slug)) - Number(draft.trigger_refs.includes(a.slug)))
      .slice(0, 60);
  }, [types, typeSearch, draft.trigger_refs]);

  const handleSave = async () => {
    const quantity = toNumber(quantityText);
    const perN = toNumber(perNText);
    if (!draft.name.trim()) { setError('Zadejte název položky.'); return; }
    if (quantity === null || quantity <= 0) { setError(isPercent ? 'Zadejte procento větší než nula.' : 'Zadejte množství větší než nula.'); return; }
    if (draft.quantity_mode === 'per_n_pieces' && (perN === null || perN <= 0)) { setError('Zadejte, na kolik kusů se položka přidá.'); return; }
    if (draft.trigger_kind === 'product' && draft.trigger_refs.length === 0) { setError('Vyberte produkt, ke kterému se položka přidá.'); return; }
    if (!isPercent && source === 'product' && !draft.product_id) { setError('Vyberte produkt z katalogu.'); return; }
    if (!isPercent && source === 'material' && !draft.material_id) { setError('Vyberte materiál z ceníku.'); return; }

    const own = isPercent || source === 'own';
    const next: RuleDraft = {
      ...draft,
      name: draft.name.trim(),
      quantity,
      per_n: draft.quantity_mode === 'per_n_pieces' ? perN : null,
      unit: isPercent ? 'kpl' : (draft.unit.trim() || 'ks'),
      product_id: !isPercent && source === 'product' ? draft.product_id : null,
      material_id: !isPercent && source === 'material' ? draft.material_id : null,
      unit_price: own && !isPercent ? toNumber(priceText) : null,
      unit_cost: own && !isPercent ? toNumber(costText) : null,
      time_hours: isLabor ? toNumber(timeText) : null,
      trigger_refs: ['frame_group', 'project'].includes(draft.trigger_kind) ? [] : draft.trigger_refs,
      condition: wallCapable && byWall
        ? { by_wall: true, ...(variants.length > 0 ? { variants: [...variants].sort((a, b) => a.wall.localeCompare(b.wall) || a.gang - b.gang) } : {}) }
        // Krabice z výchozí sady se stěnou řídí sama; vypnutí se proto musí uložit.
        : (draft.template_key === 'box_device' ? { by_wall: false } : null),
    };
    setSaving(true);
    setError(null);
    const result = await onSave(next, rule?.id);
    setSaving(false);
    if (result.error) { setError(result.error); return; }
    toast(rule ? 'Pravidlo uloženo' : 'Pravidlo přidáno');
    onClose();
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm p-4" role="dialog" aria-modal="true" aria-label={rule ? 'Upravit pravidlo' : 'Nové pravidlo'}>
      <div className="bg-navy-900 rounded-2xl border border-white/10 w-full max-w-2xl shadow-2xl max-h-[92vh] flex flex-col">
        <div className="flex items-center justify-between px-5 py-4 border-b border-white/10">
          <h3 className="text-base font-bold text-white">{rule ? 'Upravit pravidlo' : 'Nové pravidlo'}</h3>
          <button onClick={onClose} aria-label="Zavřít" className="p-2 rounded-lg hover:bg-white/[0.06] transition">
            <X className="w-5 h-5 text-slate-400" />
          </button>
        </div>

        <div className="p-5 space-y-5 overflow-y-auto">
          <div className="grid gap-4 sm:grid-cols-3">
            <div className="sm:col-span-2">
              <label className={LABEL} htmlFor="rule-name">Název položky v nabídce</label>
              <input id="rule-name" value={draft.name} onChange={(e) => patch({ name: e.target.value })} placeholder="Například Přístrojová krabice" className={INPUT} autoFocus />
            </div>
            <div>
              <label className={LABEL} htmlFor="rule-section">Sekce nabídky</label>
              <select id="rule-section" value={draft.section} onChange={(e) => patch({ section: e.target.value as RuleDraft['section'] })} className={INPUT}>
                {RULE_SECTIONS.map((s) => <option key={s.id} value={s.id} className="bg-slate-800">{s.name}</option>)}
              </select>
            </div>
          </div>

          {/* Kdy se prida */}
          <div>
            <label className={LABEL} htmlFor="rule-trigger">Kdy se přidá</label>
            <select
              id="rule-trigger"
              value={draft.trigger_kind}
              onChange={(e) => patch({ trigger_kind: e.target.value as RuleTriggerKind, trigger_refs: [] })}
              className={INPUT}
            >
              {RULE_TRIGGERS.map((t) => <option key={t.id} value={t.id} className="bg-slate-800">{t.name}</option>)}
            </select>

            {draft.trigger_kind === 'discipline' && (
              <div className="mt-2">
                <Chips label="Obory značek" options={PALETTE_DISCIPLINES} selected={draft.trigger_refs} onToggle={toggleRef} />
                <p className="mt-1.5 text-xs text-slate-500">Bez výběru platí pro každou značku v půdorysu.</p>
              </div>
            )}

            {draft.trigger_kind === 'element_type' && (
              <div className="mt-2">
                <div className="relative">
                  <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-400" />
                  <input value={typeSearch} onChange={(e) => setTypeSearch(e.target.value)} placeholder="Hledat značku" aria-label="Hledat značku" className={`${INPUT} pl-9`} />
                </div>
                <div className="mt-2 max-h-40 overflow-y-auto rounded-xl border border-white/10 bg-white/[0.03]">
                  {visibleTypes.map((type) => {
                    const on = draft.trigger_refs.includes(type.slug);
                    return (
                      <label key={type.id} className="flex items-center gap-2 px-3 py-1.5 text-sm text-slate-200 hover:bg-white/[0.04] cursor-pointer">
                        <input type="checkbox" checked={on} onChange={() => toggleRef(type.slug)} className="w-4 h-4 rounded border-white/20 bg-white/[0.06]" />
                        <span className="w-9 text-xs font-bold text-slate-500">{legendCodeOf(type)}</span>
                        <span className="truncate">{type.name}</span>
                      </label>
                    );
                  })}
                  {visibleTypes.length === 0 && <div className="px-3 py-3 text-sm text-slate-500">Žádná značka neodpovídá hledání.</div>}
                </div>
                <p className="mt-1.5 text-xs text-slate-500">
                  {draft.trigger_refs.length === 0 ? 'Bez výběru platí pro každou značku.' : `Vybráno: ${draft.trigger_refs.length}`}
                </p>
              </div>
            )}

            {draft.trigger_kind === 'product' && (
              <div className="mt-2 space-y-1.5">
                {draft.trigger_refs.map((productId) => (
                  <div key={productId} className="flex items-center gap-2 px-3 py-1.5 rounded-lg bg-white/[0.04] text-sm text-slate-200">
                    <Package className="w-4 h-4 text-slate-500 shrink-0" />
                    <span className="flex-1 truncate">{productById.get(productId)?.name ?? 'Produkt už v katalogu není'}</span>
                    <button type="button" onClick={() => toggleRef(productId)} aria-label="Odebrat produkt" className="p-1 rounded hover:bg-white/[0.08] text-slate-400">
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </div>
                ))}
                <button type="button" onClick={() => setPicker('trigger')} className="text-xs font-bold text-blue-400 hover:text-blue-300">
                  Přidat produkt
                </button>
              </div>
            )}

            {draft.trigger_kind === 'circuit' && (
              <div className="mt-2">
                <Chips label="Druhy okruhů" options={CIRCUIT_TYPES} selected={draft.trigger_refs} onToggle={toggleRef} />
                <p className="mt-1.5 text-xs text-slate-500">Počítají se okruhy založené v půdorysu. Bez výběru každý okruh.</p>
              </div>
            )}
            {draft.trigger_kind === 'frame_group' && <p className="mt-1.5 text-xs text-slate-500">Jednou za každý vícerámeček v půdorysu.</p>}
            {draft.trigger_kind === 'project' && <p className="mt-1.5 text-xs text-slate-500">Jednou za projekt, který má v půdorysu aspoň jednu značku.</p>}
          </div>

          {/* Mnozstvi */}
          <div className="grid gap-4 sm:grid-cols-3">
            <div>
              <label className={LABEL} htmlFor="rule-mode">Množství</label>
              <select id="rule-mode" value={draft.quantity_mode} onChange={(e) => patch({ quantity_mode: e.target.value as RuleQuantityMode })} className={INPUT}>
                {RULE_QUANTITY_MODES.map((m) => <option key={m.id} value={m.id} className="bg-slate-800">{m.name}</option>)}
              </select>
            </div>
            <div>
              <label className={LABEL} htmlFor="rule-quantity">{isPercent ? 'Procent' : 'Kolik'}</label>
              <input id="rule-quantity" value={quantityText} onChange={(e) => setQuantityText(e.target.value)} inputMode="decimal" className={`${INPUT} text-right`} />
            </div>
            {draft.quantity_mode === 'per_n_pieces' ? (
              <div>
                <label className={LABEL} htmlFor="rule-per-n">Na každých (ks)</label>
                <input id="rule-per-n" value={perNText} onChange={(e) => setPerNText(e.target.value)} inputMode="decimal" className={`${INPUT} text-right`} />
              </div>
            ) : !isPercent && (
              <div>
                <label className={LABEL} htmlFor="rule-unit">Jednotka</label>
                <input id="rule-unit" value={draft.unit} onChange={(e) => patch({ unit: e.target.value })} list="rule-units" className={INPUT} />
                <datalist id="rule-units">{UNITS.map((u) => <option key={u} value={u} />)}</datalist>
              </div>
            )}
          </div>
          {draft.quantity_mode === 'per_n_pieces' && (
            <div className="sm:w-1/3">
              <label className={LABEL} htmlFor="rule-unit-n">Jednotka</label>
              <input id="rule-unit-n" value={draft.unit} onChange={(e) => patch({ unit: e.target.value })} list="rule-units-n" className={INPUT} />
              <datalist id="rule-units-n">{UNITS.map((u) => <option key={u} value={u} />)}</datalist>
            </div>
          )}
          {draft.quantity_mode === 'per_meter' && (
            <p className="-mt-3 text-xs text-slate-500">Počítá se z metrů kabelů ve výkazu, ať už z odhadu na vývod, nebo z nakreslených tras.</p>
          )}
          {isPercent && (
            <p className="-mt-3 text-xs text-slate-500">Procento z prodejní ceny přístrojů, rámečků, montážního materiálu a kabelů.</p>
          )}

          {/* Co se prida */}
          {!isPercent && (
            <div>
              <div className={LABEL}>Co se přidá a za kolik</div>
              <div role="radiogroup" aria-label="Zdroj ceny" className="inline-flex flex-wrap gap-1 mb-3">
                {([['own', 'Vlastní cena'], ['product', 'Produkt z katalogu'], ['material', 'Materiál z ceníku']] as const).map(([id, name]) => (
                  <button
                    key={id}
                    type="button"
                    role="radio"
                    aria-checked={source === id}
                    onClick={() => setSource(id)}
                    className={`px-3 py-1.5 rounded-lg text-xs font-bold transition ${
                      source === id ? 'bg-blue-600 text-white' : 'bg-white/[0.06] text-slate-400 hover:text-white'
                    }`}
                  >
                    {name}
                  </button>
                ))}
              </div>

              {source === 'own' && (
                <div className="grid gap-4 sm:grid-cols-2">
                  <div>
                    <label className={LABEL} htmlFor="rule-price">Prodejní cena za jednotku (Kč)</label>
                    <input id="rule-price" value={priceText} onChange={(e) => setPriceText(e.target.value)} inputMode="decimal" className={`${INPUT} text-right`} />
                  </div>
                  <div>
                    <label className={LABEL} htmlFor="rule-cost">Nákupní cena za jednotku (Kč)</label>
                    <input id="rule-cost" value={costText} onChange={(e) => setCostText(e.target.value)} inputMode="decimal" className={`${INPUT} text-right`} />
                  </div>
                </div>
              )}

              {source === 'product' && (
                <button
                  type="button"
                  onClick={() => setPicker('item')}
                  className="flex items-center gap-2 w-full px-3 py-2 rounded-xl border border-white/10 bg-white/[0.06] text-sm text-left text-white hover:bg-white/[0.1] transition"
                >
                  <Package className="w-4 h-4 text-slate-400 shrink-0" />
                  <span className="flex-1 truncate">{itemProduct ? itemProduct.name : 'Vybrat produkt z katalogu'}</span>
                  {itemProduct && <span className="text-xs text-slate-400 tabular-nums">{formatKc(itemProduct.price)}</span>}
                </button>
              )}

              {source === 'material' && (
                <>
                  <select
                    value={draft.material_id ?? ''}
                    onChange={(e) => {
                      const material = materials.find((m) => m.id === e.target.value);
                      patch({ material_id: e.target.value || null, ...(material?.unit ? { unit: material.unit } : {}) });
                    }}
                    aria-label="Materiál z ceníku"
                    className={INPUT}
                  >
                    <option value="" className="bg-slate-800">Vyberte materiál</option>
                    {materials.map((m) => (
                      <option key={m.id} value={m.id} className="bg-slate-800">
                        {m.name} ({formatKc(m.price_per_unit)} / {m.unit})
                      </option>
                    ))}
                  </select>
                  <p className="mt-1.5 text-xs text-slate-500">Ceník materiálu najdete v Administraci → Materiály a ceny.</p>
                </>
              )}
            </div>
          )}

          {wallCapable && (
            <div className="rounded-xl border border-white/10 bg-white/[0.02] p-4">
              <label className="flex items-start gap-2 text-sm text-slate-200 cursor-pointer">
                <input type="checkbox" checked={byWall} onChange={(e) => setByWall(e.target.checked)} className="mt-0.5 w-4 h-4 rounded border-white/20 bg-white/[0.06]" />
                <span>
                  <span className="font-bold text-white">Druh podle stěny (krabice)</span>
                  <span className="block text-xs text-slate-500">
                    Produkt se vybere podle materiálu stěny, na které značka leží. Stěny se kreslí v půdorysu, ostatní mají materiál nastavený v projektu.
                  </span>
                </span>
              </label>
              {byWall && (
                <div className="mt-4 space-y-3">
                  {WALL_KINDS.map((kind) => {
                    const set = variants.filter((v) => v.wall === kind.id).sort((a, b) => a.gang - b.gang);
                    return (
                      <div key={kind.id} data-wall-kind={kind.id}>
                        <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
                          <span className="flex items-center gap-2 w-56 text-sm text-slate-200">
                            <span className="w-2.5 h-2.5 rounded-full shrink-0" style={{ backgroundColor: kind.color }} />
                            <span className="truncate">{kind.name}</span>
                          </span>
                          <div role="group" aria-label={`Násobnost krabice ${kind.box}`} className="inline-flex gap-1">
                            {Array.from({ length: MAX_GANG }, (_, i) => i + 1).map((gang) => {
                              const has = !!variantFor(kind.id, gang);
                              return (
                                <button
                                  key={gang}
                                  type="button"
                                  onClick={() => setVariantPicker({ wall: kind.id, gang })}
                                  title={has ? productById.get(variantFor(kind.id, gang)?.product_id ?? '')?.name ?? 'Produkt už v katalogu není' : `Vybrat produkt pro krabici ${boxLabel(kind.id, gang)}`}
                                  aria-label={`Krabice ${boxLabel(kind.id, gang)}: ${has ? 'změnit produkt' : 'vybrat produkt'}`}
                                  className={`w-9 py-1 rounded-lg text-xs font-bold transition ${
                                    has ? 'bg-blue-600 text-white' : 'bg-white/[0.06] text-slate-400 hover:text-white'
                                  }`}
                                >
                                  {gang}×
                                </button>
                              );
                            })}
                          </div>
                        </div>
                        {set.length > 0 && (
                          <ul className="mt-1.5 ml-[18px] space-y-0.5">
                            {set.map((variant) => {
                              const product = productById.get(variant.product_id);
                              return (
                                <li key={variant.gang} className="flex items-center gap-2 text-xs text-slate-400">
                                  <span className="w-20 shrink-0">{variant.gang}násobná</span>
                                  <span className={`truncate ${product ? 'text-slate-200' : 'text-amber-400'}`}>{product ? product.name : 'Produkt už v katalogu není'}</span>
                                  {product && <span className="tabular-nums shrink-0">{formatKc(product.price)}</span>}
                                  <button type="button" onClick={() => setVariant(variant.wall, variant.gang, null)} aria-label={`Odebrat produkt pro krabici ${boxLabel(variant.wall, variant.gang)}`} className="p-0.5 rounded hover:bg-white/[0.08] text-slate-500 hover:text-white">
                                    <X className="w-3 h-3" />
                                  </button>
                                </li>
                              );
                            })}
                          </ul>
                        )}
                      </div>
                    );
                  })}
                  <p className="text-xs text-slate-500">
                    Číslo je násobnost krabice. Vícenásobná krabice se použije pro vícerámeček stejné velikosti; kde vybraná není, počítá se jedna krabice na každý přístroj.
                    Druh bez produktu se počítá položkou nahoře a výkaz na to upozorní.
                  </p>
                </div>
              )}
            </div>
          )}

          {isLabor && (
            <div className="sm:w-1/2">
              <label className={LABEL} htmlFor="rule-time">Čas na jednotku (h)</label>
              <input id="rule-time" value={timeText} onChange={(e) => setTimeText(e.target.value)} inputMode="decimal" placeholder="Například 0,25" className={`${INPUT} text-right`} />
              <p className="mt-1.5 text-xs text-slate-500">Použije se, když se práce počítá způsobem Čas × sazba.</p>
            </div>
          )}

          <label className="flex items-center gap-2 text-sm text-slate-300 cursor-pointer">
            <input type="checkbox" checked={draft.is_active} onChange={(e) => patch({ is_active: e.target.checked })} className="w-4 h-4 rounded border-white/20 bg-white/[0.06]" />
            Pravidlo je zapnuté
          </label>

          {error && (
            <div className="flex items-start gap-2 px-3 py-2 rounded-lg bg-red-500/10 border border-red-500/20 text-sm text-red-300" role="alert">
              <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" /> {error}
            </div>
          )}
        </div>

        <div className="px-5 py-4 border-t border-white/10 flex justify-end gap-3">
          <button onClick={onClose} className="px-4 py-2 rounded-xl border border-white/10 text-sm font-bold text-slate-400 hover:bg-white/[0.06] transition">Zrušit</button>
          <button onClick={() => void handleSave()} disabled={saving} className="px-4 py-2 rounded-xl bg-blue-600 text-white text-sm font-bold hover:bg-blue-700 transition disabled:opacity-50">
            {saving ? 'Ukládám…' : 'Uložit pravidlo'}
          </button>
        </div>
      </div>

      {picker && (
        <ProductPickerModal
          title={picker === 'item' ? 'Produkt, který se přidá' : 'Produkt, ke kterému se položka přidá'}
          products={products}
          currentId={picker === 'item' ? draft.product_id : null}
          onSelect={(product) => {
            if (picker === 'item') patch({ product_id: product.id, ...(draft.name.trim() ? {} : { name: product.name }) });
            else if (!draft.trigger_refs.includes(product.id)) patch({ trigger_refs: [...draft.trigger_refs, product.id] });
            setPicker(null);
          }}
          onClose={() => setPicker(null)}
        />
      )}

      {variantPicker && (
        <ProductPickerModal
          title={`Krabice ${boxLabel(variantPicker.wall, variantPicker.gang)}`}
          subtitle="Produkt, který se do výkazu přidá u značek na této stěně"
          products={products}
          currentId={variantFor(variantPicker.wall, variantPicker.gang)?.product_id ?? null}
          clearLabel={variantFor(variantPicker.wall, variantPicker.gang) ? 'Odebrat produkt' : undefined}
          onClear={() => { setVariant(variantPicker.wall, variantPicker.gang, null); setVariantPicker(null); }}
          onSelect={(product) => { setVariant(variantPicker.wall, variantPicker.gang, product.id); setVariantPicker(null); }}
          onClose={() => setVariantPicker(null)}
        />
      )}
    </div>
  );
}

function TryOnProjectModal({ rule, onClose }: { rule: PricingRule; onClose: () => void }) {
  const navigate = useNavigate();
  const [projects, setProjects] = useState<{ id: string; name: string }[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');

  useEffect(() => {
    let cancelled = false;
    supabase.from('projects').select('id, name').order('updated_at', { ascending: false }).limit(200).then(({ data }) => {
      if (cancelled) return;
      setProjects((data ?? []) as { id: string; name: string }[]);
      setLoading(false);
    });
    return () => { cancelled = true; };
  }, []);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return (q ? projects.filter((p) => (p.name ?? '').toLowerCase().includes(q)) : projects).slice(0, 40);
  }, [projects, search]);

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm p-4" role="dialog" aria-modal="true" aria-label="Vyzkoušet pravidlo na projektu">
      <div className="bg-navy-900 rounded-2xl border border-white/10 w-full max-w-md shadow-2xl">
        <div className="flex items-center justify-between px-5 py-4 border-b border-white/10">
          <div className="min-w-0">
            <h3 className="text-base font-bold text-white">Vyzkoušet na projektu</h3>
            <p className="text-xs text-slate-400 truncate">{rule.name}</p>
          </div>
          <button onClick={onClose} aria-label="Zavřít" className="p-2 rounded-lg hover:bg-white/[0.06] transition">
            <X className="w-5 h-5 text-slate-400" />
          </button>
        </div>
        <div className="p-5">
          <div className="relative">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-400" />
            <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Hledat projekt" aria-label="Hledat projekt" className={`${INPUT} pl-9`} autoFocus />
          </div>
          <div className="mt-3 max-h-72 overflow-y-auto rounded-xl border border-white/10 bg-white/[0.03]">
            {loading ? (
              <div className="px-3 py-4 text-sm text-slate-500">Načítám projekty…</div>
            ) : filtered.length === 0 ? (
              <div className="px-3 py-4 text-sm text-slate-500">Žádný projekt neodpovídá hledání.</div>
            ) : filtered.map((project) => (
              <button
                key={project.id}
                type="button"
                onClick={() => navigate(`/projekty/${project.id}/prirazeni?pravidlo=${rule.id}`)}
                className="w-full text-left px-3 py-2 text-sm text-slate-200 hover:bg-white/[0.06] border-b border-white/5 last:border-b-0 truncate"
              >
                {project.name || 'Projekt bez názvu'}
              </button>
            ))}
          </div>
          <p className="mt-3 text-xs text-slate-500">Otevře výkaz projektu a zvýrazní řádky, které do něj toto pravidlo přidává. Nic se neuloží.</p>
        </div>
      </div>
    </div>
  );
}

function SettingsNumber({ id, label, suffix, value, onCommit }: { id: string; label: string; suffix: string; value: number | null; onCommit: (value: number | null) => void }) {
  const [text, setText] = useState(numberText(value));
  useEffect(() => { setText(numberText(value)); }, [value]);
  return (
    <div>
      <label className={LABEL} htmlFor={id}>{label}</label>
      <div className="flex items-center gap-2">
        <input
          id={id}
          value={text}
          onChange={(e) => setText(e.target.value)}
          onBlur={() => {
            const parsed = toNumber(text);
            if (text.trim() && parsed === null) { setText(numberText(value)); return; }
            if (parsed !== value) onCommit(parsed);
          }}
          onKeyDown={(e) => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur(); }}
          inputMode="decimal"
          className={`${INPUT} text-right`}
        />
        <span className="text-xs text-slate-400 whitespace-nowrap">{suffix}</span>
      </div>
    </div>
  );
}

export default function PricingRulesPage() {
  const { toast } = useToast();
  const [searchParams, setSearchParams] = useSearchParams();
  const { products, loading: productsLoading } = useCatalogData();
  const { materials } = useMaterials();
  const { types } = useDesignElementTypes();
  const {
    rules, settings, loading, error, missingSchema, saveRule, removeRule, toggleRule, loadDefaults, saveSettings,
  } = usePricingRules();

  const list = useListState(RULE_FILTERS, { remember: 'admin-pravidla-doplnku' });
  const { q: search, sekce: sectionFilter, obor: disciplineFilter, bezceny: onlyUnpriced } = list.values;
  const [editing, setEditing] = useState<PricingRule | 'new' | null>(null);
  const [trying, setTrying] = useState<PricingRule | null>(null);
  const [deleting, setDeleting] = useState<PricingRule | null>(null);
  const [loadingDefaults, setLoadingDefaults] = useState(false);

  const productById = useMemo(() => new Map(products.map((p) => [p.id, p])), [products]);
  const materialById = useMemo(() => new Map(materials.map((m) => [m.id, m])), [materials]);
  const typeBySlug = useMemo(() => new Map(types.map((t) => [t.slug, t])), [types]);
  const priceLookup = useMemo(() => ({
    hasProduct: (id: string) => productById.has(id),
    hasMaterial: (id: string) => materialById.has(id),
  }), [productById, materialById]);

  // Odkaz z vykazu: ?pravidlo=<id> rovnou otevre upravu.
  const linkedRuleId = searchParams.get('pravidlo');
  useEffect(() => {
    if (!linkedRuleId || loading) return;
    const rule = rules.find((r) => r.id === linkedRuleId);
    if (rule) setEditing(rule);
    const next = new URLSearchParams(searchParams);
    next.delete('pravidlo');
    setSearchParams(next, { replace: true });
  }, [linkedRuleId, loading, rules, searchParams, setSearchParams]);

  const missingDefaults = useMemo(() => missingTemplates(rules).length, [rules]);
  const unpricedCount = useMemo(
    () => rules.filter((r) => r.is_active && !ruleHasPrice(r, priceLookup)).length,
    [rules, priceLookup],
  );

  const matchesDiscipline = (rule: PricingRule): boolean => {
    if (!disciplineFilter) return true;
    if (rule.trigger_kind === 'discipline') return rule.trigger_refs.length === 0 || rule.trigger_refs.includes(disciplineFilter);
    if (rule.trigger_kind === 'element_type') {
      return rule.trigger_refs.length === 0 || rule.trigger_refs.some((slug) => {
        const type = typeBySlug.get(slug);
        return type ? disciplineOf(type) === disciplineFilter : false;
      });
    }
    return false;
  };

  const filtered = rules.filter((rule) => {
    if (sectionFilter && rule.section !== sectionFilter) return false;
    if (!matchesDiscipline(rule)) return false;
    if (onlyUnpriced && ruleHasPrice(rule, priceLookup)) return false;
    const q = search.trim().toLowerCase();
    return !q || rule.name.toLowerCase().includes(q);
  });

  const grouped = RULE_SECTIONS
    .map((section) => ({ section, rules: filtered.filter((r) => r.section === section.id) }))
    .filter((group) => group.rules.length > 0);

  const priceLabel = (rule: PricingRule): { text: string; missing: boolean } => {
    if (rule.quantity_mode === 'percent_of_material') return { text: 'z ceny materiálu', missing: false };
    const product = rule.product_id ? productById.get(rule.product_id) : undefined;
    if (product) return { text: `${product.name} · ${formatKc(product.price)}`, missing: false };
    const material = rule.material_id ? materialById.get(rule.material_id) : undefined;
    if (material) return { text: `${material.name} · ${formatKc(material.price_per_unit)} / ${material.unit}`, missing: false };
    const parts: string[] = [];
    if ((rule.unit_price ?? 0) > 0) parts.push(`${formatKc(rule.unit_price)} / ${rule.unit}`);
    if (rule.section === 'labor' && (rule.time_hours ?? 0) > 0) parts.push(`${formatQuantity(rule.time_hours ?? 0)} h`);
    return parts.length > 0 ? { text: parts.join(' · '), missing: false } : { text: 'chybí cena', missing: true };
  };

  const handleLoadDefaults = async () => {
    setLoadingDefaults(true);
    const result = await loadDefaults();
    setLoadingDefaults(false);
    if (result.error) toast(result.error, 'error');
    else if (result.added === 0) toast('Výchozí sada je už načtená');
    else toast(`Přidáno: ${plural(result.added, 'pravidlo', 'pravidla', 'pravidel')}. Doplňte u nich ceny.`);
  };

  const handleSettings = async (changes: Partial<OrgPricingSettings>) => {
    const result = await saveSettings({ ...settings, ...changes });
    if (result.error) toast(result.error, 'error');
  };

  const handleToggle = async (rule: PricingRule, next: boolean) => {
    const result = await toggleRule(rule.id, next);
    if (result.error) toast(result.error, 'error');
  };

  const handleDelete = async () => {
    if (!deleting) return;
    const result = await removeRule(deleting.id);
    if (result.error) toast(result.error, 'error');
    else toast('Pravidlo smazáno');
    setDeleting(null);
  };

  if (loading || productsLoading) {
    return (
      <div className="min-h-screen flex items-center justify-center">
        <div className="animate-spin rounded-full h-8 w-8 border-2 border-blue-500 border-t-transparent" />
      </div>
    );
  }

  return (
    <div className="p-6 max-w-6xl mx-auto space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-white">Pravidla doplňků</h1>
          <p className="text-sm text-slate-400 mt-1 max-w-2xl">
            Co se ke značkám z půdorysu přidá do výkazu a nabídky samo: krabice, kabely, jištění, drobný materiál a práce.
            Změna pravidla se neprojeví v nabídkách, které už jsou vytvořené.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          {missingDefaults > 0 && !missingSchema && (
            <button
              onClick={() => void handleLoadDefaults()}
              disabled={loadingDefaults}
              className="flex items-center gap-2 px-4 py-2 rounded-xl border border-white/10 text-sm font-bold text-slate-200 hover:bg-white/[0.06] transition disabled:opacity-50"
            >
              <Download className="w-4 h-4" />
              {loadingDefaults ? 'Načítám…' : rules.length === 0 ? 'Načíst výchozí sadu' : `Doplnit výchozí sadu (${missingDefaults})`}
            </button>
          )}
          <button
            onClick={() => setEditing('new')}
            disabled={missingSchema}
            className="flex items-center gap-2 px-4 py-2 rounded-xl bg-blue-600 text-white text-sm font-bold hover:bg-blue-700 transition disabled:opacity-50"
          >
            <Plus className="w-4 h-4" /> Nové pravidlo
          </button>
        </div>
      </div>

      {(error || missingSchema) && (
        <div className="flex items-start gap-3 px-4 py-3 rounded-xl bg-amber-500/10 border border-amber-500/20 text-sm text-amber-200" role="alert">
          <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
          <span>{error ?? 'Databáze ještě nemá tabulky pro pravidla doplňků. Spusťte migraci S38.'}</span>
        </div>
      )}

      {/* Vychozi nastaveni firmy */}
      <section className="bg-navy-800/50 rounded-2xl border border-white/10 p-5">
        <h2 className="text-sm font-bold text-white">Výchozí způsob výpočtu</h2>
        <p className="text-xs text-slate-500 mt-0.5 mb-4">Platí pro nové výkazy; u každého projektu ho lze změnit.</p>
        <div className="grid gap-5 lg:grid-cols-2">
          <div>
            <div className={LABEL}>Práce</div>
            <Chips
              label="Způsob počítání práce"
              options={LABOR_MODES}
              selected={[settings.labor_mode]}
              onToggle={(id) => void handleSettings({ labor_mode: id })}
            />
            <p className="mt-1.5 text-xs text-slate-500">{LABOR_MODES.find((m) => m.id === settings.labor_mode)?.hint}</p>
            <div className="mt-3 grid gap-3 sm:grid-cols-2">
              <SettingsNumber id="org-hourly-rate" label="Hodinová sazba" suffix="Kč/h" value={settings.hourly_rate} onCommit={(hourly_rate) => void handleSettings({ hourly_rate })} />
              <SettingsNumber id="org-hourly-cost" label="Náklad na hodinu" suffix="Kč/h" value={settings.hourly_cost} onCommit={(hourly_cost) => void handleSettings({ hourly_cost })} />
            </div>
            <div className="mt-3 grid gap-3 sm:grid-cols-2">
              <div>
                <div className={LABEL}>Paušál</div>
                <Chips
                  label="Druh paušálu"
                  options={[{ id: 'fixed', name: 'Částka' }, { id: 'percent', name: '% z materiálu' }]}
                  selected={[settings.lump_sum_kind]}
                  onToggle={(id) => void handleSettings({ lump_sum_kind: id as OrgPricingSettings['lump_sum_kind'] })}
                />
              </div>
              <SettingsNumber
                id="org-lump-sum"
                label="Výše paušálu"
                suffix={settings.lump_sum_kind === 'percent' ? '%' : 'Kč'}
                value={settings.lump_sum_value}
                onCommit={(lump_sum_value) => void handleSettings({ lump_sum_value })}
              />
            </div>
          </div>
          <div>
            <div className={LABEL}>Kabely</div>
            <Chips
              label="Způsob počítání kabelů"
              options={CABLE_MODES}
              selected={[settings.cable_mode]}
              onToggle={(id) => void handleSettings({ cable_mode: id })}
            />
            <p className="mt-1.5 text-xs text-slate-500">{CABLE_MODES.find((m) => m.id === settings.cable_mode)?.hint}</p>
            <p className="mt-3 text-xs text-slate-500">
              U odhadu se metry berou z pravidel v sekci Kabely. U tras se tato pravidla přeskočí a počítají se metry nakreslených tras
              s cenou z Administrace → Materiály a ceny.
            </p>
          </div>
        </div>
      </section>

      {/* Filtr */}
      <ListToolbar
        search={{ value: search, onChange: (value) => list.set({ q: value }), placeholder: 'Hledat pravidlo…' }}
        activeCount={list.activeCount}
        onReset={list.reset}
        moreCount={disciplineFilter ? 1 : 0}
        more={(
          <label className="flex flex-wrap items-center gap-2 text-xs font-semibold text-slate-400">
            Obor značek
            <select
              value={disciplineFilter}
              onChange={(e) => list.set({ obor: e.target.value })}
              className={FILTER_SELECT}
            >
              <option value="" className="bg-slate-800">Všechny obory</option>
              {PALETTE_DISCIPLINES.map((d) => <option key={d.id} value={d.id} className="bg-slate-800">{d.name}</option>)}
            </select>
          </label>
        )}
      >
        <select
          value={sectionFilter}
          onChange={(e) => list.set({ sekce: e.target.value })}
          aria-label="Sekce nabídky"
          className={FILTER_SELECT}
        >
          <option value="" className="bg-slate-800">Všechny sekce ({rules.length})</option>
          {RULE_SECTIONS.map((section) => (
            <option key={section.id} value={section.id} className="bg-slate-800">
              {section.name} ({rules.filter((r) => r.section === section.id).length})
            </option>
          ))}
        </select>
        {(unpricedCount > 0 || onlyUnpriced) && (
          <button
            type="button"
            aria-pressed={onlyUnpriced}
            onClick={() => list.set({ bezceny: !onlyUnpriced })}
            className={`px-3 py-2.5 rounded-xl text-sm font-bold transition shrink-0 ${
              onlyUnpriced ? 'bg-amber-600 text-white' : 'bg-amber-500/15 text-amber-300 hover:bg-amber-500/25'
            }`}
          >
            Bez ceny: {unpricedCount}
          </button>
        )}
      </ListToolbar>

      {/* Seznam – seskupený podle sekcí nabídky, proto bez stránkování. */}
      {grouped.length === 0 ? (
        <EmptyState
          filtered={rules.length > 0}
          icon={Package}
          emptyTitle="Zatím tu nejsou žádná pravidla"
          emptyHint="Výchozí sada obsahuje krabice, svorky, trubky, jištění, kabely, drobný materiál, dopravu, revizi a montáž. Ceny si doplníte podle sebe."
          action={missingSchema ? undefined : {
            label: loadingDefaults ? 'Načítám…' : 'Načíst výchozí sadu',
            onClick: () => { if (!loadingDefaults) void handleLoadDefaults(); },
          }}
          filteredTitle="Hledání ani filtru neodpovídá žádné pravidlo"
          onReset={list.reset}
        />
      ) : grouped.map(({ section, rules: sectionRules }) => (
        <section key={section.id} className="bg-navy-800/50 rounded-2xl border border-white/10 overflow-hidden">
          <div className="px-5 py-3 border-b border-white/10 flex items-center justify-between">
            <h2 className="text-sm font-bold text-white">{sectionName(section.id)}</h2>
            <span className="text-xs text-slate-500">{plural(sectionRules.length, 'pravidlo', 'pravidla', 'pravidel')}</span>
          </div>
          <div className="divide-y divide-white/5">
            {sectionRules.map((rule) => {
              const price = priceLabel(rule);
              return (
                <div key={rule.id} className={`flex flex-wrap items-center gap-x-4 gap-y-2 px-5 py-3 ${rule.is_active ? '' : 'opacity-60'}`}>
                  <Toggle checked={rule.is_active} onChange={(next) => void handleToggle(rule, next)} label={rule.is_active ? `Vypnout pravidlo ${rule.name}` : `Zapnout pravidlo ${rule.name}`} />
                  <div className="min-w-0 flex-1 basis-56">
                    <div className="font-bold text-white truncate">{rule.name}</div>
                    <div className="text-xs text-slate-400 truncate">
                      {describeTrigger(rule, {
                        typeName: (slug) => typeBySlug.get(slug)?.name,
                        productName: (id) => productById.get(id)?.name,
                      })}
                      {ruleByWall(rule) && (
                        <span className="text-slate-500">
                          {' · druh podle stěny'}
                          {(rule.condition?.variants?.length ?? 0) > 0 && ` (${plural(rule.condition?.variants?.length ?? 0, 'produkt', 'produkty', 'produktů')})`}
                        </span>
                      )}
                    </div>
                  </div>
                  <div className="w-44 text-xs text-slate-300">{describeQuantity(rule)}</div>
                  <div className={`w-56 text-xs truncate ${price.missing ? 'text-amber-400 font-bold' : 'text-slate-300'}`} title={price.text}>
                    {price.missing && <AlertTriangle className="inline w-3.5 h-3.5 mr-1 -mt-0.5" />}
                    {price.text}
                  </div>
                  <div className="flex items-center gap-1 ml-auto">
                    <button onClick={() => setTrying(rule)} title="Vyzkoušet na projektu" aria-label={`Vyzkoušet pravidlo ${rule.name} na projektu`} className="p-2 rounded-lg text-slate-400 hover:text-white hover:bg-white/[0.06] transition">
                      <FlaskConical className="w-4 h-4" />
                    </button>
                    <button onClick={() => setEditing(rule)} title="Upravit" aria-label={`Upravit pravidlo ${rule.name}`} className="p-2 rounded-lg text-slate-400 hover:text-white hover:bg-white/[0.06] transition">
                      <Pencil className="w-4 h-4" />
                    </button>
                    <button onClick={() => setDeleting(rule)} title="Smazat" aria-label={`Smazat pravidlo ${rule.name}`} className="p-2 rounded-lg text-slate-400 hover:text-red-400 hover:bg-red-500/10 transition">
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        </section>
      ))}

      {editing && (
        <RuleModal
          rule={editing === 'new' ? null : editing}
          nextSortOrder={rules.reduce((max, r) => Math.max(max, r.sort_order), 0) + 10}
          products={products}
          materials={materials}
          types={types}
          onSave={saveRule}
          onClose={() => setEditing(null)}
        />
      )}

      {trying && <TryOnProjectModal rule={trying} onClose={() => setTrying(null)} />}

      {deleting && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm p-4" role="dialog" aria-modal="true" aria-label="Smazat pravidlo">
          <div className="bg-navy-900 rounded-2xl border border-white/10 w-full max-w-sm p-6 shadow-2xl">
            <h3 className="font-bold text-white mb-1">Smazat pravidlo?</h3>
            <p className="text-sm text-slate-400 mb-5">
              „{deleting.name}“ se přestane přidávat do nových výkazů. Hotové nabídky zůstanou beze změny. Chcete-li pravidlo jen dočasně vyřadit, stačí ho vypnout.
            </p>
            <div className="flex gap-3">
              <button onClick={() => setDeleting(null)} className="flex-1 px-4 py-2 rounded-xl border border-white/10 text-sm font-bold text-slate-300 hover:bg-white/[0.06] transition">Ponechat</button>
              <button onClick={() => void handleDelete()} className="flex-1 flex items-center justify-center gap-2 px-4 py-2 rounded-xl bg-red-600 text-white text-sm font-bold hover:bg-red-700 transition">
                <Check className="w-4 h-4" /> Smazat
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
