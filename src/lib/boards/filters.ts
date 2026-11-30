import type { Card } from './types';

export type DueFilter = 'any' | 'none' | 'overdue' | 'today' | 'week' | 'done' | 'open';

export interface CardFilter {
  text: string;
  labelIds: string[];
  memberIds: string[];
  due: DueFilter;
  /** Id projektu, `'__none__'` = karty bez projektu, prázdné = nefiltrovat. */
  projectId: string;
}

export const EMPTY_FILTER: CardFilter = { text: '', labelIds: [], memberIds: [], due: 'any', projectId: '' };

export function isFilterActive(f: CardFilter): boolean {
  return f.text.trim() !== '' || f.labelIds.length > 0 || f.memberIds.length > 0 || f.due !== 'any' || f.projectId !== '';
}

export type DueState = 'none' | 'done' | 'overdue' | 'today' | 'soon' | 'later';

/** YYYY-MM-DD v místním čase. */
export function localDate(d: Date = new Date()): string {
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

export function addDays(date: string, days: number): string {
  const [y, m, d] = date.split('-').map(Number);
  return localDate(new Date(y, m - 1, d + days));
}

export function dueState(card: Pick<Card, 'due_date' | 'status'>, today: string): DueState {
  if (!card.due_date) return 'none';
  if (card.status === 'done') return 'done';
  if (card.due_date < today) return 'overdue';
  if (card.due_date === today) return 'today';
  if (card.due_date <= addDays(today, 2)) return 'soon';
  return 'later';
}

const norm = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

export function matchesFilter(card: Card, f: CardFilter, today: string): boolean {
  const q = norm(f.text.trim());
  if (q && !norm(card.title).includes(q) && !norm(card.description || '').includes(q)) return false;
  // štítky i členové: stačí shoda s kterýmkoli vybraným (jako v Trellu)
  if (f.labelIds.length > 0 && !f.labelIds.some(id => card.label_ids.includes(id))) return false;
  if (f.memberIds.length > 0) {
    const none = f.memberIds.includes('__none__') && card.member_ids.length === 0;
    if (!none && !f.memberIds.some(id => card.member_ids.includes(id))) return false;
  }
  if (f.projectId === '__none__' ? !!card.project_id : f.projectId !== '' && card.project_id !== f.projectId) return false;
  switch (f.due) {
    case 'none': return !card.due_date;
    case 'done': return card.status === 'done';
    case 'open': return card.status !== 'done';
    case 'overdue': return dueState(card, today) === 'overdue';
    case 'today': return dueState(card, today) === 'today';
    case 'week': return !!card.due_date && card.status !== 'done' && card.due_date <= addDays(today, 7);
    default: return true;
  }
}

export function formatDue(card: Pick<Card, 'due_date' | 'due_time'>): string {
  if (!card.due_date) return '';
  const [y, m, d] = card.due_date.split('-').map(Number);
  const date = new Date(y, m - 1, d);
  const sameYear = y === new Date().getFullYear();
  const txt = date.toLocaleDateString('cs-CZ', sameYear ? { day: 'numeric', month: 'numeric' } : { day: 'numeric', month: 'numeric', year: 'numeric' });
  return card.due_time ? `${txt} ${card.due_time.slice(0, 5)}` : txt;
}

/** „před 5 min“, „před 3 d“, starší jako datum. */
export function timeAgo(iso: string): string {
  const d = new Date(iso);
  const diff = (Date.now() - d.getTime()) / 1000;
  if (diff < 60) return 'právě teď';
  if (diff < 3600) return `před ${Math.floor(diff / 60)} min`;
  if (diff < 86400) return `před ${Math.floor(diff / 3600)} h`;
  if (diff < 7 * 86400) return `před ${Math.floor(diff / 86400)} d`;
  return d.toLocaleDateString('cs-CZ', { day: 'numeric', month: 'numeric', year: 'numeric' });
}
