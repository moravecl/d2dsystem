import { confirmDialog } from '../../lib/dialogs';
import { useEffect, useState, useMemo, useCallback } from 'react';
import { useNavigate } from 'react-router-dom';
import { Archive, ArrowRight, MapPin, Calendar, RotateCcw, Trash2, CheckCircle2, XCircle } from 'lucide-react';
import SortControl, { sortItems } from '../../components/ui/SortControl';
import ListToolbar from '../../components/ui/list/ListToolbar';
import Pagination from '../../components/ui/list/Pagination';
import EmptyState from '../../components/ui/list/EmptyState';
import { useListState } from '../../hooks/useListState';
import { formatSort, paginate, parseSort, type FilterSchema } from '../../lib/listState';
import { fetchAllRows } from '../../lib/fetchAll';
import { useHeader } from '../../contexts/HeaderContext';
import { useAuth } from '../../contexts/AuthContext';
import { useToast } from '../../components/ui/Toast';
import StatusBadge from '../../components/ui/StatusBadge';
import { supabase } from '../../lib/supabase';
import { logAudit } from '../../lib/auditLog';

interface ArchivedProject {
  id: string;
  project_name: string;
  client_name: string;
  status: string;
  address: string;
  deadline: string | null;
  responsible_user_id: string | null;
  created_at: string;
  updated_at: string;
}

interface Profile {
  id: string;
  display_name: string | null;
  email: string;
}

/** Filtry archivu uložené v adrese stránky (např. /archiv?stav=cancelled&q=novak). */
const ARCHIVE_FILTERS = {
  q: { type: 'string' },
  stav: { type: 'string' },
  razeni: { type: 'string' },
} satisfies FilterSchema;
const NOT_FILTERS: (keyof typeof ARCHIVE_FILTERS)[] = ['razeni'];
const PAGE_SIZE = 50;

const STATUS_OPTIONS: { key: string; label: string; dot: string }[] = [
  { key: '', label: 'Vše', dot: 'bg-slate-400' },
  { key: 'completed', label: 'Dokončené', dot: 'bg-emerald-500' },
  { key: 'cancelled', label: 'Zrušené', dot: 'bg-red-400' },
];

const sortOptions = [
  { key: 'updated_at', label: 'Poslední změna' },
  { key: 'project_name', label: 'Název' },
  { key: 'created_at', label: 'Datum vytvoření' },
];

function projectsUnit(count: number): string {
  if (count === 1) return 'projekt';
  return count >= 2 && count <= 4 ? 'projekty' : 'projektů';
}

