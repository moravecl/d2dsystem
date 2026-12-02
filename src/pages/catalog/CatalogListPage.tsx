import { useEffect, useState, useCallback } from 'react';
import { useNavigate } from 'react-router-dom';
import { Plus, LayoutGrid, LayoutList, Package, Maximize2, Minimize2, Warehouse } from 'lucide-react';
import { useHeader } from '../../contexts/HeaderContext';
import ListToolbar, { FilterChips } from '../../components/ui/list/ListToolbar';
import Pagination from '../../components/ui/list/Pagination';
import EmptyState from '../../components/ui/list/EmptyState';
import { useListState } from '../../hooks/useListState';
import { paginate, type FilterSchema } from '../../lib/listState';
import { fetchAllRows } from '../../lib/fetchAll';
import { formatKc } from '../../lib/money';
import { useAuth } from '../../contexts/AuthContext';
import { supabase } from '../../lib/supabase';
import type { Product, Category, Subcategory } from '../../types/database';
import ProductDetailModal from '../../components/catalog/ProductDetailModal';
/** Filtry seznamu uložené v adrese stránky (např. /katalog?kategorie=…&znacka=ABB). */
const CATALOG_FILTERS = {
  q: { type: 'string' },
  kategorie: { type: 'string' },
  podkategorie: { type: 'string' },
  znacka: { type: 'string' },
  zobrazeni: { type: 'string', default: 'grid' },
} satisfies FilterSchema;
const NOT_FILTERS: (keyof typeof CATALOG_FILTERS)[] = ['zobrazeni'];
const PAGE_SIZE = 50;
const SELECT_CLASS = 'px-3 py-2.5 text-sm font-medium rounded-xl border border-white/10 bg-white/[0.04] text-white focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500/50 max-w-[14rem]';

