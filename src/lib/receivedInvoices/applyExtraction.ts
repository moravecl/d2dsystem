/**
 * Vytěžené údaje → formulář přijaté faktury: dodavatel z číselníku (podle IČO,
 * jinak podle názvu), hlavička, platba a položky.
 */
import { foldText } from '../textFold';
import { hasValidAccount, payableAmount, type ExtractedInvoice } from './invoiceExtract';

export interface SupplierOption {
  id: string;
  name: string;
  ico: string;
  dic: string;
  default_due_days: number;
  bank_account: string;
  iban: string;
  swift: string;
}

export interface ExtractedFormPatch {
  supplier_id: string;
  supplier_name: string;
  supplier_ico: string;
  supplier_dic: string;
  invoice_number: string;
  invoice_date: string;
  taxable_date: string;
  due_date: string;
  total_amount: number;
  tax_amount: number;
  currency: string;
  payment_method: string;
  variable_symbol: string;
  constant_symbol: string;
  specific_symbol: string;
  bank_account: string;
  iban: string;
  swift: string;
}

export interface ExtractedItemForm {
  description: string;
  quantity: number;
  unit: string;
  unit_price: number;
  total_price: number;
  vat_rate: number;
  note: string;
}

export interface ExtractionApplied {
  form: ExtractedFormPatch;
  items: ExtractedItemForm[];
  /** Dodavatel nalezený v číselníku. */
  matchedSupplier: SupplierOption | null;
  /** Nabídnout založení dodavatele (v číselníku není). */
  offerNewSupplier: boolean;
  /** Nabídnout uložení účtu k dodavateli (v číselníku účet nemá nebo má jiný). */
  offerSaveAccount: boolean;
  /** Adresa dodavatele pro případné založení. */
  supplierAddress: string;
}

function addDays(date: string, days: number): string {
  const d = new Date(`${date}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/** Dodavatel z číselníku: nejdřív shoda IČO, potom stejný název bez diakritiky. */
export function matchSupplier(suppliers: SupplierOption[], ico: string, name: string): SupplierOption | null {
  if (ico) {
    const byIco = suppliers.find((s) => s.ico.replace(/\D/g, '') === ico);
    if (byIco) return byIco;
  }
  const key = foldText(name).replace(/[^a-z0-9]/g, '');
  if (!key) return null;
  return suppliers.find((s) => foldText(s.name).replace(/[^a-z0-9]/g, '') === key) ?? null;
}

const MAX_SYMBOL = 10;

export function applyExtraction(ex: ExtractedInvoice, suppliers: SupplierOption[], today: string): ExtractionApplied {
  const matched = matchSupplier(suppliers, ex.supplier.ico, ex.supplier.name);
  const issue = ex.issueDate || today;
  const due = ex.dueDate || addDays(issue, matched?.default_due_days ?? 14);
  // Bez variabilního symbolu se platí podle čísla faktury, když je čistě číselné.
  const numericNumber = ex.invoiceNumber.replace(/\s/g, '');
  const vs = ex.variableSymbol || (/^\d{1,10}$/.test(numericNumber) && numericNumber.length <= MAX_SYMBOL ? numericNumber.replace(/^0+(?=\d)/, '') : '');

  const bank = ex.bankAccount || (matched && !ex.iban ? matched.bank_account : '');
  const iban = ex.iban || (matched && !ex.bankAccount ? matched.iban : '');
  const exHasAccount = hasValidAccount(ex.bankAccount, ex.iban);
  const sameAsSupplier = !!matched && (
    (ex.bankAccount && ex.bankAccount === matched.bank_account) || (ex.iban && ex.iban === matched.iban.replace(/\s/g, '').toUpperCase())
  );

  const form: ExtractedFormPatch = {
    supplier_id: matched?.id ?? '',
    supplier_name: matched?.name ?? ex.supplier.name,
    supplier_ico: ex.supplier.ico || matched?.ico || '',
    supplier_dic: ex.supplier.dic || matched?.dic || '',
    invoice_number: ex.invoiceNumber,
    invoice_date: issue,
    taxable_date: ex.taxableDate,
    due_date: due,
    total_amount: payableAmount(ex),
    tax_amount: ex.vatAmount ?? 0,
    currency: ex.currency,
    payment_method: ex.paymentMethod,
    variable_symbol: vs,
    constant_symbol: ex.constantSymbol,
    specific_symbol: ex.specificSymbol,
    bank_account: bank,
    iban,
    swift: ex.swift || (matched && !ex.bankAccount && !ex.iban ? matched.swift : ''),
  };

  const items: ExtractedItemForm[] = ex.items.map((it) => ({
    description: it.description,
    quantity: it.quantity,
    unit: it.unit,
    unit_price: it.unitPrice,
    total_price: it.total,
    vat_rate: it.vatRate,
    note: it.code ? `Kód ${it.code}` : '',
  }));

  return {
    form,
    items,
    matchedSupplier: matched,
    offerNewSupplier: !matched && !!ex.supplier.name,
    offerSaveAccount: !!matched && exHasAccount && !sameAsSupplier,
    supplierAddress: ex.supplier.address,
  };
}

/** Splatnost dodavatele ve dnech z dat faktury (pro založení dodavatele). */
export function dueDaysBetween(issue: string, due: string): number {
  if (!issue || !due) return 14;
  const days = Math.round((Date.parse(`${due}T12:00:00Z`) - Date.parse(`${issue}T12:00:00Z`)) / 86_400_000);
  return days > 0 && days <= 120 ? days : 14;
}
