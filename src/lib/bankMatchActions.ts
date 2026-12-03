/**
 * Zapis sparovani bankovniho pohybu do databaze a jeho zruseni.
 *
 * Sparovani s vydanou fakturou zapise platbu (tabulka payments, s vazbou na
 * pohyb), pricte uhrazenou castku a nastavi stav podle toho, jestli je faktura
 * doplacena. Zruseni vse vrati: smaze platbu, odecte castku a vrati stav.
 */
import { supabase } from './supabase';
import {
  applyPayment,
  issuedStatusAfter,
  receivedStatusAfter,
  round2,
  type IssuedInvoiceRow,
  type ReceivedInvoiceRow,
} from './bankMatching';
import type { BankTransaction, BankTransactionMatch } from '../types/bank';

export const ISSUED_SELECT = 'id, invoice_number, variable_symbol, client_name, total, paid_amount, due_date, status';
export const RECEIVED_SELECT = 'id, invoice_number, supplier_name, total_amount, paid_amount, due_date, status';

/** Faktury, ktere cekaji na uhradu: podklad pro navrhy sparovani. */
export async function loadOpenInvoices(): Promise<{ issued: IssuedInvoiceRow[]; received: ReceivedInvoiceRow[]; error: boolean }> {
  const [issued, received] = await Promise.all([
    supabase.from('invoices').select(ISSUED_SELECT).in('status', ['sent', 'partial', 'overdue']).order('due_date', { ascending: true }),
    supabase.from('received_invoices').select(RECEIVED_SELECT).in('status', ['pending', 'approved']).order('due_date', { ascending: true }),
  ]);
  return {
    issued: (issued.data || []) as IssuedInvoiceRow[],
    received: (received.data || []) as ReceivedInvoiceRow[],
    error: !!issued.error || !!received.error,
  };
}

function paymentNote(tx: Pick<BankTransaction, 'vs' | 'counterparty_name'>): string {
  const parts = ['Spárováno s pohybem na účtu'];
  if (tx.vs) parts.push(`VS ${tx.vs}`);
  if (tx.counterparty_name) parts.push(tx.counterparty_name);
  return parts.join(' · ');
}

export interface CreateMatchInput {
  transaction: Pick<BankTransaction, 'id' | 'date' | 'vs' | 'counterparty_name'>;
  matchType: BankTransactionMatch['match_type'];
  /** Id faktury; u rucniho prijmu a nakladu null. */
  invoiceId: string | null;
  amount: number;
  note?: string;
}

/** Vraci text chyby, nebo null, kdyz se sparovani zapsalo cele. */
export async function createBankMatch(input: CreateMatchInput): Promise<string | null> {
  const { transaction, matchType, invoiceId } = input;
  const amount = round2(input.amount);
  const paidOn = String(transaction.date).slice(0, 10);

  // Nejdriv faktura: kdyz mezitim zmizela nebo je zaplacena, nic se nezapise.
  let issued: { total: number; paid_amount: number | null; status: string } | null = null;
  let received: { total_amount: number; paid_amount: number | null; status: string } | null = null;
  if (matchType === 'issued_invoice' && invoiceId) {
    const { data, error } = await supabase.from('invoices').select('total, paid_amount, status').eq('id', invoiceId).maybeSingle();
    if (error || !data) return 'Fakturu se nepodařilo načíst.';
    if (data.status === 'paid' || data.status === 'cancelled' || data.status === 'draft') return 'Faktura už nečeká na úhradu.';
    issued = data;
  }
  if (matchType === 'received_invoice' && invoiceId) {
    const { data, error } = await supabase.from('received_invoices').select('total_amount, paid_amount, status').eq('id', invoiceId).maybeSingle();
    if (error || !data) return 'Fakturu se nepodařilo načíst.';
    if (data.status === 'paid') return 'Faktura je už zaplacená.';
    received = data;
  }

  const { data: match, error: matchError } = await supabase.from('bank_transaction_matches').insert({
    transaction_id: transaction.id,
    match_type: matchType,
    match_id: invoiceId,
    matched_amount: amount,
    note: input.note || '',
  }).select('id').maybeSingle();
  if (matchError || !match) return 'Spárování se nepodařilo uložit.';

  const undo = async () => { await supabase.from('bank_transaction_matches').delete().eq('id', match.id); };

  if (issued && invoiceId) {
    const { error: payError } = await supabase.from('payments').insert({
      invoice_id: invoiceId,
      amount,
      method: 'bank_transfer',
      note: paymentNote(transaction),
      paid_at: new Date(`${paidOn}T12:00:00`).toISOString(),
      bank_transaction_id: transaction.id,
    });
    if (payError) { await undo(); return 'Platbu se nepodařilo zapsat k faktuře.'; }
    const result = applyPayment(issued.total, issued.paid_amount, amount);
    const { error: invError } = await supabase.from('invoices').update({
      paid_amount: result.paidAmount,
      status: issuedStatusAfter(result),
      paid_at: result.fullyPaid ? new Date(`${paidOn}T12:00:00`).toISOString() : null,
      updated_at: new Date().toISOString(),
    }).eq('id', invoiceId);
    if (invError) return 'Platba je zapsaná, ale stav faktury se nepodařilo změnit. Otevřete fakturu a zkontrolujte ji.';
  }

  if (received && invoiceId) {
    const result = applyPayment(received.total_amount, received.paid_amount, amount);
    const { error: invError } = await supabase.from('received_invoices').update({
      paid_amount: result.paidAmount,
      status: receivedStatusAfter(result, received.status),
      paid_date: result.fullyPaid ? paidOn : null,
      updated_at: new Date().toISOString(),
    }).eq('id', invoiceId);
    if (invError) { await undo(); return 'Úhradu se nepodařilo zapsat k přijaté faktuře.'; }
  }

  const { error: txError } = await supabase.from('bank_transactions').update({ status: 'matched' }).eq('id', transaction.id);
  if (txError) return 'Spárování je uložené, ale stav pohybu se nepodařilo změnit.';
  return null;
}

