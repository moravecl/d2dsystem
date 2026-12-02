import EmptyState from '../../components/ui/list/EmptyState';
import ListToolbar from '../../components/ui/list/ListToolbar';
import Pagination from '../../components/ui/list/Pagination';
import { useEffect, useState, useCallback } from 'react';
import { Plus, Wallet, TrendingUp, TrendingDown, Download, CreditCard as Edit2, Trash2, ArrowUpCircle, ArrowDownCircle, FileText, Receipt, Banknote, AlertTriangle } from 'lucide-react';
import SortControl, { sortItems } from '../../components/ui/SortControl';
import { useListState } from '../../hooks/useListState';
import { formatSort, paginate, parseSort, type FilterSchema } from '../../lib/listState';
import { fetchAllRows } from '../../lib/fetchAll';
import { useHeader } from '../../contexts/HeaderContext';
import { useAuth } from '../../contexts/AuthContext';
import { supabase } from '../../lib/supabase';
import { downloadCsv } from '../../lib/csvExport';
import { formatCZK, formatDate } from '../../lib/invoiceUtils';
import { useToast } from '../../components/ui/Toast';
import Modal from '../../components/ui/Modal';
import CashTransactionModal, { type CashTransaction } from '../../components/financial/CashTransactionModal';

const SOURCE_LABELS: Record<string, { label: string; icon: typeof Banknote }> = {
  manual: { label: 'Ruční', icon: Banknote },
  invoice_payment: { label: 'Faktura (vydaná)', icon: FileText },
  received_invoice_payment: { label: 'Faktura (přijatá)', icon: Receipt },
};

/** Filtry seznamu uložené v adrese stránky (např. /finance/pokladna?typ=expense). */
const CASH_FILTERS = {
  q: { type: 'string' },
  typ: { type: 'string' },
  razeni: { type: 'string' },
} satisfies FilterSchema;
const NOT_FILTERS: (keyof typeof CASH_FILTERS)[] = ['razeni'];
const PAGE_SIZE = 50;

function movementsUnit(count: number): string {
  if (count === 1) return 'pohyb';
  return count >= 2 && count <= 4 ? 'pohyby' : 'pohybů';
}

