import EmptyState from '../../components/ui/list/EmptyState';
import ListToolbar from '../../components/ui/list/ListToolbar';
import Pagination from '../../components/ui/list/Pagination';
import { useEffect, useState, useCallback } from 'react';
import { sanitizeHtml } from '../../lib/sanitize';
import {
  Mail, Send, RefreshCw, CheckCircle, XCircle, Clock,
  Eye, Users, ArrowUpRight, Inbox,
} from 'lucide-react';
import { useListState } from '../../hooks/useListState';
import { paginate, type FilterSchema } from '../../lib/listState';
import { fetchAllRows } from '../../lib/fetchAll';
import { supabase } from '../../lib/supabase';
import { useToast } from '../../components/ui/Toast';
import { useHeader } from '../../contexts/HeaderContext';
import Modal from '../../components/ui/Modal';
import RecipientAutocomplete from '../../components/ui/RecipientAutocomplete';
import EmailComposer from './EmailComposer';

/** Řádek seznamu. Tělo zprávy se nenačítá – stahuje se až při otevření detailu. */
interface EmailLogEntry {
  id: string;
  sender_user_id: string;
  project_id: string | null;
  from_email: string;
  from_name: string;
  to_emails: string[];
  cc_emails: string[];
  subject: string;
  status: string;
  error_message: string | null;
  sent_at: string | null;
  is_bulk: boolean;
  created_at: string;
}

const LIST_COLUMNS = 'id, sender_user_id, project_id, from_email, from_name, to_emails, cc_emails, subject, status, error_message, sent_at, is_bulk, created_at';

/** Filtry seznamu uložené v adrese stránky (např. /emailing?stav=failed&q=novak). */
const EMAIL_FILTERS = {
  q: { type: 'string' },
  stav: { type: 'string' },
  osoba: { type: 'string' },
  projekt: { type: 'string' },
} satisfies FilterSchema;
const PAGE_SIZE = 50;

const STATUS_OPTIONS = [
  { key: '', label: 'Vše' },
  { key: 'sent', label: 'Odesláno' },
  { key: 'failed', label: 'Selhalo' },
  { key: 'queued', label: 'Ve frontě' },
  { key: 'bounced', label: 'Vráceno' },
];

function emailsUnit(count: number): string {
  if (count === 1) return 'e-mail';
  return count >= 2 && count <= 4 ? 'e-maily' : 'e-mailů';
}

interface Profile {
  id: string;
  display_name: string;
  email: string;
}

interface ProjectRef {
  id: string;
  name: string;
}

const STATUS_CONFIG: Record<string, { label: string; color: string; icon: typeof CheckCircle }> = {
  sent: { label: 'Odesláno', color: 'bg-emerald-500/10 text-emerald-400 border-emerald-200', icon: CheckCircle },
  failed: { label: 'Selhalo', color: 'bg-red-500/10 text-red-400 border-red-200', icon: XCircle },
  queued: { label: 'Ve frontě', color: 'bg-amber-500/10 text-amber-400 border-amber-200', icon: Clock },
  bounced: { label: 'Vráceno', color: 'bg-orange-500/10 text-orange-700 border-orange-200', icon: XCircle },
};

