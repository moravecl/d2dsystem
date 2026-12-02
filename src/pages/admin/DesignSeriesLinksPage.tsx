import { useState, useMemo } from 'react';
import { Search, Plus, X, Check, Star, Trash2, AlertTriangle, ChevronRight, Package, Grid2x2 as Grid, Layers } from 'lucide-react';
import { useToast } from '../../components/ui/Toast';
import { useCatalogData } from '../../hooks/useCatalogData';
import { useDesignSeriesLinks } from '../../hooks/useDesignSeriesLinks';
import { useDesignElementTypes } from '../../hooks/useDesignElementTypes';
import { disciplineOf, legendCodeOf } from '../../lib/designDisciplines';
import { coverRoleKey } from '../../lib/designPricing';
import type { Product } from '../../types/database';
import { useListState } from '../../hooks/useListState';
import type { FilterSchema } from '../../lib/listState';
import EmptyState from '../../components/ui/list/EmptyState';

/** Hledání řady uložené v adrese stránky (např. /admin/design-series-links?q=valena). */
const SERIES_FILTERS = { q: { type: 'string' } } satisfies FilterSchema;

const FRAME_ROLES = [
  { key: 'frame_1', label: 'Rámeček 1R' },
  { key: 'frame_2_horizontal', label: 'Rámeček 2R (vodorovný)' },
  { key: 'frame_2_vertical', label: 'Rámeček 2R (svislý)' },
  { key: 'frame_3_horizontal', label: 'Rámeček 3R (vodorovný)' },
  { key: 'frame_3_vertical', label: 'Rámeček 3R (svislý)' },
  { key: 'frame_4_horizontal', label: 'Rámeček 4R (vodorovný)' },
  { key: 'frame_4_vertical', label: 'Rámeček 4R (svislý)' },
  { key: 'frame_5_horizontal', label: 'Rámeček 5R (vodorovný)' },
  { key: 'frame_5_vertical', label: 'Rámeček 5R (svislý)' },
];

/** Obory, jejichz znacky se osazuji pristroji z designove rady. */
const SERIES_DISCIPLINES = new Set(['sockets', 'switches', 'data']);

