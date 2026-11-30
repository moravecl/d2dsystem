import type { Recurrence, RecurrenceFreq } from './types';
import { localDate } from './filters';

const FORMS: Record<RecurrenceFreq, [string, string, string]> = {
  daily: ['každý den', 'každé {n} dny', 'každých {n} dní'],
  weekly: ['každý týden', 'každé {n} týdny', 'každých {n} týdnů'],
  monthly: ['každý měsíc', 'každé {n} měsíce', 'každých {n} měsíců'],
  yearly: ['každý rok', 'každé {n} roky', 'každých {n} let'],
};

export function describeRecurrence(r: Pick<Recurrence, 'freq' | 'interval_n' | 'weekdays_only'>): string {
  const n = Math.max(1, r.interval_n || 1);
  const forms = FORMS[r.freq] || FORMS.weekly;
  const base = n === 1 ? forms[0] : (n >= 2 && n <= 4 ? forms[1] : forms[2]).replace('{n}', String(n));
  return r.weekdays_only && r.freq === 'daily' ? `${base} (jen pracovní dny)` : base;
}

/** Další výskyt po daném datu — stejná pravidla jako SQL funkce spawn_recurring_tasks. */
export function nextRun(date: string, freq: RecurrenceFreq, intervalN: number): string {
  const n = Math.max(1, intervalN || 1);
  const [y, m, d] = date.split('-').map(Number);
  switch (freq) {
    case 'daily': return localDate(new Date(y, m - 1, d + n));
    case 'weekly': return localDate(new Date(y, m - 1, d + 7 * n));
    case 'monthly': {
      // konec měsíce se ořízne (31. 1. → 28. 2.), stejně jako v Postgresu
      const target = new Date(y, m - 1 + n, 1);
      const last = new Date(target.getFullYear(), target.getMonth() + 1, 0).getDate();
      return localDate(new Date(target.getFullYear(), target.getMonth(), Math.min(d, last)));
    }
    case 'yearly': {
      const last = new Date(y + n, m, 0).getDate();
      return localDate(new Date(y + n, m - 1, Math.min(d, last)));
    }
  }
}

/** Prvních `count` výskytů od data `start` včetně (víkendy přeskočí, je-li to zapnuté). */
export function previewRuns(start: string, freq: RecurrenceFreq, intervalN: number, weekdaysOnly: boolean, count = 4): string[] {
  const out: string[] = [];
  let cur = start;
  let guard = 0;
  while (out.length < count && guard < 400) {
    guard++;
    const [y, m, d] = cur.split('-').map(Number);
    const dow = new Date(y, m - 1, d).getDay();
    if (!(weekdaysOnly && (dow === 0 || dow === 6))) out.push(cur);
    cur = nextRun(cur, freq, intervalN);
  }
  return out;
}