export default function EmailingPage() {
  const { toast } = useToast();
  const { setConfig } = useHeader();

  const [logs, setLogs] = useState<EmailLogEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const [profiles, setProfiles] = useState<Profile[]>([]);
  const [projectRefs, setProjectRefs] = useState<ProjectRef[]>([]);

  const list = useListState(EMAIL_FILTERS, { remember: 'emailing' });
  const { q: search, stav: filterStatus, osoba: filterUser, projekt: filterProject } = list.values;

  const [composerOpen, setComposerOpen] = useState(false);
  const [composerBulkRecipients, setComposerBulkRecipients] = useState<string[]>([]);
  const [bulkOpen, setBulkOpen] = useState(false);
  const [bulkEmails, setBulkEmails] = useState<string[]>([]);

  const [detailEntry, setDetailEntry] = useState<EmailLogEntry | null>(null);
  const [detailBody, setDetailBody] = useState<{ id: string; html: string } | null>(null);

  const [stats, setStats] = useState({ total: 0, sent: 0, failed: 0, queued: 0 });

  const loadData = useCallback(async () => {
    setLoading(true);
    // Celý deník po částech a bez těl zpráv (dřív jen posledních 500 i s těly):
    // počty nahoře i hledání podle příjemce tak pracují se všemi e-maily.
    const [logsRes, profilesRes, projectsRes] = await Promise.all([
      fetchAllRows<EmailLogEntry>((from, to) => supabase
        .from('email_log')
        .select(LIST_COLUMNS)
        .order('created_at', { ascending: false })
        .order('id')
        .range(from, to)),
      supabase.from('profiles').select('id, display_name, email'),
      fetchAllRows<ProjectRef>((from, to) => supabase.from('projects').select('id, name').order('id').range(from, to)),
    ]);

    const logsData = logsRes.data;
    setLogs(logsData);
    setProfiles(profilesRes.data || []);
    setProjectRefs(projectsRes.data);
    if (logsRes.error) toast('E-maily se nepodařilo načíst celé', 'error');
    else if (logsRes.truncated) toast(`Načteno posledních ${logsData.length.toLocaleString('cs-CZ')} e-mailů`, 'info');

    setStats({
      total: logsData.length,
      sent: logsData.filter(l => l.status === 'sent').length,
      failed: logsData.filter(l => l.status === 'failed').length,
      queued: logsData.filter(l => l.status === 'queued').length,
    });

    setLoading(false);
  }, [toast]);

  useEffect(() => { loadData(); }, [loadData]);

  const openDetail = async (entry: EmailLogEntry) => {
    setDetailEntry(entry);
    const { data } = await supabase.from('email_log').select('body_html').eq('id', entry.id).maybeSingle();
    setDetailBody({ id: entry.id, html: (data?.body_html as string | undefined) ?? '' });
  };

  useEffect(() => {
    setConfig({
      breadcrumbs: [
        { label: 'Dashboard', href: '/dashboard' },
        { label: 'Emailing' },
      ],
      primaryAction: {
        label: 'Nový email',
        icon: <Send className="w-4 h-4" />,
        onClick: handleOpenSingleComposer,
      },
      secondaryAction: {
        label: 'Hromadné odeslat',
        icon: <Users className="w-4 h-4" />,
        onClick: () => setBulkOpen(true),
      },
    });
  }, [setConfig]);

  const getProfileName = (userId: string) => {
    const p = profiles.find(pr => pr.id === userId);
    return p?.display_name || p?.email || userId.slice(0, 8);
  };

  const getProjectName = (projectId: string) => {
    const p = projectRefs.find(pr => pr.id === projectId);
    return p?.name || projectId.slice(0, 8);
  };

  const formatDate = (date: string) => {
    return new Date(date).toLocaleString('cs-CZ', {
      day: '2-digit',
      month: '2-digit',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    });
  };

  const filtered = logs.filter(log => {
    if (search) {
      const q = search.toLowerCase();
      const matchSubject = log.subject.toLowerCase().includes(q);
      const matchTo = log.to_emails.some(e => e.toLowerCase().includes(q));
      const matchFrom = log.from_email.toLowerCase().includes(q);
      if (!matchSubject && !matchTo && !matchFrom) return false;
    }
    if (filterStatus && log.status !== filterStatus) return false;
    if (filterUser && log.sender_user_id !== filterUser) return false;
    if (filterProject && log.project_id !== filterProject) return false;
    return true;
  });

  const paged = paginate(filtered, list.page, PAGE_SIZE);
  const selectClass = 'px-3 py-2 text-sm border border-white/10 rounded-xl bg-white/[0.06] outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-400 transition';

  const uniqueSenders = [...new Set(logs.map(l => l.sender_user_id))];
  const uniqueProjects = [...new Set(logs.filter(l => l.project_id).map(l => l.project_id!))];

  const handleBulkSend = () => {
    if (bulkEmails.length === 0) {
      toast('Zadejte alespoň jednu emailovou adresu', 'error');
      return;
    }
    setComposerBulkRecipients(bulkEmails);
    setBulkOpen(false);
    setBulkEmails([]);
    setComposerOpen(true);
  };

  const handleOpenSingleComposer = () => {
    setComposerBulkRecipients([]);
    setComposerOpen(true);
  };

  const statCards = [
    { label: 'Celkem', value: stats.total, icon: Mail, color: 'bg-white/[0.04] text-slate-300' },
    { label: 'Odesláno', value: stats.sent, icon: CheckCircle, color: 'bg-emerald-500/10 text-emerald-400' },
    { label: 'Selhalo', value: stats.failed, icon: XCircle, color: 'bg-red-500/10 text-red-400' },
    { label: 'Ve frontě', value: stats.queued, icon: Clock, color: 'bg-amber-500/10 text-amber-400' },
  ];

  if (loading) {
    return (
      <div className="p-6 space-y-4">
        <div className="grid grid-cols-4 gap-4">
          {[1, 2, 3, 4].map(i => <div key={i} className="h-20 bg-navy-800/60 backdrop-blur-sm rounded-2xl border border-white/[0.08] animate-pulse" />)}
        </div>
        <div className="h-96 bg-navy-800/60 backdrop-blur-sm rounded-2xl border border-white/[0.08] animate-pulse" />
      </div>
    );
  }

  return (
    <div className="p-6 space-y-6">
      <div data-tour="email-stats" className="grid grid-cols-2 sm:grid-cols-4 gap-4">
        {statCards.map((card) => (
          <div key={card.label} className="bg-navy-800/60 rounded-2xl border border-white/[0.06] p-4 hover: transition">
            <div className="flex items-center gap-3 mb-2">
              <div className={`w-9 h-9 rounded-xl ${card.color} flex items-center justify-center`}>
                <card.icon className="w-4.5 h-4.5" />
              </div>
            </div>
            <div className="text-2xl font-extrabold text-white">{card.value}</div>
            <div className="text-xs font-semibold text-slate-500 mt-0.5">{card.label}</div>
          </div>
        ))}
      </div>

      <ListToolbar
        search={{ value: search, onChange: (value) => list.set({ q: value }), placeholder: 'Hledat dle předmětu, příjemce, odesílatele…' }}
        activeCount={list.activeCount}
        onReset={list.reset}
        moreCount={(filterUser ? 1 : 0) + (filterProject ? 1 : 0)}
        more={(
          <div className="flex flex-wrap items-end gap-4">
            <div>
              <label htmlFor="emailing-osoba" className="block text-xs font-semibold text-slate-500 mb-1.5">Odeslal</label>
              <select id="emailing-osoba" value={filterUser} onChange={(e) => list.set({ osoba: e.target.value })} className={selectClass}>
                <option value="">Všichni</option>
                {uniqueSenders.map(uid => (
                  <option key={uid} value={uid}>{getProfileName(uid)}</option>
                ))}
              </select>
            </div>
            <div>
              <label htmlFor="emailing-projekt" className="block text-xs font-semibold text-slate-500 mb-1.5">Projekt</label>
              <select id="emailing-projekt" value={filterProject} onChange={(e) => list.set({ projekt: e.target.value })} className={selectClass}>
                <option value="">Všechny</option>
                {uniqueProjects.map(pid => (
                  <option key={pid} value={pid}>{getProjectName(pid)}</option>
                ))}
              </select>
            </div>
          </div>
        )}
        right={(
          <button
            type="button"
            onClick={loadData}
            className="flex items-center gap-2 px-3 py-2.5 text-sm font-medium text-slate-300 bg-white/[0.07] border border-white/10 rounded-xl hover:bg-white/[0.12] transition"
          >
            <RefreshCw className="w-4 h-4" />
            Obnovit
          </button>
        )}
      >
        <div className="flex flex-wrap gap-1.5" role="group" aria-label="Stav e-mailu">
          {STATUS_OPTIONS.map(option => (
            <button
              key={option.key}
              type="button"
              aria-pressed={filterStatus === option.key}
              onClick={() => list.set({ stav: option.key })}
              className={`px-3 py-2.5 text-sm font-medium rounded-xl border transition-all whitespace-nowrap ${
                filterStatus === option.key
                  ? 'bg-blue-600 text-white border-blue-600'
                  : 'bg-white/[0.07] text-slate-400 border-white/10 hover:bg-white/[0.12]'
              }`}
            >
              {option.label}
            </button>
          ))}
        </div>
      </ListToolbar>

      {filtered.length === 0 ? (
        <EmptyState
          filtered={list.activeCount > 0}
          icon={Inbox}
          emptyTitle="Zatím žádné e-maily"
          emptyHint="E-maily odeslané ze systému se zobrazí zde. První napíšete tlačítkem „Nový email“ vpravo nahoře."
          filteredTitle="Hledání ani filtrům neodpovídá žádný e-mail"
          onReset={list.reset}
        />
      ) : (
        <div className="bg-navy-800/60 backdrop-blur-sm rounded-2xl border border-white/[0.08] overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full">
              <thead>
                <tr className="bg-white/[0.04]/80">
                  <th className="text-left px-5 py-3 text-xs font-bold text-slate-500 uppercase">Stav</th>
                  <th className="text-left px-5 py-3 text-xs font-bold text-slate-500 uppercase">Předmět</th>
                  <th className="text-left px-5 py-3 text-xs font-bold text-slate-500 uppercase">Příjemci</th>
                  <th className="text-left px-5 py-3 text-xs font-bold text-slate-500 uppercase">Odeslal</th>
                  <th className="text-left px-5 py-3 text-xs font-bold text-slate-500 uppercase">Projekt</th>
                  <th className="text-left px-5 py-3 text-xs font-bold text-slate-500 uppercase">Datum</th>
                  <th className="text-right px-5 py-3 text-xs font-bold text-slate-500 uppercase">Akce</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/[0.06]">
                {paged.items.map((log) => {
                  const statusConf = STATUS_CONFIG[log.status] || STATUS_CONFIG.queued;
                  const StatusIcon = statusConf.icon;
                  return (
                    <tr key={log.id} className="hover:bg-white/[0.04]/50 transition group">
                      <td className="px-5 py-3">
                        <span className={`inline-flex items-center gap-1.5 text-[11px] font-bold px-2.5 py-1 rounded-full border ${statusConf.color}`}>
                          <StatusIcon className="w-3 h-3" />
                          {statusConf.label}
                        </span>
                      </td>
                      <td className="px-5 py-3">
                        <div className="flex items-center gap-2">
                          <span className="text-sm font-semibold text-white truncate max-w-[220px]">{log.subject}</span>
                          {log.is_bulk && (
                            <span className="text-[10px] font-bold uppercase px-1.5 py-0.5 rounded bg-cyan-500/10 text-cyan-700 border border-cyan-200 shrink-0">Bulk</span>
                          )}
                        </div>
                      </td>
                      <td className="px-5 py-3">
                        <div className="flex items-center gap-1">
                          <span className="text-sm text-slate-400 truncate max-w-[160px]">{log.to_emails[0]}</span>
                          {log.to_emails.length > 1 && (
                            <span className="text-[10px] font-bold text-slate-400">+{log.to_emails.length - 1}</span>
                          )}
                        </div>
                      </td>
                      <td className="px-5 py-3">
                        <span className="text-sm text-slate-400">{getProfileName(log.sender_user_id)}</span>
                      </td>
                      <td className="px-5 py-3">
                        {log.project_id ? (
                          <span className="text-sm text-blue-400 font-medium">{getProjectName(log.project_id)}</span>
                        ) : (
                          <span className="text-xs text-slate-400">-</span>
                        )}
                      </td>
                      <td className="px-5 py-3">
                        <span className="text-xs text-slate-500">{formatDate(log.created_at)}</span>
                      </td>
                      <td className="px-5 py-3">
                        <div className="flex items-center justify-end">
                          <button
                            onClick={() => openDetail(log)}
                            className="p-1.5 rounded-lg text-slate-400 hover:text-blue-400 hover:bg-blue-500/10 transition opacity-0 group-hover:opacity-100"
                            title="Detail"
                          >
                            <Eye className="w-4 h-4" />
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

      <Pagination info={paged} onPage={list.setPage} unit={emailsUnit(paged.total)} />

      <EmailComposer
        open={composerOpen}
        onClose={() => { setComposerOpen(false); setComposerBulkRecipients([]); }}
        onSent={loadData}
        bulkMode={composerBulkRecipients.length > 1}
        bulkRecipients={composerBulkRecipients.length > 0 ? composerBulkRecipients : undefined}
      />

      <Modal
        open={bulkOpen}
        onClose={() => setBulkOpen(false)}
        title="Hromadný emailing"
        size="md"
        footer={
          <>
            <button onClick={() => setBulkOpen(false)} className="px-4 py-2 text-sm font-semibold text-slate-400 bg-white/[0.06] rounded-xl hover:bg-white/[0.08] transition">
              Zrušit
            </button>
            <button
              onClick={handleBulkSend}
              disabled={bulkEmails.length === 0}
              className="flex items-center gap-2 px-5 py-2 text-sm font-semibold text-white bg-blue-600 rounded-xl hover:bg-blue-700 transition disabled:opacity-50"
            >
              <ArrowUpRight className="w-4 h-4" />
              Pokračovat ({bulkEmails.length})
            </button>
          </>
        }
      >
        <div className="space-y-4">
          <p className="text-sm text-slate-400">
            Vyhledejte klienty podle jména nebo zadejte emailové adresy ručně.
          </p>
          <RecipientAutocomplete
            emails={bulkEmails}
            onChange={setBulkEmails}
            placeholder="Zadejte jméno nebo email klienta..."
          />
        </div>
      </Modal>

      <Modal
        open={!!detailEntry}
        onClose={() => setDetailEntry(null)}
        title="Detail emailu"
        size="xl"
      >
        {detailEntry && (
          <div className="space-y-4">
            <div className="grid grid-cols-2 gap-4">
              <div className="p-3 bg-white/[0.04] rounded-xl">
                <div className="text-[10px] font-bold uppercase tracking-wider text-slate-400 mb-1">Stav</div>
                <span className={`inline-flex items-center gap-1.5 text-xs font-bold px-2.5 py-1 rounded-full border ${STATUS_CONFIG[detailEntry.status]?.color || ''}`}>
                  {STATUS_CONFIG[detailEntry.status]?.label || detailEntry.status}
                </span>
                {detailEntry.error_message && (
                  <div className="mt-2 text-xs text-red-400 bg-red-500/10 rounded-lg p-2 border border-red-200">{detailEntry.error_message}</div>
                )}
              </div>
              <div className="p-3 bg-white/[0.04] rounded-xl">
                <div className="text-[10px] font-bold uppercase tracking-wider text-slate-400 mb-1">Datum</div>
                <div className="text-sm font-medium text-white">{formatDate(detailEntry.created_at)}</div>
                {detailEntry.sent_at && (
                  <div className="text-xs text-slate-500 mt-0.5">Odesláno: {formatDate(detailEntry.sent_at)}</div>
                )}
              </div>
            </div>

            <div className="p-3 bg-white/[0.04] rounded-xl">
              <div className="text-[10px] font-bold uppercase tracking-wider text-slate-400 mb-1">Od</div>
              <div className="text-sm text-white">{detailEntry.from_name} &lt;{detailEntry.from_email}&gt;</div>
            </div>

            <div className="p-3 bg-white/[0.04] rounded-xl">
              <div className="text-[10px] font-bold uppercase tracking-wider text-slate-400 mb-1">Komu</div>
              <div className="flex flex-wrap gap-1.5">
                {detailEntry.to_emails.map((e, i) => (
                  <span key={i} className="text-xs px-2 py-0.5 bg-navy-800/60 rounded-lg border border-white/10 text-slate-300">{e}</span>
                ))}
              </div>
              {detailEntry.cc_emails.length > 0 && (
                <div className="mt-2">
                  <div className="text-[10px] font-bold uppercase tracking-wider text-slate-400 mb-1">CC</div>
                  <div className="flex flex-wrap gap-1.5">
                    {detailEntry.cc_emails.map((e, i) => (
                      <span key={i} className="text-xs px-2 py-0.5 bg-navy-800/60 rounded-lg border border-white/10 text-slate-300">{e}</span>
                    ))}
                  </div>
                </div>
              )}
            </div>

            <div className="p-3 bg-white/[0.04] rounded-xl">
              <div className="text-[10px] font-bold uppercase tracking-wider text-slate-400 mb-1">Předmět</div>
              <div className="text-sm font-semibold text-white">{detailEntry.subject}</div>
            </div>

            <div className="border border-white/10 rounded-xl overflow-hidden">
              <div className="bg-white/[0.04] px-4 py-2 border-b border-white/10">
                <span className="text-xs font-semibold text-slate-500">Obsah emailu</span>
              </div>
              {detailBody?.id === detailEntry.id ? (
                <div
                  className="p-4 prose prose-sm max-w-none max-h-[40vh] overflow-y-auto"
                  dangerouslySetInnerHTML={{ __html: sanitizeHtml(detailBody.html) }}
                />
              ) : (
                <div className="p-4 text-sm text-slate-500">Načítám obsah…</div>
              )}
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
}
