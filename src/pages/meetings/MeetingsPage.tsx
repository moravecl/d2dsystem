import { useCallback, useEffect, useRef, useState } from 'react';
import { Plus, MapPin, Users as UsersIcon, FolderKanban, MessageSquare, CalendarDays, User } from 'lucide-react';
import { Link, useSearchParams } from 'react-router-dom';
import ListToolbar from '../../components/ui/list/ListToolbar';
import EmptyState from '../../components/ui/list/EmptyState';
import { useListState } from '../../hooks/useListState';
import { PAGE_PARAM, type FilterSchema } from '../../lib/listState';
import { fetchAllRows } from '../../lib/fetchAll';
import { useHeader } from '../../contexts/HeaderContext';
import { supabase } from '../../lib/supabase';
import MeetingFormModal from './MeetingFormModal';

interface MeetingRow {
  id: string;
  title: string;
  type: string;
  description: string;
  location: string;
  start_date: string;
  start_time: string | null;
  end_date: string;
  end_time: string | null;
  status: string;
  project_id: string | null;
  client_id: string | null;
  created_by: string | null;
  created_at: string;
}

interface ProfileRef { id: string; display_name: string | null; email: string; }
interface ProjectRef { id: string; project_name: string; }
interface ClientRef { id: string; name: string; }

const STATUS_MAP: Record<string, { label: string; color: string }> = {
  planned: { label: 'Plánováno', color: 'bg-white/[0.06] text-slate-400' },
  in_progress: { label: 'Probíhá', color: 'bg-blue-500/10 text-blue-400' },
  completed: { label: 'Dokončeno', color: 'bg-emerald-500/10 text-emerald-400' },
  cancelled: { label: 'Zrušeno', color: 'bg-red-500/10 text-red-400' },
};

/** Filtry uložené v adrese stránky (např. /porady?tab=schuzka&stav=planned&minule=1). */
const MEETING_FILTERS = {
  q: { type: 'string' },
  stav: { type: 'string' },
  minule: { type: 'boolean' },
} satisfies FilterSchema;
const SELECT_CLASS = 'px-3 py-2.5 text-sm font-medium rounded-xl border border-white/10 bg-white/[0.04] text-white focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500/50 max-w-[14rem]';
/** Kolik porad se najednou posílá do dotazu na účastníky a úkoly (delší seznam by se nevešel do adresy dotazu). */
const ID_CHUNK = 100;

