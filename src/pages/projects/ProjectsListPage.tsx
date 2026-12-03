import { useEffect, useState, useCallback } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Plus, MapPin, FolderKanban, Calendar,
  ChevronDown, MoreHorizontal, ExternalLink, CheckSquare,
  FileText, Receipt, Wrench,
} from 'lucide-react';
import SortControl, { sortItems } from '../../components/ui/SortControl';
import ListToolbar, { FilterChips } from '../../components/ui/list/ListToolbar';
import Pagination from '../../components/ui/list/Pagination';
import EmptyState from '../../components/ui/list/EmptyState';
import { useListState } from '../../hooks/useListState';
import { fetchAllRows } from '../../lib/fetchAll';
import { formatSort, paginate, parseSort, toggleInList, type FilterSchema } from '../../lib/listState';
import LoadError from '../../components/ui/LoadError';
import { useHeader } from '../../contexts/HeaderContext';
import { useToast } from '../../components/ui/Toast';
import { useAuth } from '../../contexts/AuthContext';
import { usePlanLimits } from '../../hooks/usePlanLimits';
import Modal from '../../components/ui/Modal';
import StatusBadge from '../../components/ui/StatusBadge';
import { supabase } from '../../lib/supabase';
import { logAudit } from '../../lib/auditLog';
import AddressAutocomplete from '../../components/ui/AddressAutocomplete';
import ProjectTypeSelect, { ProjectTypeBadges } from '../../components/ui/ProjectTypeSelect';
import type { Profile, Client } from '../../types/database';

interface ProjectType {
  id: string;
  name: string;
  color: string;
  is_active: boolean;
}

interface ProjectRow {
  id: string;
  project_name: string;
  client_name: string;
  client_id: string | null;
  status: string;
  address: string;
  deadline: string | null;
  responsible_user_id: string | null;
  created_at: string;
  updated_at: string;
  type_ids?: string[];
}

interface ProjectTemplate {
  id: string;
  name: string;
  description: string;
  default_status: string;
}

const STATUS_OPTIONS = [
  { key: 'lead', label: 'Lead' },
  { key: 'design', label: 'Návrh' },
  { key: 'quote', label: 'Nabídka' },
  { key: 'approval', label: 'Schválení' },
  { key: 'in_progress', label: 'Realizace' },
];

const STATUS_CHIP_COLORS: Record<string, string> = {
  lead: 'bg-slate-500/20 text-slate-300 border-slate-500/40',
  design: 'bg-sky-500/20 text-sky-300 border-sky-500/40',
  quote: 'bg-cyan-500/20 text-cyan-300 border-cyan-500/40',
  approval: 'bg-amber-500/20 text-amber-300 border-amber-500/40',
  in_progress: 'bg-emerald-500/20 text-emerald-300 border-emerald-500/40',
};

const STATUS_LEFT_BORDER: Record<string, string> = {
  lead: 'border-l-slate-500',
  design: 'border-l-sky-500',
  quote: 'border-l-cyan-500',
  approval: 'border-l-amber-500',
  in_progress: 'border-l-emerald-500',
};

const DEADLINE_OPTIONS = [
  { key: 'today', label: 'Dnes' },
  { key: '7days', label: '7 dní' },
  { key: 'month', label: 'Měsíc' },
  { key: 'none', label: 'Bez termínu' },
  { key: 'overdue', label: 'Po termínu' },
];

const SAVED_VIEWS = [
  { key: 'mine', label: 'Moje' },
  { key: 'quotes', label: 'Nabídky' },
  { key: 'overdue', label: 'Po termínu' },
  { key: 'thisweek', label: 'Tento týden' },
];

/** Filtry seznamu uložené v adrese stránky (např. /projekty?stav=quote&termin=overdue). */
const PROJECT_FILTERS = {
  q: { type: 'string' },
  stav: { type: 'list' },
  typ: { type: 'list' },
  osoba: { type: 'list' },
  termin: { type: 'string' },
  pohled: { type: 'string' },
  razeni: { type: 'string' },
} satisfies FilterSchema;
const NOT_FILTERS: (keyof typeof PROJECT_FILTERS)[] = ['razeni'];
const PAGE_SIZE = 50;

const EXPAND_QUICK_ACTIONS = [
  { label: 'Otevřít', icon: ExternalLink, tab: '' },
  { label: 'Úkoly', icon: CheckSquare, tab: 'tasks' },
  { label: 'Nabídka', icon: FileText, tab: 'quotes' },
  { label: 'Faktury', icon: Receipt, tab: 'finance' },
  { label: 'Servis', icon: Wrench, tab: 'service' },
];

function formatRelativeTime(dateStr: string): string {
  const diff = Date.now() - new Date(dateStr).getTime();
  const days = Math.floor(diff / (1000 * 60 * 60 * 24));
  if (days === 0) return 'Dnes';
  if (days === 1) return 'Včera';
  if (days < 7) return `před ${days} dny`;
  if (days < 30) return `před ${Math.floor(days / 7)} týd.`;
  if (days < 365) return `před ${Math.floor(days / 30)} měs.`;
  return `před ${Math.floor(days / 365)} r.`;
}

