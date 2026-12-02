import EmptyState from '../../components/ui/list/EmptyState';
import ListToolbar from '../../components/ui/list/ListToolbar';
import Pagination from '../../components/ui/list/Pagination';
import { useListState } from '../../hooks/useListState';
import { paginate, type FilterSchema } from '../../lib/listState';
import { fetchAllRows } from '../../lib/fetchAll';
import { confirmDialog } from '../../lib/dialogs';
import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { ClipboardList, Calendar, CreditCard as Edit2, Trash2 } from 'lucide-react';
import { useHeader } from '../../contexts/HeaderContext';
import { supabase } from '../../lib/supabase';
import { EVENT_TYPE_LABELS, ASSET_TYPE_LABELS } from '../../types/assets';
import EventFormModal from '../../components/assets/EventFormModal';
import { useToast } from '../../components/ui/Toast';
import type { AssetEvent, Asset } from '../../types/assets';

interface EventWithAsset extends AssetEvent {
  asset?: Asset;
}

/** Filtry seznamu uložené v adrese stránky (např. /majetek/historie?typ=service). */
const HISTORY_FILTERS = {
  q: { type: 'string' },
  typ: { type: 'string' },
} satisfies FilterSchema;
const PAGE_SIZE = 50;
const SELECT_CLASS = 'px-3 py-2.5 text-sm font-medium rounded-xl border border-white/10 bg-white/[0.04] text-white focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500/50 max-w-[14rem]';