export default function CashRegisterPage() {
  const { setConfig } = useHeader();
  const { toast } = useToast();
  const { profile } = useAuth();
  const isAdmin = profile?.role === 'admin';
  const [transactions, setTransactions] = useState<CashTransaction[]>([]);
  const [loading, setLoading] = useState(true);
  const list = useListState(CASH_FILTERS, { remember: 'pokladna', notFilters: NOT_FILTERS });
  const { q: search, typ: typeFilter } = list.values;
  const { key: sortKey, dir: sortDir } = parseSort(list.values.razeni, 'transaction_date', 'desc');

  const [showModal, setShowModal] = useState(false);
  const [editingTx, setEditingTx] = useState<CashTransaction | null>(null);
  const [defaultType, setDefaultType] = useState<'income' | 'expense'>('income');
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  useEffect(() => {
    setConfig({
      breadcrumbs: [
        { label: 'Finance', href: '/finance' },
        { label: 'Pokladna' },
      ],
      primaryAction: {
        label: 'Nový příjem',
        icon: <Plus className="w-4 h-4" />,
        onClick: () => { setEditingTx(null); setDefaultType('income'); setShowModal(true); },
      },
      secondaryAction: {
        label: 'Nový výdej',
        icon: <Plus className="w-4 h-4" />,
        onClick: () => { setEditingTx(null); setDefaultType('expense'); setShowModal(true); },
      },
    });
  }, [setConfig]);

  const loadData = useCallback(async () => {
    // Po částech: stav pokladny a průběžné zůstatky se počítají ze všech pohybů,
    // rozhraní jich na jeden dotaz vrátí nejvýš 1000.
    const { data, error } = await fetchAllRows<CashTransaction>((from, to) => supabase
      .from('cash_transactions')
      .select('*')
      .order('transaction_date', { ascending: false })
      .order('id')
      .range(from, to));
    if (error) {
      toast('Chyba při načítání', 'error');
    }
    setTransactions(data);
    setLoading(false);
  }, [toast]);

  useEffect(() => { loadData(); }, [loadData]);

  const deleteTx = async (id: string, source: string) => {
    if (source !== 'manual' && !isAdmin) {
      toast('Automatické záznamy může mazat pouze administrátor', 'error');
      return;
    }
    const { error } = await supabase.from('cash_transactions').delete().eq('id', id);
    if (error) { toast('Chyba při mazání', 'error'); return; }
    toast('Záznam smazán');
    setConfirmDeleteId(null);
    loadData();
  };

  const sortOptions = [
    { key: 'transaction_date', label: 'Datum' },
    { key: 'amount', label: 'Částka' },
    { key: 'description', label: 'Popis' },
    { key: 'performed_by_name', label: 'Provedl' },
    { key: 'created_at', label: 'Datum přidání' },
  ];

  const filtered = sortItems(
    transactions.filter(tx => {
      if (typeFilter && tx.transaction_type !== typeFilter) return false;
      if (search) {
        const s = search.toLowerCase();
        return tx.description.toLowerCase().includes(s) ||
          tx.note.toLowerCase().includes(s) ||
          tx.performed_by_name.toLowerCase().includes(s);
      }
      return true;
    }),
    sortKey,
    sortDir
  );

  const totalIncome = transactions
    .filter(t => t.transaction_type === 'income')
    .reduce((s, t) => s + Number(t.amount), 0);
  const totalExpense = transactions
    .filter(t => t.transaction_type === 'expense')
    .reduce((s, t) => s + Number(t.amount), 0);
  const balance = totalIncome - totalExpense;

  // Řazení podle data drží i pořadí zápisů v rámci dne (kvůli sloupci Zůstatek).
  // Ostatní řazení se přebírá z ovladače – dřív se zvolené řazení tiše přepsalo datem.
  const sortedForBalance = sortKey === 'transaction_date'
    ? [...filtered].sort((a, b) => {
        const dir = sortDir === 'asc' ? -1 : 1;
        const dCmp = b.transaction_date.localeCompare(a.transaction_date);
        if (dCmp !== 0) return dCmp * dir;
        return (new Date(b.created_at).getTime() - new Date(a.created_at).getTime()) * dir;
      })
    : filtered;

  const balanceMap = new Map<string, number>();
  const allSorted = [...transactions].sort((a, b) => {
    const dCmp = b.transaction_date.localeCompare(a.transaction_date);
    if (dCmp !== 0) return dCmp;
    return new Date(b.created_at).getTime() - new Date(a.created_at).getTime();
  });
  let running = totalIncome - totalExpense;
  for (const tx of allSorted) {
    balanceMap.set(tx.id, running);
    if (tx.transaction_type === 'income') {
      running -= Number(tx.amount);
    } else {
      running += Number(tx.amount);
    }
  }

  const paged = paginate(sortedForBalance, list.page, PAGE_SIZE);

  const handleExport = () => {
    downloadCsv(filtered.map(tx => ({
      Datum: tx.transaction_date,
      Typ: tx.transaction_type === 'income' ? 'Příjem' : 'Výdej',
      Popis: tx.description,
      Částka: tx.amount,
      Zdroj: SOURCE_LABELS[tx.source]?.label || tx.source,
      Provedl: tx.performed_by_name,
      Poznámka: tx.note,
    })), `pokladna_${new Date().toISOString().slice(0, 10)}`);
  };

  if (loading) {
    return (
      <div className="space-y-4">
        {[1, 2].map(i => <div key={i} className="h-32 bg-navy-800/60 rounded-xl border border-white/[0.08] animate-pulse" />)}
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <div className={`rounded-xl border p-5 ${balance >= 0 ? 'bg-white/[0.06] border-white/10' : 'bg-red-500/10 border-red-200'}`}>
          <div className="flex items-center gap-3">
            <div className={`w-12 h-12 rounded-xl flex items-center justify-center ${balance >= 0 ? 'bg-blue-500/10' : 'bg-red-500/20'}`}>
              <Wallet className={`w-6 h-6 ${balance >= 0 ? 'text-blue-400' : 'text-red-400'}`} />
            </div>
            <div>
              <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-500">Stav pokladny</div>
              <div className={`text-2xl font-extrabold ${balance >= 0 ? 'text-white' : 'text-red-400'}`}>
                {formatCZK(balance)} Kč
              </div>
            </div>
          </div>
        </div>
        <div className="rounded-xl border border-emerald-200 bg-emerald-500/10 p-5">
          <div className="flex items-center gap-3">
            <div className="w-12 h-12 rounded-xl bg-emerald-500/20 flex items-center justify-center">
              <TrendingUp className="w-6 h-6 text-emerald-400" />
            </div>
            <div>
              <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-500">Celkem příjmy</div>
              <div className="text-2xl font-extrabold text-emerald-400">{formatCZK(totalIncome)} Kč</div>
            </div>
          </div>
        </div>
        <div className="rounded-xl border border-red-200 bg-red-500/10 p-5">
          <div className="flex items-center gap-3">
            <div className="w-12 h-12 rounded-xl bg-red-500/20 flex items-center justify-center">
              <TrendingDown className="w-6 h-6 text-red-400" />
            </div>
            <div>
              <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-500">Celkem výdeje</div>
              <div className="text-2xl font-extrabold text-red-400">{formatCZK(totalExpense)} Kč</div>
            </div>
          </div>
        </div>
      </div>

      <ListToolbar
        search={{ value: search, onChange: (value) => list.set({ q: value }), placeholder: 'Hledat popis, poznámku nebo osobu…' }}
        activeCount={list.activeCount}
        onReset={list.reset}
        right={(
          <>
            <SortControl
              options={sortOptions}
              sortKey={sortKey}
              sortDir={sortDir}
              onChange={(k, d) => list.set({ razeni: k === 'transaction_date' && d === 'desc' ? '' : formatSort(k, d) })}
            />
            <button type="button" onClick={handleExport} className="flex items-center gap-1.5 px-3 py-2.5 text-sm font-medium text-slate-300 bg-white/[0.07] border border-white/10 hover:bg-white/[0.12] rounded-xl transition">
              <Download className="w-3.5 h-3.5" /> CSV
            </button>
          </>
        )}
      >
        <div className="flex flex-wrap gap-1.5" role="group" aria-label="Typ pohybu">
          {[
            { key: '', label: 'Vše' },
            { key: 'income', label: 'Příjmy' },
            { key: 'expense', label: 'Výdeje' },
          ].map(t => (
            <button
              key={t.key}
              type="button"
              aria-pressed={typeFilter === t.key}
              onClick={() => list.set({ typ: t.key })}
              className={`px-3 py-2.5 text-sm font-medium rounded-xl border transition-all ${
                typeFilter === t.key
                  ? 'bg-blue-600 text-white border-blue-600'
                  : 'bg-white/[0.07] text-slate-400 border-white/10 hover:bg-white/[0.12]'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>
      </ListToolbar>

      <div className="bg-navy-800/60 rounded-xl border border-white/[0.08]">
        <div className="p-5">
          {filtered.length === 0 ? (
            <EmptyState
              bare
              filtered={list.activeCount > 0}
              icon={Wallet}
              emptyTitle="Pokladna je prázdná"
              emptyHint="Příjem nebo výdej přidáte tlačítky vpravo nahoře."
              filteredTitle="Hledání ani filtru neodpovídá žádný pohyb"
              onReset={list.reset}
              action={{ label: 'Přidat první příjem', onClick: () => { setEditingTx(null); setDefaultType('income'); setShowModal(true); } }}
            />
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="text-left text-xs font-semibold text-slate-500 uppercase tracking-wider border-b border-white/10">
                    <th className="pb-3 pr-4">Datum</th>
                    <th className="pb-3 pr-4">Typ</th>
                    <th className="pb-3 pr-4">Popis</th>
                    <th className="pb-3 pr-4">Zdroj</th>
                    <th className="pb-3 pr-4">Provedl</th>
                    <th className="pb-3 pr-4 text-right">Částka</th>
                    <th className="pb-3 pr-4 text-right">Zůstatek</th>
                    <th className="pb-3 w-20"></th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-white/[0.06]">
                  {paged.items.map(tx => {
                    const isIncome = tx.transaction_type === 'income';
                    const src = SOURCE_LABELS[tx.source] || SOURCE_LABELS.manual;
                    const txBalance = balanceMap.get(tx.id) ?? 0;
                    return (
                      <tr key={tx.id} className="hover:bg-white/[0.04] transition group">
                        <td className="py-3 pr-4 text-slate-400 whitespace-nowrap">
                          {formatDate(tx.transaction_date)}
                        </td>
                        <td className="py-3 pr-4">
                          <span className={`inline-flex items-center gap-1 text-xs font-bold px-2 py-0.5 rounded ${
                            isIncome ? 'bg-emerald-500/10 text-emerald-400' : 'bg-red-500/10 text-red-400'
                          }`}>
                            {isIncome
                              ? <ArrowUpCircle className="w-3 h-3" />
                              : <ArrowDownCircle className="w-3 h-3" />
                            }
                            {isIncome ? 'Příjem' : 'Výdej'}
                          </span>
                        </td>
                        <td className="py-3 pr-4">
                          <div className="font-semibold text-white">{tx.description}</div>
                          {tx.note && (
                            <div className="text-xs text-slate-400 mt-0.5 line-clamp-1">{tx.note}</div>
                          )}
                        </td>
                        <td className="py-3 pr-4">
                          <span className="inline-flex items-center gap-1 text-xs text-slate-500">
                            <src.icon className="w-3 h-3" />
                            {src.label}
                          </span>
                        </td>
                        <td className="py-3 pr-4 text-slate-400 text-xs">
                          {tx.performed_by_name || '-'}
                        </td>
                        <td className={`py-3 pr-4 text-right font-bold tabular-nums whitespace-nowrap ${
                          isIncome ? 'text-emerald-400' : 'text-red-400'
                        }`}>
                          {isIncome ? '+' : '-'}{formatCZK(Number(tx.amount))} Kč
                        </td>
                        <td className="py-3 pr-4 text-right font-bold tabular-nums whitespace-nowrap text-slate-300">
                          {formatCZK(txBalance)} Kč
                        </td>
                        <td className="py-3">
                          {(tx.source === 'manual' || isAdmin) ? (
                            <div className="flex gap-1 opacity-0 group-hover:opacity-100 transition">
                              {tx.source === 'manual' && (
                                <button
                                  onClick={() => { setEditingTx(tx); setShowModal(true); }}
                                  className="p-1.5 rounded-lg hover:bg-white/[0.08] text-slate-400"
                                >
                                  <Edit2 className="w-3.5 h-3.5" />
                                </button>
                              )}
                              <button
                                onClick={() => setConfirmDeleteId(tx.id)}
                                className="p-1.5 rounded-lg hover:bg-red-500/20 text-slate-400 hover:text-red-500"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          ) : (
                            <span className="text-[10px] text-slate-300 italic">auto</span>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </div>

      <Pagination info={paged} onPage={list.setPage} unit={movementsUnit(paged.total)} />

      <CashTransactionModal
        open={showModal}
        onClose={() => { setShowModal(false); setEditingTx(null); }}
        transaction={editingTx}
        defaultType={defaultType}
        onSaved={loadData}
      />

      <Modal
        open={!!confirmDeleteId}
        onClose={() => setConfirmDeleteId(null)}
        title="Smazat záznam"
        size="sm"
        footer={
          <>
            <button onClick={() => setConfirmDeleteId(null)} className="px-4 py-2 text-sm font-medium text-slate-300 hover:bg-white/[0.06] rounded-lg transition">Zrušit</button>
            <button
              onClick={() => {
                const tx = transactions.find(t => t.id === confirmDeleteId);
                if (tx) deleteTx(tx.id, tx.source);
              }}
              className="flex items-center gap-2 px-5 py-2 text-sm font-medium text-white bg-red-600 hover:bg-red-700 rounded-lg transition"
            >
              <Trash2 className="w-4 h-4" /> Smazat trvale
            </button>
          </>
        }
      >
        <div className="bg-red-500/10 border border-red-500/30 rounded-xl p-4 text-sm space-y-2">
          <div className="flex items-center gap-2 text-red-400 font-semibold">
            <AlertTriangle className="w-4 h-4" />
            Tato akce je nevratná
          </div>
          {confirmDeleteId && transactions.find(t => t.id === confirmDeleteId)?.source !== 'manual' && (
            <p className="text-xs text-amber-400">Upozornění: Mazáte automatický záznam vytvořený systémem. Platba na faktuře zůstane nezměněna.</p>
          )}
          <p className="text-xs text-slate-400">Záznam bude trvale odstraněn z pokladny.</p>
        </div>
      </Modal>
    </div>
  );
}
