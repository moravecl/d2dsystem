import { describe, expect, it, vi } from 'vitest';

vi.mock('../../supabase', () => ({ supabase: {} }));
import { checkExtractedInvoice, parseExtractedInvoice } from '../invoiceExtract';
import { applyExtraction, dueDaysBetween, matchSupplier, type SupplierOption } from '../applyExtraction';
import { receivedInvoicePayment, receivedInvoiceSpayd } from '../payment';
import { invoiceFilePath, safeFileName } from '../invoiceFiles';

const RAW = {
  document_type: 'invoice',
  supplier: { name: 'Elektro Šťastný s.r.o.', ico: '123 45 678', dic: 'cz12345678', address: 'Dlouhá 1, 110 00 Praha' },
  customer: { name: 'Naše firma', ico: '87654321' },
  invoice_number: 'FV2026-118',
  variable_symbol: '2026118',
  constant_symbol: '0308',
  specific_symbol: '',
  issue_date: '2026-12-01',
  taxable_date: '2026-12-01',
  due_date: '2026-12-15',
  currency: 'czk',
  payment_method: 'bank_transfer',
  bank_account: '19-2000145399/0800',
  iban: 'CZ65 0800 0000 1920 0014 5399',
  swift: 'GIBACZPX',
  total_without_vat: 1000,
  vat_amount: 210,
  total_amount: 1210,
  advance_deducted: null,
  amount_to_pay: 1210,
  items: [
    { description: 'Kabel CYKY 3x2,5', code: 'CY325', quantity: 100, unit: 'm', unit_price_without_vat: 8, vat_rate: 21, total_without_vat: 800 },
    { description: 'Krabice KU68', code: '', quantity: 20, unit: 'ks', unit_price_without_vat: 10, vat_rate: 21, total_without_vat: 200 },
  ],
  note: '',
};

const SUPPLIERS: SupplierOption[] = [
  { id: 's1', name: 'Elektro Šťastný s.r.o.', ico: '12345678', dic: '', default_due_days: 30, bank_account: '', iban: '', swift: '' },
  { id: 's2', name: 'Jiný dodavatel', ico: '11111111', dic: '', default_due_days: 14, bank_account: '1234567899/0100', iban: '', swift: '' },
];

describe('vytěžení faktury', () => {
  it('převede odpověď AI na údaje', () => {
    const inv = parseExtractedInvoice(RAW);
    expect(inv.supplier.ico).toBe('12345678');
    expect(inv.supplier.dic).toBe('CZ12345678');
    expect(inv.currency).toBe('CZK');
    expect(inv.iban).toBe('CZ6508000000192000145399');
    expect(inv.constantSymbol).toBe('308');
    expect(inv.items).toHaveLength(2);
    expect(inv.items[0]).toMatchObject({ unitPrice: 8, total: 800, unit: 'm', code: 'CY325' });
  });

  it('nesmyslné hodnoty zahodí', () => {
    const inv = parseExtractedInvoice({ ...RAW, due_date: '2026-02-30', document_type: 'nevim', items: [{ description: '', quantity: null }], currency: 'Kč' });
    expect(inv.dueDate).toBe('');
    expect(inv.documentType).toBe('invoice');
    expect(inv.items).toHaveLength(0);
    expect(inv.currency).toBe('CZK');
    expect(parseExtractedInvoice(null).items).toEqual([]);
  });

  it('kontroly: nepřečtené strany dlouhé faktury jsou varování', () => {
    const inv = parseExtractedInvoice({ ...RAW, missing_pages: [3, 'x', 5] });
    expect(inv.missingPages).toEqual([3, 5]);
    const warnings = checkExtractedInvoice(inv, '87654321').filter((c) => c.level === 'warning').map((c) => c.text);
    expect(warnings[0]).toMatch(/ze stran 3, 5 se nepodařilo přečíst/);
  });

  it('kontroly: správná faktura bez varování', () => {
    const checks = checkExtractedInvoice(parseExtractedInvoice(RAW), '87654321');
    expect(checks.filter((c) => c.level === 'warning')).toEqual([]);
  });

  it('kontroly: jiný odběratel, nesedící součty, špatný účet', () => {
    const inv = parseExtractedInvoice({
      ...RAW,
      bank_account: '2001234567/2010', iban: '',
      total_amount: 1300,
      items: [RAW.items[0]],
    });
    const texts = checkExtractedInvoice(inv, '99999999').map((c) => c.text).join('\n');
    expect(texts).toMatch(/Faktura možná není na vás/);
    expect(texts).toMatch(/nedává celkovou částku/);
    expect(texts).toMatch(/Součet položek/);
    expect(texts).toMatch(/modulo 11/);
  });
});