export default function ServiceHistoryPage() {
  const { setConfig } = useHeader();
  const { toast } = useToast();
  const [events, setEvents] = useState<EventWithAsset[]>([]);
  const [loading, setLoading] = useState(true);
  const list = useListState(HISTORY_FILTERS, { remember: 'majetek-historie' });
  const { q: search, typ: filterType } = list.values;
  const [editEvent, setEditEvent] = useState<EventWithAsset | null>(null);

  useEffect(() => {
    setConfig({ breadcrumbs: [{ label: 'Majetek', href: '/majetek' }, { label: 'Servisní historie' }] });
  }, [setConfig]);

  const loadEvents = async () => {
    // Celá historie po částech (dřív jen posledních 200 záznamů): hledání i součet
    // nákladů mají vycházet ze všech událostí. Zobrazuje se po stranách.
    const { data } = await fetchAllRows<AssetEvent & { assets: Asset }>((from, to) => supabase
      .from('asset_events')
      .select('*, assets(id, name, asset_type, code)')
      .order('event_date', { ascending: false })
      .order('id')
      .range(from, to) as unknown as PromiseLike<{ data: (AssetEvent & { assets: Asset })[] | null; error: unknown }>);

    const mapped = data.map(e => ({
      ...e,
      asset: e.assets,
    }));
    setEvents(mapped);
    setLoading(false);
  };

  useEffect(() => { loadEvents(); }, []);

  const handleDeleteEvent = async (ev: EventWithAsset) => {
    if (!(await confirmDialog(`Opravdu chcete smazat "${ev.title}"?`))) return;
    const { error } = await supabase.from('asset_events').delete().eq('id', ev.id);
    if (error) { toast('Chyba při mazání', 'error'); return; }
    toast('Událost smazána');
    loadEvents();
  };

  const filtered = events.filter(ev => {
    if (filterType && ev.event_type !== filterType) return false;
    if (search) {
      const q = search.toLowerCase();
      if (
        !ev.title.toLowerCase().includes(q) &&
        !(ev.asset?.name || '').toLowerCase().includes(q) &&
        !ev.supplier.toLowerCase().includes(q)
      ) return false;
    }
    return true;
  });

  const totalCost = filtered.reduce((s, e) => s + (e.cost || 0), 0);
  const paged = paginate(filtered, list.page, PAGE_SIZE);

  if (loading) {
    return <div className="space-y-3">{[1, 2, 3, 4].map(i => <div key={i} className="h-14 bg-navy-800/60 rounded-xl border border-white/[0.08] animate-pulse" />)}</div>;
  }

  return (
    <div className="space-y-6">
      <ListToolbar
        search={{ value: search, onChange: (value) => list.set({ q: value }), placeholder: 'Hledat událost, majetek, dodavatele…' }}
        activeCount={list.activeCount}
        onReset={list.reset}
        right={totalCost > 0 ? (
          <div className="text-right">
            <div className="text-[10px] text-slate-400 uppercase tracking-wider">Celkové náklady</div>
            <div className="text-lg font-extrabold text-white leading-tight">{totalCost.toLocaleString('cs-CZ')} Kč</div>
          </div>
        ) : undefined}
      >
        <select
          value={filterType}
          onChange={e => list.set({ typ: e.target.value })}
          aria-label="Typ události"
          className={SELECT_CLASS}
        >
          <option value="">Všechny typy</option>
          {Object.entries(EVENT_TYPE_LABELS).map(([k, v]) => (
            <option key={k} value={k}>{v}</option>
          ))}
        </select>
      </ListToolbar>

      {filtered.length === 0 ? (
        <EmptyState
          bare
          filtered={list.activeCount > 0}
          icon={ClipboardList}
          emptyTitle="Zatím žádné servisní záznamy"
          emptyHint="Servisní události se zapisují u jednotlivého majetku."
          filteredTitle="Hledání ani filtru neodpovídá žádný záznam"
          onReset={list.reset}
        />
      ) : (
        <div className="bg-navy-800/60 rounded-xl border border-white/[0.08] divide-y divide-white/[0.06]">
          {paged.items.map(ev => {
            const typeColorMap: Record<string, string> = {
              service: 'bg-emerald-500/20 text-emerald-400',
              revision: 'bg-blue-500/20 text-blue-400',
              damage: 'bg-red-500/20 text-red-400',
              insurance: 'bg-cyan-500/20 text-cyan-700',
              warranty_claim: 'bg-amber-500/20 text-amber-400',
              stk: 'bg-orange-500/20 text-orange-700',
              calibration: 'bg-white/[0.06] text-slate-300',
            };
            const typeColor = typeColorMap[ev.event_type] || 'bg-white/[0.06] text-slate-300';

            return (
              <div key={ev.id} className="flex items-center gap-4 px-5 py-4 hover:bg-white/[0.04]/50 transition group">
                <div className={`w-9 h-9 rounded-lg flex items-center justify-center shrink-0 ${typeColor}`}>
                  <Calendar className="w-4 h-4" />
                </div>
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2">
                    <span className="text-sm font-semibold text-white truncate">{ev.title}</span>
                    <span className={`text-[10px] font-bold px-2 py-0.5 rounded-full ${typeColor}`}>
                      {EVENT_TYPE_LABELS[ev.event_type] || ev.event_type}
                    </span>
                  </div>
                  <div className="flex items-center gap-3 text-xs text-slate-400 mt-0.5">
                    <Link to={`/majetek/${ev.asset_id}`} className="font-semibold text-blue-400 hover:text-blue-400">
                      {ev.asset?.name || 'Majetek'}
                    </Link>
                    {ev.asset && <span>{ASSET_TYPE_LABELS[ev.asset.asset_type]}</span>}
                    <span>{new Date(ev.event_date).toLocaleDateString('cs-CZ')}</span>
                    {ev.supplier && <span>{ev.supplier}</span>}
                    {ev.odometer_km && <span>{ev.odometer_km.toLocaleString('cs-CZ')} km</span>}
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  {ev.cost > 0 && (
                    <div className="text-right shrink-0 mr-2">
                      <div className="text-sm font-bold text-white">{ev.cost.toLocaleString('cs-CZ')} Kč</div>
                    </div>
                  )}
                  <button
                    onClick={() => setEditEvent(ev)}
                    className="p-1.5 text-slate-400 hover:text-blue-400 hover:bg-blue-500/10 rounded-lg transition opacity-0 group-hover:opacity-100"
                    title="Upravit"
                  >
                    <Edit2 className="w-4 h-4" />
                  </button>
                  <button
                    onClick={() => handleDeleteEvent(ev)}
                    className="p-1.5 text-slate-400 hover:text-red-400 hover:bg-red-500/10 rounded-lg transition opacity-0 group-hover:opacity-100"
                    title="Smazat"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}

      <Pagination info={paged} onPage={list.setPage} unit="záznamů" />

      {editEvent && (
        <EventFormModal
          assetId={editEvent.asset_id}
          event={editEvent}
          onClose={() => setEditEvent(null)}
          onSaved={() => { setEditEvent(null); loadEvents(); }}
        />
      )}
    </div>
  );
}
