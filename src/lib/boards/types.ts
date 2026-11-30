/** Datové typy nástěnek úkolů (S32). Karta = řádek tabulky `tasks`. */

export interface Board {
  id: string;
  organization_id: string | null;
  name: string;
  description: string;
  color: string;
  visibility: 'org' | 'private';
  is_archived: boolean;
  position: number;
  created_by: string | null;
  created_at: string;
  /** Hlavní nástěnka organizace: leží na ní úkoly ze zbytku systému, sloupce = stavy úkolu (S34). */
  is_default?: boolean;
}

export interface BoardList {
  id: string;
  board_id: string;
  name: string;
  position: number;
  is_done_list: boolean;
  is_archived: boolean;
  /** Stav úkolu, kterému sloupec odpovídá (jen na hlavní nástěnce): karta ve sloupci má vždy tento stav. */
  status_key?: string | null;
}

export interface Label {
  id: string;
  board_id: string;
  name: string;
  color: string;
}

export interface Card {
  id: string;
  board_id: string | null;
  list_id: string | null;
  position: number;
  title: string;
  description: string;
  status: string;
  priority: string;
  assigned_to: string | null;
  member_ids: string[];
  label_ids: string[];
  created_by: string;
  due_date: string | null;
  due_time: string | null;
  start_date: string | null;
  completed_at: string | null;
  is_archived: boolean;
  is_template: boolean;
  cover_color: string | null;
  cover_url: string | null;
  checklist_total: number;
  checklist_done: number;
  comment_count: number;
  attachment_count: number;
  project_id: string | null;
  recurrence_parent_id: string | null;
  created_at: string;
  updated_at?: string;
}

export interface Checklist {
  id: string;
  task_id: string;
  name: string;
  position: number;
}

export interface ChecklistItem {
  id: string;
  checklist_id: string;
  task_id: string;
  text: string;
  is_done: boolean;
  position: number;
}

export interface CardComment {
  id: string;
  task_id: string;
  user_id: string | null;
  author_name: string;
  body: string;
  created_at: string;
  updated_at: string;
}

export interface Attachment {
  id: string;
  task_id: string;
  name: string;
  url: string;
  kind: 'file' | 'link';
  mime: string;
  size_bytes: number;
  storage_path: string | null;
  created_by: string | null;
  created_at: string;
}

export interface Activity {
  id: string;
  board_id: string;
  task_id: string | null;
  user_id: string | null;
  action: string;
  data: Record<string, unknown>;
  created_at: string;
}

export type RecurrenceFreq = 'daily' | 'weekly' | 'monthly' | 'yearly';

export interface Recurrence {
  task_id: string;
  board_id: string;
  freq: RecurrenceFreq;
  interval_n: number;
  weekdays_only: boolean;
  next_run: string | null;
  target_list_id: string | null;
  due_offset_days: number;
  is_active: boolean;
  last_run: string | null;
}

export interface Member {
  id: string;
  name: string;
  email: string;
}

// ------------------------------------------------------------ automatizace
export type AutomationTrigger =
  | { type: 'moved_to_list'; list_id: string }
  | { type: 'created_in_list'; list_id: string }
  | { type: 'completed' }
  | { type: 'checklists_completed' }
  | { type: 'label_added'; label_id: string };

export type AutomationAction =
  | { type: 'mark_done' }
  | { type: 'mark_open' }
  | { type: 'add_label'; label_id: string }
  | { type: 'remove_label'; label_id: string }
  | { type: 'add_member'; user_id: string }
  | { type: 'clear_members' }
  | { type: 'set_due_in_days'; days: number }
  | { type: 'clear_due' }
  | { type: 'move_to_list'; list_id: string; at: 'top' | 'bottom' }
  | { type: 'set_priority'; priority: string }
  | { type: 'add_checklist'; name: string; items: string[] }
  | { type: 'archive' };