function formatShortAddress(address: string): string {
  if (!address) return '';
  const parts = address.split(',').map((s) => s.trim());
  if (parts.length >= 2) {
    const pscIndex = parts.findIndex((p) => /^\d{3}\s?\d{2}/.test(p));
    const city = pscIndex > 0 ? parts[pscIndex - 1] : parts[parts.length - 1];
    return `${parts[0]}, ${city}`;
  }
  return address;
}

function getMapUrl(address: string): string {
  return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(address)}`;
}

export default function ProjectsListPage() {
  const { setConfig } = useHeader();
  const { toast } = useToast();
  const { user } = useAuth();
  const navigate = useNavigate();
  const planLimits = usePlanLimits();

  const [projects, setProjects] = useState<ProjectRow[]>([]);
  const [profiles, setProfiles] = useState<Profile[]>([]);
  const [clients, setClients] = useState<Client[]>([]);
  const [projectTypes, setProjectTypes] = useState<ProjectType[]>([]);
  const [templates, setTemplates] = useState<ProjectTemplate[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(false);

  const list = useListState(PROJECT_FILTERS, { remember: 'projekty', notFilters: NOT_FILTERS });
  const { q: search, stav: statusFilters, typ: typeFilters, osoba: personFilters, termin: deadlineFilter, pohled: savedView } = list.values;
  const { key: sortKey, dir: sortDir } = parseSort(list.values.razeni, 'updated_at', 'desc');
  const [expandedRowId, setExpandedRowId] = useState<string | null>(null);
  const [showModal, setShowModal] = useState(false);
  const [saving, setSaving] = useState(false);

  const [form, setForm] = useState({
    project_name: '',
    client_id: '',
    address: '',
    address_lat: null as number | null,
    address_lon: null as number | null,
    status: 'lead',
    responsible_user_id: '',
    deadline: '',
    type_ids: [] as string[],
    template_id: '',
  });

  const loadData = useCallback(async () => {
    // Projekty, klienti a přiřazení typů po částech, aby seznam nekončil na tisícím řádku.
    const [projectsRes, profilesRes, clientsRes, typesRes, typeAssignmentsRes, templatesRes] = await Promise.all([
      fetchAllRows<ProjectRow>((from, to) => supabase.from('projects').select('id, project_name, client_name, client_id, status, address, deadline, responsible_user_id, created_at, updated_at').not('status', 'in', '("completed","cancelled")').order('updated_at', { ascending: false }).order('id').range(from, to)),
      supabase.from('profiles').select('*'),
      fetchAllRows<Client>((from, to) => supabase.from('clients').select('*').eq('is_active', true).order('name').order('id').range(from, to)),
      supabase.from('project_types').select('id, name, color, is_active').order('sort_order'),
      fetchAllRows<{ project_id: string; project_type_id: string }>((from, to) => supabase.from('project_project_types').select('project_id, project_type_id').order('project_id').order('project_type_id').range(from, to)),
      supabase.from('project_templates').select('id, name, description, default_status').eq('is_active', true).order('name'),
    ]);
    const assignmentMap: Record<string, string[]> = {};
    for (const a of typeAssignmentsRes.data) {
      if (!assignmentMap[a.project_id]) assignmentMap[a.project_id] = [];
      assignmentMap[a.project_id].push(a.project_type_id);
    }
    // Chyba načtení není prázdný seznam – uživatel dostane možnost zkusit to znovu.
    setLoadError(!!projectsRes.error);
    const rows = projectsRes.data.map((p) => ({ ...p, type_ids: assignmentMap[p.id] || [] }));
    setProjects(rows as ProjectRow[]);
    setProfiles((profilesRes.data || []) as Profile[]);
    setClients(clientsRes.data);
    setProjectTypes((typesRes.data || []) as ProjectType[]);
    setTemplates((templatesRes.data || []) as ProjectTemplate[]);
    setLoading(false);
  }, []);

  useEffect(() => { loadData(); }, [loadData]);

  useEffect(() => {
    setConfig({
      breadcrumbs: [{ label: 'Projekty' }],
      primaryAction: {
        label: 'Nový projekt',
        icon: <Plus className="w-4 h-4" />,
        onClick: () => {
          if (!planLimits.canAddProject) {
            toast(`Dosáhli jste limitu ${planLimits.maxProjects} projektů pro váš plán. Přejděte na vyšší plán v Admin → Licence.`, 'error');
            return;
          }
          setShowModal(true);
        },
      },
    });
  }, [setConfig, planLimits.canAddProject]);

  const handleCreate = async () => {
    if (!form.project_name || !user) {
      toast('Vyplňte název projektu', 'error');
      return;
    }
    setSaving(true);
    const selectedClient = clients.find(c => c.id === form.client_id);
    const { data, error } = await supabase
      .from('projects')
      .insert({
        user_id: user.id,
        name: form.project_name,
        project_name: form.project_name,
        client_name: selectedClient?.name || '',
        client_id: form.client_id || null,
        status: form.status,
        address: form.address,
        address_lat: form.address_lat,
        address_lon: form.address_lon,
        responsible_user_id: form.responsible_user_id || null,
        deadline: form.deadline || null,
      })
      .select()
      .maybeSingle();

    if (error) {
      setSaving(false);
      toast('Chyba při vytváření projektu', 'error');
      return;
    }
    if (data) {
      if (form.type_ids.length > 0) {
        await supabase.from('project_project_types').insert(
          form.type_ids.map(tid => ({ project_id: data.id, project_type_id: tid }))
        );
      }
      if (form.template_id) {
        await applyTemplate(data.id, form.template_id, user.id);
      }
      await logAudit('project', data.id, 'created', { name: form.project_name });
      toast('Projekt vytvořen');
      setShowModal(false);
      setForm({ project_name: '', client_id: '', address: '', address_lat: null, address_lon: null, status: 'lead', responsible_user_id: '', deadline: '', type_ids: [], template_id: '' });
      navigate(`/projekty/${data.id}`);
    }
    setSaving(false);
  };

  const applyTemplate = async (projectId: string, templateId: string, userId: string) => {
    const [msRes, tsRes, cfRes, fldRes] = await Promise.all([
      supabase.from('template_milestones').select('*').eq('template_id', templateId).order('sort_order'),
      supabase.from('template_tasks').select('*').eq('template_id', templateId).order('sort_order'),
      supabase.from('template_custom_fields').select('*').eq('template_id', templateId),
      supabase.from('template_folders').select('*').eq('template_id', templateId).order('sort_order'),
    ]);

    const tplMilestones = (msRes.data || []) as { name: string; offset_days: number; duration_days: number; color: string; sort_order: number }[];
    const tplTasks = (tsRes.data || []) as { milestone_index: number; title: string; description: string; priority: string; sort_order: number }[];
    const tplCf = (cfRes.data || []) as { field_id: string; default_value: string }[];
    const tplFolders = (fldRes.data || []) as { id: string; parent_id: string | null; name: string; sort_order: number }[];

    const today = new Date();
    const milestoneIdMap = new Map<number, string>();

    for (const ms of tplMilestones) {
      const startDate = new Date(today);
      startDate.setDate(startDate.getDate() + ms.offset_days);
      const endDate = new Date(startDate);
      endDate.setDate(endDate.getDate() + ms.duration_days);
      const { data: inserted } = await supabase.from('project_milestones').insert({
        project_id: projectId,
        name: ms.name,
        start_date: startDate.toISOString().slice(0, 10),
        end_date: endDate.toISOString().slice(0, 10),
        status: 'planned',
        sort_order: ms.sort_order,
        color: ms.color,
      }).select('id').maybeSingle();
      if (inserted) milestoneIdMap.set(ms.sort_order, inserted.id);
    }

    if (tplTasks.length > 0) {
      await supabase.from('tasks').insert(
        tplTasks.map((t) => ({
          project_id: projectId,
          milestone_id: t.milestone_index >= 0 ? milestoneIdMap.get(t.milestone_index) || null : null,
          title: t.title,
          description: t.description,
          priority: t.priority,
          status: 'todo',
          sort_order: t.sort_order,
          created_by: userId,
        }))
      );
    }

    if (tplCf.length > 0) {
      const { data: orgMember } = await supabase.from('organization_members').select('organization_id').eq('user_id', userId).maybeSingle();
      if (orgMember) {
        await supabase.from('custom_field_values').insert(
          tplCf.filter((cf) => cf.default_value).map((cf) => ({
            project_id: projectId,
            field_id: cf.field_id,
            value: cf.default_value,
            organization_id: orgMember.organization_id,
          }))
        );
      }
    }

    if (tplFolders.length > 0) {
      const createFoldersRecursive = async (parentTplId: string | null, parentProjectFolderId: string | null) => {
        const children = tplFolders.filter((f) => f.parent_id === parentTplId).sort((a, b) => a.sort_order - b.sort_order);
        for (const child of children) {
          const { data: newFolder } = await supabase.from('project_folders').insert({
            project_id: projectId,
            parent_id: parentProjectFolderId,
            name: child.name,
            created_by: userId,
          }).select('id').maybeSingle();
          if (newFolder) {
            await createFoldersRecursive(child.id, newFolder.id);
          }
        }
      };
      await createFoldersRecursive(null, null);
    }
  };

  const handleTemplateChange = (templateId: string) => {
    const tpl = templates.find((t) => t.id === templateId);
    if (tpl) {
      setForm((prev) => ({ ...prev, template_id: templateId, status: tpl.default_status }));
    } else {
      setForm((prev) => ({ ...prev, template_id: '' }));
    }
  };

  // Pohled je hotová kombinace filtrů; ruční filtr ho vypne a naopak.
  const applySavedView = (viewKey: string) => {
    list.set({ pohled: viewKey === savedView ? '' : viewKey, stav: [], typ: [], osoba: [], termin: '', q: '' });
  };
  const toggleStatus = (key: string) => list.set({ pohled: '', stav: toggleInList(statusFilters, key) });
  const toggleType = (id: string) => list.set({ pohled: '', typ: toggleInList(typeFilters, id) });
  const togglePerson = (id: string) => list.set({ pohled: '', osoba: toggleInList(personFilters, id) });
  const toggleDeadline = (key: string) => list.set({ pohled: '', termin: deadlineFilter === key ? '' : key });
  const clearAllFilters = list.reset;
  const hasActiveFilters = list.activeCount > 0;

  const getProfileName = (userId: string | null) => {
    if (!userId) return '';
    const p = profiles.find(pr => pr.id === userId);
    return p?.display_name || p?.email || '';
  };

  const getProfileInitials = (userId: string | null) => {
    const name = getProfileName(userId);
    if (!name) return '?';
    const parts = name.trim().split(' ');
    if (parts.length >= 2) return (parts[0][0] + parts[1][0]).toUpperCase();
    return name.slice(0, 2).toUpperCase();
  };

  const projectSortOptions = [
    { key: 'project_name', label: 'Název' },
    { key: 'client_name', label: 'Klient' },
    { key: 'status', label: 'Stav' },
    { key: 'deadline', label: 'Termín' },
    { key: 'updated_at', label: 'Naposledy upraveno' },
    { key: 'created_at', label: 'Datum vytvoření' },
  ];

  const now = new Date();

  const filtered = sortItems(
    projects.filter((p) => {
      if (savedView === 'mine') {
        if (p.responsible_user_id !== user?.id) return false;
      } else if (savedView === 'quotes') {
        if (p.status !== 'quote') return false;
      } else if (savedView === 'overdue') {
        if (!p.deadline || new Date(p.deadline) >= now) return false;
      } else if (savedView === 'thisweek') {
        if (!p.deadline) return false;
        const d = new Date(p.deadline);
        const weekStart = new Date(now);
        weekStart.setDate(now.getDate() - now.getDay() + 1);
        const weekEnd = new Date(weekStart);
        weekEnd.setDate(weekStart.getDate() + 6);
        if (d < weekStart || d > weekEnd) return false;
      } else {
        if (statusFilters.length > 0 && !statusFilters.includes(p.status)) return false;
        if (typeFilters.length > 0 && !typeFilters.some(tid => (p.type_ids || []).includes(tid))) return false;
        if (personFilters.length > 0 && !personFilters.includes(p.responsible_user_id || '')) return false;
        if (deadlineFilter === 'today') {
          if (!p.deadline || new Date(p.deadline).toDateString() !== now.toDateString()) return false;
        } else if (deadlineFilter === '7days') {
          if (!p.deadline) return false;
          const d = new Date(p.deadline);
          if (d < now || d > new Date(now.getTime() + 7 * 86400000)) return false;
        } else if (deadlineFilter === 'month') {
          if (!p.deadline) return false;
          const d = new Date(p.deadline);
          if (d.getMonth() !== now.getMonth() || d.getFullYear() !== now.getFullYear()) return false;
        } else if (deadlineFilter === 'none') {
          if (p.deadline) return false;
        } else if (deadlineFilter === 'overdue') {
          if (!p.deadline || new Date(p.deadline) >= now) return false;
        }
      }
      if (search) {
        const q = search.toLowerCase();
        return (
          p.project_name.toLowerCase().includes(q) ||
          p.client_name.toLowerCase().includes(q) ||
          (p.address || '').toLowerCase().includes(q)
        );
      }
      return true;
    }),
    sortKey,
    sortDir
  );

  const paged = paginate(filtered, list.page, PAGE_SIZE);
  const moreFiltersCount = [statusFilters, typeFilters, personFilters].filter((f) => f.length > 0).length + (deadlineFilter ? 1 : 0);

  const activeCount = projects.filter(p => p.status === 'in_progress').length;
  const thisMonthCount = projects.filter(p => {
    const d = new Date(p.created_at);
    return d.getMonth() === now.getMonth() && d.getFullYear() === now.getFullYear();
  }).length;
  const overdueCount = projects.filter(p => p.deadline && new Date(p.deadline) < now).length;

  const inputClasses = 'w-full px-3.5 py-2.5 text-sm border border-white/10 rounded-xl bg-white/[0.06] text-white placeholder:text-slate-500 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500/50 transition';

  const uniquePersonIds = [...new Set(projects.map(p => p.responsible_user_id).filter(Boolean))] as string[];

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
        <StatCard label="Celkem projektů" value={projects.length} />
        <StatCard label="Aktivních" value={activeCount} accent="blue" />
        <StatCard label="Nových tento měsíc" value={thisMonthCount} accent="teal" />
        <StatCard label="Po termínu" value={overdueCount} accent={overdueCount > 0 ? 'red' : undefined} />
      </div>

      <ListToolbar
        tourId="projects-filter"
        search={{ value: search, onChange: (value) => list.set({ q: value, pohled: '' }), placeholder: 'Hledat název / klient / adresa…' }}
        activeCount={list.activeCount}
        onReset={clearAllFilters}
        moreCount={moreFiltersCount}
        right={(
          <SortControl
            options={projectSortOptions}
            sortKey={sortKey}
            sortDir={sortDir}
            onChange={(k, d) => list.set({ razeni: k === 'updated_at' && d === 'desc' ? '' : formatSort(k, d) })}
          />
        )}
        more={(
          <>
            <FilterChips
              label="Stav"
              options={STATUS_OPTIONS.map((o) => ({ ...o, activeClass: STATUS_CHIP_COLORS[o.key] }))}
              selected={statusFilters}
              onToggle={toggleStatus}
            />
            <FilterChips
              label="Typ"
              options={projectTypes.map((t) => ({ key: t.id, label: t.name }))}
              selected={typeFilters}
              onToggle={toggleType}
            />
            <FilterChips
              label="Termín"
              options={DEADLINE_OPTIONS.map((o) => ({ ...o, activeClass: 'bg-amber-500/20 text-amber-300 border-amber-500/40' }))}
              selected={deadlineFilter ? [deadlineFilter] : []}
              onToggle={toggleDeadline}
            />
            <FilterChips
              label="Osoba"
              options={uniquePersonIds.map((id) => ({ key: id, label: getProfileName(id) || 'Bez jména' }))}
              selected={personFilters}
              onToggle={togglePerson}
            />
          </>
        )}
      >
        <div className="flex items-center gap-1.5 overflow-x-auto max-w-full" role="group" aria-label="Pohled">
          {SAVED_VIEWS.map(v => (
            <button
              key={v.key}
              type="button"
              aria-pressed={savedView === v.key}
              onClick={() => applySavedView(v.key)}
              className={`px-3 py-2.5 text-sm font-medium rounded-xl border transition-all whitespace-nowrap ${
                savedView === v.key
                  ? 'bg-slate-600/60 text-white border-slate-500/50'
                  : 'border-white/10 text-slate-400 hover:text-slate-200 hover:border-white/20 bg-transparent'
              }`}
            >
              {v.label}
            </button>
          ))}
        </div>
      </ListToolbar>

      {loading ? (
        <div className="space-y-px">
          {[1, 2, 3, 4, 5].map((i) => (
            <div key={i} className="h-16 bg-navy-800/50 rounded-xl border border-white/[0.06] animate-skeleton" />
          ))}
        </div>
      ) : loadError ? (
        <div className="bg-navy-800/60 backdrop-blur-sm rounded-2xl border border-white/[0.08]">
          <LoadError what="projekty" onRetry={() => { setLoading(true); loadData(); }} />
        </div>
      ) : (
        <>
        <TableView
          projects={paged.items}
          filtersActive={hasActiveFilters}
          onResetFilters={clearAllFilters}
          profiles={profiles}
          projectTypes={projectTypes}
          expandedRowId={expandedRowId}
          onToggleExpand={(id) => setExpandedRowId(prev => prev === id ? null : id)}
          getProfileName={getProfileName}
          getProfileInitials={getProfileInitials}
          navigate={navigate}
        />
        <Pagination info={paged} onPage={list.setPage} unit={paged.total === 1 ? 'projekt' : paged.total >= 2 && paged.total <= 4 ? 'projekty' : 'projektů'} />
        </>
      )}

      <Modal
        open={showModal}
        onClose={() => setShowModal(false)}
        title="Nový projekt"
        footer={
          <>
            <button onClick={() => setShowModal(false)} className="px-4 py-2 text-sm font-medium text-slate-400 hover:bg-white/[0.07] rounded-xl transition-colors">Zrušit</button>
            <button onClick={handleCreate} disabled={saving} className="px-5 py-2 text-sm font-semibold text-white bg-blue-600 hover:bg-blue-500 rounded-xl transition-all disabled:opacity-50">
              {saving ? 'Vytvářím...' : 'Vytvořit'}
            </button>
          </>
        }
      >
        <div className="space-y-4">
          {templates.length > 0 && (
            <FormField label="Šablona projektu">
              <select value={form.template_id} onChange={(e) => handleTemplateChange(e.target.value)} className={inputClasses}>
                <option value="">-- Bez šablony --</option>
                {templates.map((t) => (
                  <option key={t.id} value={t.id}>{t.name}{t.description ? ` - ${t.description}` : ''}</option>
                ))}
              </select>
              {form.template_id && (
                <p className="text-[11px] text-blue-400 font-medium mt-1">Šablona přidá milníky, úkoly a výchozí hodnoty polí do projektu</p>
              )}
            </FormField>
          )}
          <FormField label="Název projektu *">
            <input type="text" value={form.project_name} onChange={(e) => setForm({ ...form, project_name: e.target.value })} className={inputClasses} placeholder="Novák RD" />
          </FormField>
          <FormField label="Klient">
            <select value={form.client_id} onChange={(e) => setForm({ ...form, client_id: e.target.value })} className={inputClasses}>
              <option value="">-- Bez klienta --</option>
              {clients.map((c) => (
                <option key={c.id} value={c.id}>{c.name}</option>
              ))}
            </select>
          </FormField>
          <FormField label="Adresa realizace">
            <AddressAutocomplete
              value={form.address}
              lat={form.address_lat}
              lon={form.address_lon}
              onChange={(address, lat, lon) => setForm({ ...form, address, address_lat: lat, address_lon: lon })}
              placeholder="Zadejte ulici a město..."
              includeClients
            />
          </FormField>
          <div className="grid grid-cols-2 gap-4">
            <FormField label="Stav">
              <select value={form.status} onChange={(e) => setForm({ ...form, status: e.target.value })} className={inputClasses}>
                <option value="lead">Lead / Poptávka</option>
                <option value="design">Návrh</option>
                <option value="quote">Nabídka</option>
                <option value="in_progress">Realizace</option>
              </select>
            </FormField>
            <FormField label="Termín">
              <input type="date" value={form.deadline} onChange={(e) => setForm({ ...form, deadline: e.target.value })} className={inputClasses} />
            </FormField>
          </div>
          <FormField label="Odpovědná osoba">
            <select value={form.responsible_user_id} onChange={(e) => setForm({ ...form, responsible_user_id: e.target.value })} className={inputClasses}>
              <option value="">-- Vyberte --</option>
              {profiles.map((p) => (
                <option key={p.id} value={p.id}>{p.display_name || p.email}</option>
              ))}
            </select>
          </FormField>
          {projectTypes.length > 0 && (
            <FormField label="Typ projektu">
              <ProjectTypeSelect
                selectedIds={form.type_ids}
                onChange={(ids) => setForm({ ...form, type_ids: ids })}
              />
            </FormField>
          )}
        </div>
      </Modal>
    </div>
  );
}

function FormField({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div>
      <label className="block text-xs font-semibold text-slate-400 mb-1.5">{label}</label>
      {children}
    </div>
  );
}

const STAT_ACCENT: Record<string, { bg: string; numColor: string; border: string }> = {
  blue: { bg: 'bg-blue-500/10', numColor: 'text-blue-300', border: 'border-blue-500/20' },
  teal: { bg: 'bg-teal-500/10', numColor: 'text-teal-300', border: 'border-teal-500/20' },
  red: { bg: 'bg-red-500/10', numColor: 'text-red-300', border: 'border-red-500/20' },
};

function StatCard({ label, value, accent }: { label: string; value: number; accent?: 'blue' | 'teal' | 'red' }) {
  const s = accent ? STAT_ACCENT[accent] : { bg: 'bg-white/[0.04]', numColor: 'text-slate-200', border: 'border-white/[0.08]' };
  return (
    <div className={`${s.bg} border ${s.border} rounded-2xl p-4 hover:-translate-y-0.5 transition-all duration-200`}>
      <div className="text-[11px] font-medium text-slate-500 uppercase tracking-wider mb-1.5">{label}</div>
      <div className={`text-2xl font-extrabold ${s.numColor} tracking-tight`}>{value}</div>
    </div>
  );
}

function TableView({
  projects,
  filtersActive,
  onResetFilters,
  profiles: _profiles,
  projectTypes,
  expandedRowId,
  onToggleExpand,
  getProfileName,
  getProfileInitials,
  navigate,
}: {
  projects: ProjectRow[];
  filtersActive: boolean;
  onResetFilters: () => void;
  profiles: Profile[];
  projectTypes: ProjectType[];
  expandedRowId: string | null;
  onToggleExpand: (id: string) => void;
  getProfileName: (id: string | null) => string;
  getProfileInitials: (id: string | null) => string;
  navigate: (path: string) => void;
}) {
  const now = new Date();

  if (projects.length === 0) {
    return (
      <EmptyState
        filtered={filtersActive}
        icon={FolderKanban}
        emptyTitle="Zatím tu nejsou žádné projekty"
        emptyHint="Nový projekt založíte tlačítkem vpravo nahoře."
        filteredTitle="Hledání ani filtrům neodpovídá žádný projekt"
        onReset={onResetFilters}
      />
    );
  }

  return (
    <div className="bg-navy-800/60 backdrop-blur-sm rounded-2xl border border-white/[0.08] overflow-hidden">
      <div className="overflow-x-auto">
        <table className="w-full">
          {/* Na telefonu je z řádku karta: stav, termín a klient jsou pod názvem. */}
          <thead className="hidden sm:table-header-group">
            <tr className="border-b border-white/[0.07] bg-white/[0.02]">
              <th className="text-left px-5 py-3 text-[11px] font-semibold text-slate-500 uppercase tracking-wider">Projekt</th>
              <th className="text-left px-5 py-3 text-[11px] font-semibold text-slate-500 uppercase tracking-wider hidden md:table-cell">Klient</th>
              <th className="text-left px-5 py-3 text-[11px] font-semibold text-slate-500 uppercase tracking-wider">Stav</th>
              <th className="text-left px-5 py-3 text-[11px] font-semibold text-slate-500 uppercase tracking-wider">Termín</th>
              <th className="text-left px-5 py-3 text-[11px] font-semibold text-slate-500 uppercase tracking-wider hidden lg:table-cell">Odpovědná osoba</th>
              <th className="text-right px-5 py-3 text-[11px] font-semibold text-slate-500 uppercase tracking-wider hidden xl:table-cell">Poslední aktivita</th>
              <th className="px-3 py-3 w-10" />
            </tr>
          </thead>
          <tbody>
            {projects.map((project) => {
              const isExpanded = expandedRowId === project.id;
              const daysUntil = project.deadline
                ? Math.ceil((new Date(project.deadline).getTime() - now.getTime()) / (1000 * 60 * 60 * 24))
                : null;
              const isOverdue = daysUntil !== null && daysUntil < 0 && !['completed', 'cancelled'].includes(project.status);
              const shortAddress = project.address ? formatShortAddress(project.address) : '';

              return (
                <>
                  <tr
                    key={project.id}
                    className={`border-b border-white/[0.05] last:border-0 cursor-pointer group transition-colors ${
                      isExpanded ? 'bg-white/[0.04] border-white/[0.08]' : 'hover:bg-white/[0.03]'
                    }`}
                    onClick={() => navigate(`/projekty/${project.id}`)}
                  >
                    <td className="px-4 sm:px-5 py-3.5">
                      <div className="flex items-start sm:items-center gap-2.5 min-w-0">
                        <button
                          onClick={(e) => { e.stopPropagation(); onToggleExpand(project.id); }}
                          className={`flex-shrink-0 w-7 h-7 flex items-center justify-center rounded-lg transition-all duration-200 ${
                            isExpanded
                              ? 'bg-blue-500/20 text-blue-400 rotate-180'
                              : 'bg-white/[0.06] text-slate-400 hover:bg-white/[0.12] hover:text-white'
                          }`}
                          title="Rozbalit detail"
                        >
                          <ChevronDown className="w-4 h-4 transition-transform duration-200" />
                        </button>
                        <div className="min-w-0">
                          <div className="text-sm font-semibold text-white group-hover:text-blue-300 transition-colors truncate max-sm:whitespace-normal leading-snug">
                            {project.project_name}
                          </div>
                          <div className="flex items-center gap-1 mt-0.5">
                            <MapPin className="w-3 h-3 text-slate-600 shrink-0" />
                            <span className={`text-[11px] truncate max-w-[200px] ${shortAddress ? 'text-slate-500' : 'text-slate-600 italic'}`}>
                              {shortAddress || 'Bez adresy'}
                            </span>
                          </div>
                          <div className="sm:hidden flex items-center gap-x-3 gap-y-1.5 flex-wrap mt-2">
                            <StatusBadge status={project.status} />
                            {project.deadline && (
                              <span className={`flex items-center gap-1 text-xs whitespace-nowrap ${isOverdue ? 'text-red-400' : 'text-slate-400'}`}>
                                <Calendar className="w-3.5 h-3.5 shrink-0" />
                                {new Date(project.deadline).toLocaleDateString('cs-CZ')}
                                {isOverdue && <span className="font-semibold">· po termínu</span>}
                              </span>
                            )}
                            {project.client_name && (
                              <span className="text-xs text-slate-500">{project.client_name}</span>
                            )}
                          </div>
                        </div>
                      </div>
                    </td>

                    <td className="px-5 py-3.5 hidden md:table-cell">
                      <span className="text-sm text-slate-400 truncate max-w-[140px] block">
                        {project.client_name || <span className="text-slate-600">—</span>}
                      </span>
                    </td>

                    <td className="px-5 py-3.5 hidden sm:table-cell">
                      <StatusBadge status={project.status} />
                    </td>

                    <td className="px-5 py-3.5 hidden sm:table-cell">
                      {project.deadline ? (
                        <div className={`flex items-center gap-1.5 text-sm whitespace-nowrap ${isOverdue ? 'text-red-400' : 'text-slate-400'}`}>
                          <Calendar className={`w-3.5 h-3.5 shrink-0 ${isOverdue ? 'text-red-400' : 'text-slate-500'}`} />
                          <span>{new Date(project.deadline).toLocaleDateString('cs-CZ')}</span>
                          {isOverdue && (
                            <span className="text-[10px] font-semibold text-red-400 bg-red-400/10 px-1.5 py-0.5 rounded-md">po termínu</span>
                          )}
                        </div>
                      ) : (
                        <span className="text-sm text-slate-600">—</span>
                      )}
                    </td>

                    <td className="px-5 py-3.5 hidden lg:table-cell">
                      {project.responsible_user_id ? (
                        <div className="flex items-center gap-2">
                          <div className="w-7 h-7 rounded-full bg-gradient-to-br from-blue-500/30 to-cyan-500/30 flex items-center justify-center text-[10px] font-bold text-blue-300 shrink-0 border border-blue-500/20">
                            {getProfileInitials(project.responsible_user_id)}
                          </div>
                          <span className="text-sm text-slate-400 truncate max-w-[120px]">
                            {getProfileName(project.responsible_user_id)}
                          </span>
                        </div>
                      ) : (
                        <span className="text-sm text-slate-600">—</span>
                      )}
                    </td>

                    <td className="px-5 py-3.5 text-right hidden xl:table-cell">
                      <span className="text-xs text-slate-500 whitespace-nowrap">{formatRelativeTime(project.updated_at)}</span>
                    </td>

                    <td className="px-3 py-3.5 hidden sm:table-cell">
                      <button
                        onClick={(e) => { e.stopPropagation(); navigate(`/projekty/${project.id}`); }}
                        className="w-8 h-8 flex items-center justify-center rounded-lg text-slate-600 hover:text-white hover:bg-white/[0.08] transition-colors opacity-0 group-hover:opacity-100"
                        title="Otevřít projekt"
                      >
                        <MoreHorizontal className="w-4 h-4" />
                      </button>
                    </td>
                  </tr>
                  {isExpanded && (
                    <tr key={`${project.id}-exp`}>
                      <td colSpan={7} className="p-0">
                        <div className={`mx-1 mb-1 border border-white/[0.08] border-l-2 ${STATUS_LEFT_BORDER[project.status] || 'border-l-slate-500'} rounded-b-xl bg-navy-900/60 px-4 sm:px-5 py-4`}>
                          <div className="flex flex-col sm:flex-row gap-5">
                            <div className="flex-1 space-y-3">
                              <div>
                                <div className="text-[10px] font-semibold text-slate-500 uppercase tracking-wider mb-1.5">Adresa</div>
                                {project.address ? (
                                  <div className="flex items-start gap-2 flex-wrap">
                                    <MapPin className="w-3.5 h-3.5 text-slate-400 mt-0.5 shrink-0" />
                                    <span className="text-sm text-slate-300 leading-relaxed">{project.address}</span>
                                    <a
                                      href={getMapUrl(project.address)}
                                      target="_blank"
                                      rel="noopener noreferrer"
                                      onClick={(e) => e.stopPropagation()}
                                      className="ml-1 text-[11px] text-blue-400 hover:text-blue-300 underline underline-offset-2 whitespace-nowrap shrink-0"
                                    >
                                      Otevřít v mapách
                                    </a>
                                  </div>
                                ) : (
                                  <span className="text-sm text-slate-500 italic">Bez adresy</span>
                                )}
                              </div>

                              {(project.type_ids || []).length > 0 && (
                                <div>
                                  <div className="text-[10px] font-semibold text-slate-500 uppercase tracking-wider mb-1.5">Typy</div>
                                  <ProjectTypeBadges typeIds={project.type_ids || []} types={projectTypes} />
                                </div>
                              )}

                              <div>
                                <div className="text-[10px] font-semibold text-slate-500 uppercase tracking-wider mb-1">Poslední akce</div>
                                <span className="text-sm text-slate-400">Aktualizováno {formatRelativeTime(project.updated_at).toLowerCase()}</span>
                              </div>
                            </div>

                            <div className="flex flex-row sm:flex-col gap-1.5 flex-wrap">
                              {EXPAND_QUICK_ACTIONS.map(action => (
                                <button
                                  key={action.label}
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    const path = action.tab ? `/projekty/${project.id}?tab=${action.tab}` : `/projekty/${project.id}`;
                                    navigate(path);
                                  }}
                                  className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-white/10 text-slate-300 hover:text-white hover:bg-white/[0.08] hover:border-white/20 transition-all whitespace-nowrap"
                                >
                                  <action.icon className="w-3.5 h-3.5" />
                                  {action.label}
                                </button>
                              ))}
                            </div>
                          </div>
                        </div>
                      </td>
                    </tr>
                  )}
                </>
              );
            })}
          </tbody>
        </table>
      </div>
      <div className="px-5 py-3 border-t border-white/[0.07] bg-navy-900/30">
        <span className="text-xs text-slate-500">{projects.length} projektů</span>
      </div>
    </div>
  );
}