export default function MeetingsPage() {
  const { setConfig } = useHeader();
  const [meetings, setMeetings] = useState<MeetingRow[]>([]);
  const [attendeeCounts, setAttendeeCounts] = useState<Record<string, number>>({});
  const [actionCounts, setActionCounts] = useState<Record<string, { total: number; done: number }>>({});
  const [, setProfiles] = useState<ProfileRef[]>([]);
  const [projects, setProjects] = useState<ProjectRef[]>([]);
  const [clients, setClients] = useState<ClientRef[]>([]);
  const [loading, setLoading] = useState(true);
  // Záložka (porady / schůzky) je v adrese jako `tab`, filtry také.
  const [searchParams, setSearchParams] = useSearchParams();
  const activeType: 'porada' | 'schuzka' = searchParams.get('tab') === 'schuzka' ? 'schuzka' : 'porada';
  const setActiveType = useCallback((type: 'porada' | 'schuzka') => {
    setSearchParams((prev) => {
      const next = new URLSearchParams(prev);
      if (type === 'porada') next.delete('tab');
      else next.set('tab', type);
      next.delete(PAGE_PARAM);
      return next;
    }, { replace: true });
  }, [setSearchParams]);
  const list = useListState(MEETING_FILTERS, { remember: 'porady' });
  const { q: search, stav: filterStatus, minule: showPast } = list.values;
  const [showModal, setShowModal] = useState(false);
  const [editData, setEditData] = useState<any>(null);
  // Pořadí načítání: starší odpověď nesmí přepsat novější (přepínač „Minulé“ se mění i obnovením z paměti).
  const loadSeq = useRef(0);

  const newLabel = activeType === 'porada' ? 'Nová porada' : 'Nová schůzka';
  const openNew = useCallback(() => { setEditData(null); setShowModal(true); }, []);

  useEffect(() => {
    setConfig({
      breadcrumbs: [{ label: 'Porady a schůzky' }],
      primaryAction: { label: newLabel, icon: <Plus className="w-4 h-4" />, onClick: openNew },
    });
  }, [setConfig, newLabel, openNew]);

  const load = async () => {
    const seq = ++loadSeq.current;
    const today = new Date().toISOString().split('T')[0];

    // Po částech: s minulými poradami může seznam přesáhnout tisíc řádků.
    const [meetRes, profRes, projRes, cliRes] = await Promise.all([
      fetchAllRows<MeetingRow>((from, to) => {
        let q = supabase.from('meetings').select('*')
          .order('start_date', { ascending: true })
          .order('start_time', { ascending: true, nullsFirst: true })
          .order('id');
        if (!showPast) q = q.gte('start_date', today);
        return q.range(from, to);
      }),
      supabase.from('profiles').select('id, display_name, email'),
      fetchAllRows<ProjectRef>((from, to) => supabase.from('projects').select('id, project_name').order('id').range(from, to)),
      fetchAllRows<ClientRef>((from, to) => supabase.from('clients').select('id, name').order('id').range(from, to)),
    ]);
    if (seq !== loadSeq.current) return;

    const rows = meetRes.data;
    setMeetings(rows);
    setProfiles((profRes.data || []) as ProfileRef[]);
    setProjects(projRes.data);
    setClients(cliRes.data);

    if (rows.length > 0) {
      const ids = rows.map(m => m.id);
      const chunks: string[][] = [];
      for (let i = 0; i < ids.length; i += ID_CHUNK) chunks.push(ids.slice(i, i + ID_CHUNK));
      // Počty se sčítají ze všech řádků, ne jen z první tisícovky.
      const [attParts, actParts] = await Promise.all([
        Promise.all(chunks.map(chunk => fetchAllRows<{ meeting_id: string }>((from, to) =>
          supabase.from('meeting_attendees').select('meeting_id').in('meeting_id', chunk).order('id').range(from, to)))),
        Promise.all(chunks.map(chunk => fetchAllRows<{ meeting_id: string; status: string }>((from, to) =>
          supabase.from('meeting_action_items').select('meeting_id, status').in('meeting_id', chunk).order('id').range(from, to)))),
      ]);
      if (seq !== loadSeq.current) return;
      const attCounts: Record<string, number> = {};
      attParts.flatMap(part => part.data).forEach((a) => { attCounts[a.meeting_id] = (attCounts[a.meeting_id] || 0) + 1; });
      setAttendeeCounts(attCounts);
      const actCounts: Record<string, { total: number; done: number }> = {};
      actParts.flatMap(part => part.data).forEach((a) => {
        if (!actCounts[a.meeting_id]) actCounts[a.meeting_id] = { total: 0, done: 0 };
        actCounts[a.meeting_id].total++;
        if (a.status === 'completed') actCounts[a.meeting_id].done++;
      });
      setActionCounts(actCounts);
    }

    setLoading(false);
  };

  useEffect(() => { load(); }, [showPast]);

  const getProjectName = (id: string | null) => projects.find(p => p.id === id)?.project_name || '';
  const getClientName = (id: string | null) => clients.find(c => c.id === id)?.name || '';

  const filtered = meetings.filter(m => {
    if (m.type !== activeType) return false;
    if (filterStatus && m.status !== filterStatus) return false;
    if (search) {
      const s = search.toLowerCase();
      return m.title.toLowerCase().includes(s) || m.location.toLowerCase().includes(s) || m.description.toLowerCase().includes(s);
    }
    return true;
  });

  const grouped = filtered.reduce<Record<string, MeetingRow[]>>((acc, m) => {
    const key = m.start_date;
    if (!acc[key]) acc[key] = [];
    acc[key].push(m);
    return acc;
  }, {});

  const sortedDates = Object.keys(grouped).sort();
  const formatDate = (d: string) => new Date(d + 'T00:00:00').toLocaleDateString('cs-CZ', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
  const isToday = (d: string) => d === new Date().toISOString().split('T')[0];


  if (loading) {
    return (
      <div className="space-y-4">
        {[1, 2, 3].map(i => <div key={i} className="h-24 bg-navy-800/60 backdrop-blur-sm rounded-2xl border border-white/[0.08] animate-pulse" />)}
      </div>
    );
  }

  return (
    <div className="space-y-6 animate-fade-in">
      <div className="flex items-center gap-3 border-b border-white/10 pb-1">
        <button
          onClick={() => setActiveType('porada')}
          className={`relative px-4 py-2.5 text-sm font-semibold transition ${
            activeType === 'porada' ? 'text-blue-400' : 'text-slate-500 hover:text-slate-300'
          }`}
        >
          Porady
          {activeType === 'porada' && <span className="absolute bottom-0 left-2 right-2 h-0.5 bg-blue-600 rounded-full" />}
        </button>
        <button
          onClick={() => setActiveType('schuzka')}
          className={`relative px-4 py-2.5 text-sm font-semibold transition ${
            activeType === 'schuzka' ? 'text-emerald-400' : 'text-slate-500 hover:text-slate-300'
          }`}
        >
          Schůzky s klientem
          {activeType === 'schuzka' && <span className="absolute bottom-0 left-2 right-2 h-0.5 bg-emerald-600 rounded-full" />}
        </button>
      </div>

      <ListToolbar
        search={{ value: search, onChange: (value) => list.set({ q: value }), placeholder: 'Hledat název, místo nebo popis…' }}
        activeCount={list.activeCount}
        onReset={list.reset}
      >
        <select
          value={filterStatus}
          onChange={e => list.set({ stav: e.target.value })}
          aria-label="Stav"
          className={SELECT_CLASS}
        >
          <option value="" className="bg-navy-800">Všechny stavy</option>
          {Object.entries(STATUS_MAP).map(([k, v]) => <option key={k} value={k} className="bg-navy-800">{v.label}</option>)}
        </select>
        <button
          type="button"
          aria-pressed={showPast}
          onClick={() => list.set({ minule: !showPast })}
          title="Zobrazit i proběhlé"
          className={`px-3 py-2.5 text-sm font-medium rounded-xl border transition-all ${
            showPast
              ? 'bg-amber-500/20 text-amber-300 border-amber-500/40'
              : 'bg-white/[0.07] text-slate-400 border-white/10 hover:bg-white/[0.12]'
          }`}
        >
          Minulé
        </button>
      </ListToolbar>

      {sortedDates.length === 0 ? (
        <EmptyState
          filtered={!!(search || filterStatus)}
          icon={MessageSquare}
          emptyTitle={activeType === 'porada'
            ? (showPast ? 'Zatím tu nejsou žádné porady' : 'Žádné nadcházející porady')
            : (showPast ? 'Zatím tu nejsou žádné schůzky' : 'Žádné nadcházející schůzky')}
          emptyHint={activeType === 'porada' ? 'Vytvořte první interní poradu.' : 'Naplánujte schůzku s klientem.'}
          filteredTitle={activeType === 'porada' ? 'Hledání ani filtru neodpovídá žádná porada' : 'Hledání ani filtru neodpovídá žádná schůzka'}
          onReset={list.reset}
          action={{ label: newLabel, onClick: openNew }}
        />
      ) : (
        <div className="space-y-6">
          {sortedDates.map(date => (
            <div key={date}>
              <div className="flex items-center gap-3 mb-3">
                <div className={`w-2 h-2 rounded-full shrink-0 ${isToday(date) ? 'bg-blue-500 ring-4 ring-blue-100' : 'bg-slate-300'}`} />
                <h3 className={`text-sm font-bold uppercase tracking-wider ${isToday(date) ? 'text-blue-400' : 'text-slate-500'}`}>
                  {isToday(date) && <span className="text-blue-400 mr-2">Dnes</span>}
                  {formatDate(date)}
                </h3>
                <div className="flex-1 h-px bg-white/[0.06]" />
              </div>
              <div className="space-y-2 ml-5">
                {grouped[date].map(m => {
                  const st = STATUS_MAP[m.status] || STATUS_MAP.planned;
                  const ac = actionCounts[m.id];
                  return (
                    <Link
                      key={m.id}
                      to={`/porady/${m.id}`}
                      className="group block bg-navy-800/60 rounded-xl border border-white/[0.08]/60 p-4  hover:shadow-slate-100 transition-all duration-200"
                    >
                      <div className="flex items-start gap-4">
                        <div className="shrink-0 mt-0.5 w-16 text-center">
                          <div className="text-sm font-bold text-white">{m.start_time?.slice(0, 5) || '--:--'}</div>
                          {m.end_time && <div className="text-[10px] text-slate-400">{m.end_time.slice(0, 5)}</div>}
                        </div>
                        <div className={`w-1 self-stretch rounded-full shrink-0 ${m.type === 'schuzka' ? 'bg-emerald-400' : 'bg-blue-400'}`} />
                        <div className="flex-1 min-w-0">
                          <div className="flex items-center gap-2 flex-wrap mb-1">
                            <h4 className="text-sm font-semibold text-white">{m.title}</h4>
                            <span className={`text-[10px] font-bold px-2 py-0.5 rounded-full ${st.color}`}>{st.label}</span>
                          </div>
                          {m.description && <p className="text-xs text-slate-500 mb-2 line-clamp-1">{m.description}</p>}
                          <div className="flex items-center gap-4 flex-wrap text-[11px] text-slate-400">
                            {m.location && (
                              <span className="flex items-center gap-1"><MapPin className="w-3 h-3" /> {m.location}</span>
                            )}
                            {m.project_id && (
                              <span className="flex items-center gap-1 text-blue-500">
                                <FolderKanban className="w-3 h-3" /> {getProjectName(m.project_id)}
                              </span>
                            )}
                            {m.client_id && (
                              <span className="flex items-center gap-1 text-emerald-500">
                                <User className="w-3 h-3" /> {getClientName(m.client_id)}
                              </span>
                            )}
                            {(attendeeCounts[m.id] || 0) > 0 && (
                              <span className="flex items-center gap-1">
                                <UsersIcon className="w-3 h-3" /> {attendeeCounts[m.id]}
                              </span>
                            )}
                            {ac && ac.total > 0 && (
                              <span className="flex items-center gap-1">
                                <CalendarDays className="w-3 h-3" /> {ac.done}/{ac.total} úkolů
                              </span>
                            )}
                          </div>
                        </div>
                      </div>
                    </Link>
                  );
                })}
              </div>
            </div>
          ))}
        </div>
      )}

      <MeetingFormModal
        open={showModal}
        onClose={() => { setShowModal(false); setEditData(null); }}
        onSaved={load}
        editData={editData}
      />
    </div>
  );
}
