import { useEffect, useMemo, useState } from 'react';
import { AlertTriangle, Download } from 'lucide-react';
import Modal from '../../ui/Modal';
import { supabase } from '../../../lib/supabase';
import { useToast } from '../../ui/Toast';
import { receivedInvoicePayment, type ReceivedPaymentSource } from '../../../lib/receivedInvoices/payment';
import { formatCzAccount, formatIban, resolvePayeeAccount } from '../../../lib/payments/czAccount';
import {
  aboBankOf, BATCH_FORMATS, buildPaymentBatch, nextBusinessDay, type BatchFormat, type BatchPayment,
} from '../../../lib/payments/paymentBatch';

export interface BatchInvoice extends ReceivedPaymentSource {
  id: string;
  payment_exported_at?: string | null;
}

interface DebitAccount {
  key: string;
  label: string;
  bankAccount: string;
  iban: string;
  currency: string;
}

const fmtMoney = (n: number, currency: string) =>
  `${n.toLocaleString('cs-CZ', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ${currency === 'CZK' ? 'Kč' : currency}`;

const todayIso = () => new Date().toISOString().slice(0, 10);

/** Datum splatnosti, nejdřív dnes a v pracovní den: banka příkaz do minulosti ani na víkend nepřijme. */
function executionDateFor(due: string): string {
  const today = todayIso();
  return nextBusinessDay(due && due > today ? due : today);
}