export default function CatalogListPage() {
  const { setConfig } = useHeader();
  const { isAdmin } = useAuth();
  const navigate = useNavigate();

  const [products, setProducts] = useState<Product[]>([]);
  const [categories, setCategories] = useState<Category[]>([]);
  const [subcategories, setSubcategories] = useState<Subcategory[]>([]);
  const [loading, setLoading] = useState(true);
  const list = useListState(CATALOG_FILTERS, { remember: 'katalog', notFilters: NOT_FILTERS });
  const { q: search, kategorie: categoryFilter, podkategorie: subcategoryFilter, znacka: brandFilter } = list.values;
  const view: 'grid' | 'table' = list.values.zobrazeni === 'table' ? 'table' : 'grid';
  const setView = (mode: 'grid' | 'table') => list.set({ zobrazeni: mode });
  const [cardSize, setCardSize] = useState<'normal' | 'small'>(() => {
    const saved = localStorage.getItem('catalog_card_size');
    return (saved === 'small' || saved === 'normal') ? saved : 'normal';
  });
  const [selectedProductId, setSelectedProductId] = useState<string | null>(null);
  const [stockMap, setStockMap] = useState<Record<string, { qty: number; unit: string }>>({});

  useEffect(() => {
    localStorage.setItem('catalog_card_size', cardSize);
  }, [cardSize]);

  const loadData = useCallback(async () => {
    const [productsRes, categoriesRes, subcategoriesRes, stockRes] = await Promise.all([
      // Produkty a skladové položky po částech (rozhraní vrací nejvýš 1000 řádků na dotaz).
      fetchAllRows<Product>((from, to) => supabase.from('products').select('*').eq('is_active', true).order('sort_order').order('id').range(from, to)),
      supabase.from('categories').select('*').order('sort_order'),
      supabase.from('subcategories').select('*').order('sort_order'),
      fetchAllRows<{ product_id: string; quantity: number; unit: string }>((from, to) => supabase.from('warehouse_items').select('product_id, quantity, unit').eq('is_active', true).not('product_id', 'is', null).order('id').range(from, to)),
    ]);
    setProducts(productsRes.data);
    setCategories((categoriesRes.data || []) as Category[]);
    setSubcategories((subcategoriesRes.data || []) as Subcategory[]);
    const sm: Record<string, { qty: number; unit: string }> = {};
    for (const item of stockRes.data) {
      if (item.product_id) sm[item.product_id] = { qty: item.quantity, unit: item.unit };
    }
    setStockMap(sm);
    setLoading(false);
  }, []);

  useEffect(() => { loadData(); }, [loadData]);

  useEffect(() => {
    if (isAdmin) {
      setConfig({
        breadcrumbs: [{ label: 'Katalog' }],
        primaryAction: {
          label: 'Nový produkt',
          icon: <Plus className="w-4 h-4" />,
          onClick: () => navigate('/admin/products'),
        },
      });
    } else {
      setConfig({ breadcrumbs: [{ label: 'Katalog' }] });
    }
  }, [setConfig, isAdmin]);


  const brands = [...new Set(products.map(p => p.brand).filter(Boolean))].sort();

  const filteredSubs = categoryFilter ? subcategories.filter(s => s.category_id === categoryFilter) : [];

  const filtered = products.filter((p) => {
    if (categoryFilter && p.category_id !== categoryFilter) return false;
    if (subcategoryFilter && p.subcategory_id !== subcategoryFilter) return false;
    if (brandFilter && p.brand !== brandFilter) return false;
    if (!search) return true;
    const q = search.toLowerCase();
    return p.name.toLowerCase().includes(q) || p.code.toLowerCase().includes(q) || p.brand.toLowerCase().includes(q);
  });

  const paged = paginate(filtered, list.page, PAGE_SIZE);

  const getCategoryName = (catId: string) => categories.find(c => c.id === catId)?.name || '';

  return (
    <div className="space-y-5">
      <ListToolbar
        tourId="catalog-filter"
        search={{ value: search, onChange: (value) => list.set({ q: value }), placeholder: 'Hledat název, kód nebo značku…' }}
        activeCount={list.activeCount}
        onReset={list.reset}
        moreCount={brandFilter ? 1 : 0}
        more={brands.length > 0 ? (
          <FilterChips
            label="Značka"
            options={brands.map((b) => ({ key: b, label: b }))}
            selected={brandFilter ? [brandFilter] : []}
            onToggle={(key) => list.set({ znacka: brandFilter === key ? '' : key })}
          />
        ) : undefined}
        right={(
          <>
            <div className="flex bg-navy-900/50 rounded-lg p-0.5" role="group" aria-label="Zobrazení">
              <button
                type="button"
                aria-pressed={view === 'grid'}
                aria-label="Dlaždice"
                title="Dlaždice"
                onClick={() => setView('grid')}
                className={`p-2 rounded-md transition ${view === 'grid' ? 'bg-white/[0.07] text-white' : 'text-slate-400 hover:text-slate-200'}`}
              >
                <LayoutGrid className="w-4 h-4" />
              </button>
              <button
                type="button"
                aria-pressed={view === 'table'}
                aria-label="Tabulka"
                title="Tabulka"
                onClick={() => setView('table')}
                className={`p-2 rounded-md transition ${view === 'table' ? 'bg-white/[0.07] text-white' : 'text-slate-400 hover:text-slate-200'}`}
              >
                <LayoutList className="w-4 h-4" />
              </button>
            </div>
            {view === 'grid' && (
              <button
                type="button"
                onClick={() => setCardSize(cardSize === 'normal' ? 'small' : 'normal')}
                className="p-2.5 bg-white/[0.07] border border-white/10 rounded-xl text-slate-400 hover:bg-white/[0.12] transition-all"
                title={cardSize === 'normal' ? 'Zmenšit náhledy' : 'Zvětšit náhledy'}
                aria-label={cardSize === 'normal' ? 'Zmenšit náhledy' : 'Zvětšit náhledy'}
              >
                {cardSize === 'normal' ? <Minimize2 className="w-4 h-4" /> : <Maximize2 className="w-4 h-4" />}
              </button>
            )}
          </>
        )}
      >
        <select
          value={categoryFilter}
          onChange={(e) => list.set({ kategorie: e.target.value, podkategorie: '' })}
          aria-label="Kategorie"
          className={SELECT_CLASS}
        >
          <option value="">Všechny kategorie</option>
          {categories.map((c) => (
            <option key={c.id} value={c.id}>{c.name}</option>
          ))}
        </select>
        {filteredSubs.length > 0 && (
          <select
            value={subcategoryFilter}
            onChange={(e) => list.set({ podkategorie: e.target.value })}
            aria-label="Podkategorie"
            className={SELECT_CLASS}
          >
            <option value="">Všechny podkategorie</option>
            {filteredSubs.map((s) => (
              <option key={s.id} value={s.id}>{s.name}</option>
            ))}
          </select>
        )}
      </ListToolbar>

      {loading ? (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-4">
          {[1, 2, 3, 4, 5, 6, 7, 8].map((i) => (
            <div key={i} className="h-48 bg-navy-800/60 rounded-xl border border-white/[0.08] animate-skeleton" />
          ))}
        </div>
      ) : filtered.length === 0 ? (
        <EmptyState
          filtered={list.activeCount > 0}
          icon={Package}
          emptyTitle="Katalog je zatím prázdný"
          emptyHint={isAdmin ? 'První produkt založíte tlačítkem vpravo nahoře.' : 'Produkty do katalogu přidává správce.'}
          filteredTitle="Hledání ani filtrům neodpovídá žádný produkt"
          onReset={list.reset}
        />
      ) : view === 'grid' ? (
        <div className={`grid gap-4 ${
          cardSize === 'small'
            ? 'grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-6'
            : 'grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4'
        }`}>
          {paged.items.map((product) => (
            <div
              key={product.id}
              onClick={() => setSelectedProductId(product.id)}
              className="bg-navy-800/60 rounded-xl border border-white/[0.08] overflow-hidden hover:shadow-lg hover:shadow-slate-200/50 hover:-translate-y-0.5 transition-all duration-200 group cursor-pointer"
            >
              <div className={`${cardSize === 'small' ? 'aspect-square' : 'aspect-[4/3]'} bg-white/[0.04] relative overflow-hidden`}>
                {product.image_url ? (
                  <img
                    src={product.image_url}
                    alt={product.name}
                    className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-300"
                  />
                ) : (
                  <div className="w-full h-full flex items-center justify-center">
                    <Package className="w-10 h-10 text-slate-200" />
                  </div>
                )}
                {product.brand && (
                  <span className="absolute top-2.5 right-2.5 px-2 py-0.5 bg-white/[0.06]/90 backdrop-blur-sm rounded-lg text-xs font-semibold text-slate-400 border border-white/50">
                    {product.brand}
                  </span>
                )}
              </div>
              <div className={`${cardSize === 'small' ? 'p-2' : 'p-4'}`}>
                <div className={`${cardSize === 'small' ? 'text-[10px]' : 'text-xs'} text-slate-400 mb-1 font-medium truncate`}>{product.code}</div>
                <div className={`${cardSize === 'small' ? 'text-xs' : 'text-sm'} font-semibold text-white line-clamp-2 mb-2`}>{product.name}</div>
                <div className="flex items-center justify-between">
                  <span className={`${cardSize === 'small' ? 'text-[10px]' : 'text-xs'} text-slate-500 font-medium truncate`}>{getCategoryName(product.category_id)}</span>
                  <span className={`${cardSize === 'small' ? 'text-xs' : 'text-sm'} font-bold text-white`}>{formatKc(product.price)}</span>
                </div>
                {stockMap[product.id] !== undefined && (
                  <div className={`mt-2 flex items-center gap-1.5 ${cardSize === 'small' ? 'text-[9px]' : 'text-[10px]'}`}>
                    <Warehouse className="w-3 h-3 text-slate-400 shrink-0" />
                    <span className={`font-bold ${stockMap[product.id].qty > 0 ? 'text-emerald-400' : 'text-red-500'}`}>
                      {stockMap[product.id].qty > 0
                        ? `${stockMap[product.id].qty} ${stockMap[product.id].unit} skladem`
                        : 'Není skladem'
                      }
                    </span>
                  </div>
                )}
              </div>
            </div>
          ))}
        </div>
      ) : (
        <div className="bg-navy-800/60 rounded-xl border border-white/[0.08] overflow-hidden  shadow-slate-100">
          <div className="overflow-x-auto">
            <table className="w-full">
              <thead>
                <tr className="bg-white/[0.04]/80">
                  <th className="text-left px-5 py-3 text-xs font-semibold text-slate-500 uppercase tracking-wider border-b border-white/[0.06]">Produkt</th>
                  <th className="text-left px-5 py-3 text-xs font-semibold text-slate-500 uppercase tracking-wider hidden sm:table-cell border-b border-white/[0.06]">SKU</th>
                  <th className="text-left px-5 py-3 text-xs font-semibold text-slate-500 uppercase tracking-wider hidden md:table-cell border-b border-white/[0.06]">Kategorie</th>
                  <th className="text-left px-5 py-3 text-xs font-semibold text-slate-500 uppercase tracking-wider hidden md:table-cell border-b border-white/[0.06]">Značka</th>
                  <th className="text-right px-5 py-3 text-xs font-semibold text-slate-500 uppercase tracking-wider hidden lg:table-cell border-b border-white/[0.06]">Sklad</th>
                  <th className="text-right px-5 py-3 text-xs font-semibold text-slate-500 uppercase tracking-wider border-b border-white/[0.06]">Cena</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/[0.04]">
                {paged.items.map((product) => (
                  <tr key={product.id} className="hover:bg-blue-500/10 transition-colors group">
                    <td className="px-5 py-3.5">
                      <div className="flex items-center gap-3">
                        <div className="w-10 h-10 rounded-xl bg-white/[0.04] flex items-center justify-center shrink-0 overflow-hidden border border-white/[0.06]">
                          {product.image_url ? (
                            <img src={product.image_url} alt="" className="w-full h-full object-cover" />
                          ) : (
                            <Package className="w-4 h-4 text-slate-300" />
                          )}
                        </div>
                        <span className="text-sm font-semibold text-white group-hover:text-blue-400 transition-colors">{product.name}</span>
                      </div>
                    </td>
                    <td className="px-5 py-3.5 text-sm text-slate-500 hidden sm:table-cell">{product.code}</td>
                    <td className="px-5 py-3.5 text-sm text-slate-500 hidden md:table-cell">{getCategoryName(product.category_id)}</td>
                    <td className="px-5 py-3.5 text-sm text-slate-500 hidden md:table-cell">{product.brand}</td>
                    <td className="px-5 py-3.5 text-sm text-right hidden lg:table-cell">
                      {stockMap[product.id] !== undefined ? (
                        <span className={`font-semibold ${stockMap[product.id].qty > 0 ? 'text-emerald-400' : 'text-red-500'}`}>
                          {stockMap[product.id].qty > 0 ? `${stockMap[product.id].qty} ${stockMap[product.id].unit}` : 'Není skladem'}
                        </span>
                      ) : (
                        <span className="text-slate-300">-</span>
                      )}
                    </td>
                    <td className="px-5 py-3.5 text-sm font-semibold text-white text-right">{formatKc(product.price)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {!loading && <Pagination info={paged} onPage={list.setPage} unit="produktů" />}

      {selectedProductId && (
        <ProductDetailModal
          productId={selectedProductId}
          products={products}
          categories={categories}
          onClose={() => setSelectedProductId(null)}
          selected={false}
          onToggle={() => {}}
          onPlace={() => setSelectedProductId(null)}
          qty={0}
        />
      )}
    </div>
  );
}