export default function ArchivePage() {
  const { setConfig } = useHeader();
  const { isAdmin } = useAuth();
  const { toast } = useToast();
  const navigate = useNavigate();

  const [projects, setProjects] = useState<ArchivedProject[]>([]);
  const [profiles, setProfiles] = useState<Profile[]>([]);
  const [loading, setLoading] = useState(true);
  const list = useListState(ARCHIVE_FILTERS, { remember: 'archiv-projektu', notFilters: NOT_FILTERS });
  const search = list.values.q;
  const statusFilter = list.values.stav === 'completed' || list.values.stav === 'cancelled' ? list.values.stav : '';
  const { key: sortKey, dir: sortDir } = parseSort(list.values.razeni, 'updated_at', 'desc');

  const loadData = useCallback(async () => {
    const [projectsRes, profilesRes] = await Promise.all([
      // Po částech, aby archiv ani počty nahoře nekončily na tisícím projektu.
      fetchAllRows<ArchivedProject>((from, to) => supabase
        .from('projects')
        .select('id, project_name, client_name, status, address, deadline, responsible_user_id, created_at, updated_at')
        .in('status', ['completed', 'cancelled'])
        .order('updated_at', { ascending: false })
        .order('id')
        .range(from, to)),
      supabase.from('profiles').select('id, display_name, email'),
    ]);
    setProjects(projectsRes.data);
    setProfiles((profilesRes.data || []) as Profile[]);
    setLoading(false);
  }, []);

  useEffect(() => { loadData(); }, [loadData]);

  useEffect(() => {
    setConfig({ breadcrumbs: [{ label: 'Archiv projektů' }] });
  }, [setConfig]);

  const getProfileName = (userId: string | null) => {
    if (!userId) return '';
    const p = profiles.find(pr => pr.id === userId);
    return p?.display_name || p?.email || '';
  };

  const handleRestore = async (projectId: string, e: React.MouseEvent) => {
    e.stopPropagation();
    if (!(await confirmDialog('Obnovit projekt a nastavit stav na „Realizace“?'))) return;
    const { error } = await supabase
      .from('projects')
      .update({ status: 'in_progress', updated_at: new Date().toISOString() })
      .eq('id', projectId);
    if (error) {
      toast('Chyba při obnovení', 'error');
      return;
    }
    await logAudit('project', projectId, 'status_changed', { from: 'archived', to: 'in_progress' });
    toast('Projekt obnoven');
    loadData();
  };

  const handlePermanentDelete = async (projectId: string, e: React.MouseEvent) => {
    e.stopPropagation();
    if (!isAdmin) return;
    if (!(await confirmDialog({
      title: 'Trvale smazat projekt a všechna jeho data?',
      message: 'Všechny nabídky, zakázky, soubory a záznamy budou nenávratně ztraceny. Tuto akci nelze vrátit.',
      confirmLabel: 'Trvale smazat',
      tone: 'danger',
    }))) return;

    const { data: jobRows } = await supabase.from('jobs').select('id').eq('project_id', projectId);
    const jobIds = (jobRows || []).map((j: { id: string }) => j.id);
    if (jobIds.length > 0) {
      await Promise.all([
        supabase.from('job_worklogs').delete().in('job_id', jobIds),
        supabase.from('job_material_entries').delete().in('job_id', jobIds),
        supabase.from('job_diary_entries').delete().in('job_id', jobIds),
      ]);
    }
    await Promise.all([
      supabase.from('jobs').delete().eq('project_id', projectId),
      supabase.from('project_quotes').delete().eq('project_id', projectId),
      supabase.from('project_defects').delete().eq('project_id', projectId),
      supabase.from('tasks').delete().eq('project_id', projectId),
      supabase.from('execution_viceprace').delete().eq('project_id', projectId),
      supabase.from('project_documents').delete().eq('project_id', projectId),
      supabase.from('project_files').delete().eq('project_id', projectId),
      supabase.from('project_project_types').delete().eq('project_id', projectId),
      supabase.from('service_schedules').delete().eq('project_id', projectId),
      supabase.from('service_protocols').delete().eq('project_id', projectId),
      supabase.from('audit_log').delete().eq('entity_type', 'project').eq('entity_id', projectId),
    ]);
    const { error } = await supabase.from('projects').delete().eq('id', projectId);
    if (error) {
      toast('Chyba při mazání', 'error');
      return;
    }
    toast('Projekt trvale smazán');
    loadData();
  };

  const filtered = useMemo(() => {
    let result = projects;
    if (statusFilter) {
      result = result.filter(p => p.status === statusFilter);
    }
    const q = search.toLowerCase().trim();
    if (q) {
      result = result.filter(p =>
        p.project_name.toLowerCase().includes(q) ||
        p.client_name.toLowerCase().includes(q) ||
        p.address?.toLowerCase().includes(q)
      );
    }
    return sortItems(result, sortKey, sortDir);
  }, [projects, search, statusFilter, sortKey, sortDir]);

  const paged = paginate(filtered, list.page, PAGE_SIZE);

  const completedCount = projects.filter(p => p.status === 'completed').length;
  const cancelledCount = projects.filter(p => p.status === 'cancelled').length;

  return (
    <div className="space-y-6">
      {!loading && projects.length > 0 && (
        <div className="grid grid-cols-3 gap-3">
          <div className="bg-navy-800/60 rounded-xl border border-white/[0.08] p-4">
            <div className="text-[11px] font-medium text-slate-400 uppercase tracking-wider mb-1">Celkem</div>
            <div className="text-2xl font-bold text-white">{projects.length}</div>
          </div>
          <div className="bg-navy-800/60 rounded-xl border border-white/[0.08] p-4">
            <div className="text-[11px] font-medium text-slate-400 uppercase tracking-wider mb-1">Dokončených</div>
            <div className="text-2xl font-bold text-green-400">{completedCount}</div>
          </div>
          <div className="bg-navy-800/60 rounded-xl border border-white/[0.08] p-4">
            <div className="text-[11px] font-medium text-slate-400 uppercase tracking-wider mb-1">Zrušených</div>
            <div className="text-2xl font-bold text-red-500">{cancelledCount}</div>
          </div>
        </div>
      )}

      <ListToolbar
        search={{ value: search, onChange: (value) => list.set({ q: value }), placeholder: 'Hledat název, klienta nebo adresu…' }}
        activeCount={list.activeCount}
        onReset={list.reset}
        right={(
          <SortControl
            options={sortOptions}
            sortKey={sortKey}
            sortDir={sortDir}
            onChange={(k, d) => {
              // Data se nabízejí nejdřív od nejnovějšího.
              const dir = k !== sortKey && k !== 'project_name' ? 'desc' : d;
              list.set({ razeni: k === 'updated_at' && dir === 'desc' ? '' : formatSort(k, dir) });
            }}
          />
        )}
      >
        <div className="flex flex-wrap gap-1.5" role="group" aria-label="Stav projektu">
          {STATUS_OPTIONS.map(opt => {
            const active = statusFilter === opt.key;
            const count = opt.key === '' ? projects.length : opt.key === 'completed' ? completedCount : cancelledCount;
            return (
              <button
                key={opt.key}
                type="button"
                aria-pressed={active}
                onClick={() => list.set({ stav: opt.key })}
                className={`flex items-center gap-1.5 px-3 py-2.5 text-sm font-medium rounded-xl border transition-all ${
                  active
                    ? 'bg-blue-600 text-white border-blue-600'
                    : 'bg-white/[0.07] text-slate-400 border-white/10 hover:bg-white/[0.12]'
                }`}
              >
                <span className={`w-2 h-2 rounded-full ${active ? 'bg-white/70' : opt.dot}`} />
                {opt.label}
                {!loading && <span className={`text-[11px] ${active ? 'text-white/70' : 'text-slate-500'}`}>{count}</span>}
              </button>
            );
          })}
        </div>
      </ListToolbar>

      {loading ? (
        <div className="space-y-3">
          {[1, 2, 3, 4].map(i => (
            <div key={i} className="h-20 bg-navy-800/60 rounded-xl border border-white/[0.08] animate-skeleton" />
          ))}
        </div>
      ) : filtered.length === 0 ? (
        <EmptyState
          filtered={!!(search || statusFilter)}
          icon={Archive}
          emptyTitle="Archiv je prázdný"
          emptyHint="Dokončené a zrušené projekty se zobrazí zde."
          filteredTitle="Hledání ani filtru neodpovídá žádný projekt"
          onReset={list.reset}
        />
      ) : (
        <div className="bg-navy-800/60 backdrop-blur-sm rounded-2xl border border-white/[0.08] overflow-hidden ">
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-white/[0.06]">
                  <th className="text-left px-5 py-3.5 text-[11px] font-semibold text-slate-400 uppercase tracking-wider">Projekt</th>
                  <th className="text-left px-5 py-3.5 text-[11px] font-semibold text-slate-400 uppercase tracking-wider hidden sm:table-cell">Klient</th>
                  <th className="text-left px-5 py-3.5 text-[11px] font-semibold text-slate-400 uppercase tracking-wider hidden md:table-cell">Stav</th>
                  <th className="text-left px-5 py-3.5 text-[11px] font-semibold text-slate-400 uppercase tracking-wider hidden lg:table-cell">Osoba</th>
                  <th className="text-left px-5 py-3.5 text-[11px] font-semibold text-slate-400 uppercase tracking-wider hidden lg:table-cell">Uzavřeno</th>
                  <th className="text-right px-5 py-3.5 text-[11px] font-semibold text-slate-400 uppercase tracking-wider">Akce</th>
                </tr>
              </thead>
              <tbody>
                {paged.items.map((project) => (
                  <tr
                    key={project.id}
                    onClick={() => navigate(`/projekty/${project.id}`)}
                    className="border-b border-slate-50 last:border-0 hover:bg-white/[0.04]/50 transition-colors cursor-pointer group"
                  >
                    <td className="px-5 py-3.5">
                      <div className="flex items-center gap-3">
                        <div className={`w-8 h-8 rounded-lg flex items-center justify-center shrink-0 ${
                          project.status === 'completed' ? 'bg-emerald-500/10' : 'bg-red-500/10'
                        }`}>
                          {project.status === 'completed'
                            ? <CheckCircle2 className="w-4 h-4 text-green-500" />
                            : <XCircle className="w-4 h-4 text-red-400" />
                          }
                        </div>
                        <div className="min-w-0">
                          <span className="text-sm font-semibold text-white group-hover:text-blue-400 transition-colors truncate block">
                            {project.project_name}
                          </span>
                          {project.address && (
                            <div className="text-[11px] text-slate-400 flex items-center gap-1 mt-0.5 truncate">
                              <MapPin className="w-3 h-3 shrink-0" />{project.address}
                            </div>
                          )}
                        </div>
                      </div>
                    </td>
                    <td className="px-5 py-3.5 hidden sm:table-cell">
                      <span className="text-sm text-slate-400">{project.client_name || '-'}</span>
                    </td>
                    <td className="px-5 py-3.5 hidden md:table-cell">
                      <StatusBadge status={project.status} />
                    </td>
                    <td className="px-5 py-3.5 hidden lg:table-cell">
                      {project.responsible_user_id ? (
                        <span className="text-sm text-slate-400 truncate block max-w-[120px]">
                          {getProfileName(project.responsible_user_id)}
                        </span>
                      ) : (
                        <span className="text-sm text-slate-300">-</span>
                      )}
                    </td>
                    <td className="px-5 py-3.5 hidden lg:table-cell">
                      <span className="text-xs text-slate-400 flex items-center gap-1">
                        <Calendar className="w-3 h-3" />
                        {new Date(project.updated_at).toLocaleDateString('cs-CZ')}
                      </span>
                    </td>
                    <td className="px-5 py-3.5 text-right">
                      <div className="flex items-center justify-end gap-1" onClick={e => e.stopPropagation()}>
                        <button
                          onClick={(e) => handleRestore(project.id, e)}
                          className="p-2 rounded-lg text-slate-400 hover:text-blue-400 hover:bg-blue-500/10 transition-all"
                          title="Obnovit projekt"
                        >
                          <RotateCcw className="w-4 h-4" />
                        </button>
                        {isAdmin && (
                          <button
                            onClick={(e) => handlePermanentDelete(project.id, e)}
                            className="p-2 rounded-lg text-slate-400 hover:text-red-400 hover:bg-red-500/10 transition-all"
                            title="Trvale smazat"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        )}
                        <button
                          onClick={() => navigate(`/projekty/${project.id}`)}
                          className="p-2 rounded-lg text-slate-400 hover:text-slate-400 hover:bg-white/[0.06] transition-all"
                          title="Otevřít detail"
                        >
                          <ArrowRight className="w-4 h-4" />
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {!loading && <Pagination info={paged} onPage={list.setPage} unit={projectsUnit(paged.total)} />}
    </div>
  );
}