function downloadText(content: Uint8Array | string, fileName: string, mime: string) {
  const blob = new Blob([content as BlobPart], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

const FORMAT_STORAGE_KEY = 'prijate-faktury:format-prikazu';

/**
 * Hromadný příkaz k úhradě z vybraných přijatých faktur: soubor pro import do
 * internetového bankovnictví. Faktury, které nejde zaplatit převodem, se
 * vynechají a řekne se proč.
 */
export default function PaymentBatchModal({ invoices, onClose, onExported }: {
  invoices: BatchInvoice[] | null;
  onClose: () => void;
  onExported: () => void;
}) {
  const { toast } = useToast();
  const [accounts, setAccounts] = useState<DebitAccount[]>([]);
  const [accountKey, setAccountKey] = useState('');
  const [format, setFormat] = useState<BatchFormat>(() => {
    const saved = typeof localStorage !== 'undefined' ? localStorage.getItem(FORMAT_STORAGE_KEY) : null;
    return BATCH_FORMATS.some((f) => f.id === saved) ? saved as BatchFormat : 'abo';
  });
  const [dateMode, setDateMode] = useState<'due' | 'today'>('due');
  const [busy, setBusy] = useState(false);
  const [payerName, setPayerName] = useState('');
  const open = !!invoices;

  useEffect(() => {
    if (!open) return;
    (async () => {
      const [bankRes, companyRes] = await Promise.all([
        supabase.from('bank_accounts').select('id, name, bank_name, account_number, currency, is_default').order('is_default', { ascending: false }).order('name'),
        supabase.from('company_info').select('company_name, bank_account, iban').limit(1).maybeSingle(),
      ]);
      const list: DebitAccount[] = ((bankRes.data || []) as { id: string; name: string; bank_name: string; account_number: string; currency: string }[])
        .filter((a) => a.account_number)
        .map((a) => {
          const isIban = /^[A-Z]{2}\d{2}/.test(a.account_number.replace(/\s/g, '').toUpperCase());
          return {
            key: a.id,
            label: `${a.name || a.bank_name || 'Účet'} – ${a.account_number}`,
            bankAccount: isIban ? '' : a.account_number,
            iban: isIban ? a.account_number : '',
            currency: a.currency || 'CZK',
          };
        });
      const company = companyRes.data as { company_name?: string; bank_account?: string; iban?: string } | null;
      setPayerName(company?.company_name || '');
      if (company && (company.bank_account || company.iban)) {
        const own = company.bank_account || company.iban || '';
        if (!list.some((a) => a.bankAccount.replace(/\s/g, '') === own.replace(/\s/g, ''))) {
          list.push({ key: 'company', label: `Účet z údajů firmy – ${own}`, bankAccount: company.bank_account || '', iban: company.iban || '', currency: 'CZK' });
        }
      }
      setAccounts(list);
      setAccountKey((prev) => (list.some((a) => a.key === prev) ? prev : list[0]?.key ?? ''));
    })();
  }, [open]);

  const debit = accounts.find((a) => a.key === accountKey) ?? null;
  const debitAccount = debit ? resolvePayeeAccount(debit.bankAccount, debit.iban) : null;
  const formatInfo = BATCH_FORMATS.find((f) => f.id === format)!;
  const debitBank = debitAccount?.cz ? aboBankOf(debitAccount.cz.bankCode) : 'other';
  const formatWarning = format === 'pain001' && debitAccount?.cz && debitBank !== 'kb' && debitBank !== 'csob'
    ? 'Tuzemské platby ve formátu XML berou jen KB a ČSOB. Pro tento účet zvolte ABO.'
    : format === 'abo' && debitAccount?.cz && debitBank === 'other'
      ? `Banku s kódem ${debitAccount.cz.bankCode} jsme na formát ABO nezkoušeli; soubor má obecnou podobu.`
      : '';
  const debitProblem = debitAccount?.problem || (debitAccount && !debitAccount.cz ? 'Účet plátce musí být český účet (předčíslí-číslo/kód banky).' : '');

  const rows = useMemo(() => (invoices ?? []).map((inv) => {
    const p = receivedInvoicePayment(inv);
    let problem = p.problem;
    if (!problem && p.currency !== 'CZK') problem = `Faktura je v ${p.currency}; hromadný příkaz umí jen platby v korunách.`;
    else if (!problem && debit && p.currency !== debit.currency) problem = `Faktura je v ${p.currency}, účet plátce v ${debit.currency}.`;
    if (!problem && formatInfo.domesticOnly && !p.cz) problem = 'Účet příjemce není český; formát ABO umí jen tuzemské platby.';
    return { inv, payment: p, problem };
  }), [invoices, debit, formatInfo]);

  const ok = rows.filter((r) => !r.problem);
  const skipped = rows.filter((r) => r.problem);
  const total = ok.reduce((s, r) => s + r.payment.amount, 0);
  const alreadyExported = ok.filter((r) => r.inv.payment_exported_at);

  const handleExport = async () => {
    if (!debit || !debitAccount || debitProblem || ok.length === 0) return;
    setBusy(true);
    try {
      const payments: BatchPayment[] = ok.map((r) => ({
        id: r.inv.id,
        amount: r.payment.amount,
        currency: r.payment.currency,
        payeeName: r.payment.recipientName,
        payeeIban: r.payment.iban,
        payeeCz: r.payment.cz,
        payeeBic: r.payment.swift,
        variableSymbol: r.payment.variableSymbol,
        constantSymbol: r.payment.constantSymbol,
        specificSymbol: r.payment.specificSymbol,
        message: r.payment.message,
        executionDate: executionDateFor(dateMode === 'due' ? r.payment.dueDate : ''),
      }));
      const file = buildPaymentBatch(format, {
        name: payerName,
        iban: debitAccount.iban,
        cz: debitAccount.cz,
        currency: debit.currency,
      }, payments, new Date());
      downloadText(file.content, file.fileName, file.mime);
      localStorage.setItem(FORMAT_STORAGE_KEY, format);
      const { error } = await supabase
        .from('received_invoices')
        .update({ payment_exported_at: new Date().toISOString() })
        .in('id', ok.map((r) => r.inv.id));
      if (error) toast('Soubor je stažený, ale u faktur se nepodařilo poznamenat, že jsou v příkazu.', 'error');
      else toast(`Příkaz se ${ok.length} ${ok.length === 1 ? 'platbou' : 'platbami'} je stažený. Nahrajte ho do bankovnictví.`);
      onExported();
      onClose();
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Příkaz se nepodařilo vytvořit', 'error');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Hromadný příkaz k úhradě"
      size="lg"
      footer={
        <>
          <button onClick={onClose} className="px-4 py-2 text-sm font-medium text-slate-300 hover:bg-white/[0.06] rounded-lg transition">Zrušit</button>
          <button
            onClick={handleExport}
            disabled={busy || !debit || !!debitProblem || ok.length === 0}
            className="flex items-center gap-2 px-5 py-2 text-sm font-medium text-white bg-blue-600 hover:bg-blue-700 rounded-lg transition disabled:opacity-50"
          >
            <Download className="w-4 h-4" />
            Stáhnout soubor ({ok.length})
          </button>
        </>
      }
    >
      <div className="space-y-5">
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div>
            <label className="block text-xs font-semibold text-slate-400 mb-1.5" htmlFor="batch-account">Platit z účtu</label>
            <select id="batch-account" value={accountKey} onChange={(e) => setAccountKey(e.target.value)}
              className="w-full px-3 py-2.5 rounded-xl border border-white/10 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500/20">
              {accounts.length === 0 && <option value="">Žádný účet – doplňte ho ve Financích → Banka</option>}
              {accounts.map((a) => <option key={a.key} value={a.key}>{a.label}</option>)}
            </select>
            {debitProblem && <div className="text-xs text-amber-300 mt-1" role="alert">Účet plátce: {debitProblem}</div>}
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-400 mb-1.5" htmlFor="batch-format">Formát souboru</label>
            <select id="batch-format" value={format} onChange={(e) => setFormat(e.target.value as BatchFormat)}
              className="w-full px-3 py-2.5 rounded-xl border border-white/10 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500/20">
              {BATCH_FORMATS.map((f) => <option key={f.id} value={f.id}>{f.label}</option>)}
            </select>
            <div className="text-[11px] text-slate-500 mt-1">{formatInfo.hint}</div>
            {formatWarning && <div className="text-xs text-amber-300 mt-1" role="alert">{formatWarning}</div>}
          </div>
        </div>

        <fieldset className="flex flex-wrap gap-4 text-sm text-slate-300">
          <legend className="sr-only">Datum splatnosti příkazu</legend>
          <label className="flex items-center gap-2 cursor-pointer">
            <input type="radio" name="batch-date" checked={dateMode === 'due'} onChange={() => setDateMode('due')} />
            Platit v den splatnosti faktury (po splatnosti dnes, o víkendu a ve svátek další pracovní den)
          </label>
          <label className="flex items-center gap-2 cursor-pointer">
            <input type="radio" name="batch-date" checked={dateMode === 'today'} onChange={() => setDateMode('today')} />
            Vše zaplatit dnes
          </label>
        </fieldset>

        <div className="rounded-xl border border-white/10 overflow-hidden">
          <table className="w-full text-xs">
            <thead>
              <tr className="text-left text-slate-500 border-b border-white/10 bg-white/[0.03]">
                <th className="px-3 py-2">Dodavatel</th>
                <th className="px-3 py-2">Účet</th>
                <th className="px-3 py-2">VS</th>
                <th className="px-3 py-2">Datum</th>
                <th className="px-3 py-2 text-right">Částka</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-white/[0.06]">
              {ok.map(({ inv, payment }) => (
                <tr key={inv.id}>
                  <td className="px-3 py-2 text-white">
                    {inv.supplier_name}
                    <div className="text-slate-500">{inv.invoice_number}{inv.payment_exported_at ? ` · už v příkazu ${new Date(inv.payment_exported_at).toLocaleDateString('cs-CZ')}` : ''}</div>
                  </td>
                  <td className="px-3 py-2 text-slate-300">{payment.cz ? formatCzAccount(payment.cz) : formatIban(payment.iban)}</td>
                  <td className="px-3 py-2 text-slate-300">{payment.variableSymbol || '—'}</td>
                  <td className="px-3 py-2 text-slate-300">
                    {new Date(executionDateFor(dateMode === 'due' ? payment.dueDate : '')).toLocaleDateString('cs-CZ')}
                  </td>
                  <td className="px-3 py-2 text-right font-semibold text-white">{fmtMoney(payment.amount, payment.currency)}</td>
                </tr>
              ))}
              {ok.length === 0 && (
                <tr><td colSpan={5} className="px-3 py-4 text-center text-slate-500">Žádná z vybraných faktur nejde zaplatit převodem.</td></tr>
              )}
            </tbody>
            {ok.length > 0 && (
              <tfoot>
                <tr className="border-t border-white/10">
                  <td colSpan={4} className="px-3 py-2 text-slate-400">Celkem {ok.length} {ok.length === 1 ? 'platba' : ok.length < 5 ? 'platby' : 'plateb'}</td>
                  <td className="px-3 py-2 text-right font-bold text-white">{fmtMoney(total, debit?.currency ?? 'CZK')}</td>
                </tr>
              </tfoot>
            )}
          </table>
        </div>

        {alreadyExported.length > 0 && (
          <div className="flex items-start gap-2 text-xs text-amber-300" role="alert">
            <AlertTriangle className="w-4 h-4 shrink-0" />
            {alreadyExported.length === 1 ? 'Jedna faktura už byla' : `${alreadyExported.length} faktury už byly`} v dřívějším příkazu. Zkontrolujte, že je neplatíte dvakrát.
          </div>
        )}

        {skipped.length > 0 && (
          <div className="space-y-1">
            <div className="text-xs font-semibold text-slate-400">Vynechané faktury ({skipped.length})</div>
            <ul className="text-xs text-slate-500 space-y-0.5">
              {skipped.map(({ inv, problem }) => (
                <li key={inv.id}>{inv.supplier_name} {inv.invoice_number}: {problem}</li>
              ))}
            </ul>
          </div>
        )}

        <p className="text-[11px] text-slate-500">
          Soubor nahrajte v internetovém bankovnictví jako hromadný příkaz (import plateb) a příkaz tam autorizujte.
          Faktury se tím neoznačí jako zaplacené; to se stane spárováním s pohybem na účtu nebo tlačítkem Uhradit.
        </p>
      </div>
    </Modal>
  );
}
