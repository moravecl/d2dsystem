import { confirmDialog } from '../../lib/dialogs';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import {
  Inbox, RefreshCw, Reply, FolderKanban, MailOpen, Mail as MailIcon,
  Loader2, Trash2, ExternalLink, CheckCheck,
} from 'lucide-react';
import { supabase } from '../../lib/supabase';
import { useToast } from '../../components/ui/Toast';
import { useHeader } from '../../contexts/HeaderContext';
import Modal from '../../components/ui/Modal';
import ListToolbar from '../../components/ui/list/ListToolbar';
import Pagination from '../../components/ui/list/Pagination';
import EmptyState from '../../components/ui/list/EmptyState';
import { useListState } from '../../hooks/useListState';
import { pageInfo, type FilterSchema } from '../../lib/listState';
import { fetchAllRows } from '../../lib/fetchAll';
import EmailDetail, { type IncomingEmail, formatEmailDate } from '../../components/mail/EmailDetail';
import EmailComposer from '../emailing/EmailComposer';

type Filter = 'unassigned' | 'assigned' | 'all' | 'unread';

interface ProjectOption {
  id: string;
  name: string;
  project_name: string;
  client_id: string | null;
}

interface MailAccountOption {
  id: string;
  name: string;
}

const PAGE_SIZE = 50;

/**
 * Filtry seznamu uložené v adrese stránky (např. /posta?stav=all&q=novak).
 * Výchozí pohled jsou nepřiřazené e-maily. Parametr `email` (otevřená zpráva)
 * do filtrů nepatří a zůstává v adrese vedle nich.
 */
const MAIL_FILTERS = {
  q: { type: 'string' },
  stav: { type: 'string', default: 'unassigned' },
  projekt: { type: 'string' },
  schranka: { type: 'string' },
} satisfies FilterSchema;

const STATUS_FILTERS: { key: Filter; label: string }[] = [
  { key: 'unassigned', label: 'Nepřiřazené' },
  { key: 'assigned', label: 'Přiřazené' },
  { key: 'all', label: 'Vše' },
  { key: 'unread', label: 'Nepřečtené' },
];

function emailsUnit(count: number): string {
  if (count === 1) return 'e-mail';
  return count >= 2 && count <= 4 ? 'e-maily' : 'e-mailů';
}

/** Hledaný text jako hodnota pro `ilike` uvnitř `or(...)`: zástupné znaky a uvozovky se berou doslova. */
function ilikeTerm(text: string): string {
  const literal = text.replace(/[\\%_]/g, '\\$&');
  return `"%${literal.replace(/[\\"]/g, '\\$&')}%"`;
}

/**
 * Příchozí pošta: seznam + čtecí panel. E-maily stahuje edge funkce
 * imap-sync (cron / tlačítko), třídí je heuristika — nepřiřazené sem
 * padají se štítkem „Nepřiřazeno" a čekají na ruční přiřazení.
 *
 * Seznam se stránkuje a filtruje v databázi (dřív se načetlo jen posledních
 * 100 zpráv a filtrovalo se v prohlížeči, takže starší pošta nebyla dohledatelná).
 */
