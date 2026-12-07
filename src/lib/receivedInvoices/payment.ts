/**
 * Platba přijaté faktury: komu, kolik a s jakými symboly. Společné pro QR
 * platbu i hromadný příkaz do banky.
 */
import { resolvePayeeAccount, type CzAccount } from '../payments/czAccount';
import { buildSpayd, cleanSymbol, paymentMessage } from '../payments/paymentQr';

export interface ReceivedPaymentSource {
  supplier_name: string;
  invoice_number: string;
  due_date: string;
  total_amount: number;
  paid_amount?: number | null;
  status: string;
  currency?: string | null;
  variable_symbol?: string | null;
  constant_symbol?: string | null;
  specific_symbol?: string | null;
  bank_account?: string | null;
  iban?: string | null;
  swift?: string | null;
  payment_method?: string | null;
}

export interface ReceivedPayment {
  /** Lze zaplatit převodem (účet v pořádku, částka kladná, faktura nezaplacená). */
  ok: boolean;
  /** Proč platbu nejde připravit; prázdné, když jde. */
  problem: string;
  amount: number;
  currency: string;
  iban: string;
  swift: string;
  cz: CzAccount | null;
  variableSymbol: string;
  constantSymbol: string;
  specificSymbol: string;
  message: string;
  recipientName: string;
  dueDate: string;
}

const round2 = (n: number) => Math.round(n * 100) / 100;

export function receivedInvoicePayment(inv: ReceivedPaymentSource): ReceivedPayment {
  const amount = round2(Number(inv.total_amount || 0) - Number(inv.paid_amount || 0));
  const acc = resolvePayeeAccount(inv.bank_account || '', inv.iban || '');
  const base: ReceivedPayment = {
    ok: false,
    problem: '',
    amount,
    currency: (inv.currency || 'CZK').toUpperCase(),
    iban: acc.iban,
    swift: (inv.swift || '').toUpperCase(),
    cz: acc.cz,
    variableSymbol: cleanSymbol(inv.variable_symbol),
    constantSymbol: cleanSymbol(inv.constant_symbol),
    specificSymbol: cleanSymbol(inv.specific_symbol),
    message: paymentMessage(inv.invoice_number),
    recipientName: inv.supplier_name || '',
    dueDate: inv.due_date || '',
  };
  let problem = '';
  if (inv.status === 'paid') problem = 'Faktura je zaplacená.';
  else if (inv.payment_method && !['bank_transfer', ''].includes(inv.payment_method)) problem = 'Faktura se neplatí převodem.';
  else if (!(amount > 0)) problem = 'Faktura nemá kladnou částku k úhradě.';
  else if (acc.problem) problem = acc.problem;
  return { ...base, ok: !problem, problem };
}

/** Řetězec QR platby; prázdný, když platbu nejde připravit. */
export function receivedInvoiceSpayd(inv: ReceivedPaymentSource): string {
  const p = receivedInvoicePayment(inv);
  if (!p.ok) return '';
  return buildSpayd({
    iban: p.iban,
    swift: p.swift,
    amount: p.amount,
    currency: p.currency,
    variableSymbol: p.variableSymbol,
    constantSymbol: p.constantSymbol,
    specificSymbol: p.specificSymbol,
    message: p.message,
    recipientName: p.recipientName,
    dueDate: p.dueDate,
  });
}