describe('vytěžené údaje do formuláře', () => {
  it('najde dodavatele podle IČO a nabídne uložení účtu', () => {
    const applied = applyExtraction(parseExtractedInvoice(RAW), SUPPLIERS, '2026-12-07');
    expect(applied.matchedSupplier?.id).toBe('s1');
    expect(applied.form.supplier_id).toBe('s1');
    expect(applied.form.total_amount).toBe(1210);
    expect(applied.form.tax_amount).toBe(210);
    expect(applied.offerSaveAccount).toBe(true);
    expect(applied.offerNewSupplier).toBe(false);
    expect(applied.items[0].note).toBe('Kód CY325');
  });

  it('neznámý dodavatel: nabídne založení, splatnost dopočítá, VS z čísla faktury', () => {
    const applied = applyExtraction(parseExtractedInvoice({
      ...RAW, supplier: { ...RAW.supplier, name: 'Nový s.r.o.', ico: '22222222' },
      invoice_number: '2026045', variable_symbol: '', due_date: '',
    }), SUPPLIERS, '2026-12-07');
    expect(applied.offerNewSupplier).toBe(true);
    expect(applied.form.supplier_id).toBe('');
    expect(applied.form.variable_symbol).toBe('2026045');
    expect(applied.form.due_date).toBe('2026-12-15');
  });

  it('k úhradě po odečtení zálohy', () => {
    const applied = applyExtraction(parseExtractedInvoice({ ...RAW, advance_deducted: 500, amount_to_pay: 710 }), SUPPLIERS, '2026-12-07');
    expect(applied.form.total_amount).toBe(710);
  });

  it('dodavatel podle názvu bez diakritiky; splatnost ve dnech', () => {
    expect(matchSupplier(SUPPLIERS, '', 'ELEKTRO STASTNY s. r. o.')?.id).toBe('s1');
    expect(dueDaysBetween('2026-12-01', '2026-12-31')).toBe(30);
    expect(dueDaysBetween('', '2026-12-31')).toBe(14);
  });
});

describe('platba přijaté faktury', () => {
  const inv = {
    supplier_name: 'Elektro Šťastný', invoice_number: 'FV2026-118', due_date: '2026-12-15',
    total_amount: 1210, paid_amount: 0, status: 'approved', currency: 'CZK',
    variable_symbol: '2026118', constant_symbol: '', specific_symbol: '',
    bank_account: '19-2000145399/0800', iban: '', swift: '', payment_method: 'bank_transfer',
  };

  it('QR platba z údajů faktury', () => {
    expect(receivedInvoiceSpayd(inv)).toBe('SPD*1.0*ACC:CZ6508000000192000145399*AM:1210.00*CC:CZK*DT:20261215*RN:Elektro Stastny*MSG:Faktura FV2026-118*X-VS:2026118');
  });

  it('zaplacenou nebo hotovostní fakturu nenabídne', () => {
    expect(receivedInvoicePayment({ ...inv, status: 'paid' }).problem).toMatch(/zaplacená/);
    expect(receivedInvoicePayment({ ...inv, payment_method: 'cash' }).problem).toMatch(/převodem/);
    expect(receivedInvoicePayment({ ...inv, bank_account: '' }).problem).toMatch(/nemá účet/);
    expect(receivedInvoicePayment({ ...inv, paid_amount: 210 }).amount).toBe(1000);
  });
});

describe('soubory faktur', () => {
  it('bezpečný název a cesta ve složce firmy', () => {
    expect(safeFileName('Faktura č. 118 (Šťastný).PDF')).toBe('Faktura-c.-118-Stastny.pdf');
    expect(invoiceFilePath('org1', 'inv1', 'x.pdf', 5)).toBe('org1/received/inv1/5-x.pdf');
  });
});
