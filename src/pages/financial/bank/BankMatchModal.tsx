import { useState, useEffect, useMemo } from 'react';
import { X, Link2, Search, Sparkles } from 'lucide-react';
import { supabase } from '../../../lib/supabase';
import { useToast } from '../../../components/ui/Toast';
import { confirmDialog } from '../../../lib/dialogs';
import { formatKc } from '../../../lib/money';
import type { BankTransaction, BankTransactionMatch } from '../../../types/bank';
import {
  issuedCandidates,
  receivedCandidates,
  round2,
  sortCandidates,
  suggestMatch,
  validateMatchAmount,
  type MatchCandidate,
  type MatchConfidence,
} from '../../../lib/bankMatching';
import { createBankMatch, loadOpenInvoices, removeBankMatch } from '../../../lib/bankMatchActions';

interface Props {
  transaction: BankTransaction;
  onClose: () => void;
  onSaved: () => void;
}

const MATCH_LABELS: Record<BankTransactionMatch['match_type'], string> = {
  issued_invoice: 'Vydaná faktura',
  received_invoice: 'Přijatá faktura',
  manual_cost: 'Ruční náklad',
  manual_income: 'Ruční příjem',
};

const CONFIDENCE_TEXT: Record<MatchConfidence, string> = {
  exact: 'Sedí variabilní symbol i částka',
  symbol: 'Sedí variabilní symbol, částka se liší',
  amount: 'Částce odpovídá jediná faktura',
};

function fmtDate(value: string | null): string {
  if (!value) return '—';
  const [y, m, d] = value.slice(0, 10).split('-');
  return `${Number(d)}. ${Number(m)}. ${y}`;
}

