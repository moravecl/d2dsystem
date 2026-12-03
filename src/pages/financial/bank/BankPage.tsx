import { confirmDialog } from '../../../lib/dialogs';
import { useState, useEffect, useCallback, useMemo } from 'react';
import {
  Plus, Upload, TrendingUp, TrendingDown, ArrowUpRight, ArrowDownRight,
  Link2, MoreHorizontal, Trash2, Eye, Building2, ChevronDown, RefreshCw,
  CheckCircle2, Clock, EyeOff, Settings2, Sparkles,
} from 'lucide-react';
import ListToolbar, { FilterChips } from '../../../components/ui/list/ListToolbar';
import Pagination from '../../../components/ui/list/Pagination';
import EmptyState from '../../../components/ui/list/EmptyState';
import { useListState } from '../../../hooks/useListState';
import { paginate, type FilterSchema } from '../../../lib/listState';
import { fetchAllRows } from '../../../lib/fetchAll';
import { useHeader } from '../../../contexts/HeaderContext';
import { supabase } from '../../../lib/supabase';
import { useToast } from '../../../components/ui/Toast';
import type { BankAccount, BankTransaction } from '../../../types/bank';
import BankTransactionModal from './BankTransactionModal';
import BankImportModal from './BankImportModal';
import BankMatchModal from './BankMatchModal';
import BankAccountModal from './BankAccountModal';
import { formatKc, formatKcRounded } from '../../../lib/money';
import {
  issuedCandidates, receivedCandidates, suggestMatch,
  type MatchCandidate, type MatchSuggestion,
} from '../../../lib/bankMatching';
import { createBankMatch, loadOpenInvoices, removeAllMatches } from '../../../lib/bankMatchActions';

const STATUS_CONFIG = {
  new: { label: 'Nový', color: 'text-slate-400', bg: 'bg-slate-500/15', icon: Clock },
  matched: { label: 'Spárován', color: 'text-emerald-400', bg: 'bg-emerald-500/15', icon: CheckCircle2 },
  ignored: { label: 'Ignorován', color: 'text-slate-500', bg: 'bg-slate-500/10', icon: EyeOff },
};

/** Filtry seznamu uložené v adrese stránky (např. /finance/banka?stav=new&typ=credit). */
const BANK_FILTERS = {
  q: { type: 'string' },
  ucet: { type: 'string' },
  stav: { type: 'string' },
  typ: { type: 'string' },
} satisfies FilterSchema;
const PAGE_SIZE = 50;

const TYPE_OPTIONS = [
  { key: 'credit', label: 'Příjmy', activeClass: 'bg-emerald-500/15 text-emerald-300 border-emerald-500/40' },
  { key: 'debit', label: 'Výdaje', activeClass: 'bg-red-500/15 text-red-300 border-red-500/40' },
];

function movementsUnit(count: number): string {
  if (count === 1) return 'pohyb';
  return count >= 2 && count <= 4 ? 'pohyby' : 'pohybů';
}

function fmtCZK(v: number) {
  return Math.abs(v).toLocaleString('cs-CZ', { maximumFractionDigits: 0 }) + ' Kč';
}

