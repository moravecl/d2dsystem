import EmptyState from '../../components/ui/list/EmptyState';
import ListToolbar, { FilterChips } from '../../components/ui/list/ListToolbar';
import Pagination from '../../components/ui/list/Pagination';
import { useEffect, useState, useCallback, useMemo } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { Plus, DollarSign, CheckCircle2, AlertCircle, Clock, Download, Eye, FileText, PenLine, Trash2, CreditCard as Edit2, TrendingUp, TrendingDown, Zap } from 'lucide-react';
import SortControl, { sortItems } from '../../components/ui/SortControl';
import { useHeader } from '../../contexts/HeaderContext';
import { useListState } from '../../hooks/useListState';
import { formatSort, paginate, parseSort, PAGE_PARAM, type FilterSchema } from '../../lib/listState';
import { fetchAllRows } from '../../lib/fetchAll';
import { runUndoable, withoutPendingUndo } from '../../lib/undoableAction';
import { supabase } from '../../lib/supabase';
import { downloadCsv } from '../../lib/csvExport';
import { formatCZK, formatDate } from '../../lib/invoiceUtils';
import { isInvoiceOverdue, countsInTotals } from '../../lib/invoiceStatus';
import { useToast } from '../../components/ui/Toast';
import ManualEntryModal, { type FinancialEntry } from '../../components/financial/ManualEntryModal';
import BillingQuickJobsTab from '../../components/financial/BillingQuickJobsTab';
import { INVOICE_TYPES, INVOICE_TYPE_COLORS, INVOICE_TYPE_SHORT_LABELS } from '../../lib/invoiceTypes';

const FOLLOWUP_DOC: Record<string, { type: string; label: string }> = {
  [INVOICE_TYPES.DEPOSIT_INVOICE]: { type: INVOICE_TYPES.TAX_DOCUMENT, label: 'Daňový doklad' },
  [INVOICE_TYPES.TAX_DOCUMENT]: { type: INVOICE_TYPES.SETTLEMENT_INVOICE, label: 'Vyúčtovací faktura' },
  [INVOICE_TYPES.STANDARD]: { type: INVOICE_TYPES.CREDIT_NOTE, label: 'Dobropis' },
};

interface Invoice {
  id: string;
  invoice_number: string;
  invoice_date: string;
  due_date: string;
  status: string;
  total: number;
  subtotal: number;
  tax_amount: number;
  client_name: string;
  client_id: string | null;
  project_id: string | null;
  paid_at: string | null;
  paid_amount?: number | null;
  invoice_type: string;
  created_at: string;
}

interface ProjectRef { id: string; project_name: string; }

interface ServiceScheduleRow {
  id: string;
  service_type_id: string;
  client_name: string;
  client_address: string;
  project_id: string | null;
  last_completed_date: string | null;
  agreed_price: number | null;
  final_price: number | null;
  billing_status: string;
}

interface BillingQuickJob {
  id: string;
  title: string;
  client_name: string;
  client_id: string | null;
  project_id: string | null;
  address: string;
  completed_at: string;
  billing_status: string;
  total_work_hours: number;
  total_work_cost: number;
  total_material_cost: number;
}

interface BillingServiceSchedule {
  id: string;
  type_name: string;
  client_name: string;
  client_address: string;
  project_id: string | null;
  project_name: string;
  last_completed_date: string | null;
  agreed_price: number | null;
  final_price: number | null;
  billing_status: string;
}

const STATUS_MAP: Record<string, { label: string; color: string; bg: string }> = {
  draft: { label: 'Koncept', color: 'text-slate-400', bg: 'bg-white/[0.08]' },
  sent: { label: 'Odeslaná', color: 'text-blue-300', bg: 'bg-blue-500/15' },
  partial: { label: 'Částečně uhrazena', color: 'text-amber-300', bg: 'bg-amber-500/15' },
  paid: { label: 'Zaplacená', color: 'text-emerald-300', bg: 'bg-emerald-500/15' },
  overdue: { label: 'Po splatnosti', color: 'text-red-300', bg: 'bg-red-500/15' },
  cancelled: { label: 'Stornovaná', color: 'text-slate-500', bg: 'bg-white/[0.06]' },
};

const filterTabs = [
  { key: 'all', label: 'Všechny' },
  { key: 'draft', label: 'Koncepty' },
  { key: 'sent', label: 'Odeslané' },
  { key: 'partial', label: 'Částečně uhrazené' },
  { key: 'paid', label: 'Zaplacené' },
  { key: 'overdue', label: 'Po splatnosti' },
];

