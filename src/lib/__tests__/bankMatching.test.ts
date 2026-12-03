import { describe, expect, it } from 'vitest';
import {
  applyPayment,
  issuedCandidates,
  issuedStatusAfter,
  kindForTransaction,
  normalizeSymbol,
  receivedCandidates,
  receivedStatusAfter,
  round2,
  sortCandidates,
  splitDuplicates,
  suggestMatch,
  transactionFingerprint,
  validateMatchAmount,
  type IssuedInvoiceRow,
  type ReceivedInvoiceRow,
} from '../bankMatching';

const issued = (over: Partial<IssuedInvoiceRow> & { id: string }): IssuedInvoiceRow => ({
  invoice_number: 'FV20260001',
  variable_symbol: '20260001',
  client_name: 'Novák s.r.o.',
  total: 12100,
  paid_amount: 0,
  due_date: '2026-11-30',
  status: 'sent',
  ...over,
});

const received = (over: Partial<ReceivedInvoiceRow> & { id: string }): ReceivedInvoiceRow => ({
  invoice_number: '2026/445',
  supplier_name: 'Elektro Velkoobchod a.s.',
  total_amount: 5000,
  paid_amount: 0,
  due_date: '2026-11-20',
  status: 'approved',
  ...over,
});

describe('normalizeSymbol', () => {
  it('necha jen cislice a zahodi nuly na zacatku', () => {
    expect(normalizeSymbol('0020260001')).toBe('20260001');
    expect(normalizeSymbol('VS: 2026 0001')).toBe('20260001');
    expect(normalizeSymbol('FV20260001')).toBe('20260001');
    expect(normalizeSymbol('')).toBe('');
    expect(normalizeSymbol(null)).toBe('');
  });
});

describe('issuedCandidates', () => {
  it('nabizi jen vystavene a nedoplacene faktury', () => {
    const list = issuedCandidates([
      issued({ id: 'a' }),
      issued({ id: 'b', status: 'draft' }),
      issued({ id: 'c', status: 'paid', paid_amount: 12100 }),
      issued({ id: 'd', status: 'cancelled' }),
      issued({ id: 'e', status: 'partial', paid_amount: 2100 }),
      issued({ id: 'f', status: 'sent', paid_amount: 12100 }),
    ]);
    expect(list.map((c) => c.id)).toEqual(['a', 'e']);
    expect(list[1].remaining).toBe(10000);
  });

  it('pozna fakturu podle variabilniho symbolu i podle cisla dokladu', () => {
    const [candidate] = issuedCandidates([issued({ id: 'a', invoice_number: 'FV-2026-0042', variable_symbol: '26000042' })]);
    expect(candidate.symbols).toEqual(['26000042', '20260042']);
  });

  it('snese cisla ulozena jako text', () => {
    const [candidate] = issuedCandidates([issued({ id: 'a', total: '1000.50', paid_amount: '0.50' })]);
    expect(candidate.remaining).toBe(1000);
  });
});

describe('receivedCandidates', () => {
  it('vynecha zaplacene a koncepty', () => {
    const list = receivedCandidates([
      received({ id: 'a' }),
      received({ id: 'b', status: 'paid' }),
      received({ id: 'c', status: 'draft' }),
      received({ id: 'd', status: 'pending', paid_amount: 1000 }),
    ]);
    expect(list.map((c) => c.id)).toEqual(['a', 'd']);
    expect(list[1].remaining).toBe(4000);
  });
});

