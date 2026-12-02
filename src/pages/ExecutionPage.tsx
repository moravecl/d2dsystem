import { useEffect, useMemo } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  HardHat,
  LayoutGrid,
  List,
  ArrowRight,
  MapPin,
  Calendar,
  Clock,
  Banknote,
  BookOpen,
} from 'lucide-react';
import SortControl, { sortItems } from '../components/ui/SortControl';
import ListToolbar from '../components/ui/list/ListToolbar';
import Pagination from '../components/ui/list/Pagination';
import EmptyState from '../components/ui/list/EmptyState';
import { useListState } from '../hooks/useListState';
import { formatSort, paginate, parseSort, toggleInList, type FilterSchema } from '../lib/listState';
import { useHeader } from '../contexts/HeaderContext';
import { useExecutionProjects } from '../hooks/useExecutionProjects';
import ExecutionProjectCard from '../components/execution/ExecutionProjectCard';
import ExecutionStatsBar from '../components/execution/ExecutionStatsBar';

type ViewMode = 'grid' | 'list';
type JobStatus = 'ready' | 'in_progress' | 'paused';

/** Filtry Realizace uložené v adrese stránky (např. /realizace?stav=in_progress&zobrazeni=list). */
const EXECUTION_FILTERS = {
  q: { type: 'string' },
  stav: { type: 'list' },
  razeni: { type: 'string' },
  zobrazeni: { type: 'string', default: 'grid' },
} satisfies FilterSchema;
const NOT_FILTERS: (keyof typeof EXECUTION_FILTERS)[] = ['razeni', 'zobrazeni'];
const PAGE_SIZE = 50;

const ALL_STATUSES: JobStatus[] = ['ready', 'in_progress', 'paused'];

const statusFilterOptions: { key: JobStatus; label: string; dot: string }[] = [
  { key: 'ready', label: 'Připraveno', dot: 'bg-amber-400' },
  { key: 'in_progress', label: 'Probíhá', dot: 'bg-teal-500' },
  { key: 'paused', label: 'Pozastaveno', dot: 'bg-orange-400' },
];

const sortOptions = [
  { key: 'updated_at', label: 'Poslední aktivita' },
  { key: 'project_name', label: 'Název' },
  { key: 'deadline', label: 'Termín' },
  { key: 'total_work_minutes', label: 'Odpracováno' },
  { key: 'approved_budget', label: 'Rozpočet' },
];
/** Řazení, u kterých dává smysl začít od největší (nejnovější) hodnoty. */
const DESC_FIRST = new Set(['updated_at', 'total_work_minutes', 'approved_budget']);

function jobsUnit(count: number): string {
  if (count === 1) return 'zakázka';
  return count >= 2 && count <= 4 ? 'zakázky' : 'zakázek';
}

function formatHoursShort(minutes: number): string {
  if (minutes === 0) return '0h';
  const h = Math.floor(minutes / 60);
  return `${h}h`;
}

function formatCurrencyShort(amount: number): string {
  if (amount === 0) return '-';
  if (amount >= 1000000) return `${(amount / 1000000).toFixed(1)}M`;
  if (amount >= 1000) return `${Math.round(amount / 1000)}k`;
  return `${Math.round(amount)}`;
}