type MainTab = 'faktury' | 'zaznamy' | 'fakturace';

/**
 * Filtry v adrese stránky (např. /finance?stav=overdue&typ=credit_note).
 * `stav` a `typ` patří fakturám, `druh` (výnos / náklad) ručním záznamům; hledání je společné.
 */
const FINANCE_FILTERS = {
  q: { type: 'string' },
  stav: { type: 'string' },
  typ: { type: 'string' },
  druh: { type: 'string' },
  razeni: { type: 'string' },
} satisfies FilterSchema;
const NOT_FILTERS: (keyof typeof FINANCE_FILTERS)[] = ['razeni'];
const PAGE_SIZE = 50;

const NEW_DOC_MENU = [
  { type: INVOICE_TYPES.DEPOSIT_INVOICE, label: 'Nová zálohová faktura' },
  { type: INVOICE_TYPES.CREDIT_NOTE, label: 'Nový dobropis' },
  { type: INVOICE_TYPES.TAX_DOCUMENT, label: 'Nový daňový doklad' },
  { type: INVOICE_TYPES.SETTLEMENT_INVOICE, label: 'Nová vyúčtovací faktura' },
  { type: INVOICE_TYPES.CASH_RECEIPT, label: 'Nový pokladní doklad' },
];

function plural(count: number, forms: [string, string, string]): string {
  if (count === 1) return forms[0];
  return count >= 2 && count <= 4 ? forms[1] : forms[2];
}