export default function MailboxPage() {
  const { toast } = useToast();
  const { setConfig } = useHeader();
  const [searchParams, setSearchParams] = useSearchParams();
  const list = useListState(MAIL_FILTERS, { remember: 'posta' });
  const { q: query, projekt: projectFilter, schranka: accountFilter } = list.values;
  const filter: Filter = STATUS_FILTERS.some((f) => f.key === list.values.stav) ? list.values.stav as Filter : 'unassigned';
  const { page, setPage } = list;

  const [emails, setEmails] = useState<IncomingEmail[]>([]);
  const [total, setTotal] = useState(0);
  const [counts, setCounts] = useState({ all: 0, unassigned: 0, unread: 0 });
  const [projects, setProjects] = useState<ProjectOption[]>([]);
  const [accounts, setAccounts] = useState<MailAccountOption[]>([]);
  const [loading, setLoading] = useState(true);
  // Hledání se do databáze posílá až po krátké pauze v psaní.
  const [debouncedQuery, setDebouncedQuery] = useState(query);
  // Otevřená zpráva je v adrese (`email`), aby šla otevřít odkazem z oznámení.
  const selectedId = searchParams.get('email');
  // Naposledy otevřená zpráva; drží čtecí panel i tehdy, když zpráva není na zobrazené straně.
  const [opened, setOpened] = useState<IncomingEmail | null>(null);
  const [syncing, setSyncing] = useState(false);
  const [assignOpen, setAssignOpen] = useState(false);
  const [assignProjectId, setAssignProjectId] = useState('');
  const [assignSaving, setAssignSaving] = useState(false);
  const [replyOpen, setReplyOpen] = useState(false);

  useEffect(() => {
    const timer = setTimeout(() => setDebouncedQuery(query), 300);
    return () => clearTimeout(timer);
  }, [query]);

  const setSelectedId = useCallback((id: string | null) => {
    setSearchParams((prev) => {
      const next = new URLSearchParams(prev);
      if (id) next.set('email', id);
      else next.delete('email');
      return next;
    }, { replace: true });
  }, [setSearchParams]);

  // Projekty a schránky pro filtry a přiřazení – stačí jednou.
  useEffect(() => {
    let cancelled = false;
    Promise.all([
      fetchAllRows<ProjectOption>((from, to) => supabase
        .from('projects')
        .select('id, name, project_name, client_id')
        .order('updated_at', { ascending: false })
        .order('id')
        .range(from, to)),
      supabase
        .from('smtp_accounts')
        .select('id, name')
        .not('imap_host', 'is', null)
        .order('name'),
    ]).then(([projectsRes, accountsRes]) => {
      if (cancelled) return;
      setProjects(projectsRes.data);
      setAccounts((accountsRes.data ?? []) as MailAccountOption[]);
    });
    return () => { cancelled = true; };
  }, []);

  const requestId = useRef(0);
  const errorShown = useRef(false);
  // setPage mění identitu s každou změnou adresy (i při otevření zprávy); přes ref
  // kvůli tomu načítání seznamu neběží znovu a realtime kanál se nepřepojuje.
  const setPageRef = useRef(setPage);
  useEffect(() => { setPageRef.current = setPage; });

  /** Jedna strana seznamu podle filtrů + počty pro štítky (vše, nepřiřazené, nepřečtené). */
  const load = useCallback(async () => {
    const current = ++requestId.current;
    const from = (page - 1) * PAGE_SIZE;
    let pageQuery = supabase
      .from('emails')
      .select('*', { count: 'exact' })
      .order('received_at', { ascending: false })
      .order('id')
      .range(from, from + PAGE_SIZE - 1);
    if (filter === 'unassigned') pageQuery = pageQuery.eq('assignment_status', 'unassigned');
    if (filter === 'assigned') pageQuery = pageQuery.neq('assignment_status', 'unassigned');
    if (filter === 'unread') pageQuery = pageQuery.eq('is_read', false);
    if (projectFilter) pageQuery = pageQuery.eq('project_id', projectFilter);
    if (accountFilter) pageQuery = pageQuery.eq('account_id', accountFilter);
    const q = debouncedQuery.trim();
    if (q) {
      const term = ilikeTerm(q);
      pageQuery = pageQuery.or(`subject.ilike.${term},from_email.ilike.${term},from_name.ilike.${term}`);
    }
    const headCount = () => supabase.from('emails').select('id', { count: 'exact', head: true });
    const [pageRes, allRes, unassignedRes, unreadRes] = await Promise.all([
      pageQuery,
      headCount(),
      headCount().eq('assignment_status', 'unassigned'),
      headCount().eq('is_read', false),
    ]);
    // Mezitím odešel novější dotaz (jiný filtr nebo strana) – tenhle výsledek zahodit.
    if (current !== requestId.current) return;
    setLoading(false);
    // Strana za koncem seznamu (např. po smazání poslední zprávy): rozhraní ji odmítne, vrátit se na první.
    if (pageRes.error && page > 1) { setPageRef.current(1); return; }
    if (pageRes.error) {
      // Seznam se obnovuje i sám každou minutu – chybu ohlásit jen jednou, ne při každém pokusu.
      if (!errorShown.current) toast('Poštu se nepodařilo načíst', 'error');
      errorShown.current = true;
      return;
    }
    errorShown.current = false;
    const rows = (pageRes.data ?? []) as IncomingEmail[];
    const count = pageRes.count ?? 0;
    if (rows.length === 0 && count > 0 && page > 1) {
      setPageRef.current(Math.max(1, Math.ceil(count / PAGE_SIZE)));
      return;
    }
    setEmails(rows);
    setTotal(count);
    setCounts({ all: allRes.count ?? 0, unassigned: unassignedRes.count ?? 0, unread: unreadRes.count ?? 0 });
  }, [page, filter, projectFilter, accountFilter, debouncedQuery, toast]);

  useEffect(() => { load(); }, [load]);

  // realtime na nove e-maily + minutovy polling jako pojistka; kanál se při změně filtru
  // nepřepojuje, obnovení jen zavolá aktuální podobu načítání
  const loadRef = useRef(load);
  useEffect(() => { loadRef.current = load; });
  useEffect(() => {
    const channel = supabase
      .channel('emails-realtime')
      .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'emails' }, () => { void loadRef.current(); })
      .subscribe();
    const interval = setInterval(() => { void loadRef.current(); }, 60000);
    return () => {
      clearInterval(interval);
      supabase.removeChannel(channel);
    };
  }, []);

  const selected = selectedId
    ? emails.find((e) => e.id === selectedId) ?? (opened?.id === selectedId ? opened : null)
    : null;

  // Zpráva otevřená odkazem (z oznámení) nemusí být na zobrazené straně – načíst ji zvlášť.
  useEffect(() => {
    if (!selectedId || loading || selected) return;
    let cancelled = false;
    supabase.from('emails').select('*').eq('id', selectedId).maybeSingle().then(({ data }) => {
      if (!cancelled && data) setOpened(data as IncomingEmail);
    });
    return () => { cancelled = true; };
  }, [selectedId, loading, selected]);

  const unassignedCount = counts.unassigned;
  const hasUnread = counts.unread > 0;
  const info = pageInfo(total, page, PAGE_SIZE);

  const projectName = (id: string | null) => {
    if (!id) return null;
    const p = projects.find((pr) => pr.id === id);
    return p ? (p.project_name || p.name) : null;
  };

  const openEmail = async (email: IncomingEmail) => {
    setOpened(email);
    setSelectedId(email.id);
    if (!email.is_read) {
      await supabase.from('emails').update({ is_read: true }).eq('id', email.id);
      setEmails((prev) => prev.map((e) => e.id === email.id ? { ...e, is_read: true } : e));
      setCounts((prev) => ({ ...prev, unread: Math.max(0, prev.unread - 1) }));
      window.dispatchEvent(new Event('emails-changed'));
    }
  };

  const handleSync = async () => {
    if (syncing) return;
    setSyncing(true);
    // funkce zpracuje malou davku na jedno zavolani (CPU limit) a vraci
    // `pending` - vola se opakovane, dokud je co stahovat
    let total = 0;
    let firstError: string | null = null;
    try {
      const { data: { session } } = await supabase.auth.getSession();
      for (let i = 0; i < 10; i++) {
        const res = await fetch(`${import.meta.env.VITE_SUPABASE_URL}/functions/v1/imap-sync`, {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${session?.access_token}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({}),
        });
        const result = await res.json();
        if (!result.ok) {
          const detail = (result.results ?? [])
            .map((r: { error?: string }) => r.error).filter(Boolean).join('; ');
          toast(detail || result.error || 'Synchronizace selhala', 'error');
          setSyncing(false);
          return;
        }
        const results = (result.results ?? []) as {
          inserted?: number; pending?: number; error?: string; first_error?: string;
        }[];
        total += results.reduce((s, r) => s + (r.inserted ?? 0), 0);
        firstError = firstError ?? results.map((r) => r.first_error).find(Boolean) ?? null;
        await loadRef.current();
        const pending = results.reduce((s, r) => s + (r.pending ?? 0), 0);
        if (pending === 0) break;
      }
      if (total > 0) {
        toast(`Staženo ${total} nových e-mailů`);
      } else if (firstError) {
        toast(`Nic se nestáhlo — ${firstError}`, 'error');
      } else {
        toast('Žádné nové e-maily');
      }
    } catch {
      toast(total > 0
        ? `Staženo ${total} e-mailů, pak synchronizace selhala — zkuste to znovu`
        : 'Synchronizace selhala', 'error');
    }
    setSyncing(false);
  };

  const openAssign = () => {
    setAssignProjectId(selected?.project_id ?? '');
    setAssignOpen(true);
  };

  const handleAssign = async () => {
    if (!selected || !assignProjectId) return;
    setAssignSaving(true);
    const project = projects.find((p) => p.id === assignProjectId);
    const { error } = await supabase
      .from('emails')
      .update({
        project_id: assignProjectId,
        client_id: project?.client_id ?? selected.client_id,
        assignment_status: 'manual',
        assignment_reason: 'Přiřazeno ručně',
      })
      .eq('id', selected.id);
    if (error) {
      toast('Přiřazení se nepodařilo', 'error');
      setAssignSaving(false);
      return;
    }

    // uceni: kdyz klient projektu nema e-mail, nabidnout doplneni odesilatele
    if (project?.client_id && selected.from_email) {
      const { data: client } = await supabase
        .from('clients')
        .select('id, email, name')
        .eq('id', project.client_id)
        .maybeSingle();
      if (client && !client.email) {
        const ok = await confirmDialog({
          title: 'Uložit adresu ke klientovi?',
          message: `Adresa ${selected.from_email} se uloží ke klientovi ${client.name || ''}. `
            + 'Příště se e-maily z této adresy přiřadí automaticky.',
          confirmLabel: 'Uložit adresu',
          cancelLabel: 'Neukládat',
        });
        if (ok) {
          await supabase.from('clients').update({ email: selected.from_email }).eq('id', client.id);
        }
      }
    }

    toast('E-mail přiřazen k projektu');
    setAssignSaving(false);
    setAssignOpen(false);
    // Čtecí panel drží přiřazenou zprávu dál, i když z filtru „Nepřiřazené“ po načtení zmizí.
    setOpened({ ...selected, project_id: assignProjectId, assignment_status: 'manual' });
    setEmails((prev) => prev.map((e) => e.id === selected.id
      ? { ...e, project_id: assignProjectId, assignment_status: 'manual' as const }
      : e));
    window.dispatchEvent(new Event('emails-changed'));
    load();
  };

  const markAllRead = async () => {
    const { error } = await supabase
      .from('emails')
      .update({ is_read: true })
      .eq('is_read', false);
    if (error) { toast('Označení se nepodařilo', 'error'); return; }
    setEmails((prev) => prev.map((e) => e.is_read ? e : { ...e, is_read: true }));
    window.dispatchEvent(new Event('emails-changed'));
    toast('Vše označeno jako přečtené');
    load();
  };

  const handleDelete = async () => {
    if (!selected) return;
    if (!(await confirmDialog('Smazat tento e-mail? Zpráva zůstane ve vaší schránce, zmizí jen ze systému.'))) return;
    const { error } = await supabase.from('emails').delete().eq('id', selected.id);
    if (error) { toast('Smazání se nepodařilo', 'error'); return; }
    setEmails((prev) => prev.filter((e) => e.id !== selected.id));
    setOpened(null);
    setSelectedId(null);
    window.dispatchEvent(new Event('emails-changed'));
    toast('E-mail smazán');
    load();
  };

  // Tlačítko v hlavičce volá vždy aktuální podobu funkce (hlavička se nastavuje jen při změně stavu).
  const syncRef = useRef(handleSync);
  useEffect(() => { syncRef.current = handleSync; });

  useEffect(() => {
    setConfig({
      breadcrumbs: [{ label: 'Pošta' }],
      primaryAction: {
        label: syncing ? 'Synchronizuji…' : 'Synchronizovat teď',
        icon: <RefreshCw className={`w-4 h-4 ${syncing ? 'animate-spin' : ''}`} />,
        onClick: () => { void syncRef.current(); },
      },
    });
  }, [setConfig, syncing]);

  // Výchozí pohled (nepřiřazené, bez hledání) může být prázdný, i když pošta v systému je.
  const emptyState = counts.all === 0 ? (
    <EmptyState
      bare
      filtered={false}
      icon={Inbox}
      emptyTitle="Zatím žádná pošta"
      emptyHint={<>Zapněte IMAP u účtu v <Link to="/admin/smtp" className="text-blue-400 hover:underline">SMTP účtech</Link> a spusťte synchronizaci.</>}
      filteredTitle=""
    />
  ) : list.activeCount === 0 ? (
    <EmptyState
      bare
      filtered={false}
      icon={Inbox}
      emptyTitle="Žádné nepřiřazené e-maily"
      emptyHint="Všechna příchozí pošta je přiřazená k projektům."
      filteredTitle=""
      action={{ label: 'Zobrazit všechnu poštu', onClick: () => list.set({ stav: 'all' }) }}
    />
  ) : (
    <EmptyState
      bare
      filtered
      icon={Inbox}
      emptyTitle=""
      filteredTitle="Hledání ani filtrům neodpovídá žádný e-mail"
      onReset={list.reset}
    />
  );
  const selectClass = 'px-3 py-2 text-sm border border-white/10 rounded-xl bg-white/[0.06] text-slate-300 outline-none focus:border-blue-400';

  return (
    <div className="p-6 h-full flex flex-col">
      <div className="mb-4">
        <ListToolbar
          search={{ value: query, onChange: (value) => list.set({ q: value }), placeholder: 'Hledat odesílatele či předmět…' }}
          activeCount={list.activeCount}
          onReset={list.reset}
          moreCount={(projectFilter ? 1 : 0) + (accountFilter ? 1 : 0)}
          right={hasUnread ? (
            <button
              type="button"
              onClick={markAllRead}
              className="flex items-center gap-2 px-3 py-2.5 text-sm font-medium text-slate-300 bg-white/[0.07] border border-white/10 hover:bg-white/[0.12] rounded-xl transition"
            >
              <CheckCheck className="w-4 h-4" />
              Označit vše jako přečtené
            </button>
          ) : undefined}
          more={(
            <div className="flex flex-wrap items-end gap-4">
              {accounts.length > 1 && (
                <div>
                  <label htmlFor="posta-schranka" className="block text-xs font-semibold text-slate-500 mb-1.5">Schránka</label>
                  <select id="posta-schranka" value={accountFilter} onChange={(e) => list.set({ schranka: e.target.value })} className={selectClass}>
                    <option value="">Všechny schránky</option>
                    {accounts.map((a) => (
                      <option key={a.id} value={a.id}>{a.name}</option>
                    ))}
                  </select>
                </div>
              )}
              <div>
                <label htmlFor="posta-projekt" className="block text-xs font-semibold text-slate-500 mb-1.5">Projekt</label>
                <select id="posta-projekt" value={projectFilter} onChange={(e) => list.set({ projekt: e.target.value })} className={selectClass}>
                  <option value="">Všechny projekty</option>
                  {projects.map((p) => (
                    <option key={p.id} value={p.id}>{p.project_name || p.name}</option>
                  ))}
                </select>
              </div>
            </div>
          )}
        >
          <div className="flex flex-wrap gap-1.5" role="group" aria-label="Stav e-mailu">
            {STATUS_FILTERS.map((f) => (
              <button
                key={f.key}
                type="button"
                aria-pressed={filter === f.key}
                onClick={() => list.set({ stav: f.key })}
                className={`px-3 py-2.5 text-sm font-medium rounded-xl border transition-all whitespace-nowrap ${
                  filter === f.key
                    ? 'bg-blue-600 text-white border-blue-600'
                    : 'bg-white/[0.07] text-slate-400 border-white/10 hover:bg-white/[0.12]'
                }`}
              >
                {f.label}{f.key === 'unassigned' && unassignedCount > 0 ? ` (${unassignedCount})` : ''}
              </button>
            ))}
          </div>
        </ListToolbar>
      </div>

      <div className="flex-1 min-h-0 grid grid-cols-1 lg:grid-cols-[minmax(280px,380px)_1fr] gap-4">
        {/* seznam */}
        <div className="min-h-0 flex flex-col gap-3">
        <div className="flex-1 min-h-0 bg-navy-800/60 backdrop-blur-sm rounded-2xl border border-white/[0.08] overflow-y-auto">
          {loading ? (
            <div className="py-16 flex justify-center"><Loader2 className="w-6 h-6 animate-spin text-slate-500" /></div>
          ) : emails.length === 0 ? emptyState : (
            <div className="divide-y divide-white/[0.06]">
              {emails.map((email) => {
                const pname = projectName(email.project_id);
                return (
                  <button
                    key={email.id}
                    onClick={() => openEmail(email)}
                    className={`w-full text-left px-4 py-3 transition hover:bg-white/[0.04] ${
                      selectedId === email.id ? 'bg-blue-500/[0.08]' : ''
                    }`}
                  >
                    <div className="flex items-center gap-2">
                      {email.is_read
                        ? <MailOpen className="w-3.5 h-3.5 text-slate-600 shrink-0" />
                        : <MailIcon className="w-3.5 h-3.5 text-blue-400 shrink-0" />}
                      <span className={`text-xs truncate flex-1 ${email.is_read ? 'text-slate-400' : 'text-white font-bold'}`}>
                        {email.from_name || email.from_email}
                      </span>
                      <span className="text-[10px] text-slate-500 shrink-0">{formatEmailDate(email.received_at)}</span>
                    </div>
                    <div className={`text-sm truncate mt-0.5 ${email.is_read ? 'text-slate-400' : 'text-slate-200 font-semibold'}`}>
                      {email.subject || '(bez předmětu)'}
                    </div>
                    <div className="mt-1">
                      {pname ? (
                        <span className="inline-flex items-center gap-1 text-[10px] font-bold px-1.5 py-0.5 rounded bg-blue-500/15 text-blue-300">
                          <FolderKanban className="w-2.5 h-2.5" /> {pname}
                        </span>
                      ) : (
                        <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-amber-500/20 text-amber-300">
                          Nepřiřazeno
                        </span>
                      )}
                    </div>
                  </button>
                );
              })}
            </div>
          )}
        </div>
        {!loading && <Pagination info={info} onPage={setPage} unit={emailsUnit(info.total)} />}
        </div>

        {/* cteci panel */}
        <div className="bg-navy-800/60 backdrop-blur-sm rounded-2xl border border-white/[0.08] overflow-y-auto">
          {!selected ? (
            <div className="h-full flex items-center justify-center text-center px-6 py-16">
              <div>
                <MailOpen className="w-10 h-10 text-slate-600 mx-auto mb-2" />
                <p className="text-sm text-slate-500">Vyberte e-mail ze seznamu</p>
              </div>
            </div>
          ) : (
            <div className="p-5 space-y-4">
              <div className="flex items-center gap-2 flex-wrap">
                <button
                  onClick={openAssign}
                  className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-bold transition"
                >
                  <FolderKanban className="w-3.5 h-3.5" />
                  {selected.project_id ? 'Přeřadit k jinému projektu' : 'Přiřadit k projektu'}
                </button>
                <button
                  onClick={() => setReplyOpen(true)}
                  className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white/[0.06] hover:bg-white/[0.10] text-slate-300 text-xs font-bold transition"
                >
                  <Reply className="w-3.5 h-3.5" /> Odpovědět
                </button>
                {selected.project_id && (
                  <Link
                    to={`/projekty/${selected.project_id}?tab=email`}
                    className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white/[0.06] hover:bg-white/[0.10] text-slate-300 text-xs font-bold transition"
                  >
                    <ExternalLink className="w-3.5 h-3.5" /> Otevřít projekt
                  </Link>
                )}
                <button
                  onClick={handleDelete}
                  className="ml-auto p-1.5 rounded-lg hover:bg-red-500/10 text-slate-500 hover:text-red-400 transition"
                  title="Smazat ze systému"
                >
                  <Trash2 className="w-4 h-4" />
                </button>
              </div>
              <EmailDetail email={selected} />
            </div>
          )}
        </div>
      </div>

      <Modal open={assignOpen} onClose={() => setAssignOpen(false)} title="Přiřadit e-mail k projektu" size="md">
        <div className="space-y-4">
          <div>
            <label className="block text-xs font-semibold text-slate-400 mb-1.5">Projekt</label>
            <select
              value={assignProjectId}
              onChange={(e) => setAssignProjectId(e.target.value)}
              className="w-full px-3.5 py-2.5 text-sm border border-white/10 rounded-xl bg-white/[0.06] outline-none focus:border-blue-400"
            >
              <option value="">Vyberte projekt…</option>
              {projects.map((p) => (
                <option key={p.id} value={p.id}>{p.project_name || p.name}</option>
              ))}
            </select>
          </div>
          <div className="flex justify-end gap-2">
            <button
              onClick={() => setAssignOpen(false)}
              className="px-4 py-2 rounded-xl border border-white/10 text-sm font-semibold text-slate-300 hover:bg-white/[0.06] transition"
            >
              Zrušit
            </button>
            <button
              onClick={handleAssign}
              disabled={assignSaving || !assignProjectId}
              className="px-4 py-2 rounded-xl bg-blue-600 text-white text-sm font-semibold hover:bg-blue-700 transition disabled:opacity-50"
            >
              {assignSaving ? 'Ukládám…' : 'Přiřadit'}
            </button>
          </div>
        </div>
      </Modal>

      {selected && (
        <EmailComposer
          open={replyOpen}
          onClose={() => setReplyOpen(false)}
          onSent={() => setReplyOpen(false)}
          prefillTo={[selected.from_email]}
          prefillProjectId={selected.project_id ?? undefined}
          prefillSubject={selected.subject.toLowerCase().startsWith('re:')
            ? selected.subject
            : `Re: ${selected.subject}`}
        />
      )}
    </div>
  );
}