export default function DesignSeriesLinksPage() {
  const { toast } = useToast();
  const { products, loading: productsLoading } = useCatalogData();
  const { links, loading: linksLoading, addLink, updateLink, removeLink } = useDesignSeriesLinks();
  const { types: elementTypes } = useDesignElementTypes();

  // Role se odvozuji ze znacek: pristroj ma klic znacky, kryt klic s priponou.
  // Vykaz z pudorysu podle nich dosadi pristroj, kryt a ramecek sam.
  const deviceRoles = useMemo(
    () => elementTypes
      .filter((t) => t.is_active !== false && SERIES_DISCIPLINES.has(disciplineOf(t)))
      .map((t) => ({ key: t.slug, label: `${legendCodeOf(t)} ${t.name}` })),
    [elementTypes],
  );
  const coverRoles = useMemo(
    () => elementTypes
      .filter((t) => t.is_active !== false && SERIES_DISCIPLINES.has(disciplineOf(t)))
      .map((t) => ({ key: coverRoleKey(t.slug), label: `Kryt: ${legendCodeOf(t)} ${t.name}` })),
    [elementTypes],
  );

  const [selectedSeriesId, setSelectedSeriesId] = useState<string | null>(null);
  const list = useListState(SERIES_FILTERS, { remember: 'admin-designove-rady' });
  const seriesSearch = list.values.q;
  const [productSearch, setProductSearch] = useState('');
  const [showAddModal, setShowAddModal] = useState(false);
  const [saving, setSaving] = useState(false);

  const [addForm, setAddForm] = useState({
    roleKey: '',
    productId: '',
    isDefault: true,
    priority: 0,
    notes: '',
  });

  const designSeriesProducts = useMemo(() => {
    return products.filter((p) => p.kind === 'design_series');
  }, [products]);

  const filteredSeries = useMemo(() => {
    if (!seriesSearch.trim()) return designSeriesProducts;
    const q = seriesSearch.toLowerCase();
    return designSeriesProducts.filter(
      (p) =>
        p.name.toLowerCase().includes(q) ||
        p.code.toLowerCase().includes(q) ||
        (p.brand && p.brand.toLowerCase().includes(q))
    );
  }, [designSeriesProducts, seriesSearch]);

  const selectedSeries = useMemo(
    () => designSeriesProducts.find((p) => p.id === selectedSeriesId),
    [designSeriesProducts, selectedSeriesId]
  );

  const selectedSeriesLinks = useMemo(() => {
    if (!selectedSeriesId) return [];
    return links.filter((l) => l.design_series_id === selectedSeriesId);
  }, [links, selectedSeriesId]);

  const linksByRole = useMemo(() => {
    const map = new Map<string, typeof selectedSeriesLinks>();
    for (const link of selectedSeriesLinks) {
      if (!map.has(link.role_key)) {
        map.set(link.role_key, []);
      }
      map.get(link.role_key)!.push(link);
    }
    for (const [, arr] of map) {
      arr.sort((a, b) => {
        if (a.is_default && !b.is_default) return -1;
        if (!a.is_default && b.is_default) return 1;
        return b.priority - a.priority;
      });
    }
    return map;
  }, [selectedSeriesLinks]);

  const allRoleKeys = useMemo(() => {
    const keys = new Set<string>();
    for (const link of selectedSeriesLinks) {
      keys.add(link.role_key);
    }
    return Array.from(keys).sort();
  }, [selectedSeriesLinks]);

  const normalProducts = useMemo(() => {
    return products.filter((p) => p.kind !== 'design_series');
  }, [products]);

  const filteredProducts = useMemo(() => {
    if (!productSearch.trim()) return normalProducts;
    const q = productSearch.toLowerCase();
    return normalProducts.filter(
      (p) =>
        p.name.toLowerCase().includes(q) ||
        p.code.toLowerCase().includes(q) ||
        (p.brand && p.brand.toLowerCase().includes(q))
    );
  }, [normalProducts, productSearch]);

  const getProductById = (id: string): Product | undefined => products.find((p) => p.id === id);

  const missingFrameRoles = useMemo(() => {
    const existing = new Set(allRoleKeys);
    return FRAME_ROLES.filter((r) => !existing.has(r.key));
  }, [allRoleKeys]);

  const missingModuleRoles = useMemo(() => {
    const existing = new Set(allRoleKeys);
    return deviceRoles.filter((r) => !existing.has(r.key));
  }, [allRoleKeys, deviceRoles]);

  const validationSummary = useMemo(() => {
    const warnings: { type: 'frame' | 'module'; label: string; key: string }[] = [];
    for (const r of missingFrameRoles) {
      warnings.push({ type: 'frame', label: r.label, key: r.key });
    }
    for (const r of missingModuleRoles) {
      warnings.push({ type: 'module', label: r.label, key: r.key });
    }
    return warnings;
  }, [missingFrameRoles, missingModuleRoles]);

  const linkCountBySeries = useMemo(() => {
    const counts = new Map<string, number>();
    for (const link of links) {
      counts.set(link.design_series_id, (counts.get(link.design_series_id) ?? 0) + 1);
    }
    return counts;
  }, [links]);

  const handleAddLink = async () => {
    if (!selectedSeriesId || !addForm.roleKey || !addForm.productId) {
      toast('Vyplňte všechna pole');
      return;
    }

    setSaving(true);
    const result = await addLink({
      designSeriesId: selectedSeriesId,
      productId: addForm.productId,
      roleKey: addForm.roleKey,
      isDefault: addForm.isDefault,
      priority: addForm.priority,
      notes: addForm.notes.trim() || undefined,
    });

    if (result.error) {
      toast(`Chyba: ${result.error}`);
    } else {
      setShowAddModal(false);
      setAddForm({ roleKey: '', productId: '', isDefault: true, priority: 0, notes: '' });
      toast('Mapování přidáno');
    }
    setSaving(false);
  };

  const handleToggleDefault = async (linkId: string, currentDefault: boolean) => {
    const result = await updateLink(linkId, { isDefault: !currentDefault });
    if (result.error) {
      toast(`Chyba: ${result.error}`);
    }
  };

  const handleRemoveLink = async (linkId: string) => {
    const result = await removeLink(linkId);
    if (result.error) {
      toast(`Chyba: ${result.error}`);
    } else {
      toast('Mapování odebráno');
    }
  };

  if (productsLoading || linksLoading) {
    return (
      <div className="min-h-screen flex items-center justify-center">
        <div className="animate-spin rounded-full h-8 w-8 border-2 border-blue-500 border-t-transparent" />
      </div>
    );
  }

  return (
    <div className="p-6 max-w-7xl mx-auto">
      <div className="mb-6">
        <h1 className="text-2xl font-bold text-white">Designové řady</h1>
        <p className="text-sm text-slate-400 mt-1 max-w-3xl">
          K řadě přiřaďte přístroje ke značkám, jejich kryty a rámečky. Výkaz z půdorysu si podle toho
          po výběru řady v projektu sám doplní správné produkty.
        </p>
      </div>

      <div className="grid grid-cols-12 gap-6">
        <div className="col-span-4">
          <div className="bg-navy-800/50 rounded-2xl border border-white/10 overflow-hidden">
            <div className="px-4 py-3 border-b border-white/10">
              <div className="relative">
                <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-400" />
                <input
                  value={seriesSearch}
                  onChange={(e) => list.set({ q: e.target.value })}
                  placeholder="Hledat designovou řadu..."
                  className="w-full pl-10 pr-4 py-2 rounded-xl border border-white/10 bg-white/[0.06] text-sm font-medium focus:outline-none focus:ring-2 focus:ring-blue-500/30"
                />
              </div>
            </div>
            <div className="max-h-[calc(100vh-280px)] overflow-y-auto">
              {filteredSeries.length === 0 ? (
                <EmptyState
                  bare
                  filtered={designSeriesProducts.length > 0}
                  icon={Layers}
                  emptyTitle="Zatím tu nejsou žádné designové řady"
                  emptyHint="Řadu založíte v Administraci → Položky jako položku druhu „Design řada“."
                  filteredTitle="Hledání neodpovídá žádná designová řada"
                  onReset={list.reset}
                />
              ) : (
                filteredSeries.map((series) => {
                  const isSelected = selectedSeriesId === series.id;
                  const linkCount = linkCountBySeries.get(series.id) ?? 0;
                  return (
                    <button
                      key={series.id}
                      onClick={() => setSelectedSeriesId(series.id)}
                      className={`w-full text-left px-4 py-3 border-b border-white/5 transition flex items-center gap-3 ${
                        isSelected ? 'bg-teal-600/20' : 'hover:bg-white/[0.04]'
                      }`}
                    >
                      <div className="w-10 h-10 rounded-lg bg-teal-500/20 overflow-hidden flex items-center justify-center shrink-0">
                        {series.image_url ? (
                          <img src={series.image_url} alt={series.name} className="w-full h-full object-cover" />
                        ) : (
                          <Grid className="w-5 h-5 text-teal-400" />
                        )}
                      </div>
                      <div className="flex-1 min-w-0">
                        <div className="font-bold text-white text-sm truncate">{series.name}</div>
                        <div className="text-xs text-slate-500">
                          {series.brand && `${series.brand} / `}{series.code}
                        </div>
                      </div>
                      <div className="flex items-center gap-2">
                        {linkCount > 0 && (
                          <span className="px-2 py-0.5 rounded-full bg-teal-500/20 text-teal-400 text-[10px] font-bold">
                            {linkCount} mapování
                          </span>
                        )}
                        <ChevronRight className={`w-4 h-4 transition ${isSelected ? 'text-teal-400' : 'text-slate-600'}`} />
                      </div>
                    </button>
                  );
                })
              )}
            </div>
          </div>
        </div>

        <div className="col-span-8">
          {selectedSeries ? (
            <div className="space-y-4">
              <div className="bg-navy-800/50 rounded-2xl border border-white/10 overflow-hidden">
                <div className="px-5 py-4 border-b border-white/10 flex items-center justify-between">
                  <div className="flex items-center gap-3">
                    <div className="w-12 h-12 rounded-xl bg-teal-500/20 overflow-hidden flex items-center justify-center">
                      {selectedSeries.image_url ? (
                        <img src={selectedSeries.image_url} alt={selectedSeries.name} className="w-full h-full object-cover" />
                      ) : (
                        <Grid className="w-6 h-6 text-teal-400" />
                      )}
                    </div>
                    <div>
                      <h2 className="text-lg font-bold text-white">{selectedSeries.name}</h2>
                      <p className="text-xs text-slate-400">
                        {selectedSeries.brand && `${selectedSeries.brand} / `}{selectedSeries.code}
                      </p>
                    </div>
                  </div>
                  <button
                    onClick={() => setShowAddModal(true)}
                    className="flex items-center gap-2 px-4 py-2 rounded-xl bg-teal-600 text-white text-sm font-bold hover:bg-teal-700 transition"
                  >
                    <Plus className="w-4 h-4" />
                    Přidat mapování
                  </button>
                </div>

                {validationSummary.length > 0 && (
                  <div className="px-5 py-3 bg-amber-500/10 border-b border-amber-500/20">
                    <div className="flex items-start gap-3">
                      <AlertTriangle className="w-5 h-5 text-amber-400 shrink-0 mt-0.5" />
                      <div className="flex-1 min-w-0">
                        <div className="text-sm font-bold text-amber-400">
                          Chybí mapování ({validationSummary.length})
                        </div>
                        {missingFrameRoles.length > 0 && (
                          <div className="mt-1.5">
                            <div className="text-[10px] font-bold text-amber-400/80 uppercase tracking-wider mb-1">
                              Rámečky ({missingFrameRoles.length})
                            </div>
                            <div className="flex flex-wrap gap-1">
                              {missingFrameRoles.map((r) => (
                                <button
                                  key={r.key}
                                  onClick={() => {
                                    setAddForm((f) => ({ ...f, roleKey: r.key }));
                                    setShowAddModal(true);
                                  }}
                                  className="px-2 py-0.5 rounded bg-amber-500/20 text-amber-400 text-[10px] font-bold hover:bg-amber-500/30 transition"
                                >
                                  {r.label}
                                </button>
                              ))}
                            </div>
                          </div>
                        )}
                        {missingModuleRoles.length > 0 && (
                          <div className="mt-1.5">
                            <div className="text-[10px] font-bold text-slate-400/80 uppercase tracking-wider mb-1">
                              Přístroje ke značkám ({missingModuleRoles.length})
                            </div>
                            <div className="flex flex-wrap gap-1">
                              {missingModuleRoles.map((r) => (
                                <button
                                  key={r.key}
                                  onClick={() => {
                                    setAddForm((f) => ({ ...f, roleKey: r.key }));
                                    setShowAddModal(true);
                                  }}
                                  className="px-2 py-0.5 rounded bg-slate-500/20 text-slate-400 text-[10px] font-bold hover:bg-slate-500/30 transition"
                                >
                                  {r.label}
                                </button>
                              ))}
                            </div>
                          </div>
                        )}
                      </div>
                    </div>
                  </div>
                )}

                {allRoleKeys.length === 0 ? (
                  <EmptyState
                    bare
                    filtered={false}
                    icon={Package}
                    emptyTitle="Řada zatím nemá žádné mapování"
                    emptyHint="Přiřaďte k ní přístroje, kryty a rámečky."
                    action={{ label: 'Přidat první mapování', onClick: () => setShowAddModal(true) }}
                    filteredTitle="Hledání neodpovídá žádné mapování"
                  />
                ) : (
                  <div className="divide-y divide-white/5">
                    {allRoleKeys.map((roleKey) => {
                      const roleLinks = linksByRole.get(roleKey) || [];
                      const frameRole = FRAME_ROLES.find((r) => r.key === roleKey);
                      const deviceRole = deviceRoles.find((r) => r.key === roleKey);
                      const coverRole = coverRoles.find((r) => r.key === roleKey);
                      const roleLabel = frameRole?.label || deviceRole?.label || coverRole?.label || roleKey;
                      const isFrame = !!frameRole;
                      return (
                        <div key={roleKey} className="px-5 py-3">
                          <div className="flex items-center gap-2 mb-2">
                            <span
                              className={`px-2 py-0.5 rounded text-[10px] font-bold ${
                                isFrame ? 'bg-blue-500/20 text-blue-400' : 'bg-slate-500/20 text-slate-400'
                              }`}
                            >
                              {isFrame ? 'Rámeček' : coverRole ? 'Kryt' : 'Přístroj'}
                            </span>
                            <span className="text-sm font-bold text-white">{roleLabel}</span>
                            <code className="text-[10px] text-slate-500 bg-white/[0.04] px-1.5 py-0.5 rounded">
                              {roleKey}
                            </code>
                          </div>
                          <div className="space-y-1">
                            {roleLinks.map((link) => {
                              const product = getProductById(link.product_id);
                              if (!product) return null;
                              return (
                                <div
                                  key={link.id}
                                  className="flex items-center gap-3 px-3 py-2 rounded-lg bg-white/[0.04] hover:bg-white/[0.06] transition"
                                >
                                  <div className="w-8 h-8 rounded bg-white/[0.06] overflow-hidden flex items-center justify-center shrink-0">
                                    {product.image_url ? (
                                      <img src={product.image_url} alt={product.name} className="w-full h-full object-cover" />
                                    ) : (
                                      <span className="text-slate-500 text-[9px] font-bold">{product.code.slice(0, 2)}</span>
                                    )}
                                  </div>
                                  <div className="flex-1 min-w-0">
                                    <div className="text-sm font-bold text-white truncate">{product.name}</div>
                                    <div className="text-[10px] text-slate-500">{product.code}</div>
                                  </div>
                                  <button
                                    onClick={() => handleToggleDefault(link.id, link.is_default)}
                                    className={`flex items-center gap-1 px-2 py-1 rounded text-[10px] font-bold transition ${
                                      link.is_default
                                        ? 'bg-amber-500/20 text-amber-400'
                                        : 'bg-white/[0.04] text-slate-500 hover:bg-white/[0.08]'
                                    }`}
                                  >
                                    <Star className="w-3 h-3" />
                                    {link.is_default ? 'Výchozí' : 'Alternativa'}
                                  </button>
                                  <button
                                    onClick={() => handleRemoveLink(link.id)}
                                    className="w-7 h-7 rounded flex items-center justify-center bg-white/[0.04] text-slate-500 hover:bg-red-500/20 hover:text-red-400 transition"
                                  >
                                    <Trash2 className="w-3.5 h-3.5" />
                                  </button>
                                </div>
                              );
                            })}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            </div>
          ) : (
            <div className="bg-navy-800/30 rounded-2xl border border-white/5 py-24 text-center">
              <Layers className="w-16 h-16 text-slate-600 mx-auto mb-4" />
              <p className="text-slate-400 text-sm">Vyberte designovou řadu v levém panelu</p>
            </div>
          )}
        </div>
      </div>

      {showAddModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm p-4">
          <div className="bg-navy-900 rounded-2xl border border-white/10 w-full max-w-lg shadow-2xl">
            <div className="flex items-center justify-between px-5 py-4 border-b border-white/10">
              <h3 className="text-base font-bold text-white">Přidat mapování produktu</h3>
              <button
                onClick={() => setShowAddModal(false)}
                className="p-2 rounded-lg hover:bg-white/[0.06] transition"
              >
                <X className="w-5 h-5 text-slate-400" />
              </button>
            </div>
            <div className="p-5 space-y-4">
              <div>
                <label className="block text-xs font-bold text-slate-400 uppercase tracking-wider mb-2">
                  K čemu produkt patří
                </label>
                <select
                  value={addForm.roleKey}
                  onChange={(e) => setAddForm((f) => ({ ...f, roleKey: e.target.value }))}
                  className="w-full px-3 py-2.5 rounded-xl border border-white/10 bg-white/[0.06] text-sm font-medium focus:outline-none focus:ring-2 focus:ring-teal-500/30"
                >
                  <option value="">-- Vyberte roli --</option>
                  <optgroup label="Rámečky">
                    {FRAME_ROLES.map((r) => (
                      <option key={r.key} value={r.key}>{r.label}</option>
                    ))}
                  </optgroup>
                  <optgroup label="Přístroje ke značkám">
                    {deviceRoles.map((r) => (
                      <option key={r.key} value={r.key}>{r.label}</option>
                    ))}
                  </optgroup>
                  <optgroup label="Kryty ke značkám">
                    {coverRoles.map((r) => (
                      <option key={r.key} value={r.key}>{r.label}</option>
                    ))}
                  </optgroup>
                </select>
                <div className="mt-2">
                  <input
                    type="text"
                    value={addForm.roleKey}
                    onChange={(e) => setAddForm((f) => ({ ...f, roleKey: e.target.value }))}
                    placeholder="Nebo vlastní klíč role"
                    aria-label="Vlastní klíč role"
                    className="w-full px-3 py-2 rounded-xl border border-white/10 bg-white/[0.04] text-sm font-medium focus:outline-none focus:ring-2 focus:ring-teal-500/30"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-400 uppercase tracking-wider mb-2">
                  Vyhledat produkt
                </label>
                <div className="relative">
                  <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-400" />
                  <input
                    value={productSearch}
                    onChange={(e) => setProductSearch(e.target.value)}
                    placeholder="Název, kód nebo výrobce..."
                    className="w-full pl-10 pr-4 py-2.5 rounded-xl border border-white/10 bg-white/[0.06] text-sm font-medium focus:outline-none focus:ring-2 focus:ring-teal-500/30"
                  />
                </div>
                <div className="mt-2 max-h-40 overflow-y-auto rounded-xl border border-white/10 bg-white/[0.04]">
                  {filteredProducts.slice(0, 30).map((p) => {
                    const isSelected = addForm.productId === p.id;
                    return (
                      <button
                        key={p.id}
                        onClick={() => setAddForm((f) => ({ ...f, productId: p.id }))}
                        className={`w-full text-left px-3 py-2 flex items-center gap-3 transition ${
                          isSelected ? 'bg-teal-600/20' : 'hover:bg-white/[0.04]'
                        }`}
                      >
                        <div className="w-7 h-7 rounded bg-white/[0.06] overflow-hidden flex items-center justify-center shrink-0">
                          {p.image_url ? (
                            <img src={p.image_url} alt={p.name} className="w-full h-full object-cover" />
                          ) : (
                            <span className="text-slate-500 text-[8px] font-bold">{p.code.slice(0, 2)}</span>
                          )}
                        </div>
                        <div className="flex-1 min-w-0">
                          <div className="text-sm font-bold text-white truncate">{p.name}</div>
                          <div className="text-[10px] text-slate-500">{p.brand && `${p.brand} / `}{p.code}</div>
                        </div>
                        {isSelected && <Check className="w-4 h-4 text-teal-400 shrink-0" />}
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="flex items-center gap-4">
                <label className="flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={addForm.isDefault}
                    onChange={(e) => setAddForm((f) => ({ ...f, isDefault: e.target.checked }))}
                    className="w-4 h-4 rounded border-white/20 bg-white/[0.06] text-teal-500 focus:ring-teal-500/30"
                  />
                  <span className="text-sm text-slate-300">Nastavit jako výchozí</span>
                </label>
                <div className="flex items-center gap-2">
                  <label className="text-xs text-slate-400">Priorita:</label>
                  <input
                    type="number"
                    value={addForm.priority}
                    onChange={(e) => setAddForm((f) => ({ ...f, priority: parseInt(e.target.value) || 0 }))}
                    className="w-16 px-2 py-1 rounded border border-white/10 bg-white/[0.04] text-sm text-center"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-400 uppercase tracking-wider mb-2">
                  Poznámka (volitelné)
                </label>
                <input
                  type="text"
                  value={addForm.notes}
                  onChange={(e) => setAddForm((f) => ({ ...f, notes: e.target.value }))}
                  placeholder="Napište poznámku..."
                  className="w-full px-3 py-2 rounded-xl border border-white/10 bg-white/[0.06] text-sm font-medium focus:outline-none focus:ring-2 focus:ring-teal-500/30"
                />
              </div>
            </div>
            <div className="px-5 py-4 border-t border-white/10 flex justify-end gap-3">
              <button
                onClick={() => setShowAddModal(false)}
                className="px-4 py-2 rounded-xl border border-white/10 text-sm font-bold text-slate-400 hover:bg-white/[0.06] transition"
              >
                Zrušit
              </button>
              <button
                onClick={handleAddLink}
                disabled={!addForm.roleKey || !addForm.productId || saving}
                className="px-4 py-2 rounded-xl bg-teal-600 text-white text-sm font-bold hover:bg-teal-700 transition disabled:opacity-50 disabled:cursor-not-allowed"
              >
                {saving ? 'Ukládám...' : 'Přidat'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
