/**
 * Stavy vydaných faktur – jedno místo pro pravidla, podle kterých se
 * počítá splatnost a co se započítává do součtů.
 *
 * Stav "overdue" se do databáze nikde nezapisuje, proto se splatnost
 * odvozuje z data splatnosti (filtr "Po splatnosti" byl dřív vždy prázdný).
 */

interface InvoiceLike {
  status: string;
  due_date?: string | null;
}

/** Dnešní datum v místním čase jako YYYY-MM-DD (porovnává se s datem splatnosti bez času). */
export function todayIsoDate(now: Date = new Date()): string {
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

/** Faktura je po splatnosti: je vystavená, není celá zaplacená a datum splatnosti už minulo. */
export function isInvoiceOverdue(inv: InvoiceLike, today: string = todayIsoDate()): boolean {
  if (inv.status === 'overdue') return true;
  if (inv.status !== 'sent' && inv.status !== 'partial') return false;
  if (!inv.due_date) return false;
  return inv.due_date.slice(0, 10) < today;
}

/** Do součtů (fakturováno, počty) se nepočítají koncepty ani stornované doklady. */
export function countsInTotals(inv: { status: string }): boolean {
  return inv.status !== 'draft' && inv.status !== 'cancelled';
}
