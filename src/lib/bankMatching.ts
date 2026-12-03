/**
 * Parovani bankovnich pohybu s fakturami: navrh podle variabilniho symbolu
 * a castky, vypocet stavu faktury po uhrade a kontrola duplicit pri importu
 * vypisu. Ciste funkce bez pristupu k databazi (zapis je v bankMatchActions).
 */

export type MatchKind = 'issued_invoice' | 'received_invoice';

/** Vydana faktura, ktera ceka na uhradu. */
export interface IssuedInvoiceRow {
  id: string;
  invoice_number: string | null;
  variable_symbol?: string | null;
  client_name: string | null;
  total: number | string | null;
  paid_amount?: number | string | null;
  due_date: string | null;
  status: string;
}

/** Prijata faktura, kterou je treba zaplatit. */
export interface ReceivedInvoiceRow {
  id: string;
  invoice_number?: string | null;
  variable_symbol?: string | null;
  supplier_name: string | null;
  total_amount: number | string | null;
  paid_amount?: number | string | null;
  due_date: string | null;
  status: string;
}

/** Faktura, se kterou lze pohyb sparovat. */
export interface MatchCandidate {
  kind: MatchKind;
  id: string;
  /** Cislo dokladu k zobrazeni. */
  number: string;
  /** Klient nebo dodavatel. */
  party: string;
  total: number;
  /** Kolik zbyva uhradit. */
  remaining: number;
  dueDate: string | null;
  /** Symboly, podle kterych se faktura pozna na vypisu (bez nul na zacatku). */
  symbols: string[];
}

/**
 * exact  = sedi variabilni symbol i castka (lze potvrdit jednim kliknutim)
 * symbol = sedi variabilni symbol, castka se lisi (castecna uhrada nebo preplatek)
 * amount = symbol chybi nebo nesedi, ale castce odpovida jedina faktura
 */
export type MatchConfidence = 'exact' | 'symbol' | 'amount';

export interface MatchSuggestion {
  candidate: MatchCandidate;
  confidence: MatchConfidence;
  /** Castka, ktera se na fakturu zapocte. */
  amount: number;
}

export interface TransactionLike {
  type: 'credit' | 'debit';
  amount: number | string;
  vs?: string | null;
  counterparty_name?: string | null;
  description?: string | null;
}

const CENT = 0.005;

