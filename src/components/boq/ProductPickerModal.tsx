import { useEffect, useMemo, useState } from 'react';
import { Search, Star, X } from 'lucide-react';
import type { Product } from '../../types/database';
import { formatKc } from '../../lib/money';

interface Props {
  title: string;
  subtitle?: string;
  products: Product[];
  /** Produkty nabizene pro znacku; zobrazi se nahore. Prvni je vychozi. */
  offeredIds?: string[];
  currentId?: string | null;
  /** Popisek tlacitka pro zruseni vyberu; bez nej se tlacitko neukaze. */
  clearLabel?: string;
  onClear?: () => void;
  onSelect: (product: Product) => void;
  onClose: () => void;
}

const MAX_RESULTS = 60;

/** Vyber produktu z katalogu: nahore nabizene pro znacku, pod nimi hledani v celem katalogu. */
export default function ProductPickerModal({ title, subtitle, products, offeredIds = [], currentId, clearLabel, onClear, onSelect, onClose }: Props) {
  const [search, setSearch] = useState('');

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const offeredRank = useMemo(() => new Map(offeredIds.map((id, index) => [id, index])), [offeredIds]);

  const { offered, others, total } = useMemo(() => {
    const q = search.toLowerCase().trim();
    const matches = (p: Product) => !q
      || p.name.toLowerCase().includes(q)
      || (p.code ?? '').toLowerCase().includes(q)
      || (p.brand ?? '').toLowerCase().includes(q);
    const pool = products.filter((p) => p.kind !== 'design_series' && matches(p));
    const offeredList = pool
      .filter((p) => offeredRank.has(p.id))
      .sort((a, b) => (offeredRank.get(a.id) ?? 0) - (offeredRank.get(b.id) ?? 0));
    const rest = pool.filter((p) => !offeredRank.has(p.id));
    return { offered: offeredList, others: rest.slice(0, MAX_RESULTS), total: rest.length };
  }, [products, search, offeredRank]);

  const renderProduct = (product: Product, isOffered: boolean) => {
    const isCurrent = product.id === currentId;
    return (
      <button
        key={product.id}
        type="button"
        onClick={() => onSelect(product)}
        className={`w-full flex items-center gap-3 px-3 py-2.5 rounded-xl transition text-left ${
          isCurrent ? 'bg-blue-500/15 ring-1 ring-blue-500/40' : 'hover:bg-white/[0.06]'
        }`}
      >
        <div className="w-10 h-10 rounded-lg bg-white/[0.06] overflow-hidden shrink-0 flex items-center justify-center">
          {product.image_url
            ? <img src={product.image_url} alt="" className="w-full h-full object-cover" />
            : <span className="text-[10px] font-bold text-slate-500">{(product.code ?? '').slice(0, 4)}</span>}
        </div>
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2">
            <span className="text-sm font-bold text-white truncate">{product.name}</span>
            {isOffered && offeredRank.get(product.id) === 0 && (
              <span className="shrink-0 inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] font-bold bg-emerald-500/20 text-emerald-400">
                <Star className="w-2.5 h-2.5 fill-current" /> výchozí
              </span>
            )}
            {isCurrent && <span className="shrink-0 px-1.5 py-0.5 rounded text-[10px] font-bold bg-blue-500/20 text-blue-300">vybráno</span>}
          </div>
          <div className="text-xs text-slate-400 truncate">{[product.brand, product.code].filter(Boolean).join(' · ')}</div>
        </div>
        <div className="text-right shrink-0">
          <div className="text-sm font-bold text-white">{formatKc(product.price)}</div>
          {!(Number(product.purchase_price) > 0) && <div className="text-[10px] text-amber-400">bez nákupní ceny</div>}
        </div>
      </button>
    );
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4" role="dialog" aria-modal="true" aria-label={title}>
      <div className="absolute inset-0 bg-black/60" onClick={onClose} />
      <div className="relative bg-slate-800 rounded-2xl border border-white/10 w-full max-w-xl max-h-[85vh] flex flex-col">
        <div className="flex items-start justify-between px-4 py-3 border-b border-white/10">
          <div className="min-w-0">
            <h3 className="font-extrabold text-white truncate">{title}</h3>
            {subtitle && <p className="text-xs text-slate-400 truncate">{subtitle}</p>}
          </div>
          <button type="button" onClick={onClose} aria-label="Zavřít" className="p-1.5 rounded-lg hover:bg-white/[0.06] transition">
            <X className="w-4 h-4 text-slate-400" />
          </button>
        </div>

        <div className="px-4 py-3 border-b border-white/10">
          <div className="relative">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-400" />
            <input
              autoFocus
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Hledat podle názvu, kódu nebo značky…"
              className="w-full pl-9 pr-4 py-2 rounded-lg bg-white/[0.06] border border-white/10 text-sm text-white placeholder-slate-500 focus:outline-none focus:ring-2 focus:ring-blue-500/30"
            />
          </div>
        </div>

        <div className="flex-1 overflow-auto p-2">
          {offered.length > 0 && (
            <>
              <div className="px-3 pt-1 pb-1 text-[11px] font-bold uppercase tracking-wider text-slate-500">Nabízené pro tuto značku</div>
              <div className="space-y-1 mb-2">{offered.map((p) => renderProduct(p, true))}</div>
            </>
          )}
          {others.length > 0 && (
            <>
              <div className="px-3 pt-1 pb-1 text-[11px] font-bold uppercase tracking-wider text-slate-500">
                {offered.length > 0 ? 'Ostatní z katalogu' : 'Katalog'}
              </div>
              <div className="space-y-1">{others.map((p) => renderProduct(p, false))}</div>
              {total > others.length && (
                <div className="px-3 py-2 text-xs text-slate-500">
                  Zobrazeno prvních {others.length} z {total}. Upřesněte hledání.
                </div>
              )}
            </>
          )}
          {offered.length === 0 && others.length === 0 && (
            <div className="text-center py-8 text-sm text-slate-400">Žádný produkt neodpovídá hledání.</div>
          )}
        </div>

        {onClear && clearLabel && (
          <div className="px-4 py-3 border-t border-white/10">
            <button type="button" onClick={onClear} className="text-xs font-bold text-slate-300 hover:text-white underline underline-offset-2">
              {clearLabel}
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