export default function FinancialPage() {
  const { setConfig } = useHeader();
  const navigate = useNavigate();
  const { toast } = useToast();
  const [invoices, setInvoices] = useState<Invoice[]>([]);
  const [projects, setProjects] = useState<ProjectRef[]>([]);
  const [manualEntries, setManualEntries] = useState<FinancialEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const [searchParams, setSearchParams] = useSearchParams();
  const tabParam = searchParams.get('tab');
  const mainTab: MainTab = tabParam === 'zaznamy' || tabParam === 'fakturace' ? tabParam : 'faktury';
  const list = useListState(FINANCE_FILTERS, { remember: 'finance', notFilters: NOT_FILTERS });
  const { q: search, stav, typ, druh: entryFilter } = list.values;
  const activeFilter = stav || 'all';
  const typeFilter = typ || 'all';
  const { key: sortKey, dir: sortDir } = parseSort(list.values.razeni, 'created_at', 'desc');
  const [billingJobs, setBillingJobs] = useState<BillingQuickJob[]>([]);
  const [billingServices, setBillingServices] = useState<BillingServiceSchedule[]>([]);

  const [showEntryModal, setShowEntryModal] = useState(false);
  const [editingEntry, setEditingEntry] = useState<FinancialEntry | null>(null);
  const [defaultEntryType, setDefaultEntryType] = useState<'income' | 'expense'>('income');

  /** Záložka je v adrese (`tab`); přepnutí vrací seznam na první stranu. */
  const setMainTab = (tab: MainTab) => {
    setSearchParams((prev) => {
      const next = new URLSearchParams(prev);
      if (tab === 'faktury') next.delete('tab');
      else next.set('tab', tab);
      next.delete(PAGE_PARAM);
      return next;
    }, { replace: true });
  };

  const openNewEntry = useCallback((type: 'income' | 'expense') => {
    setEditingEntry(null);
    setDefaultEntryType(type);
    setShowEntryModal(true);
  }, []);

  useEffect(() => {
    if (mainTab === 'zaznamy') {
      setConfig({
        breadcrumbs: [{ label: 'Finance' }],
        primaryAction: { label: 'Nový výnos', icon: <Plus className="w-4 h-4" />, onClick: () => openNewEntry('income') },
        secondaryAction: { label: 'Nový náklad', icon: <Plus className="w-4 h-4" />, onClick: () => openNewEntry('expense') },
      });
      return;
    }
    setConfig({
      breadcrumbs: [{ label: 'Finance' }],
      primaryAction: {
        label: 'Nová faktura',
        icon: <Plus className="w-4 h-4" />,
        onClick: () => navigate('/finance/faktura/nova'),
      },
      // Ostatní typy dokladů jsou v nabídce „Další akce“ vedle hlavního tlačítka.
      menuActions: NEW_DOC_MENU.map(({ type, label }) => ({
        label,
        onClick: () => navigate(`/finance/faktura/nova?type=${type}`),
      })),
    });
  }, [setConfig, mainTab, navigate, openNewEntry]);

  const loadData = useCallback(async () => {
    // Po částech: rozhraní vrací nejvýš 1000 řádků na dotaz a součty nahoře
    // (fakturováno, zaplaceno, po splatnosti) musí počítat se všemi doklady.
    const [invRes, projRes, entriesRes, billingRes, servicesRes] = await Promise.all([
      fetchAllRows<Invoice>((from, to) => supabase.from('invoices')
        .select('id, invoice_number, invoice_date, due_date, status, total, subtotal, tax_amount, client_name, client_id, project_id, paid_at, paid_amount, invoice_type, created_at')
        .order('created_at', { ascending: false })
        .order('id')
        .range(from, to)),
      fetchAllRows<ProjectRef>((from, to) => supabase.from('projects').select('id, project_name').order('id').range(from, to)),
      fetchAllRows<FinancialEntry>((from, to) => supabase.from('financial_entries')
        .select('*')
        .order('entry_date', { ascending: false })
        .order('id')
        .range(from, to)),
      fetchAllRows<BillingQuickJob>((from, to) => supabase.from('quick_jobs')
        .select('id, title, client_name, client_id, project_id, address, completed_at, billing_status, total_work_hours, total_work_cost, total_material_cost')
        .eq('status', 'done')
        .in('billing_status', ['ready', 'invoiced'])
        .order('completed_at', { ascending: false })
        .order('id')
        .range(from, to)),
      fetchAllRows<ServiceScheduleRow>((from, to) => supabase.from('service_schedules')
        .select('id, service_type_id, client_name, client_address, project_id, last_completed_date, agreed_price, final_price, billing_status')
        .in('billing_status', ['ready_for_invoicing', 'invoiced'])
        .order('last_completed_date', { ascending: false })
        .order('id')
        .range(from, to)),
    ]);
    if (invRes.error || entriesRes.error) toast('Finance se nepodařilo načíst celé', 'error');

    const projectsData = projRes.data;
    setInvoices(invRes.data);
    setProjects(projectsData);
    setManualEntries(withoutPendingUndo('financial_entries', entriesRes.data));
    setBillingJobs(billingRes.data);

    const serviceRows = servicesRes.data;

    const projectNameById = new Map(projectsData.map(p => [p.id, p.project_name]));
    const typeIds = [...new Set(serviceRows.map(s => s.service_type_id))];
    let typeMap = new Map<string, string>();
    if (typeIds.length > 0) {
      const { data: types } = await supabase.from('service_types').select('id, name').in('id', typeIds);
      typeMap = new Map((types || []).map((t: { id: string; name: string }) => [t.id, t.name]));
    }

    const enriched: BillingServiceSchedule[] = serviceRows.map(s => ({
      id: s.id,
      type_name: typeMap.get(s.service_type_id) || 'Servis',
      client_name: s.client_name || '',
      client_address: s.client_address || '',
      project_id: s.project_id,
      project_name: s.project_id ? (projectNameById.get(s.project_id) || '') : '',
      last_completed_date: s.last_completed_date,
      agreed_price: s.agreed_price,
      final_price: s.final_price,
      billing_status: s.billing_status,
    }));

    setBillingServices(enriched);
    setLoading(false);
  }, [toast]);

  useEffect(() => { loadData(); }, [loadData]);

  const projectNames = useMemo(() => new Map(projects.map(p => [p.id, p.project_name])), [projects]);
  const getProjectName = (id: string | null) => {
    if (!id) return '';
    return projectNames.get(id) || '';
  };

  // Záznam zmizí hned a dole se nabídne „Vrátit zpět“; do databáze se smazání zapíše až potom.
  const deleteEntry = (entryId: string) => {
    runUndoable({
      message: 'Záznam smazán',
      key: `financial_entries:${entryId}`,
      apply: () => setManualEntries(prev => prev.filter(e => e.id !== entryId)),
      revert: () => { void loadData(); },
      commit: () => supabase.from('financial_entries').delete().eq('id', entryId),
      onError: () => toast('Chyba při mazání', 'error'),
    });
  };

  const invoiceSortOptions = [
    { key: 'invoice_number', label: 'Číslo faktury' },
    { key: 'client_name', label: 'Klient' },
    { key: 'status', label: 'Stav' },
    { key: 'total', label: 'Celková částka' },
    { key: 'invoice_date', label: 'Datum vystavení' },
    { key: 'due_date', label: 'Datum splatnosti' },
    { key: 'created_at', label: 'Datum přidání' },
  ];

  const filtered = sortItems(
    invoices.filter(inv => {
      if (activeFilter === 'overdue') {
        if (!isInvoiceOverdue(inv)) return false;
      } else if (activeFilter !== 'all' && inv.status !== activeFilter) return false;
      if (typeFilter !== 'all' && (inv.invoice_type || 'standard') !== typeFilter) return false;
      if (search) {
        const s = search.toLowerCase();
        return inv.invoice_number.toLowerCase().includes(s) ||
          inv.client_name.toLowerCase().includes(s) ||
          getProjectName(inv.project_id).toLowerCase().includes(s);
      }
      return true;
    }),
    sortKey,
    sortDir
  );

  const filteredEntries = manualEntries.filter(e => {
    if (entryFilter && e.entry_type !== entryFilter) return false;
    if (search) {
      const s = search.toLowerCase();
      return e.description.toLowerCase().includes(s) ||
        (e.category || '').toLowerCase().includes(s) ||
        getProjectName(e.project_id).toLowerCase().includes(s);
    }
    return true;
  });

  const totalInvoiced = invoices.filter(countsInTotals).reduce((s, i) => s + i.total, 0);
  const totalPaid = invoices.filter(i => i.status === 'paid').reduce((s, i) => s + i.total, 0);
  const totalPending = invoices.filter(i => i.status === 'sent').reduce((s, i) => s + i.total, 0);
  // U castecne uhrazenych faktur je po splatnosti jen neuhrazeny zbytek.
  const totalOverdue = invoices
    .filter(i => isInvoiceOverdue(i))
    .reduce((s, i) => s + Math.max(0, i.total - (i.paid_amount || 0)), 0);

  const manualIncomeTotal = manualEntries.filter(e => e.entry_type === 'income').reduce((s, e) => s + Number(e.amount), 0);
  const manualExpenseTotal = manualEntries.filter(e => e.entry_type === 'expense').reduce((s, e) => s + Number(e.amount), 0);

  const pagedInvoices = paginate(filtered, list.page, PAGE_SIZE);
  const pagedEntries = paginate(filteredEntries, list.page, PAGE_SIZE);
  // Zapnuté filtry se počítají jen z těch, které patří otevřené záložce.
  const activeCount = mainTab === 'zaznamy'
    ? (search ? 1 : 0) + (entryFilter ? 1 : 0)
    : (search ? 1 : 0) + (stav ? 1 : 0) + (typ ? 1 : 0);

  const handleExport = () => {
    if (mainTab === 'faktury') {
      downloadCsv(filtered.map(i => ({
        Číslo: i.invoice_number,
        Klient: i.client_name,
        Projekt: getProjectName(i.project_id),
        Stav: STATUS_MAP[i.status]?.label || i.status,
        Základ: i.subtotal,
        DPH: i.tax_amount,
        Celkem: i.total,
        Vystaveno: i.invoice_date,
        Splatnost: i.due_date,
        Zaplaceno: i.paid_at || '',
      })), `faktury_${new Date().toISOString().slice(0, 10)}`);
    } else {
      downloadCsv(filteredEntries.map(e => ({
        Typ: e.entry_type === 'income' ? 'Výnos' : 'Náklad',
        Popis: e.description,
        Částka: e.amount,
        Kategorie: e.category || '',
        Projekt: getProjectName(e.project_id),
        Datum: e.entry_date,
        Poznámka: e.note || '',
      })), `zaznamy_${new Date().toISOString().slice(0, 10)}`);
    }
  };

  if (loading) {
    return (
      <div className="space-y-4">
        {[1, 2].map(i => <div key={i} className="h-32 bg-navy-800/50 rounded-xl border border-white/[0.06] animate-pulse" />)}
      </div>
    );
  }

  const statusCount = (key: string) => key === 'all'
    ? invoices.length
    : key === 'overdue'
    ? invoices.filter(i => isInvoiceOverdue(i)).length
    : invoices.filter(i => i.status === key).length;

  const typeFilterOptions = Object.entries(INVOICE_TYPE_SHORT_LABELS).map(([key, label]) => {
    const colors = INVOICE_TYPE_COLORS[key];
    return {
      key,
      label: `${label} · ${invoices.filter(i => (i.invoice_type || 'standard') === key).length}`,
      // Běžná faktura má v barvách typů neutrální šedou – jako zapnutý štítek by nebyla poznat.
      activeClass: colors && key !== INVOICE_TYPES.STANDARD ? `${colors.bg} ${colors.text} ${colors.border}` : undefined,
    };
  });

  const chipClass = (active: boolean) => `px-3 py-2.5 text-sm font-medium rounded-xl border transition-all whitespace-nowrap ${
    active
      ? 'bg-blue-600 text-white border-blue-600'
      : 'bg-white/[0.07] text-slate-400 border-white/10 hover:bg-white/[0.12]'
  }`;
  const exportButton = (
    <button type="button" onClick={handleExport} className="flex items-center gap-1.5 px-3 py-2.5 text-sm font-medium text-slate-300 bg-white/[0.07] border border-white/10 hover:bg-white/[0.12] rounded-xl transition">
      <Download className="w-3.5 h-3.5" /> CSV
    </button>
  );

  return (
    <div className="space-y-6">
      <div data-tour="finance-stats" className="grid grid-cols-2 sm:grid-cols-4 gap-4">
        {[
          { label: 'Fakturováno', value: totalInvoiced, icon: DollarSign, gradient: 'from-blue-500 to-blue-600' },
          { label: 'Zaplaceno', value: totalPaid, icon: CheckCircle2, gradient: 'from-emerald-500 to-emerald-600' },
          { label: 'Čekající', value: totalPending, icon: Clock, gradient: 'from-amber-500 to-amber-600' },
          { label: 'Po splatnosti', value: totalOverdue, icon: AlertCircle, gradient: totalOverdue > 0 ? 'from-red-500 to-rose-600' : 'from-slate-600 to-slate-700' },
        ].map((card, idx) => (
          <div key={card.label} className={`relative overflow-hidden bg-gradient-to-br ${card.gradient} rounded-2xl p-5 hover:-translate-y-0.5 transition-all duration-300 group animate-count-up`} style={{ animationDelay: `${idx * 0.05}s` }}>
            <div className="absolute inset-0 bg-white/[0.04] opacity-0 group-hover:opacity-100 transition-opacity" />
            <svg className="absolute bottom-0 left-0 right-0 h-[60%] opacity-[0.15] pointer-events-none" viewBox="0 0 400 160" preserveAspectRatio="none">
              <path d="M0,160L48,138.7C96,117,192,75,288,74.7C384,75,480,117,528,138.7L576,160L576,160L0,160Z" fill="white" />
            </svg>
            <div className="absolute bottom-0 right-0 w-20 h-20 bg-white/[0.08] rounded-full blur-2xl translate-x-1/3 translate-y-1/3" />
            <div className="relative flex items-center gap-3">
              <div className="w-10 h-10 rounded-xl bg-white/20 flex items-center justify-center shrink-0">
                <card.icon className="w-5 h-5 text-white" />
              </div>
              <div>
                <div className="text-[10px] font-semibold uppercase tracking-wider text-white/70">{card.label}</div>
                <div className="text-lg font-extrabold text-white">{formatCZK(card.value)} Kč</div>
              </div>
            </div>
          </div>
        ))}
      </div>

      {(manualIncomeTotal > 0 || manualExpenseTotal > 0) && (
        <div className="grid grid-cols-2 gap-4">
          <div className="bg-emerald-500/10 rounded-xl border border-emerald-500/25 p-4 flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-emerald-500/15 flex items-center justify-center">
              <TrendingUp className="w-5 h-5 text-emerald-400" />
            </div>
            <div>
              <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">Ruční výnosy</div>
              <div className="text-lg font-extrabold text-emerald-400">{formatCZK(manualIncomeTotal)} Kč</div>
            </div>
          </div>
          <div className="bg-red-500/10 rounded-xl border border-red-500/25 p-4 flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-red-500/15 flex items-center justify-center">
              <TrendingDown className="w-5 h-5 text-red-400" />
            </div>
            <div>
              <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">Ruční náklady</div>
              <div className="text-lg font-extrabold text-red-400">{formatCZK(manualExpenseTotal)} Kč</div>
            </div>
          </div>
        </div>
      )}

      <div data-tour="finance-main" className="space-y-4">
        <div data-tour="finance-tabs" className="flex border-b border-white/[0.07] overflow-x-auto">
          <button
            onClick={() => setMainTab('faktury')}
            className={`px-5 py-3 text-sm font-bold transition border-b-2 whitespace-nowrap ${
              mainTab === 'faktury'
                ? 'border-blue-500 text-white'
                : 'border-transparent text-slate-500 hover:text-slate-300'
            }`}
          >
            Faktury ({invoices.length})
          </button>
          <button
            onClick={() => setMainTab('zaznamy')}
            className={`px-5 py-3 text-sm font-bold transition border-b-2 whitespace-nowrap ${
              mainTab === 'zaznamy'
                ? 'border-blue-500 text-white'
                : 'border-transparent text-slate-500 hover:text-slate-300'
            }`}
          >
            Ruční záznamy ({manualEntries.length})
          </button>
          <button
            onClick={() => setMainTab('fakturace')}
            className={`px-5 py-3 text-sm font-bold transition border-b-2 flex items-center gap-1.5 whitespace-nowrap ${
              mainTab === 'fakturace'
                ? 'border-amber-500 text-white'
                : 'border-transparent text-slate-500 hover:text-slate-300'
            }`}
          >
            <Zap className="w-3.5 h-3.5" />
            K fakturaci ({billingJobs.filter(j => j.billing_status === 'ready').length + billingServices.filter(s => s.billing_status === 'ready_for_invoicing').length})
          </button>
        </div>

        {mainTab === 'faktury' && (
          <>
            <ListToolbar
              search={{ value: search, onChange: (value) => list.set({ q: value }), placeholder: 'Hledat číslo, klienta nebo projekt…' }}
              activeCount={activeCount}
              onReset={list.reset}
              moreCount={typ ? 1 : 0}
              more={(
                <FilterChips
                  label="Typ"
                  options={typeFilterOptions}
                  selected={typ ? [typ] : []}
                  onToggle={(key) => list.set({ typ: typ === key ? '' : key })}
                />
              )}
              right={(
                <>
                  <SortControl
                    options={invoiceSortOptions}
                    sortKey={sortKey}
                    sortDir={sortDir}
                    onChange={(k, d) => list.set({ razeni: k === 'created_at' && d === 'desc' ? '' : formatSort(k, d) })}
                  />
                  {exportButton}
                </>
              )}
            >
              <div className="flex flex-wrap gap-1.5" role="group" aria-label="Stav dokladu">
                {filterTabs.map(t => (
                  <button
                    key={t.key}
                    type="button"
                    aria-pressed={activeFilter === t.key}
                    onClick={() => list.set({ stav: t.key === 'all' ? '' : t.key })}
                    className={chipClass(activeFilter === t.key)}
                  >
                    {t.label}
                    <span className="ml-1.5 opacity-70">{statusCount(t.key)}</span>
                  </button>
                ))}
              </div>
            </ListToolbar>

            <div className="bg-navy-800/60 backdrop-blur-sm rounded-xl border border-white/[0.08]">
              {filtered.length === 0 ? (
                <EmptyState
                  bare
                  filtered={activeCount > 0}
                  icon={FileText}
                  emptyTitle="Zatím tu nejsou žádné doklady"
                  emptyHint="První fakturu vystavíte tlačítkem vpravo nahoře."
                  filteredTitle="Hledání ani filtru neodpovídá žádný doklad"
                  onReset={list.reset}
                  action={{ label: 'Vytvořit první fakturu', onClick: () => navigate('/finance/faktura/nova') }}
                />
              ) : (
                <div className="p-5">
                  <div className="overflow-x-auto">
                    <table className="w-full text-sm">
                      <thead>
                        <tr className="text-left text-xs font-semibold text-slate-500 uppercase tracking-wider border-b border-white/[0.07]">
                          <th className="pb-3 pr-4">Číslo</th>
                          <th className="pb-3 pr-4">Klient</th>
                          <th className="pb-3 pr-4">Projekt</th>
                          <th className="pb-3 pr-4">Stav</th>
                          <th className="pb-3 pr-4 text-right">Celkem</th>
                          <th className="pb-3 pr-4">Vystaveno</th>
                          <th className="pb-3 pr-4">Splatnost</th>
                          <th className="pb-3 w-40"></th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-white/[0.05]">
                        {pagedInvoices.items.map(inv => {
                          const st = STATUS_MAP[inv.status] || STATUS_MAP.draft;
                          const isOverdue = isInvoiceOverdue(inv);
                          const followup = FOLLOWUP_DOC[inv.invoice_type];
                          return (
                            <tr
                              key={inv.id}
                              className="hover:bg-white/[0.03] transition cursor-pointer group"
                              onClick={() => navigate(`/finance/faktura/${inv.id}`)}
                            >
                              <td className="py-3 pr-4">
                                <div className="flex items-center gap-2">
                                  <FileText className="w-4 h-4 text-slate-400" />
                                  <span className="font-semibold text-white">{inv.invoice_number}</span>
                                  {inv.invoice_type && inv.invoice_type !== 'standard' && (() => {
                                    const c = INVOICE_TYPE_COLORS[inv.invoice_type];
                                    return c ? (
                                      <span className={`text-[10px] font-bold px-1.5 py-0.5 rounded border ${c.bg} ${c.text} ${c.border}`}>
                                        {INVOICE_TYPE_SHORT_LABELS[inv.invoice_type]}
                                      </span>
                                    ) : null;
                                  })()}
                                </div>
                              </td>
                              <td className="py-3 pr-4 text-slate-400">{inv.client_name || '-'}</td>
                              <td className="py-3 pr-4 text-slate-400">{getProjectName(inv.project_id) || '-'}</td>
                              <td className="py-3 pr-4">
                                <span className={`text-xs font-bold px-2 py-0.5 rounded ${isOverdue ? 'bg-red-500/15 text-red-300' : `${st.bg} ${st.color}`}`}>
                                  {isOverdue ? (inv.status === 'partial' ? 'Částečně uhrazena · po splatnosti' : 'Po splatnosti') : st.label}
                                </span>
                              </td>
                              <td className="py-3 pr-4 text-right font-bold text-white tabular-nums">{formatCZK(inv.total)} Kč</td>
                              <td className="py-3 pr-4 text-slate-400">{formatDate(inv.invoice_date)}</td>
                              <td className="py-3 pr-4 text-slate-400">{formatDate(inv.due_date)}</td>
                              <td className="py-3">
                                <div className="flex items-center gap-1 justify-end opacity-0 group-hover:opacity-100 transition">
                                  {followup && (inv.status === 'paid' || inv.status === 'partial' || inv.status === 'sent') && (
                                    <button
                                      onClick={e => {
                                        e.stopPropagation();
                                        navigate(`/finance/faktura/nova?type=${followup.type}&related=${inv.id}`);
                                      }}
                                      title={`Vytvořit: ${followup.label}`}
                                      className="flex items-center gap-1 px-2 py-1 rounded-lg text-[10px] font-bold bg-blue-500/15 text-blue-300 hover:bg-blue-500/25 transition whitespace-nowrap"
                                    >
                                      <Plus className="w-3 h-3" />
                                      {followup.label}
                                    </button>
                                  )}
                                  <button
                                    onClick={e => { e.stopPropagation(); navigate(`/finance/faktura/${inv.id}`); }}
                                    className="p-1.5 rounded-lg hover:bg-white/[0.07] text-slate-500 hover:text-blue-400 transition"
                                  >
                                    <Eye className="w-3.5 h-3.5" />
                                  </button>
                                </div>
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}
            </div>

            <Pagination info={pagedInvoices} onPage={list.setPage} unit={plural(pagedInvoices.total, ['doklad', 'doklady', 'dokladů'])} />
          </>
        )}

        {mainTab === 'zaznamy' && (
          <>
            <ListToolbar
              search={{ value: search, onChange: (value) => list.set({ q: value }), placeholder: 'Hledat popis, kategorii nebo projekt…' }}
              activeCount={activeCount}
              onReset={list.reset}
              right={exportButton}
            >
              <div className="flex flex-wrap gap-1.5" role="group" aria-label="Druh záznamu">
                {[
                  { key: '', label: 'Vše' },
                  { key: 'income', label: 'Výnosy' },
                  { key: 'expense', label: 'Náklady' },
                ].map(t => (
                  <button
                    key={t.key}
                    type="button"
                    aria-pressed={entryFilter === t.key}
                    onClick={() => list.set({ druh: t.key })}
                    className={chipClass(entryFilter === t.key)}
                  >
                    {t.label}
                  </button>
                ))}
              </div>
            </ListToolbar>

            <div className="bg-navy-800/60 backdrop-blur-sm rounded-xl border border-white/[0.08]">
              {filteredEntries.length === 0 ? (
                <EmptyState
                  bare
                  filtered={activeCount > 0}
                  icon={PenLine}
                  emptyTitle="Zatím tu nejsou žádné ruční záznamy"
                  emptyHint="Výnos nebo náklad přidáte tlačítky vpravo nahoře."
                  filteredTitle="Hledání ani filtru neodpovídá žádný záznam"
                  onReset={list.reset}
                  action={{ label: 'Přidat první záznam', onClick: () => openNewEntry('income') }}
                />
              ) : (
                <div className="p-5 space-y-2">
                  {pagedEntries.items.map(entry => {
                    const isIncome = entry.entry_type === 'income';
                    return (
                      <div key={entry.id} className="flex items-center gap-3 p-3 rounded-xl hover:bg-white/[0.04] transition group">
                        <div className={`w-9 h-9 rounded-lg flex items-center justify-center ${isIncome ? 'bg-emerald-500/10' : 'bg-red-500/10'}`}>
                          {isIncome
                            ? <TrendingUp className="w-4 h-4 text-emerald-400" />
                            : <TrendingDown className="w-4 h-4 text-red-400" />
                          }
                        </div>
                        <div className="flex-1 min-w-0">
                          <div className="text-sm font-semibold text-white">{entry.description}</div>
                          <div className="text-xs text-slate-400">
                            <span className={`font-bold ${isIncome ? 'text-emerald-400' : 'text-red-400'}`}>
                              {isIncome ? 'Výnos' : 'Náklad'}
                            </span>
                            {entry.category && ` | ${entry.category}`}
                            {entry.project_id && ` | ${getProjectName(entry.project_id)}`}
                            {` | ${new Date(entry.entry_date).toLocaleDateString('cs-CZ')}`}
                          </div>
                        </div>
                        <div className={`text-sm font-bold tabular-nums ${isIncome ? 'text-emerald-400' : 'text-red-400'}`}>
                          {isIncome ? '+' : '-'}{formatCZK(Number(entry.amount))} Kč
                        </div>
                        <div className="flex gap-1 opacity-0 group-hover:opacity-100 transition">
                          <button
                            onClick={() => { setEditingEntry(entry); setShowEntryModal(true); }}
                            className="p-1.5 rounded-lg hover:bg-white/[0.07] text-slate-400"
                          >
                            <Edit2 className="w-3.5 h-3.5" />
                          </button>
                          <button
                            onClick={() => deleteEntry(entry.id)}
                            className="p-1.5 rounded-lg hover:bg-red-500/15 text-slate-400 hover:text-red-400"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>
                    );
                  })}

                  <div className="flex items-center justify-between pt-3 border-t border-white/[0.07] mt-2">
                    <span className="text-xs font-semibold text-slate-500">
                      Celkem výnosy: <span className="text-emerald-400">{formatCZK(manualIncomeTotal)} Kč</span>
                    </span>
                    <span className="text-xs font-semibold text-slate-500">
                      Celkem náklady: <span className="text-red-400">{formatCZK(manualExpenseTotal)} Kč</span>
                    </span>
                  </div>
                </div>
              )}
            </div>

            <Pagination info={pagedEntries} onPage={list.setPage} unit={plural(pagedEntries.total, ['záznam', 'záznamy', 'záznamů'])} />
          </>
        )}

        {mainTab === 'fakturace' && (
          <div className="bg-navy-800/60 backdrop-blur-sm rounded-xl border border-white/[0.08]">
          <BillingQuickJobsTab
            jobs={billingJobs}
            services={billingServices}
            projects={projects}
            onMarkInvoiced={async (jobId: string) => {
              await supabase.from('quick_jobs').update({ billing_status: 'invoiced', updated_at: new Date().toISOString() }).eq('id', jobId);
              toast('Označeno jako vyfakturováno');
              loadData();
            }}
            onCreateInvoice={(jobId: string) => navigate(`/finance/faktura/nova?qj=${jobId}`)}
            onMarkServiceInvoiced={async (serviceId: string) => {
              await supabase.from('service_schedules').update({ billing_status: 'invoiced', updated_at: new Date().toISOString() }).eq('id', serviceId);
              toast('Servis označen jako vyfakturovaný');
              loadData();
            }}
            onCreateServiceInvoice={(serviceId: string) => navigate(`/finance/faktura/nova?ss=${serviceId}`)}
          />
          </div>
        )}

      </div>

      <ManualEntryModal
        open={showEntryModal}
        onClose={() => { setShowEntryModal(false); setEditingEntry(null); }}
        entry={editingEntry}
        defaultType={defaultEntryType}
        onSaved={loadData}
      />
    </div>
  );
}
