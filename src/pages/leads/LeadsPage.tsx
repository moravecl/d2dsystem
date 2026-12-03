import { runUndoable, withoutPendingUndo } from '../../lib/undoableAction';
import { useEffect, useState, useCallback } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  ArrowUpRight,
  Trash2,
  Mail,
  Phone,
  MessageSquare,
  Calendar,
  FileText,
  Inbox,
  Eye,
  List,
  LayoutGrid,
} from 'lucide-react';
import SortControl, { sortItems } from '../../components/ui/SortControl';
import ListToolbar from '../../components/ui/list/ListToolbar';
import EmptyState from '../../components/ui/list/EmptyState';
import { useListState } from '../../hooks/useListState';
import { formatSort, parseSort, type FilterSchema } from '../../lib/listState';
import { useHeader } from '../../contexts/HeaderContext';
import { useToast } from '../../components/ui/Toast';
import { EmailLink, PhoneLink } from '../../components/ui/ContactLink';
import { useOrganization } from '../../contexts/OrganizationContext';
import { supabase } from '../../lib/supabase';
import LeadDetailModal from '../../components/leads/LeadDetailModal';
import ConvertLeadModal from '../../components/leads/ConvertLeadModal';
import KanbanBoard, { getColorConfig } from '../../components/ui/KanbanBoard';
import { useKanbanColumns } from '../../hooks/useKanbanColumns';

interface Lead {
  id: string;
  name: string;
  email: string;
  phone: string;
  message: string;
  source: string;
  form_data: Record<string, string>;
  status: string;
  converted_project_id: string | null;
  converted_client_id: string | null;
  inquiry_form_id: string | null;
  created_at: string;
  updated_at: string;
}

interface InquiryForm {
  id: string;
  name: string;
}

/** Hledání, řazení a zobrazení uložené v adrese stránky. */
const LEAD_FILTERS = {
  q: { type: 'string' },
  razeni: { type: 'string' },
  zobrazeni: { type: 'string', default: 'kanban' },
} satisfies FilterSchema;
const NOT_FILTERS: (keyof typeof LEAD_FILTERS)[] = ['razeni', 'zobrazeni'];