export default function BankPage() {
  const { setConfig } = useHeader();
  const { toast } = useToast();

  const [accounts, setAccounts] = useState<BankAccount[]>([]);
  const [transactions, setTransactions] = useState<BankTransaction[]>([]);
  // Faktury cekajici na uhradu: podklad pro navrhy sparovani u novych pohybu.
  const [candidates, setCandidates] = useState<MatchCandidate[]>([]);
  const [confirming, setConfirming] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const list = useListState(BANK_FILTERS, { remember: 'banka' });
  const { q: search, stav, typ, ucet } = list.values;
  const selectedAccountId = ucet || 'all';
  const statusFilter = stav || 'all';
  const typeFilter = typ || 'all';
  const [openMenu, setOpenMenu] = useState<string | null>(null);

  const [showTxModal, setShowTxModal] = useState(false);
  const [editingTx, setEditingTx] = useState<Partial<BankTransaction> | null>(null);
  const [showImport, setShowImport] = useState(false);
  const [matchingTx, setMatchingTx] = useState<BankTransaction | null>(null);
  const [showAccountModal, setShowAccountModal] = useState(false);
  const [editingAccount, setEditingAccount] = useState<Partial<BankAccount> | null>(null);
  const [showAccounts, setShowAccounts] = useState(false);

  useEffect(() => {
    setConfig({
      breadcrumbs: [{ label: 'Finance', href: '/finance' }, { label: 'Banka' }],
      primaryAction: {
        label: 'Přidat pohyb',
        icon: <Plus className="w-4 h-4" />,
        onClick: () => { setEditingTx(null); setShowTxModal(true); },
      },
      secondaryAction: {
        label: 'Import výpisu',
        icon: <Upload className="w-4 h-4" />,
        onClick: () => setShowImport(true),
      },
    });
  }, [setConfig]);

  const loadData = useCallback(async () => {
    setLoading(true);
    // Pohyby po částech: součty příjmů a výdajů i počty „ke zpracování“ se počítají
    // ze všech pohybů, rozhraní jich na jeden dotaz vrátí nejvýš 1000.
    const [accRes, openInvoices, txRes] = await Promise.all([
      supabase.from('bank_accounts').select('*').order('is_default', { ascending: false }).order('name'),
      loadOpenInvoices(),
      fetchAllRows<BankTransaction>((from, to) => supabase
        .from('bank_transactions')
        .select('*')
        .order('date', { ascending: false })
        .order('created_at', { ascending: false })
        .order('id')
        .range(from, to)),
    ]);
    setAccounts((accRes.data || []) as BankAccount[]);
    setTransactions(txRes.data);
    setCandidates([...issuedCandidates(openInvoices.issued), ...receivedCandidates(openInvoices.received)]);
    setLoading(false);
    if (txRes.error) toast('Pohyby se nepodařilo načíst celé', 'error');
    else if (txRes.truncated) toast(`Načteno prvních ${txRes.data.length.toLocaleString('cs-CZ')} pohybů; součty nezahrnují starší`, 'info');
  }, [toast]);

  useEffect(() => { loadData(); }, [loadData]);

  const deleteTx = async (id: string) => {
    const tx = transactions.find(x => x.id === id);
    const question = tx?.status === 'matched'
      ? 'Smazat tento pohyb?\n\nPohyb je spárovaný: úhrada se z faktury odebere a faktura se vrátí mezi neuhrazené.'
      : 'Smazat tento pohyb?';
    if (!(await confirmDialog(question))) return;
    const problem = await removeAllMatches(id);
    if (problem) { toast(problem, 'error'); return; }
    const { error } = await supabase.from('bank_transactions').delete().eq('id', id);
    if (error) { toast('Pohyb se nepodařilo smazat', 'error'); return; }
    toast('Pohyb smazán', 'success');
    loadData();
  };

  // Navrhy sparovani pro nove pohyby. Jedna faktura se nabidne jen jednomu
  // pohybu (prvnimu v poradi), aby dve platby neuhradily tutez fakturu.
  const suggestions = useMemo(() => {
    const result = new Map<string, MatchSuggestion>();
    const taken = new Set<string>();
    const fresh = transactions.filter(t => t.status === 'new').sort((a, b) => a.date.localeCompare(b.date));
    for (const tx of fresh) {
      const suggestion = suggestMatch(tx, candidates.filter(c => !taken.has(c.id)));
      if (!suggestion) continue;
      result.set(tx.id, suggestion);
      taken.add(suggestion.candidate.id);
    }
    return result;
  }, [transactions, candidates]);

  const exactIds = useMemo(
    () => transactions.filter(t => suggestions.get(t.id)?.confidence === 'exact').map(t => t.id),
    [transactions, suggestions],
  );

  const confirmSuggestion = async (tx: BankTransaction): Promise<boolean> => {
    const suggestion = suggestions.get(tx.id);
    if (!suggestion) return false;
    const problem = await createBankMatch({
      transaction: tx,
      matchType: suggestion.candidate.kind,
      invoiceId: suggestion.candidate.id,
      amount: suggestion.amount,
    });
    if (problem) { toast(`${suggestion.candidate.number}: ${problem}`, 'error'); return false; }
    return true;
  };

  const confirmOne = async (tx: BankTransaction) => {
    setConfirming(tx.id);
    const ok = await confirmSuggestion(tx);
    setConfirming(null);
    if (ok) toast(`Spárováno s fakturou ${suggestions.get(tx.id)?.candidate.number ?? ''}`.trim(), 'success');
    loadData();
  };

  const confirmAllExact = async () => {
    const todo = transactions.filter(t => exactIds.includes(t.id));
    if (todo.length === 0) return;
    const total = todo.reduce((sum, t) => sum + Number(t.amount), 0);
    const ok = await confirmDialog({
      message: `Spárovat ${todo.length} ${movementsUnit(todo.length)} s fakturami?`,
      detail: `U všech sedí variabilní symbol i částka (celkem ${formatKc(total)}). Faktury se označí jako uhrazené a zapíše se k nim platba.`,
      confirmLabel: 'Spárovat vše',
    });
    if (!ok) return;
    setConfirming('all');
    let done = 0;
    for (const tx of todo) {
      if (await confirmSuggestion(tx)) done += 1;
    }
    setConfirming(null);
    toast(done === todo.length ? `Spárováno: ${done} ${movementsUnit(done)}` : `Spárováno ${done} z ${todo.length} pohybů`, done === todo.length ? 'success' : 'info');
    loadData();
  };

  const markIgnored = async (id: string) => {
    await supabase.from('bank_transactions').update({ status: 'ignored' }).eq('id', id);
    setTransactions(t => t.map(x => x.id === id ? { ...x, status: 'ignored' } : x));
    setOpenMenu(null);
  };

  const markNew = async (id: string) => {
    await supabase.from('bank_transactions').update({ status: 'new' }).eq('id', id);
    setTransactions(t => t.map(x => x.id === id ? { ...x, status: 'new' } : x));
    setOpenMenu(null);
  };

  const filtered = transactions.filter(tx => {
    if (selectedAccountId !== 'all' && tx.account_id !== selectedAccountId) return false;
    if (statusFilter !== 'all' && tx.status !== statusFilter) return false;
    if (typeFilter !== 'all' && tx.type !== typeFilter) return false;
    if (search) {
      const q = search.toLowerCase();
      if (
        !tx.description.toLowerCase().includes(q) &&
        !tx.counterparty_name.toLowerCase().includes(q) &&
        !tx.vs.includes(q) &&
        !tx.reference.toLowerCase().includes(q)
      ) return false;
    }
    return true;
  });

  const totalCredit = filtered.filter(t => t.type === 'credit').reduce((s, t) => s + Number(t.amount), 0);
  const totalDebit = filtered.filter(t => t.type === 'debit').reduce((s, t) => s + Number(t.amount), 0);
  const countNew = transactions.filter(t => t.status === 'new').length;
  const countMatched = transactions.filter(t => t.status === 'matched').length;

  const paged = paginate(filtered, list.page, PAGE_SIZE);

  const selectedAccount = accounts.find(a => a.id === selectedAccountId);
  const computedBalance = selectedAccountId === 'all'
    ? accounts.reduce((s, a) => s + Number(a.current_balance), 0)
    : Number(selectedAccount?.current_balance ?? 0);

  return (
    <div className="p-6 space-y-6 max-w-7xl mx-auto">
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white/[0.04] border border-white/10 rounded-2xl p-5">
          <div className="flex items-center gap-2 text-slate-400 text-xs font-medium mb-2">
            <Building2 className="w-3.5 h-3.5" />
            Zůstatek na účtu
          </div>
          <div className={`text-2xl font-bold ${computedBalance >= 0 ? 'text-white' : 'text-red-400'}`}>
            {formatKcRounded(computedBalance)}
          </div>
          <div className="text-xs text-slate-500 mt-1">{selectedAccountId === 'all' ? `${accounts.length} ${accounts.length === 1 ? 'účet' : accounts.length >= 2 && accounts.length <= 4 ? 'účty' : 'účtů'}` : selectedAccount?.bank_name || ''}</div>
        </div>

        <div className="bg-white/[0.04] border border-white/10 rounded-2xl p-5">
          <div className="flex items-center gap-2 text-slate-400 text-xs font-medium mb-2">
            <TrendingUp className="w-3.5 h-3.5" />
            Příjmy (filtr)
          </div>
          <div className="text-2xl font-bold text-emerald-400">{totalCredit > 0 ? '+' : ''}{fmtCZK(totalCredit)}</div>
          <div className="text-xs text-slate-500 mt-1">{filtered.filter(t => t.type === 'credit').length} {movementsUnit(filtered.filter(t => t.type === 'credit').length)}</div>
        </div>

        <div className="bg-white/[0.04] border border-white/10 rounded-2xl p-5">
          <div className="flex items-center gap-2 text-slate-400 text-xs font-medium mb-2">
            <TrendingDown className="w-3.5 h-3.5" />
            Výdaje (filtr)
          </div>
          <div className="text-2xl font-bold text-red-400">{totalDebit > 0 ? '−' : ''}{fmtCZK(totalDebit)}</div>
          <div className="text-xs text-slate-500 mt-1">{filtered.filter(t => t.type === 'debit').length} {movementsUnit(filtered.filter(t => t.type === 'debit').length)}</div>
        </div>

        <div className="bg-white/[0.04] border border-white/10 rounded-2xl p-5">
          <div className="flex items-center gap-2 text-slate-400 text-xs font-medium mb-2">
            <Clock className="w-3.5 h-3.5" />
            Ke zpracování
          </div>
          <div className="text-2xl font-bold text-amber-400">{countNew}</div>
          <div className="text-xs text-slate-500 mt-1">{countMatched} spárováno</div>
        </div>
      </div>

      <div className="bg-white/[0.04] border border-white/10 rounded-2xl">
        <div className="flex items-center justify-between px-5 py-3 border-b border-white/10">
          <button
            onClick={() => setShowAccounts(s => !s)}
            className="flex items-center gap-2 text-sm font-medium text-white hover:text-blue-300 transition-colors">
            <Building2 className="w-4 h-4" />
            Bankovní účty ({accounts.length})
            <ChevronDown className={`w-3.5 h-3.5 transition-transform ${showAccounts ? 'rotate-180' : ''}`} />
          </button>
          <button
            onClick={() => { setEditingAccount(null); setShowAccountModal(true); }}
            className="flex items-center gap-1.5 text-xs text-blue-400 hover:text-blue-300 transition-colors">
            <Plus className="w-3.5 h-3.5" />
            Přidat účet
          </button>
        </div>
        {showAccounts && (
          <div className="p-4 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
            {accounts.length === 0 && (
              <div className="col-span-full text-center py-6 text-slate-500 text-sm">
                Žádné bankovní účty. Přidejte první účet.
              </div>
            )}
            {accounts.map(acc => (
              <div key={acc.id}
                className={`flex items-center justify-between p-3 rounded-xl border cursor-pointer transition-all ${selectedAccountId === acc.id ? 'border-blue-500/40 bg-blue-500/10' : 'border-white/10 bg-white/[0.03] hover:bg-white/[0.06]'}`}
                onClick={() => list.set({ ucet: selectedAccountId === acc.id ? '' : acc.id })}>
                <div>
                  <div className="flex items-center gap-2 text-sm font-medium text-white">
                    {acc.name}
                    {acc.is_default && <span className="text-[10px] bg-blue-500/20 text-blue-400 px-1.5 py-0.5 rounded">Výchozí</span>}
                  </div>
                  <div className="text-xs text-slate-500 mt-0.5">{acc.bank_name} · {acc.account_number}</div>
                </div>
                <div className="flex items-center gap-2">
                  <div className={`text-sm font-bold ${Number(acc.current_balance) >= 0 ? 'text-emerald-400' : 'text-red-400'}`}>
                    {formatKcRounded(acc.current_balance)}
                  </div>
                  <button
                    onClick={e => { e.stopPropagation(); setEditingAccount(acc); setShowAccountModal(true); }}
                    className="text-slate-500 hover:text-white transition-colors p-1">
                    <Settings2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      <ListToolbar
        search={{ value: search, onChange: (value) => list.set({ q: value }), placeholder: 'Hledat pohyb, protistranu, VS…' }}
        activeCount={list.activeCount}
        onReset={list.reset}
        moreCount={typ ? 1 : 0}
        more={(
          <FilterChips
            label="Typ"
            options={TYPE_OPTIONS}
            selected={typ ? [typ] : []}
            onToggle={(key) => list.set({ typ: typ === key ? '' : key })}
          />
        )}
        right={(
          <button type="button" onClick={loadData} title="Načíst znovu" aria-label="Načíst znovu" className="p-2.5 text-slate-400 hover:text-white transition-colors">
            <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
          </button>
        )}
      >
        <div className="flex flex-wrap gap-1.5" role="group" aria-label="Stav pohybu">
          {(['all', 'new', 'matched', 'ignored'] as const).map(s => (
            <button key={s} type="button" aria-pressed={statusFilter === s} onClick={() => list.set({ stav: s === 'all' ? '' : s })}
              className={`px-3 py-2.5 text-sm font-medium rounded-xl border transition-all ${statusFilter === s ? 'bg-blue-600 text-white border-blue-600' : 'bg-white/[0.07] text-slate-400 border-white/10 hover:bg-white/[0.12]'}`}>
              {s === 'all' ? 'Vše' : STATUS_CONFIG[s].label}
            </button>
          ))}
        </div>
        <select value={ucet} onChange={e => list.set({ ucet: e.target.value })} aria-label="Bankovní účet"
          className="bg-white/[0.06] border border-white/10 rounded-xl px-3 py-2.5 text-white text-sm focus:outline-none focus:border-blue-500/50">
          <option value="">Všechny účty</option>
          {accounts.map(a => <option key={a.id} value={a.id}>{a.name}</option>)}
        </select>
      </ListToolbar>

      {!loading && exactIds.length > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-3 bg-blue-500/10 border border-blue-500/25 rounded-2xl px-5 py-3.5">
          <div className="flex items-start gap-2.5 min-w-0">
            <Sparkles className="w-4 h-4 text-blue-300 shrink-0 mt-0.5" />
            <div className="text-sm">
              <p className="text-blue-100 font-medium">
                {exactIds.length === 1 ? 'U 1 pohybu' : `U ${exactIds.length} pohybů`} sedí variabilní symbol i částka s neuhrazenou fakturou
              </p>
              <p className="text-xs text-slate-400 mt-0.5">Návrh vidíte u každého pohybu. Potvrdit ho můžete jednotlivě, nebo všechny najednou.</p>
            </div>
          </div>
          <button
            onClick={confirmAllExact}
            disabled={confirming !== null}
            className="shrink-0 px-4 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-sm font-semibold transition-colors disabled:opacity-50">
            {confirming === 'all' ? 'Páruji…' : `Spárovat vše (${exactIds.length})`}
          </button>
        </div>
      )}

      <div className="bg-white/[0.04] border border-white/10 rounded-2xl">
        {loading ? (
          <div className="flex items-center justify-center py-16">
            <div className="w-8 h-8 border-2 border-blue-500/30 border-t-blue-500 rounded-full animate-spin" />
          </div>
        ) : filtered.length === 0 ? (
          <EmptyState
            bare
            filtered={list.activeCount > 0}
            icon={Building2}
            emptyTitle="Zatím tu nejsou žádné pohyby"
            emptyHint="Pohyb přidáte ručně tlačítkem vpravo nahoře, nebo importujte výpis z banky."
            filteredTitle="Hledání ani filtrům neodpovídá žádný pohyb"
            onReset={list.reset}
            action={{ label: 'Importovat výpis', onClick: () => setShowImport(true) }}
          />
        ) : (
          <div className="divide-y divide-white/[0.05]">
            {paged.items.map(tx => {
              const statusCfg = STATUS_CONFIG[tx.status];
              const StatusIcon = statusCfg.icon;
              const acc = accounts.find(a => a.id === tx.account_id);
              const suggestion = suggestions.get(tx.id);
              return (
                <div key={tx.id} className="flex items-center gap-4 px-5 py-3.5 hover:bg-white/[0.02] group transition-colors">
                  <div className={`w-8 h-8 rounded-full flex items-center justify-center shrink-0 ${tx.type === 'credit' ? 'bg-emerald-500/15' : 'bg-red-500/15'}`}>
                    {tx.type === 'credit'
                      ? <ArrowUpRight className="w-4 h-4 text-emerald-400" />
                      : <ArrowDownRight className="w-4 h-4 text-red-400" />}
                  </div>

                  <div className="flex-1 min-w-0">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="text-sm font-medium text-white truncate">
                        {tx.description || tx.counterparty_name || '—'}
                      </span>
                      {tx.vs && <span className="text-[10px] text-slate-500 bg-white/[0.06] px-1.5 py-0.5 rounded">VS: {tx.vs}</span>}
                    </div>
                    <div className="flex items-center gap-3 mt-0.5 text-xs text-slate-500">
                      <span>{tx.date}</span>
                      {tx.counterparty_name && tx.counterparty_name !== tx.description && (
                        <span className="truncate max-w-[180px]">{tx.counterparty_name}</span>
                      )}
                      {acc && <span className="text-slate-600">{acc.name}</span>}
                    </div>
                    {suggestion && (
                      <div className="flex items-center gap-1.5 mt-1 text-xs text-blue-300">
                        <Sparkles className="w-3 h-3 shrink-0" />
                        <span className="truncate">
                          Návrh: {suggestion.candidate.number}{suggestion.candidate.party ? ` · ${suggestion.candidate.party}` : ''}
                          <span className="text-slate-500">
                            {' · '}
                            {suggestion.confidence === 'exact' ? 'sedí symbol i částka'
                              : suggestion.confidence === 'symbol' ? `sedí symbol, zbývá uhradit ${formatKc(suggestion.candidate.remaining)}`
                              : 'sedí částka, symbol ne'}
                          </span>
                        </span>
                      </div>
                    )}
                  </div>

                  <div className={`text-sm font-bold shrink-0 ${tx.type === 'credit' ? 'text-emerald-400' : 'text-red-400'}`}>
                    {tx.type === 'credit' ? '+' : '-'}{fmtCZK(tx.amount)}
                  </div>

                  <div className="shrink-0">
                    <span className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-medium ${statusCfg.bg} ${statusCfg.color}`}>
                      <StatusIcon className="w-3 h-3" />
                      {statusCfg.label}
                    </span>
                  </div>

                  {tx.status === 'new' && (
                    suggestion?.confidence === 'exact' ? (
                      <button
                        onClick={() => confirmOne(tx)}
                        disabled={confirming !== null}
                        className="shrink-0 px-3 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold transition-colors disabled:opacity-50">
                        {confirming === tx.id ? 'Páruji…' : 'Potvrdit'}
                      </button>
                    ) : (
                      <button
                        onClick={() => setMatchingTx(tx)}
                        className="shrink-0 flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white/[0.07] border border-white/10 hover:bg-white/[0.12] text-slate-200 text-xs font-medium transition-colors">
                        <Link2 className="w-3.5 h-3.5" />
                        Spárovat
                      </button>
                    )
                  )}

                  <div className="relative shrink-0">
                    <button
                      onClick={() => setOpenMenu(m => m === tx.id ? null : tx.id)}
                      aria-label="Další akce s pohybem"
                      aria-expanded={openMenu === tx.id}
                      className="p-1.5 rounded-lg text-slate-500 hover:text-white hover:bg-white/[0.06] transition-colors">
                      <MoreHorizontal className="w-4 h-4" />
                    </button>
                    {openMenu === tx.id && (
                      <div className="absolute right-0 top-full mt-1 bg-[#2C2C2E] border border-white/15 rounded-xl shadow-xl z-20 w-44 py-1"
                        onClick={e => e.stopPropagation()}>
                        <button onClick={() => { setMatchingTx(tx); setOpenMenu(null); }}
                          className="w-full flex items-center gap-2 px-3 py-2 text-xs text-slate-300 hover:bg-white/[0.06] hover:text-white transition-colors">
                          <Link2 className="w-3.5 h-3.5" />
                          {tx.status === 'matched' ? 'Zobrazit spárování' : 'Spárovat s fakturou'}
                        </button>
                        <button onClick={() => { setEditingTx(tx); setShowTxModal(true); setOpenMenu(null); }}
                          className="w-full flex items-center gap-2 px-3 py-2 text-xs text-slate-300 hover:bg-white/[0.06] hover:text-white transition-colors">
                          <Eye className="w-3.5 h-3.5" />
                          Upravit
                        </button>
                        {tx.status !== 'ignored'
                          ? <button onClick={() => markIgnored(tx.id)}
                            className="w-full flex items-center gap-2 px-3 py-2 text-xs text-slate-300 hover:bg-white/[0.06] hover:text-white transition-colors">
                            <EyeOff className="w-3.5 h-3.5" />
                            Ignorovat
                          </button>
                          : <button onClick={() => markNew(tx.id)}
                            className="w-full flex items-center gap-2 px-3 py-2 text-xs text-slate-300 hover:bg-white/[0.06] hover:text-white transition-colors">
                            <Clock className="w-3.5 h-3.5" />
                            Označit jako nový
                          </button>
                        }
                        <hr className="border-white/10 my-1" />
                        <button onClick={() => { deleteTx(tx.id); setOpenMenu(null); }}
                          className="w-full flex items-center gap-2 px-3 py-2 text-xs text-red-400 hover:bg-red-500/10 transition-colors">
                          <Trash2 className="w-3.5 h-3.5" />
                          Smazat
                        </button>
                      </div>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}

        {!loading && filtered.length > 0 && (
          <div className="flex items-center justify-end px-5 py-3 border-t border-white/[0.06] text-xs text-slate-500">
            <span className={`font-medium ${(totalCredit - totalDebit) >= 0 ? 'text-emerald-400' : 'text-red-400'}`}>
              Saldo: {Math.round(totalCredit - totalDebit) > 0 ? '+' : ''}{formatKcRounded(totalCredit - totalDebit)}
            </span>
          </div>
        )}
      </div>

      {!loading && <Pagination info={paged} onPage={list.setPage} unit={movementsUnit(paged.total)} />}

      {showTxModal && (
        <BankTransactionModal
          transaction={editingTx}
          accounts={accounts}
          onClose={() => setShowTxModal(false)}
          onSaved={loadData}
        />
      )}
      {showImport && (
        <BankImportModal
          accounts={accounts}
          onClose={() => setShowImport(false)}
          onImported={loadData}
        />
      )}
      {matchingTx && (
        <BankMatchModal
          transaction={matchingTx}
          onClose={() => setMatchingTx(null)}
          onSaved={loadData}
        />
      )}
      {showAccountModal && (
        <BankAccountModal
          account={editingAccount}
          onClose={() => setShowAccountModal(false)}
          onSaved={loadData}
        />
      )}

      {openMenu && (
        <div className="fixed inset-0 z-10" onClick={() => setOpenMenu(null)} />
      )}
    </div>
  );
}