export default function BankMatchModal({ transaction, onClose, onSaved }: Props) {
  const { toast } = useToast();
  const [matchType, setMatchType] = useState<BankTransactionMatch['match_type']>(
    transaction.type === 'credit' ? 'issued_invoice' : 'received_invoice'
  );
  const [candidates, setCandidates] = useState<MatchCandidate[]>([]);
  const [selectedId, setSelectedId] = useState('');
  const [matchedAmount, setMatchedAmount] = useState('');
  const [note, setNote] = useState('');
  const [search, setSearch] = useState('');
  const [saving, setSaving] = useState(false);
  const [loading, setLoading] = useState(true);
  const [changed, setChanged] = useState(false);
  const [existingMatches, setExistingMatches] = useState<BankTransactionMatch[]>([]);

  const alreadyMatched = useMemo(
    () => round2(existingMatches.reduce((sum, m) => sum + Number(m.matched_amount || 0), 0)),
    [existingMatches],
  );
  const txOpen = Math.max(0, round2(Number(transaction.amount) - alreadyMatched));

  const suggestion = useMemo(
    () => suggestMatch(transaction, candidates, alreadyMatched),
    [transaction, candidates, alreadyMatched],
  );

  useEffect(() => {
    let cancelled = false;
    const load = async () => {
      const [open, matches] = await Promise.all([
        loadOpenInvoices(),
        supabase.from('bank_transaction_matches').select('*').eq('transaction_id', transaction.id),
      ]);
      if (cancelled) return;
      const all = [...issuedCandidates(open.issued), ...receivedCandidates(open.received)];
      const existing = (matches.data || []) as BankTransactionMatch[];
      setCandidates(all);
      setExistingMatches(existing);
      setLoading(false);
      if (open.error) toast('Faktury se nepodařilo načíst celé', 'error');

      // Navrh podle variabilniho symbolu a castky se rovnou predvybere.
      const matched = round2(existing.reduce((sum, m) => sum + Number(m.matched_amount || 0), 0));
      const first = suggestMatch(transaction, all, matched);
      const openAmount = Math.max(0, round2(Number(transaction.amount) - matched));
      if (first) {
        setMatchType(first.candidate.kind);
        setSelectedId(first.candidate.id);
        setMatchedAmount(String(first.amount));
      } else {
        setMatchedAmount(openAmount > 0 ? String(openAmount) : '');
      }
    };
    load();
    return () => { cancelled = true; };
  }, [transaction, toast]);

  const isInvoiceMatch = matchType === 'issued_invoice' || matchType === 'received_invoice';
  const selected = candidates.find((c) => c.id === selectedId && c.kind === matchType) ?? null;

  const visibleCandidates = useMemo(() => {
    const pool = candidates.filter((c) => c.kind === matchType);
    const q = search.trim().toLowerCase();
    const filtered = q
      ? pool.filter((c) => c.number.toLowerCase().includes(q) || c.party.toLowerCase().includes(q) || c.symbols.some((s) => s.includes(q)))
      : pool;
    return sortCandidates(filtered, transaction, suggestion);
  }, [candidates, matchType, search, transaction, suggestion]);

  const pickCandidate = (candidate: MatchCandidate) => {
    setSelectedId(candidate.id);
    setMatchedAmount(String(Math.min(txOpen, candidate.remaining)));
  };

  const close = () => {
    if (changed) onSaved();
    onClose();
  };

  const handleSave = async () => {
    const amount = round2(parseFloat(matchedAmount.replace(',', '.')));
    if (isInvoiceMatch && !selected) {
      toast('Vyberte fakturu', 'error');
      return;
    }
    const problem = validateMatchAmount(amount, txOpen, isInvoiceMatch && selected ? selected.remaining : null);
    if (problem) {
      toast(problem, 'error');
      return;
    }
    setSaving(true);
    const error = await createBankMatch({
      transaction,
      matchType,
      invoiceId: isInvoiceMatch && selected ? selected.id : null,
      amount,
      note,
    });
    setSaving(false);
    if (error) {
      toast(error, 'error');
      return;
    }
    const partial = isInvoiceMatch && selected && amount < selected.remaining - 0.005;
    toast(partial ? 'Spárováno jako částečná úhrada' : 'Spárováno', 'success');
    onSaved();
    onClose();
  };

  const deleteMatch = async (match: BankTransactionMatch) => {
    const withInvoice = match.match_type === 'issued_invoice' || match.match_type === 'received_invoice';
    const question = withInvoice
      ? `Zrušit spárování ${formatKc(match.matched_amount)}?\n\nÚhrada se z faktury odebere a faktura se vrátí mezi neuhrazené.`
      : `Zrušit spárování ${formatKc(match.matched_amount)}?`;
    if (!(await confirmDialog({ message: question, confirmLabel: 'Zrušit spárování', cancelLabel: 'Ponechat' }))) return;
    const error = await removeBankMatch(match);
    if (error) {
      toast(error, 'error');
      return;
    }
    setExistingMatches((list) => list.filter((x) => x.id !== match.id));
    setChanged(true);
    const open = await loadOpenInvoices();
    setCandidates([...issuedCandidates(open.issued), ...receivedCandidates(open.received)]);
    toast('Spárování zrušeno', 'success');
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-sm">
      <div className="bg-[#1C1C1E] border border-white/10 rounded-2xl w-full max-w-xl shadow-2xl flex flex-col max-h-[88vh]" role="dialog" aria-modal="true" aria-label="Párování pohybu">
        <div className="flex items-center justify-between px-6 py-4 border-b border-white/10 shrink-0">
          <h2 className="text-lg font-semibold text-white">Párování pohybu</h2>
          <button onClick={close} aria-label="Zavřít" className="text-slate-400 hover:text-white transition-colors"><X className="w-5 h-5" /></button>
        </div>

        <div className="p-4 bg-white/[0.03] border-b border-white/10 shrink-0">
          <div className="flex items-center justify-between gap-3 text-sm">
            <span className="text-slate-400 min-w-0 truncate">{fmtDate(transaction.date)} · {transaction.description || transaction.counterparty_name || '—'}</span>
            <span className={`font-bold shrink-0 ${transaction.type === 'credit' ? 'text-emerald-400' : 'text-red-400'}`}>
              {transaction.type === 'credit' ? '+' : '−'}{formatKc(transaction.amount)}
            </span>
          </div>
          <div className="flex items-center justify-between gap-3 text-xs text-slate-500 mt-0.5">
            <span>{transaction.vs ? `VS: ${transaction.vs}` : 'Bez variabilního symbolu'}</span>
            {alreadyMatched > 0 && <span>Zbývá spárovat {formatKc(txOpen)}</span>}
          </div>
        </div>

        <div className="flex-1 overflow-y-auto p-5 space-y-4">
          {existingMatches.length > 0 && (
            <div className="space-y-2">
              <p className="text-xs font-medium text-slate-400">Už spárováno:</p>
              {existingMatches.map(m => (
                <div key={m.id} className="flex items-center justify-between bg-emerald-500/10 border border-emerald-500/20 rounded-lg px-3 py-2 text-xs">
                  <div>
                    <span className="text-emerald-300 font-medium">{MATCH_LABELS[m.match_type]}</span>
                    <span className="text-slate-400 ml-2">{formatKc(m.matched_amount)}</span>
                    {m.note && <span className="text-slate-500 ml-2">· {m.note}</span>}
                  </div>
                  <button onClick={() => deleteMatch(m)} className="px-2 py-1 rounded-md text-slate-400 hover:text-red-400 hover:bg-white/[0.06] transition-colors">
                    Zrušit
                  </button>
                </div>
              ))}
            </div>
          )}

          {txOpen <= 0 && !loading ? (
            <div className="bg-white/[0.04] rounded-xl p-3 text-xs text-slate-400">
              Pohyb je spárovaný celý. Další fakturu k němu přidáte až po zrušení některého spárování.
            </div>
          ) : (
            <>
              {suggestion && (
                <div className="flex items-start gap-2.5 bg-blue-500/10 border border-blue-500/25 rounded-xl px-3 py-2.5 text-xs">
                  <Sparkles className="w-4 h-4 text-blue-300 shrink-0 mt-0.5" />
                  <div className="min-w-0 flex-1">
                    <p className="text-blue-200 font-medium">
                      Návrh: {suggestion.candidate.number}{suggestion.candidate.party ? ` · ${suggestion.candidate.party}` : ''}
                    </p>
                    <p className="text-slate-400 mt-0.5">
                      {CONFIDENCE_TEXT[suggestion.confidence]}. Zbývá uhradit {formatKc(suggestion.candidate.remaining)}.
                    </p>
                  </div>
                  {(selectedId !== suggestion.candidate.id || matchType !== suggestion.candidate.kind) && (
                    <button
                      onClick={() => { setMatchType(suggestion.candidate.kind); setSelectedId(suggestion.candidate.id); setMatchedAmount(String(suggestion.amount)); }}
                      className="shrink-0 px-2.5 py-1 rounded-lg bg-blue-600 hover:bg-blue-700 text-white font-medium transition-colors">
                      Použít
                    </button>
                  )}
                </div>
              )}

              <div>
                <label className="block text-xs font-medium text-slate-400 mb-2">S čím pohyb spárovat</label>
                <div className="grid grid-cols-2 gap-2">
                  {(Object.entries(MATCH_LABELS) as [BankTransactionMatch['match_type'], string][]).map(([k, v]) => (
                    <button key={k} onClick={() => { setMatchType(k); setSelectedId(''); setMatchedAmount(String(txOpen)); }}
                      aria-pressed={matchType === k}
                      className={`px-3 py-2 rounded-lg text-xs font-medium transition-all border ${matchType === k ? 'bg-blue-600/20 border-blue-500/40 text-blue-300' : 'bg-white/[0.04] border-white/10 text-slate-400 hover:text-white hover:border-white/20'}`}>
                      {v}
                    </button>
                  ))}
                </div>
              </div>

              {isInvoiceMatch && (
                <div>
                  <label className="block text-xs font-medium text-slate-400 mb-2">
                    {matchType === 'issued_invoice' ? 'Vydané faktury čekající na úhradu' : 'Přijaté faktury k zaplacení'}
                  </label>
                  <div className="relative mb-2">
                    <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-slate-500" />
                    <input type="text" value={search} onChange={e => setSearch(e.target.value)}
                      placeholder="Hledat podle čísla, symbolu nebo jména" aria-label="Hledat fakturu"
                      className="w-full bg-white/[0.06] border border-white/10 rounded-lg pl-8 pr-3 py-2 text-white text-xs focus:outline-none focus:border-blue-500/50" />
                  </div>
                  <div className="space-y-1 max-h-52 overflow-y-auto">
                    {loading && <p className="text-xs text-slate-500 px-1 py-2">Načítám faktury…</p>}
                    {!loading && visibleCandidates.length === 0 && (
                      <p className="text-xs text-slate-500 px-1 py-2">
                        {search ? 'Hledání neodpovídá žádná neuhrazená faktura.' : 'Žádná faktura tu nečeká na úhradu.'}
                      </p>
                    )}
                    {visibleCandidates.map(candidate => {
                      const isSelected = selectedId === candidate.id;
                      const partlyPaid = candidate.remaining < candidate.total - 0.005;
                      return (
                        <button key={candidate.id} onClick={() => pickCandidate(candidate)} aria-pressed={isSelected}
                          className={`w-full flex items-center justify-between gap-3 px-3 py-2 rounded-lg text-xs text-left transition-all border ${isSelected ? 'bg-blue-600/20 border-blue-500/40 text-blue-200' : 'bg-white/[0.03] border-white/[0.06] text-slate-300 hover:bg-white/[0.06]'}`}>
                          <span className="min-w-0">
                            <span className="block truncate">{candidate.number}{candidate.party ? ` · ${candidate.party}` : ''}</span>
                            <span className="block text-[11px] text-slate-500">
                              Splatnost {fmtDate(candidate.dueDate)}{partlyPaid ? ` · z ${formatKc(candidate.total)} zbývá` : ''}
                            </span>
                          </span>
                          <span className="shrink-0 font-medium">{formatKc(candidate.remaining)}</span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}

              {!isInvoiceMatch && (
                <div className="bg-white/[0.04] rounded-xl p-3 text-xs text-slate-400">
                  Pohyb bude označen jako {matchType === 'manual_cost' ? 'náklad' : 'příjem'} bez vazby na fakturu.
                </div>
              )}

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label htmlFor="bank-match-amount" className="block text-xs font-medium text-slate-400 mb-1">Započítat částku (Kč)</label>
                  <input id="bank-match-amount" type="number" step="0.01" min="0" value={matchedAmount} onChange={e => setMatchedAmount(e.target.value)}
                    className="w-full bg-white/[0.06] border border-white/10 rounded-lg px-3 py-2 text-white text-sm focus:outline-none focus:border-blue-500/50" />
                </div>
                <div>
                  <label htmlFor="bank-match-note" className="block text-xs font-medium text-slate-400 mb-1">Poznámka</label>
                  <input id="bank-match-note" type="text" value={note} onChange={e => setNote(e.target.value)}
                    className="w-full bg-white/[0.06] border border-white/10 rounded-lg px-3 py-2 text-white text-sm focus:outline-none focus:border-blue-500/50" />
                </div>
              </div>
              {isInvoiceMatch && selected && parseFloat(matchedAmount) > 0 && parseFloat(matchedAmount) < selected.remaining - 0.005 && (
                <p className="text-xs text-amber-300">
                  Částečná úhrada: na faktuře zůstane k doplacení {formatKc(round2(selected.remaining - parseFloat(matchedAmount)))}.
                </p>
              )}
            </>
          )}
        </div>

        <div className="flex justify-end gap-3 px-6 py-4 border-t border-white/10 shrink-0">
          <button onClick={close} className="px-4 py-2 text-sm text-slate-400 hover:text-white transition-colors">{txOpen <= 0 ? 'Zavřít' : 'Zrušit'}</button>
          {txOpen > 0 && (
            <button onClick={handleSave} disabled={saving || loading}
              className="flex items-center gap-2 px-4 py-2 bg-blue-600 hover:bg-blue-700 text-white text-sm font-medium rounded-lg transition-colors disabled:opacity-50">
              <Link2 className="w-4 h-4" />
              {saving ? 'Ukládám…' : 'Spárovat'}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