export interface Automation {
  id: string;
  board_id: string;
  name: string;
  trigger: AutomationTrigger;
  actions: AutomationAction[];
  is_active: boolean;
  position: number;
}

/** Zástupná hodnota „ten, kdo akci provedl" u akce add_member. */
export const ACTOR = '__actor__';

// ------------------------------------------------------------ barvy
export const LABEL_COLORS: Record<string, { name: string; chip: string; dot: string }> = {
  green: { name: 'Zelená', chip: 'bg-emerald-400/25 text-emerald-200 border-emerald-400/30', dot: 'bg-[#10b981]' },
  yellow: { name: 'Žlutá', chip: 'bg-yellow-500/25 text-yellow-100 border-yellow-400/30', dot: 'bg-[#facc15]' },
  orange: { name: 'Oranžová', chip: 'bg-orange-400/25 text-orange-100 border-orange-400/30', dot: 'bg-[#f97316]' },
  red: { name: 'Červená', chip: 'bg-red-400/25 text-red-100 border-red-400/30', dot: 'bg-[#ef4444]' },
  purple: { name: 'Fialová', chip: 'bg-purple-500/25 text-purple-100 border-purple-400/30', dot: 'bg-[#a855f7]' },
  blue: { name: 'Modrá', chip: 'bg-blue-400/25 text-blue-100 border-blue-400/30', dot: 'bg-[#3b82f6]' },
  sky: { name: 'Azurová', chip: 'bg-sky-400/25 text-sky-100 border-sky-400/30', dot: 'bg-[#38bdf8]' },
  lime: { name: 'Limetková', chip: 'bg-lime-500/25 text-lime-100 border-lime-400/30', dot: 'bg-[#84cc16]' },
  pink: { name: 'Růžová', chip: 'bg-pink-500/25 text-pink-100 border-pink-400/30', dot: 'bg-[#ec4899]' },
  gray: { name: 'Šedá', chip: 'bg-slate-400/25 text-slate-100 border-slate-400/30', dot: 'bg-[#94a3b8]' },
};

export const BOARD_COLORS: Record<string, { name: string; bg: string; solid: string }> = {
  blue: { name: 'Modrá', bg: 'from-blue-700 to-blue-900', solid: 'bg-blue-600' },
  teal: { name: 'Tyrkysová', bg: 'from-teal-700 to-teal-900', solid: 'bg-teal-600' },
  green: { name: 'Zelená', bg: 'from-emerald-700 to-emerald-900', solid: 'bg-emerald-600' },
  orange: { name: 'Oranžová', bg: 'from-orange-600 to-orange-900', solid: 'bg-orange-600' },
  red: { name: 'Červená', bg: 'from-rose-700 to-rose-900', solid: 'bg-rose-600' },
  purple: { name: 'Fialová', bg: 'from-purple-700 to-purple-900', solid: 'bg-purple-600' },
  pink: { name: 'Růžová', bg: 'from-pink-700 to-pink-900', solid: 'bg-pink-600' },
  slate: { name: 'Šedá', bg: 'from-slate-600 to-slate-800', solid: 'bg-slate-600' },
};

export const PRIORITY_LABELS: Record<string, { label: string; cls: string }> = {
  low: { label: 'Nízká', cls: 'text-slate-400' },
  medium: { label: 'Střední', cls: 'text-amber-400' },
  high: { label: 'Vysoká', cls: 'text-orange-400' },
  urgent: { label: 'Urgentní', cls: 'text-red-400' },
};

/** Sloupce karty načítané pro nástěnku (bez těžkého popisu se obejít nejde — hledá se v něm). */
export const CARD_COLUMNS =
  'id, board_id, list_id, position, title, description, status, priority, assigned_to, member_ids, label_ids, ' +
  'created_by, due_date, due_time, start_date, completed_at, is_archived, is_template, cover_color, cover_url, ' +
  'checklist_total, checklist_done, comment_count, attachment_count, project_id, recurrence_parent_id, created_at, updated_at';