export default function LeadsPage() {
  const { setConfig } = useHeader();
  const { toast } = useToast();
  const { isAdmin } = useOrganization();
  const navigate = useNavigate();

  const [leads, setLeads] = useState<Lead[]>([]);
  const [forms, setForms] = useState<InquiryForm[]>([]);
  const [loading, setLoading] = useState(true);
  const list = useListState(LEAD_FILTERS, { remember: 'leady', notFilters: NOT_FILTERS });
  const search = list.values.q;
  const viewMode: 'kanban' | 'list' = list.values.zobrazeni === 'list' ? 'list' : 'kanban';
  const setViewMode = (mode: 'kanban' | 'list') => list.set({ zobrazeni: mode });
  const { key: sortKey, dir: sortDir } = parseSort(list.values.razeni, 'created_at', 'desc');
  const [detailLead, setDetailLead] = useState<Lead | null>(null);
  const [convertLead, setConvertLead] = useState<Lead | null>(null);

  const { columns, loading: colsLoading, addColumn, updateColumn, removeColumn } = useKanbanColumns('leads');

  const loadData = useCallback(async () => {
    const [leadsRes, formsRes] = await Promise.all([
      supabase.from('leads').select('*').order('created_at', { ascending: false }),
      supabase.from('inquiry_forms').select('id, name'),
    ]);
    setLeads(withoutPendingUndo('leads', (leadsRes.data ?? []) as Lead[]));
    setForms((formsRes.data ?? []) as InquiryForm[]);
    setLoading(false);
  }, []);

  useEffect(() => { loadData(); }, [loadData]);

  useEffect(() => {
    setConfig({ breadcrumbs: [{ label: 'Leady' }] });
  }, [setConfig]);

  const updateStatus = async (leadId: string, newStatus: string) => {
    await supabase
      .from('leads')
      .update({ status: newStatus, updated_at: new Date().toISOString() })
      .eq('id', leadId);
    setLeads((prev) => prev.map((l) => (l.id === leadId ? { ...l, status: newStatus } : l)));
    toast('Status aktualizován', 'success');
  };

  const deleteLead = (id: string) => {
    runUndoable({
      message: 'Lead smazán',
      key: `leads:${id}`,
      apply: () => setLeads((prev) => prev.filter((l) => l.id !== id)),
      revert: () => { void loadData(); },
      commit: () => supabase.from('leads').delete().eq('id', id),
      onError: () => toast('Lead se nepodařilo smazat', 'error'),
    });
  };

  const handleConverted = () => {
    setConvertLead(null);
    loadData();
  };

  const formNameMap: Record<string, string> = {};
  forms.forEach((f) => { formNameMap[f.id] = f.name; });

  const leadSortOptions = [
    { key: 'name', label: 'Jméno' },
    { key: 'status', label: 'Stav' },
    { key: 'email', label: 'Email' },
    { key: 'created_at', label: 'Datum přidání' },
    { key: 'updated_at', label: 'Naposledy upraveno' },
  ];

  const filtered = sortItems(
    leads.filter((l) => {
      if (!search) return true;
      const q = search.toLowerCase();
      return (
        l.name.toLowerCase().includes(q) ||
        l.email.toLowerCase().includes(q) ||
        l.phone.toLowerCase().includes(q) ||
        l.message.toLowerCase().includes(q)
      );
    }),
    sortKey,
    sortDir
  );

  const newCount = leads.filter((l) => l.status === 'new').length;
  const isLoading = loading || colsLoading;

  const renderLeadCard = (lead: Lead) => {

    return (
      <div className="bg-navy-800/60 backdrop-blur-sm rounded-lg border border-white/[0.08] p-3  transition-shadow group">
        <div className="flex items-start justify-between gap-2 mb-2">
          <h4 className="text-sm font-bold text-white truncate">{lead.name || 'Bez jména'}</h4>
          <div className="flex items-center gap-0.5 shrink-0 opacity-0 group-hover:opacity-100 transition-opacity">
            <button onClick={() => setDetailLead(lead)} className="p-1 touch:p-2 rounded text-slate-400 hover:text-slate-300 hover:bg-white/[0.07]" title="Detail">
              <Eye className="w-3.5 h-3.5" />
            </button>
            {lead.status !== 'converted' && (
              <button onClick={() => setConvertLead(lead)} className="p-1 touch:p-2 rounded text-slate-400 hover:text-emerald-400 hover:bg-emerald-500/10" title="Převést">
                <ArrowUpRight className="w-3.5 h-3.5" />
              </button>
            )}
            {lead.converted_project_id && (
              <button onClick={() => navigate(`/projekty/${lead.converted_project_id}`)} className="p-1 touch:p-2 rounded text-emerald-400 hover:text-emerald-300 hover:bg-emerald-500/10" title="Projekt">
                <FileText className="w-3.5 h-3.5" />
              </button>
            )}
            <button onClick={() => deleteLead(lead.id)} className="p-1 touch:p-2 rounded text-slate-400 hover:text-red-400 hover:bg-red-500/10" title="Smazat">
              <Trash2 className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>

        <div className="space-y-1">
          {lead.email && (
            <EmailLink value={lead.email} className="flex items-center gap-1.5 text-xs text-slate-400 min-w-0" textClassName="truncate">
              <Mail className="w-3 h-3 shrink-0" />
            </EmailLink>
          )}
          {lead.phone && (
            <PhoneLink value={lead.phone} className="flex items-center gap-1.5 text-xs text-slate-400">
              <Phone className="w-3 h-3 shrink-0" />
            </PhoneLink>
          )}
          {lead.message && (
            <p className="text-xs text-slate-400 line-clamp-2 mt-1.5">
              <MessageSquare className="w-3 h-3 inline mr-1 -mt-0.5" />
              {lead.message}
            </p>
          )}
        </div>

        <div className="flex items-center justify-between mt-2.5 pt-2 border-t border-white/[0.06]">
          <span className="text-[10px] text-slate-500 flex items-center gap-1">
            <Calendar className="w-3 h-3" />
            {new Date(lead.created_at).toLocaleDateString('cs-CZ')}
          </span>
          {lead.inquiry_form_id && formNameMap[lead.inquiry_form_id] && (
            <span className="text-[10px] font-semibold text-slate-400 bg-white/[0.04] px-1.5 py-0.5 rounded">
              {formNameMap[lead.inquiry_form_id]}
            </span>
          )}
        </div>
      </div>
    );
  };

  return (
    <div className="space-y-4">
      <ListToolbar
        search={{ value: search, onChange: (value) => list.set({ q: value }), placeholder: 'Hledat podle jména, e-mailu, telefonu…' }}
        activeCount={list.activeCount}
        onReset={list.reset}
        right={(
          <>
            <SortControl
              options={leadSortOptions}
              sortKey={sortKey}
              sortDir={sortDir}
              onChange={(k, d) => list.set({ razeni: k === 'created_at' && d === 'desc' ? '' : formatSort(k, d) })}
            />
            <div className="flex bg-navy-900/50 rounded-lg p-0.5" role="group" aria-label="Zobrazení">
              <button
                type="button"
                aria-pressed={viewMode === 'kanban'}
                onClick={() => setViewMode('kanban')}
                className={`px-3 py-1.5 rounded-md text-xs font-bold transition ${viewMode === 'kanban' ? 'bg-white/[0.07] text-white ' : 'text-slate-400'}`}
              >
                <LayoutGrid className="w-3.5 h-3.5 inline -mt-0.5 mr-1" />
                Kanban
              </button>
              <button
                type="button"
                aria-pressed={viewMode === 'list'}
                onClick={() => setViewMode('list')}
                className={`px-3 py-1.5 rounded-md text-xs font-bold transition ${viewMode === 'list' ? 'bg-white/[0.07] text-white ' : 'text-slate-400'}`}
              >
                <List className="w-3.5 h-3.5 inline -mt-0.5 mr-1" />
                Seznam
              </button>
            </div>
          </>
        )}
      >
        {newCount > 0 && (
          <span className="px-2.5 py-1 bg-blue-500/15 text-blue-300 border border-blue-500/25 text-xs font-bold rounded-full shrink-0">
            {newCount} {newCount === 1 ? 'nový' : newCount < 5 ? 'nové' : 'nových'}
          </span>
        )}
      </ListToolbar>

      {isLoading ? (
        <div className="flex items-center justify-center py-20">
          <div className="w-8 h-8 border-4 border-blue-200 border-t-blue-600 rounded-full animate-spin" />
        </div>
      ) : filtered.length === 0 ? (
        <EmptyState
          filtered={!!search}
          icon={Inbox}
          emptyTitle="Zatím nemáte žádné leady"
          emptyHint="Leady se sem budou sbírat z vašich formulářů."
          filteredTitle="Hledání neodpovídá žádný lead"
          onReset={list.reset}
        />
      ) : viewMode === 'kanban' ? (
        <KanbanBoard<Lead>
          columns={columns}
          items={filtered}
          getItemStatus={(l) =>
            // lead se stavem bez sloupce (napr. po uprave sloupcu) nesmi
            // z kanbanu zmizet - spadne do prvniho sloupce
            columns.some((c) => c.key === l.status) ? l.status : (columns[0]?.key ?? l.status)
          }
          getItemId={(l) => l.id}
          renderCard={renderLeadCard}
          onMoveItem={updateStatus}
          onAddColumn={addColumn}
          onUpdateColumn={(id, u) => updateColumn(id, u)}
          onRemoveColumn={removeColumn}
          canManageColumns={isAdmin}
          emptyText="Žádné leady"
        />
      ) : (
        <div className="space-y-2">
          {filtered.map((lead) => {
            const colDef = columns.find((c) => c.key === lead.status);
            const colColor = colDef ? getColorConfig(colDef.color) : getColorConfig('slate');
            return (
              <div key={lead.id} className="bg-navy-800/60 backdrop-blur-sm rounded-xl border border-white/[0.08] p-4 sm:p-5  transition-shadow group">
                <div className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-3 sm:gap-4">
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center gap-3 mb-1.5 flex-wrap">
                      <h3 className="text-base font-bold text-white">{lead.name || 'Bez jména'}</h3>
                      <span className={`px-2 py-0.5 rounded-full text-[11px] font-bold ${colColor.bg} ${colColor.text}`}>
                        {colDef?.label || lead.status}
                      </span>
                      {lead.inquiry_form_id && formNameMap[lead.inquiry_form_id] && (
                        <span className="px-2 py-0.5 rounded-full text-[11px] font-bold bg-white/[0.07] text-slate-400">
                          {formNameMap[lead.inquiry_form_id]}
                        </span>
                      )}
                    </div>
                    <div className="flex items-center gap-4 text-sm text-slate-400 flex-wrap">
                      {lead.email && (
                        <EmailLink value={lead.email} className="flex items-center gap-1.5 break-all"><Mail className="w-3.5 h-3.5 shrink-0" /></EmailLink>
                      )}
                      {lead.phone && (
                        <PhoneLink value={lead.phone} className="flex items-center gap-1.5 whitespace-nowrap"><Phone className="w-3.5 h-3.5 shrink-0" /></PhoneLink>
                      )}
                      <span className="flex items-center gap-1.5 text-slate-500">
                        <Calendar className="w-3.5 h-3.5" />
                        {new Date(lead.created_at).toLocaleDateString('cs-CZ')}
                      </span>
                    </div>
                    {lead.message && (
                      <p className="mt-2 text-sm text-slate-300 line-clamp-2">
                        <MessageSquare className="w-3.5 h-3.5 inline mr-1.5 text-slate-400 -mt-0.5" />
                        {lead.message}
                      </p>
                    )}
                  </div>
                  <div className="flex items-center gap-1 shrink-0 max-sm:justify-end">
                    <select
                      value={lead.status}
                      onChange={(e) => updateStatus(lead.id, e.target.value)}
                      className="px-2 py-1.5 border border-white/10 rounded-lg text-xs bg-white/[0.06] text-white font-medium opacity-0 group-hover:opacity-100 transition-opacity focus:opacity-100"
                    >
                      {columns.map((c) => (
                        <option key={c.key} value={c.key}>{c.label}</option>
                      ))}
                    </select>
                    <button onClick={() => setDetailLead(lead)} className="p-2 rounded-lg text-slate-400 hover:text-slate-300 hover:bg-white/[0.07] transition" title="Detail">
                      <Eye className="w-4 h-4" />
                    </button>
                    {lead.status !== 'converted' && (
                      <button onClick={() => setConvertLead(lead)} className="p-2 rounded-lg text-slate-400 hover:text-emerald-400 hover:bg-emerald-500/10 transition" title="Převést na projekt">
                        <ArrowUpRight className="w-4 h-4" />
                      </button>
                    )}
                    {lead.converted_project_id && (
                      <button onClick={() => navigate(`/projekty/${lead.converted_project_id}`)} className="p-2 rounded-lg text-emerald-400 hover:text-emerald-300 hover:bg-emerald-500/10 transition" title="Otevřít projekt">
                        <FileText className="w-4 h-4" />
                      </button>
                    )}
                    <button onClick={() => deleteLead(lead.id)} className="p-2 rounded-lg text-slate-400 hover:text-red-400 hover:bg-red-500/10 transition" title="Smazat">
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {detailLead && (
        <LeadDetailModal
          lead={detailLead}
          formName={detailLead.inquiry_form_id ? formNameMap[detailLead.inquiry_form_id] : undefined}
          onClose={() => setDetailLead(null)}
          onConvert={() => { setDetailLead(null); setConvertLead(detailLead); }}
        />
      )}

      {convertLead && (
        <ConvertLeadModal
          lead={convertLead}
          onClose={() => setConvertLead(null)}
          onConverted={handleConverted}
        />
      )}
    </div>
  );
}