describe('suggestMatch', () => {
  const candidates = [
    ...issuedCandidates([
      issued({ id: 'i1' }),
      issued({ id: 'i2', invoice_number: 'FV20260002', variable_symbol: '20260002', total: 8000, client_name: 'Dvořák' }),
      issued({ id: 'i3', invoice_number: 'FV20260003', variable_symbol: '20260003', total: 3000, client_name: 'Svoboda' }),
      issued({ id: 'i4', invoice_number: 'FV20260004', variable_symbol: '20260004', total: 3000, client_name: 'Černý Petr' }),
    ]),
    ...receivedCandidates([received({ id: 'r1' })]),
  ];

  it('symbol i castka sedi: jista shoda', () => {
    const s = suggestMatch({ type: 'credit', amount: 12100, vs: '0020260001' }, candidates);
    expect(s?.candidate.id).toBe('i1');
    expect(s?.confidence).toBe('exact');
    expect(s?.amount).toBe(12100);
  });

  it('symbol sedi, prislo mene: castecna uhrada', () => {
    const s = suggestMatch({ type: 'credit', amount: 5000, vs: '20260001' }, candidates);
    expect(s?.confidence).toBe('symbol');
    expect(s?.amount).toBe(5000);
  });

  it('symbol sedi, prislo vic: zapocte se jen dluzna castka', () => {
    const s = suggestMatch({ type: 'credit', amount: 9000, vs: '20260002' }, candidates);
    expect(s?.confidence).toBe('symbol');
    expect(s?.amount).toBe(8000);
  });

  it('bez symbolu rozhodne castka, kdyz ji odpovida jedina faktura', () => {
    const s = suggestMatch({ type: 'credit', amount: 8000, vs: '' }, candidates);
    expect(s?.candidate.id).toBe('i2');
    expect(s?.confidence).toBe('amount');
  });

  it('dve faktury se stejnou castkou rozlisi jmeno platce', () => {
    expect(suggestMatch({ type: 'credit', amount: 3000, vs: '' }, candidates)).toBeNull();
    const s = suggestMatch({ type: 'credit', amount: 3000, vs: '', counterparty_name: 'PETR ČERNÝ' }, candidates);
    expect(s).toBeNull(); // obracene poradi jmena neni jista shoda
    const s2 = suggestMatch({ type: 'credit', amount: 3000, vs: '', counterparty_name: 'Svoboda' }, candidates);
    expect(s2?.candidate.id).toBe('i3');
  });

  it('vydaj se paruje jen s prijatou fakturou', () => {
    const s = suggestMatch({ type: 'debit', amount: 5000, vs: '2026445' }, candidates);
    expect(s?.candidate.id).toBe('r1');
    expect(s?.confidence).toBe('exact');
    expect(suggestMatch({ type: 'debit', amount: 12100, vs: '20260001' }, candidates)).toBeNull();
  });

  it('pocita s castkou, ktera uz sparovana je', () => {
    const s = suggestMatch({ type: 'credit', amount: 20100, vs: '20260001' }, candidates, 8000);
    expect(s?.confidence).toBe('exact');
    expect(s?.amount).toBe(12100);
    expect(suggestMatch({ type: 'credit', amount: 12100, vs: '20260001' }, candidates, 12100)).toBeNull();
  });

  it('kratky nebo cizi symbol navrh neudela', () => {
    expect(suggestMatch({ type: 'credit', amount: 777, vs: '12' }, candidates)).toBeNull();
    expect(suggestMatch({ type: 'credit', amount: 777, vs: '99999999' }, candidates)).toBeNull();
  });

  it('vice faktur se stejnym symbolem bez shody castky zustane bez navrhu', () => {
    const twins = issuedCandidates([
      issued({ id: 'x', invoice_number: 'A1', variable_symbol: '555', total: 100 }),
      issued({ id: 'y', invoice_number: 'A2', variable_symbol: '555', total: 200 }),
    ]);
    expect(suggestMatch({ type: 'credit', amount: 150, vs: '555' }, twins)).toBeNull();
    expect(suggestMatch({ type: 'credit', amount: 200, vs: '555' }, twins)?.candidate.id).toBe('y');
  });
});

describe('sortCandidates', () => {
  it('navrh je prvni, pak shodny symbol, pak podle splatnosti', () => {
    const list = issuedCandidates([
      issued({ id: 'late', invoice_number: 'B', variable_symbol: '111', due_date: '2026-12-20', total: 50 }),
      issued({ id: 'soon', invoice_number: 'C', variable_symbol: '222', due_date: '2026-10-01', total: 60 }),
      issued({ id: 'hit', invoice_number: 'D', variable_symbol: '333', due_date: '2026-12-31', total: 70 }),
    ]);
    const tx = { type: 'credit' as const, amount: 70, vs: '333' };
    const sorted = sortCandidates(list, tx, suggestMatch(tx, list));
    expect(sorted.map((c) => c.id)).toEqual(['hit', 'soon', 'late']);
  });
});

