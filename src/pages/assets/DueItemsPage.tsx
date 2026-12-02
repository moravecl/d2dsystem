import EmptyState from '../../components/ui/list/EmptyState';
import ListToolbar from '../../components/ui/list/ListToolbar';
import Pagination from '../../components/ui/list/Pagination';
import { useListState } from '../../hooks/useListState';
import { paginate, type FilterSchema } from '../../lib/listState';
import { fetchAllRows } from '../../lib/fetchAll';
import { useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { CalendarClock, CheckCircle2, AlertTriangle, Clock, CreditCard as Edit2 } from 'lucide-react';
import { useHeader } from '../../contexts/HeaderContext';
import { supabase } from '../../lib/supabase';
import {
  computeDueStatus, dueStatusColor, dueStatusLabel,
  ASSET_TYPE_LABELS, DUE_TYPE_LABELS,
} from '../../types/assets';
import CompleteDueItemModal from '../../components/assets/CompleteDueItemModal';
import DueItemFormModal from '../../components/assets/DueItemFormModal';
import type { DueItem, Asset, DueStatus } from '../../types/assets';

interface DueWithAsset extends DueItem {
  asset?: Asset;
}

/** Filtry seznamu uložené v adrese stránky (např. /majetek/terminy?stav=overdue&typ=stk). */
const DUE_FILTERS = {
  q: { type: 'string' },
  stav: { type: 'string' },
  typ: { type: 'string' },
} satisfies FilterSchema;
const PAGE_SIZE = 50;
const SELECT_CLASS = 'px-3 py-2.5 text-sm font-medium rounded-xl border border-white/10 bg-white/[0.04] text-white focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500/50 max-w-[14rem]';

export default function DueItemsPage() {
  const { setConfig } = useHeader();
  const [searchParams, setSearchParams] = useSearchParams();
  const [items, setItems] = useState<DueWithAsset[]>([]);
  const [loading, setLoading] = useState(true);
  const list = useListState(DUE_FILTERS, { remember: 'majetek-terminy' });
  const { q: search, stav: filterStatus, typ: filterType } = list.values;
  const setFilterStatus = (value: string) => list.set({ stav: value });
  const [completeItem, setCompleteItem] = useState<DueWithAsset | null>(null);
  const [editItem, setEditItem] = useState<DueWithAsset | null>(null);

  useEffect(() => {
    setConfig({ breadcrumbs: [{ label: 'Majetek', href: '/majetek' }, { label: 'Revize & Termíny' }] });
  }, [setConfig]);

  // Starší odkazy z přehledu majetku používají ?status=…; převedou se na ?stav=….
  const legacyStatus = searchParams.get('status');
  useEffect(() => {
    if (legacyStatus === null) return;
    setSearchParams((prev) => {
      const next = new URLSearchParams(prev);
      next.delete('status');
      if (legacyStatus) next.set('stav', legacyStatus);
      return next;
    }, { replace: true });
  }, [legacyStatus, setSearchParams]);

  const loadItems = async () => {
    // Po částech: počty podle stavu se sčítají ze všech termínů, ne z první tisícovky.
    const { data } = await fetchAllRows<DueItem & { assets: Asset }>((from, to) => supabase
      .from('due_items')
      .select('*, assets(id, name, asset_type, code, license_plate)')
      .order('due_date', { ascending: true })
      .order('id')
      .range(from, to) as unknown as PromiseLike<{ data: (DueItem & { assets: Asset })[] | null; error: unknown }>);

    const mapped = data.map(d => ({
      ...d,
      asset: d.assets,
    }));
    setItems(mapped);
    setLoading(false);
  };

  useEffect(() => { loadItems(); }, []);

  const filtered = items.filter(item => {
    const status = computeDueStatus(item);

    if (filterStatus === 'overdue' && status !== 'overdue') return false;
    if (filterStatus === 'upcoming' && status !== 'upcoming') return false;
    if (filterStatus === 'ok' && status !== 'ok') return false;
    if (filterStatus === 'completed' && status !== 'completed') return false;
    if (!filterStatus && status === 'completed') return false;

    if (filterType && item.due_type !== filterType) return false;

    if (search) {
      const q = search.toLowerCase();
      if (
        !item.label.toLowerCase().includes(q) &&
        !(item.asset?.name || '').toLowerCase().includes(q) &&
        !(item.asset?.code || '').toLowerCase().includes(q)
      ) return false;
    }

    return true;
  });

  const countByStatus = (s: DueStatus) => items.filter(i => computeDueStatus(i) === s).length;
  const paged = paginate(filtered, list.page, PAGE_SIZE);

  if (loading) {
    return <div className="space-y-3">{[1, 2, 3, 4].map(i => <div key={i} className="h-14 bg-navy-800/60 rounded-xl border border-white/[0.08] animate-pulse" />)}</div>;
  }

  return (
    <div className="space-y-6">
      <div className="grid grid-cols-3 gap-4">
        <button
          onClick={() => { setFilterStatus(filterStatus === 'overdue' ? '' : 'overdue'); }}
          className={`flex items-center gap-3 p-4 rounded-xl border transition-all ${filterStatus === 'overdue' ? 'border-red-300 bg-red-500/10 ring-2 ring-red-500/20' : 'border-white/10 bg-white/[0.06] '}`}
        >
          <AlertTriangle className="w-5 h-5 text-red-500" />
          <div className="text-left">
            <div className="text-xl font-extrabold text-white">{countByStatus('overdue')}</div>
            <div className="text-xs text-slate-500">Po termínu</div>
          </div>
        </button>
        <button
          onClick={() => { setFilterStatus(filterStatus === 'upcoming' ? '' : 'upcoming'); }}
          className={`flex items-center gap-3 p-4 rounded-xl border transition-all ${filterStatus === 'upcoming' ? 'border-amber-300 bg-amber-500/10 ring-2 ring-amber-500/20' : 'border-white/10 bg-white/[0.06] '}`}
        >
          <Clock className="w-5 h-5 text-amber-500" />
          <div className="text-left">
            <div className="text-xl font-extrabold text-white">{countByStatus('upcoming')}</div>
            <div className="text-xs text-slate-500">Blíží se (30 dní)</div>
          </div>
        </button>
        <button
          onClick={() => { setFilterStatus(filterStatus === 'ok' ? '' : 'ok'); }}
          className={`flex items-center gap-3 p-4 rounded-xl border transition-all ${filterStatus === 'ok' ? 'border-emerald-300 bg-emerald-500/10 ring-2 ring-emerald-200' : 'border-white/10 bg-white/[0.06] '}`}
        >
          <CheckCircle2 className="w-5 h-5 text-emerald-500" />
          <div className="text-left">
            <div className="text-xl font-extrabold text-white">{countByStatus('ok')}</div>
            <div className="text-xs text-slate-500">V pořádku</div>
          </div>
        </button>
      </div>

      <ListToolbar
        search={{ value: search, onChange: (value) => list.set({ q: value }), placeholder: 'Hledat termín nebo majetek…' }}
        activeCount={list.activeCount}
        onReset={list.reset}
      >
        <select
          value={filterType}
          onChange={e => list.set({ typ: e.target.value })}
          aria-label="Typ termínu"
          className={SELECT_CLASS}
        >
          <option value="">Všechny typy</option>
          {Object.entries(DUE_TYPE_LABELS).map(([k, v]) => (
            <option key={k} value={k}>{v}</option>
          ))}
        </select>
        <button
          type="button"
          aria-pressed={filterStatus === 'completed'}
          onClick={() => setFilterStatus(filterStatus === 'completed' ? '' : 'completed')}
          className={`px-3 py-2.5 text-sm font-medium rounded-xl border transition-all shrink-0 ${
            filterStatus === 'completed'
              ? 'bg-emerald-500/20 text-emerald-300 border-emerald-500/40'
              : 'bg-white/[0.07] text-slate-400 border-white/10 hover:bg-white/[0.12]'
          }`}
        >
          Splněné
        </button>
      </ListToolbar>

      {filtered.length === 0 ? (
        <EmptyState
          bare
          filtered={list.activeCount > 0}
          icon={CalendarClock}
          emptyTitle="Zatím tu nejsou žádné termíny"
          emptyHint="Termíny se zakládají u jednotlivého majetku."
          filteredTitle="Hledání ani filtru neodpovídá žádný termín"
          onReset={list.reset}
        />
      ) : (
        <div className="bg-navy-800/60 rounded-xl border border-white/[0.08] divide-y divide-white/[0.06]">
          {paged.items.map(item => {
            const status = computeDueStatus(item);
            return (
              <div key={item.id} className="flex items-center gap-4 px-5 py-4 hover:bg-white/[0.04]/50 transition group">
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2">
                    <span className="text-sm font-semibold text-white">{item.label}</span>
                    <span className={`text-[10px] font-bold px-2 py-0.5 rounded-full border ${dueStatusColor(status)}`}>
                      {dueStatusLabel(status)}
                    </span>
                  </div>
                  <div className="flex items-center gap-3 text-xs text-slate-400 mt-0.5">
                    <Link to={`/majetek/${item.asset_id}`} className="font-semibold text-blue-400 hover:text-blue-400">
                      {item.asset?.name || 'Majetek'}
                    </Link>
                    <span>{DUE_TYPE_LABELS[item.due_type] || item.due_type}</span>
                    {item.asset && <span>{ASSET_TYPE_LABELS[item.asset.asset_type]}</span>}
                    {item.due_date && <span>Platnost do: {new Date(item.due_date).toLocaleDateString('cs-CZ')}</span>}
                    {item.interval_months && <span>Interval: {item.interval_months} měs.</span>}
                  </div>
                </div>
                <div className="flex items-center gap-2 opacity-0 group-hover:opacity-100 transition">
                  <button
                    onClick={() => setEditItem(item)}
                    className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-blue-400 bg-blue-500/10 border border-blue-500/30 rounded-lg hover:bg-blue-500/20 transition"
                  >
                    <Edit2 className="w-3.5 h-3.5" />
                    Upravit
                  </button>
                  {status !== 'completed' && (
                    <button
                      onClick={() => setCompleteItem(item)}
                      className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-emerald-400 bg-emerald-500/10 border border-emerald-500/30 rounded-lg hover:bg-emerald-500/20 transition"
                    >
                      <CheckCircle2 className="w-3.5 h-3.5" />
                      Splnit
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}

      <Pagination info={paged} onPage={list.setPage} unit="termínů" />

      {completeItem && (
        <CompleteDueItemModal
          item={completeItem}
          assetName={completeItem.asset?.name || ''}
          onClose={() => setCompleteItem(null)}
          onCompleted={() => { setCompleteItem(null); loadItems(); }}
        />
      )}

      {editItem && (
        <DueItemFormModal
          assetId={editItem.asset_id}
          item={editItem}
          onClose={() => setEditItem(null)}
          onSaved={() => { setEditItem(null); loadItems(); }}
        />
      )}
    </div>
  );
}