export default function ExecutionPage() {
  const { setConfig } = useHeader();
  const navigate = useNavigate();
  const { projects, loading } = useExecutionProjects();
  const list = useListState(EXECUTION_FILTERS, { remember: 'realizace', notFilters: NOT_FILTERS });
  const search = list.values.q;
  const viewMode: ViewMode = list.values.zobrazeni === 'list' ? 'list' : 'grid';
  const { key: sortKey, dir: sortDir } = parseSort(list.values.razeni, 'updated_at', 'desc');
  // Prázdný výběr znamená všechny tři stavy.
  const selectedStatuses = useMemo(
    () => ALL_STATUSES.filter(status => list.values.stav.includes(status)),
    [list.values.stav],
  );

  const toggleStatus = (status: JobStatus) => {
    const next = toggleInList(selectedStatuses, status);
    list.set({ stav: next.length === ALL_STATUSES.length ? [] : next });
  };

  useEffect(() => {
    setConfig({ breadcrumbs: [{ label: 'Realizace' }] });
  }, [setConfig]);

  const filtered = useMemo(() => {
    const q = search.toLowerCase().trim();
    const shown: string[] = selectedStatuses.length > 0 ? selectedStatuses : ALL_STATUSES;
    let result = projects.filter(p => shown.includes(p.job_status || 'ready'));
    if (q) {
      result = result.filter(p =>
        p.project_name.toLowerCase().includes(q) ||
        p.client_name.toLowerCase().includes(q) ||
        p.address?.toLowerCase().includes(q)
      );
    }
    return sortItems(result, sortKey, sortDir);
  }, [projects, search, sortKey, sortDir, selectedStatuses]);

  const paged = paginate(filtered, list.page, PAGE_SIZE);
  const chipBase = 'flex items-center gap-1.5 px-3 py-2.5 text-sm font-medium rounded-xl border transition-all';
  const chipOn = 'bg-blue-600 text-white border-blue-600';
  const chipOff = 'bg-white/[0.07] text-slate-400 border-white/10 hover:bg-white/[0.12]';

  return (
    <div className="space-y-6">
      {!loading && projects.length > 0 && (
        <ExecutionStatsBar projects={projects} />
      )}

      <ListToolbar
        search={{ value: search, onChange: (value) => list.set({ q: value }), placeholder: 'Hledat zakázku, klienta nebo adresu…' }}
        activeCount={list.activeCount}
        onReset={list.reset}
        right={(
          <>
            <SortControl
              options={sortOptions}
              sortKey={sortKey}
              sortDir={sortDir}
              onChange={(k, d) => {
                const dir = k !== sortKey && DESC_FIRST.has(k) ? 'desc' : d;
                list.set({ razeni: k === 'updated_at' && dir === 'desc' ? '' : formatSort(k, dir) });
              }}
            />
            <div className="flex bg-navy-900/50 rounded-lg p-0.5" role="group" aria-label="Zobrazení">
              <button
                type="button"
                aria-pressed={viewMode === 'grid'}
                onClick={() => list.set({ zobrazeni: 'grid' })}
                className={`px-3 py-1.5 rounded-md text-xs font-bold transition ${viewMode === 'grid' ? 'bg-white/[0.07] text-white ' : 'text-slate-400'}`}
              >
                <LayoutGrid className="w-3.5 h-3.5 inline -mt-0.5 mr-1" />
                Karty
              </button>
              <button
                type="button"
                aria-pressed={viewMode === 'list'}
                onClick={() => list.set({ zobrazeni: 'list' })}
                className={`px-3 py-1.5 rounded-md text-xs font-bold transition ${viewMode === 'list' ? 'bg-white/[0.07] text-white ' : 'text-slate-400'}`}
              >
                <List className="w-3.5 h-3.5 inline -mt-0.5 mr-1" />
                Seznam
              </button>
            </div>
          </>
        )}
      >
        <div className="flex flex-wrap gap-1.5" role="group" aria-label="Stav zakázky">
          <button
            type="button"
            aria-pressed={selectedStatuses.length === 0}
            onClick={() => list.set({ stav: [] })}
            className={`${chipBase} ${selectedStatuses.length === 0 ? chipOn : chipOff}`}
          >
            Vše
            {!loading && <span className={`text-[11px] ${selectedStatuses.length === 0 ? 'text-white/70' : 'text-slate-500'}`}>{projects.length}</span>}
          </button>
          {statusFilterOptions.map(opt => {
            const isActive = selectedStatuses.includes(opt.key);
            const count = projects.filter(p => p.job_status === opt.key).length;
            return (
              <button
                key={opt.key}
                type="button"
                aria-pressed={isActive}
                onClick={() => toggleStatus(opt.key)}
                className={`${chipBase} ${isActive ? chipOn : chipOff}`}
              >
                <span className={`w-2 h-2 rounded-full ${isActive ? 'bg-white/70' : opt.dot}`} />
                {opt.label}
                {!loading && <span className={`text-[11px] ${isActive ? 'text-white/70' : 'text-slate-500'}`}>{count}</span>}
              </button>
            );
          })}
        </div>
      </ListToolbar>

      {loading ? (
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
          {[1, 2, 3].map(i => (
            <div key={i} className="bg-navy-800/60 rounded-xl border border-white/[0.08] overflow-hidden">
              <div className="p-5 space-y-3">
                <div className="h-5 bg-white/[0.06] rounded-lg w-3/4 animate-skeleton" />
                <div className="h-4 bg-white/[0.06] rounded-lg w-1/2 animate-skeleton" />
                <div className="h-2 bg-white/[0.06] rounded-full w-full animate-skeleton mt-4" />
              </div>
              <div className="px-5 py-3 border-t border-white/[0.06] grid grid-cols-4 gap-3">
                {[1, 2, 3, 4].map(j => (
                  <div key={j} className="flex flex-col items-center gap-1">
                    <div className="w-4 h-4 bg-white/[0.06] rounded animate-skeleton" />
                    <div className="h-3 w-8 bg-white/[0.06] rounded animate-skeleton" />
                  </div>
                ))}
              </div>
              <div className="px-5 py-3 border-t border-slate-50 bg-white/[0.04]/50">
                <div className="h-3 bg-white/[0.06] rounded-lg w-2/3 animate-skeleton" />
              </div>
            </div>
          ))}
        </div>
      ) : filtered.length === 0 ? (
        <EmptyState
          filtered={projects.length > 0 && !!(search || selectedStatuses.length > 0)}
          icon={HardHat}
          emptyTitle="Žádné běžící zakázky"
          emptyHint="Zobrazují se tu projekty ve stavu „Realizace“. Přesuňte projekt do fáze realizace a objeví se zde."
          filteredTitle="Hledání ani filtru neodpovídá žádná zakázka"
          onReset={list.reset}
          action={{ label: 'Zobrazit všechny projekty', onClick: () => navigate('/projekty') }}
        />
      ) : viewMode === 'grid' ? (
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
          {paged.items.map((project, i) => (
            <ExecutionProjectCard
              key={project.id}
              project={project}
              index={i}
              onClick={() => navigate(`/projekty/${project.id}?tab=execution`)}
            />
          ))}
        </div>
      ) : (
        <div className="bg-navy-800/60 rounded-xl border border-white/[0.08] overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="bg-white/[0.04] border-b border-white/10">
                  <th className="text-left py-3 px-4 font-semibold text-slate-400">Zakázka</th>
                  <th className="text-left py-3 px-4 font-semibold text-slate-400 hidden md:table-cell">Adresa</th>
                  <th className="text-center py-3 px-4 font-semibold text-slate-400">Čas</th>
                  <th className="text-center py-3 px-4 font-semibold text-slate-400 hidden sm:table-cell">Rozpočet</th>
                  <th className="text-center py-3 px-4 font-semibold text-slate-400 hidden sm:table-cell">Deník</th>
                  <th className="text-center py-3 px-4 font-semibold text-slate-400 hidden lg:table-cell">Úkoly</th>
                  <th className="text-left py-3 px-4 font-semibold text-slate-400 hidden lg:table-cell">Deadline</th>
                  <th className="text-center py-3 px-4 font-semibold text-slate-400 w-10"></th>
                </tr>
              </thead>
              <tbody>
                {paged.items.map((project) => {
                  const deadlineDate = project.deadline ? new Date(project.deadline) : null;
                  const isOverdue = deadlineDate && deadlineDate < new Date();
                  const taskPct = project.total_tasks > 0
                    ? Math.round((project.completed_tasks / project.total_tasks) * 100)
                    : null;

                  return (
                    <tr
                      key={project.id}
                      onClick={() => navigate(`/projekty/${project.id}?tab=execution`)}
                      className="border-b border-white/[0.06] last:border-0 hover:bg-white/[0.04] cursor-pointer transition-colors group"
                    >
                      <td className="py-3 px-4">
                        <div className="flex items-center gap-3">
                          {project.active_timers > 0 && (
                            <span className="w-2 h-2 rounded-full bg-red-500 animate-pulse-dot shrink-0" />
                          )}
                          <div className="min-w-0">
                            <p className="font-semibold text-white group-hover:text-teal-700 transition-colors truncate">
                              {project.project_name}
                            </p>
                            {project.client_name && (
                              <p className="text-xs text-slate-400 truncate">{project.client_name}</p>
                            )}
                          </div>
                        </div>
                      </td>
                      <td className="py-3 px-4 hidden md:table-cell">
                        <span className="flex items-center gap-1 text-xs text-slate-400 truncate max-w-[200px]">
                          <MapPin className="w-3 h-3 shrink-0" />
                          {project.address || '-'}
                        </span>
                      </td>
                      <td className="py-3 px-4 text-center">
                        <span className="flex items-center justify-center gap-1 text-xs font-medium text-blue-400">
                          <Clock className="w-3 h-3" />
                          {formatHoursShort(project.total_work_minutes)}
                        </span>
                      </td>
                      <td className="py-3 px-4 text-center hidden sm:table-cell">
                        <span className="flex items-center justify-center gap-1 text-xs font-medium text-emerald-400">
                          <Banknote className="w-3 h-3" />
                          {formatCurrencyShort(project.approved_budget)}
                        </span>
                      </td>
                      <td className="py-3 px-4 text-center hidden sm:table-cell">
                        <span className="flex items-center justify-center gap-1 text-xs font-medium text-slate-500">
                          <BookOpen className="w-3 h-3" />
                          {project.diary_entries}
                        </span>
                      </td>
                      <td className="py-3 px-4 text-center hidden lg:table-cell">
                        {taskPct !== null ? (
                          <div className="flex items-center justify-center gap-2">
                            <div className="w-16 h-1.5 bg-white/[0.06] rounded-full overflow-hidden">
                              <div
                                className="h-full rounded-full bg-teal-500"
                                style={{ width: `${taskPct}%` }}
                              />
                            </div>
                            <span className="text-xs font-medium text-slate-500">{taskPct}%</span>
                          </div>
                        ) : (
                          <span className="text-xs text-slate-300">-</span>
                        )}
                      </td>
                      <td className="py-3 px-4 hidden lg:table-cell">
                        {deadlineDate ? (
                          <span className={`flex items-center gap-1 text-xs font-medium ${
                            isOverdue ? 'text-red-500' : 'text-slate-500'
                          }`}>
                            <Calendar className="w-3 h-3" />
                            {deadlineDate.toLocaleDateString('cs-CZ')}
                          </span>
                        ) : (
                          <span className="text-xs text-slate-300">-</span>
                        )}
                      </td>
                      <td className="py-3 px-4">
                        <ArrowRight className="w-4 h-4 text-slate-300 group-hover:text-teal-500 transition-colors" />
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {!loading && <Pagination info={paged} onPage={list.setPage} unit={jobsUnit(paged.total)} />}
    </div>
  );
}