export function round2(value: number): number {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

function num(value: number | string | null | undefined): number {
  const n = Number(value);
  return Number.isFinite(n) ? n : 0;
}

/** Symbol jen z cislic a bez nul na zacatku: "VS 0020260012" i "20260012" jsou totez. */
export function normalizeSymbol(value: string | null | undefined): string {
  return String(value ?? '').replace(/\D/g, '').replace(/^0+/, '');
}

function normalizeName(value: string | null | undefined): string {
  return String(value ?? '')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/\b(s\.?\s?r\.?\s?o\.?|a\.?\s?s\.?|spol\.?)\b/g, ' ')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

function symbolsOf(...values: (string | null | undefined)[]): string[] {
  return Array.from(new Set(values.map(normalizeSymbol).filter((s) => s.length >= 3)));
}

const ISSUED_OPEN = new Set(['sent', 'partial', 'overdue']);

/** Vydane faktury, ktere cekaji na uhradu (vystavene a nedoplacene). */
export function issuedCandidates(rows: IssuedInvoiceRow[]): MatchCandidate[] {
  return rows
    .filter((row) => ISSUED_OPEN.has(row.status))
    .map((row) => {
      const total = num(row.total);
      return {
        kind: 'issued_invoice' as const,
        id: row.id,
        number: row.invoice_number || '—',
        party: row.client_name || '',
        total,
        remaining: round2(total - num(row.paid_amount)),
        dueDate: row.due_date,
        symbols: symbolsOf(row.variable_symbol, row.invoice_number),
      };
    })
    .filter((candidate) => candidate.remaining > CENT);
}

/** Prijate faktury, ktere jeste nejsou cele zaplacene (koncepty se neparuji). */
export function receivedCandidates(rows: ReceivedInvoiceRow[]): MatchCandidate[] {
  return rows
    .filter((row) => row.status !== 'paid' && row.status !== 'draft' && row.status !== 'cancelled')
    .map((row) => {
      const total = num(row.total_amount);
      return {
        kind: 'received_invoice' as const,
        id: row.id,
        number: row.invoice_number || '—',
        party: row.supplier_name || '',
        total,
        remaining: round2(total - num(row.paid_amount)),
        dueDate: row.due_date,
        symbols: symbolsOf(row.variable_symbol, row.invoice_number),
      };
    })
    .filter((candidate) => candidate.remaining > CENT);
}

/** Prijem se paruje s vydanou fakturou, vydaj s prijatou. */
export function kindForTransaction(type: 'credit' | 'debit'): MatchKind {
  return type === 'credit' ? 'issued_invoice' : 'received_invoice';
}

function sameAmount(a: number, b: number): boolean {
  return Math.abs(a - b) < CENT;
}

/**
 * Navrh sparovani jednoho pohybu. `alreadyMatched` je castka pohybu, ktera uz
 * sparovana je. Kdyz neni jista jedina faktura, nevraci nic: clovek vybere sam.
 */
export function suggestMatch(
  tx: TransactionLike,
  candidates: MatchCandidate[],
  alreadyMatched = 0,
): MatchSuggestion | null {
  const open = round2(num(tx.amount) - alreadyMatched);
  if (open <= CENT) return null;
  const pool = candidates.filter((c) => c.kind === kindForTransaction(tx.type));
  if (pool.length === 0) return null;

  const symbol = normalizeSymbol(tx.vs);
  if (symbol.length >= 3) {
    const bySymbol = pool.filter((c) => c.symbols.includes(symbol));
    const exact = bySymbol.filter((c) => sameAmount(c.remaining, open));
    if (exact.length === 1) return { candidate: exact[0], confidence: 'exact', amount: open };
    if (bySymbol.length === 1) {
      return { candidate: bySymbol[0], confidence: 'symbol', amount: Math.min(open, bySymbol[0].remaining) };
    }
    // vice faktur se stejnym symbolem a zadna nesedi castkou: nejiste, bez navrhu
    if (bySymbol.length > 1) return null;
  }

  const byAmount = pool.filter((c) => sameAmount(c.remaining, open));
  if (byAmount.length === 1) return { candidate: byAmount[0], confidence: 'amount', amount: open };
  if (byAmount.length > 1) {
    const payer = normalizeName(tx.counterparty_name || tx.description);
    if (payer.length >= 3) {
      const byName = byAmount.filter((c) => {
        const party = normalizeName(c.party);
        return party.length >= 3 && (payer.includes(party) || party.includes(payer));
      });
      if (byName.length === 1) return { candidate: byName[0], confidence: 'amount', amount: open };
    }
  }
  return null;
}

/** Poradi faktur v nabidce: navrzena, se shodnym symbolem, pak podle splatnosti. */
export function sortCandidates(
  candidates: MatchCandidate[],
  tx: TransactionLike,
  suggestion: MatchSuggestion | null,
): MatchCandidate[] {
  const symbol = normalizeSymbol(tx.vs);
  const rank = (c: MatchCandidate) => {
    if (suggestion && c.id === suggestion.candidate.id) return 0;
    if (symbol.length >= 3 && c.symbols.includes(symbol)) return 1;
    return 2;
  };
  return [...candidates].sort(
    (a, b) => rank(a) - rank(b) || String(a.dueDate ?? '9999').localeCompare(String(b.dueDate ?? '9999')),
  );
}

export interface PaymentResult {
  paidAmount: number;
  /** Faktura je cela uhrazena. */
  fullyPaid: boolean;
}

/** Stav uhrady po pripsani castky (kladna) nebo po zruseni sparovani (zaporna). */
export function applyPayment(total: number | string | null, paidBefore: number | string | null | undefined, delta: number): PaymentResult {
  const paidAmount = Math.max(0, round2(num(paidBefore) + delta));
  return { paidAmount, fullyPaid: paidAmount > CENT && paidAmount >= round2(num(total)) - CENT };
}

/** Stav vydane faktury podle uhrazene castky. */
export function issuedStatusAfter(result: PaymentResult): 'paid' | 'partial' | 'sent' {
  if (result.fullyPaid) return 'paid';
  return result.paidAmount > CENT ? 'partial' : 'sent';
}

/**
 * Stav prijate faktury podle uhrazene castky. Castecna uhrada stav nemeni;
 * po zruseni sparovani se zaplacena faktura vraci mezi schvalene.
 */
export function receivedStatusAfter(result: PaymentResult, currentStatus: string): string {
  if (result.fullyPaid) return 'paid';
  return currentStatus === 'paid' ? 'approved' : currentStatus;
}

/** Proc nejde castku zapocist; null = v poradku. */
export function validateMatchAmount(amount: number, txOpen: number, invoiceRemaining: number | null): string | null {
  if (!Number.isFinite(amount) || amount <= 0) return 'Zadejte částku větší než nula.';
  if (amount > txOpen + CENT) return 'Částka je vyšší než dosud nespárovaná část pohybu.';
  if (invoiceRemaining !== null && amount > invoiceRemaining + CENT) {
    return 'Částka je vyšší, než kolik na faktuře zbývá uhradit. Přeplatek spárujte zvlášť jako ruční příjem nebo náklad.';
  }
  return null;
}

// ---------------------------------------------------------------------------
// Duplicity pri importu vypisu
// ---------------------------------------------------------------------------

export interface FingerprintRow {
  date: string;
  type: 'credit' | 'debit';
  amount: number | string;
  vs?: string | null;
  counterparty_account?: string | null;
  counterparty_name?: string | null;
  reference?: string | null;
  description?: string | null;
}

/**
 * Otisk pohybu pro porovnani s tim, co uz v systemu je. Kdyz banka posila
 * referenci platby, rozhoduje ona; jinak datum, smer, castka, symbol, protiucet
 * a popis.
 */
export function transactionFingerprint(row: FingerprintRow): string {
  const base = [String(row.date).slice(0, 10), row.type, round2(num(row.amount)).toFixed(2)];
  const reference = String(row.reference ?? '').trim().toLowerCase();
  if (reference) return [...base, 'ref', reference].join('|');
  return [
    ...base,
    normalizeSymbol(row.vs),
    String(row.counterparty_account ?? '').replace(/\s+/g, '').toLowerCase(),
    normalizeName(row.counterparty_name),
    normalizeName(row.description),
  ].join('|');
}

/**
 * Rozdeli radky vypisu na nove a ty, ktere uz v systemu jsou. Pocita s tim,
 * ze dva shodne pohyby v jednom dni mohou byt opravdu dve platby: preskoci se
 * jen tolik radku, kolik jich se stejnym otiskem v systemu uz je.
 */
export function splitDuplicates<T extends FingerprintRow>(rows: T[], existing: FingerprintRow[]): { fresh: T[]; duplicates: T[] } {
  const counts = new Map<string, number>();
  for (const row of existing) {
    const key = transactionFingerprint(row);
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  const fresh: T[] = [];
  const duplicates: T[] = [];
  for (const row of rows) {
    const key = transactionFingerprint(row);
    const left = counts.get(key) ?? 0;
    if (left > 0) {
      counts.set(key, left - 1);
      duplicates.push(row);
    } else {
      fresh.push(row);
    }
  }
  return { fresh, duplicates };
}