describe('uhrada faktury', () => {
  it('castecna a uplna uhrada vydane faktury', () => {
    const part = applyPayment(12100, 0, 5000);
    expect(part).toEqual({ paidAmount: 5000, fullyPaid: false });
    expect(issuedStatusAfter(part)).toBe('partial');
    const full = applyPayment(12100, 5000, 7100);
    expect(full).toEqual({ paidAmount: 12100, fullyPaid: true });
    expect(issuedStatusAfter(full)).toBe('paid');
  });

  it('zruseni sparovani vrati fakturu mezi neuhrazene', () => {
    const back = applyPayment(12100, 12100, -12100);
    expect(back).toEqual({ paidAmount: 0, fullyPaid: false });
    expect(issuedStatusAfter(back)).toBe('sent');
    expect(issuedStatusAfter(applyPayment(12100, 12100, -5000))).toBe('partial');
  });

  it('uhrazena castka neklesne pod nulu ani u starsiho sparovani bez platby', () => {
    expect(applyPayment(12100, 0, -12100).paidAmount).toBe(0);
    expect(applyPayment(12100, null, -500).paidAmount).toBe(0);
  });

  it('halere se nescitaji s chybou', () => {
    expect(applyPayment(0.3, 0.1, 0.2)).toEqual({ paidAmount: 0.3, fullyPaid: true });
    expect(round2(1.005)).toBe(1.01);
  });

  it('prijata faktura: castecna uhrada stav nemeni, zruseni vraci mezi schvalene', () => {
    expect(receivedStatusAfter(applyPayment(5000, 0, 2000), 'pending')).toBe('pending');
    expect(receivedStatusAfter(applyPayment(5000, 2000, 3000), 'pending')).toBe('paid');
    expect(receivedStatusAfter(applyPayment(5000, 5000, -5000), 'paid')).toBe('approved');
  });

  it('smer pohybu urcuje druh faktury', () => {
    expect(kindForTransaction('credit')).toBe('issued_invoice');
    expect(kindForTransaction('debit')).toBe('received_invoice');
  });
});

describe('validateMatchAmount', () => {
  it('odmitne nulu, castku nad zbytek pohybu a preplatek faktury', () => {
    expect(validateMatchAmount(0, 100, 100)).toMatch(/větší než nula/);
    expect(validateMatchAmount(Number.NaN, 100, 100)).toMatch(/větší než nula/);
    expect(validateMatchAmount(150, 100, 200)).toMatch(/nespárovaná část pohybu/);
    expect(validateMatchAmount(150, 200, 100)).toMatch(/zbývá uhradit/);
  });

  it('pusti presnou a castecnou castku i rucni zaznam bez faktury', () => {
    expect(validateMatchAmount(100, 100, 100)).toBeNull();
    expect(validateMatchAmount(40, 100, 100)).toBeNull();
    expect(validateMatchAmount(100, 100, null)).toBeNull();
  });
});

describe('duplicity pri importu', () => {
  const row = (over: Partial<Parameters<typeof transactionFingerprint>[0]> = {}) => ({
    date: '2026-11-03',
    type: 'credit' as const,
    amount: 12100,
    vs: '20260001',
    counterparty_account: '123456789/0100',
    counterparty_name: 'Novák s.r.o.',
    reference: '',
    description: 'Úhrada faktury',
    ...over,
  });

  it('stejny pohyb ma stejny otisk bez ohledu na zapis', () => {
    expect(transactionFingerprint(row())).toBe(
      transactionFingerprint(row({ amount: '12100.00', vs: '0020260001', counterparty_account: '123456789 / 0100', counterparty_name: 'NOVAK SRO', description: 'uhrada faktury' })),
    );
    expect(transactionFingerprint(row())).not.toBe(transactionFingerprint(row({ amount: 12101 })));
    expect(transactionFingerprint(row())).not.toBe(transactionFingerprint(row({ type: 'debit' })));
    expect(transactionFingerprint(row())).not.toBe(transactionFingerprint(row({ date: '2026-11-04' })));
  });

  it('reference banky rozhoduje, kdyz je k dispozici', () => {
    expect(transactionFingerprint(row({ reference: 'ABC123', description: 'x' }))).toBe(
      transactionFingerprint(row({ reference: 'abc123', description: 'jiny popis' })),
    );
    expect(transactionFingerprint(row({ reference: 'ABC123' }))).not.toBe(transactionFingerprint(row({ reference: 'ABC124' })));
  });

  it('opakovany import tehoz vypisu nic neprida', () => {
    const statement = [row(), row({ amount: 500, vs: '' }), row({ type: 'debit', amount: 99 })];
    const result = splitDuplicates(statement, statement);
    expect(result.fresh).toHaveLength(0);
    expect(result.duplicates).toHaveLength(3);
  });

  it('prekryvajici se vypis prida jen nove pohyby', () => {
    const existing = [row(), row({ amount: 500 })];
    const result = splitDuplicates([row(), row({ amount: 500 }), row({ amount: 700 })], existing);
    expect(result.fresh.map((r) => r.amount)).toEqual([700]);
  });

  it('dve shodne platby v jednom dni jsou dve platby', () => {
    const result = splitDuplicates([row(), row()], [row()]);
    expect(result.fresh).toHaveLength(1);
    expect(result.duplicates).toHaveLength(1);
    expect(splitDuplicates([row(), row()], []).fresh).toHaveLength(2);
  });
});