/** Zrusi jedno sparovani a vrati fakture stav pred uhradou. Vraci text chyby, nebo null. */
export async function removeBankMatch(match: BankTransactionMatch): Promise<string | null> {
  const amount = round2(Number(match.matched_amount) || 0);

  if (match.match_type === 'issued_invoice' && match.match_id) {
    // Platba zapsana pri sparovani (starsi sparovani zadnou platbu nemaji).
    const { data: linked } = await supabase.from('payments')
      .select('id, amount')
      .eq('invoice_id', match.match_id)
      .eq('bank_transaction_id', match.transaction_id);
    const payment = (linked || []).find((p) => Math.abs(Number(p.amount) - amount) < 0.005) ?? (linked || [])[0];
    if (payment) {
      const { error } = await supabase.from('payments').delete().eq('id', payment.id);
      if (error) return 'Platbu u faktury se nepodařilo odebrat.';
    }
    const { data: invoice } = await supabase.from('invoices').select('total, paid_amount, status, paid_at').eq('id', match.match_id).maybeSingle();
    if (invoice && invoice.status !== 'cancelled' && invoice.status !== 'draft') {
      const result = applyPayment(invoice.total, invoice.paid_amount, -amount);
      const { error } = await supabase.from('invoices').update({
        paid_amount: result.paidAmount,
        status: issuedStatusAfter(result),
        paid_at: result.fullyPaid ? invoice.paid_at : null,
        updated_at: new Date().toISOString(),
      }).eq('id', match.match_id);
      if (error) return 'Stav faktury se nepodařilo vrátit.';
    }
  }

  if (match.match_type === 'received_invoice' && match.match_id) {
    const { data: invoice } = await supabase.from('received_invoices').select('total_amount, paid_amount, status, paid_date').eq('id', match.match_id).maybeSingle();
    if (invoice) {
      const result = applyPayment(invoice.total_amount, invoice.paid_amount, -amount);
      const { error } = await supabase.from('received_invoices').update({
        paid_amount: result.paidAmount,
        status: receivedStatusAfter(result, invoice.status),
        paid_date: result.fullyPaid ? invoice.paid_date : null,
        updated_at: new Date().toISOString(),
      }).eq('id', match.match_id);
      if (error) return 'Stav přijaté faktury se nepodařilo vrátit.';
    }
  }

  const { error: deleteError } = await supabase.from('bank_transaction_matches').delete().eq('id', match.id);
  if (deleteError) return 'Spárování se nepodařilo odebrat.';

  const { count } = await supabase.from('bank_transaction_matches')
    .select('id', { count: 'exact', head: true })
    .eq('transaction_id', match.transaction_id);
  if (!count) {
    await supabase.from('bank_transactions').update({ status: 'new' }).eq('id', match.transaction_id).eq('status', 'matched');
  }
  return null;
}

/** Zrusi vsechna sparovani pohybu (pred jeho smazanim). */
export async function removeAllMatches(transactionId: string): Promise<string | null> {
  const { data, error } = await supabase.from('bank_transaction_matches').select('*').eq('transaction_id', transactionId);
  if (error) return 'Spárování pohybu se nepodařilo načíst.';
  for (const match of (data || []) as BankTransactionMatch[]) {
    const problem = await removeBankMatch(match);
    if (problem) return problem;
  }
  return null;
}

/**
 * Pred smazanim vydane faktury: odebere jeji sparovani s pohyby na uctu a
 * pohyby bez dalsiho sparovani vrati mezi nesparovane. Platby faktury maze
 * volajici spolu s fakturou.
 */
export async function detachInvoiceMatches(invoiceId: string): Promise<void> {
  const { data } = await supabase.from('bank_transaction_matches')
    .select('id, transaction_id')
    .eq('match_type', 'issued_invoice')
    .eq('match_id', invoiceId);
  const rows = (data || []) as { id: string; transaction_id: string }[];
  if (rows.length === 0) return;
  await supabase.from('bank_transaction_matches').delete().in('id', rows.map((r) => r.id));
  for (const transactionId of new Set(rows.map((r) => r.transaction_id))) {
    const { count } = await supabase.from('bank_transaction_matches')
      .select('id', { count: 'exact', head: true })
      .eq('transaction_id', transactionId);
    if (!count) {
      await supabase.from('bank_transactions').update({ status: 'new' }).eq('id', transactionId).eq('status', 'matched');
    }
  }
}
