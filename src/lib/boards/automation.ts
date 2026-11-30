import type { Automation, AutomationAction, AutomationTrigger, BoardList, Card, Label, Member } from './types';
import { ACTOR } from './types';
import { addDays } from './filters';

/** Událost na kartě, na kterou mohou reagovat pravidla nástěnky. */
export type BoardEvent =
  | { type: 'card_moved'; fromListId: string | null; toListId: string }
  | { type: 'card_created'; listId: string }
  | { type: 'card_completed' }
  /** Karta vrácená mezi nedokončené (odškrtnutí zrušeno). */
  | { type: 'card_reopened' }
  | { type: 'checklists_completed' }
  | { type: 'label_added'; labelId: string };

export interface AutomationContext {
  lists: BoardList[];
  automations: Automation[];
  actorId: string;
  today: string;
}

export interface AutomationPlan {
  /** Dodatečné změny sloupců karty (nad rámec akce uživatele). */
  patch: Partial<Card>;
  /** Pravidlo kartu přesunulo — kam ji zařadit v cílovém sloupci. */
  moveTo: { listId: string; at: 'top' | 'bottom' } | null;
  newChecklists: { name: string; items: string[] }[];
  /** Názvy pravidel, která se uplatnila (do historie karty). */
  fired: string[];
}

const MAX_STEPS = 12;

function matches(trigger: AutomationTrigger, ev: BoardEvent): boolean {
  switch (trigger.type) {
    case 'moved_to_list': return ev.type === 'card_moved' && ev.toListId === trigger.list_id;
    case 'created_in_list': return ev.type === 'card_created' && (!trigger.list_id || ev.listId === trigger.list_id);
    case 'completed': return ev.type === 'card_completed';
    case 'checklists_completed': return ev.type === 'checklists_completed';
    case 'label_added': return ev.type === 'label_added' && ev.labelId === trigger.label_id;
    default: return false;
  }
}

/**
 * Vyhodnotí pravidla nástěnky pro kartu a událost. Čistá funkce:
 * `card` je stav karty PO akci uživatele (např. už s novým list_id),
 * výsledkem je plán dalších změn. Akce pravidel mohou vyvolat navazující
 * události (přesun → „přesunuto do sloupce", dokončení → „dokončeno"),
 * každé pravidlo se ale v jednom řetězu uplatní nejvýš jednou.
 */
export function planAutomation(card: Card, event: BoardEvent, ctx: AutomationContext): AutomationPlan {
  const state: Card = { ...card, label_ids: [...card.label_ids], member_ids: [...card.member_ids] };
  const plan: AutomationPlan = { patch: {}, moveTo: null, newChecklists: [], fired: [] };
  const firedIds = new Set<string>();
  const queue: BoardEvent[] = [event];
  const rules = ctx.automations.filter(a => a.is_active).sort((a, b) => a.position - b.position);
  const listById = new Map(ctx.lists.map(l => [l.id, l]));

  const apply = (action: AutomationAction) => {
    switch (action.type) {
      case 'mark_done':
        if (state.status !== 'done') { state.status = 'done'; queue.push({ type: 'card_completed' }); }
        break;
      case 'mark_open':
        if (state.status === 'done') { state.status = 'todo'; queue.push({ type: 'card_reopened' }); }
        break;
      case 'add_label':
        if (action.label_id && !state.label_ids.includes(action.label_id)) {
          state.label_ids.push(action.label_id);
          queue.push({ type: 'label_added', labelId: action.label_id });
        }
        break;
      case 'remove_label':
        state.label_ids = state.label_ids.filter(id => id !== action.label_id);
        break;
      case 'add_member': {
        const uid = action.user_id === ACTOR ? ctx.actorId : action.user_id;
        if (uid && !state.member_ids.includes(uid)) state.member_ids.push(uid);
        break;
      }
      case 'clear_members':
        state.member_ids = [];
        break;
      case 'set_due_in_days':
        state.due_date = addDays(ctx.today, Math.max(0, Math.round(action.days || 0)));
        break;
      case 'clear_due':
        state.due_date = null;
        state.due_time = null;
        break;
      case 'move_to_list': {
        const target = listById.get(action.list_id);
        if (target && !target.is_archived && state.list_id !== target.id) {
          const from = state.list_id;
          state.list_id = target.id;
          plan.moveTo = { listId: target.id, at: action.at === 'top' ? 'top' : 'bottom' };
          queue.push({ type: 'card_moved', fromListId: from, toListId: target.id });
        }
        break;
      }
      case 'set_priority':
        if (action.priority) state.priority = action.priority;
        break;
      case 'add_checklist':
        plan.newChecklists.push({ name: action.name || 'Checklist', items: (action.items || []).filter(Boolean) });
        break;
      case 'archive':
        state.is_archived = true;
        break;
    }
  };

  // Hlavní nástěnka: sloupec = stav úkolu. Stav změněný jinak než přesunem
  // (odškrtnutí, pravidlo) proto kartu přesune do sloupce toho stavu — stejně to dělá databáze.
  const followStatus = () => {
    const target = ctx.lists.find(l => l.status_key && l.status_key === state.status && !l.is_archived);
    if (target && state.list_id !== target.id) apply({ type: 'move_to_list', list_id: target.id, at: 'top' });
  };
  const enterList = (list: BoardList | undefined, from: BoardList | undefined) => {
    if (!list) return;
    if (list.status_key) {
      if (list.status_key === 'done') apply({ type: 'mark_done' });
      else state.status = list.status_key;
    } else if (list.is_done_list) apply({ type: 'mark_done' });
    else if (from?.is_done_list) apply({ type: 'mark_open' });
  };

  let steps = 0;
  while (queue.length > 0 && steps < MAX_STEPS) {
    steps++;
    const ev = queue.shift()!;

    // vestavěné: sloupec dokončených a sloupce se stavem
    if (ev.type === 'card_moved') {
      enterList(listById.get(ev.toListId), ev.fromListId ? listById.get(ev.fromListId) : undefined);
    } else if (ev.type === 'card_created') {
      enterList(listById.get(ev.listId), undefined);
    } else if (ev.type === 'card_completed' || ev.type === 'card_reopened') {
      followStatus();
    }

    for (const rule of rules) {
      if (firedIds.has(rule.id) || !matches(rule.trigger, ev)) continue;
      firedIds.add(rule.id);
      plan.fired.push(rule.name || 'Pravidlo');
      for (const action of rule.actions) apply(action);
    }
  }

  const same = (a: string[], b: string[]) => a.length === b.length && a.every((v, i) => v === b[i]);
  if (state.status !== card.status) plan.patch.status = state.status;
  if (!same(state.label_ids, card.label_ids)) plan.patch.label_ids = state.label_ids;
  if (!same(state.member_ids, card.member_ids)) plan.patch.member_ids = state.member_ids;
  if (state.due_date !== card.due_date) plan.patch.due_date = state.due_date;
  if (state.due_time !== card.due_time) plan.patch.due_time = state.due_time;
  if (state.list_id !== card.list_id) plan.patch.list_id = state.list_id;
  if (state.priority !== card.priority) plan.patch.priority = state.priority;
  if (state.is_archived !== card.is_archived) plan.patch.is_archived = state.is_archived;
  return plan;
}

// ------------------------------------------------------------ popisy pro UI
export function describeTrigger(t: AutomationTrigger, lists: BoardList[], labels: Label[]): string {
  const list = (id: string) => lists.find(l => l.id === id)?.name || '(smazaný sloupec)';
  switch (t.type) {
    case 'moved_to_list': return `karta se přesune do sloupce „${list(t.list_id)}"`;
    case 'created_in_list': return t.list_id ? `karta vznikne ve sloupci „${list(t.list_id)}"` : 'vznikne nová karta';
    case 'completed': return 'karta se označí jako dokončená';
    case 'checklists_completed': return 'se odškrtnou všechny položky checklistů';
    case 'label_added': return `karta dostane štítek „${labels.find(l => l.id === t.label_id)?.name || 'bez názvu'}"`;
  }
}

export function describeAction(a: AutomationAction, lists: BoardList[], labels: Label[], members: Member[]): string {
  const list = (id: string) => lists.find(l => l.id === id)?.name || '(smazaný sloupec)';
  const label = (id: string) => labels.find(l => l.id === id)?.name || 'bez názvu';
  switch (a.type) {
    case 'mark_done': return 'označit jako dokončenou';
    case 'mark_open': return 'vrátit mezi nedokončené';
    case 'add_label': return `přidat štítek „${label(a.label_id)}"`;
    case 'remove_label': return `odebrat štítek „${label(a.label_id)}"`;
    case 'add_member': return a.user_id === ACTOR ? 'přidat mě jako člena' : `přidat člena ${members.find(m => m.id === a.user_id)?.name || '(neznámý)'}`;
    case 'clear_members': return 'odebrat všechny členy';
    case 'set_due_in_days': return a.days === 0 ? 'nastavit termín na dnešek' : `nastavit termín za ${a.days} ${a.days === 1 ? 'den' : a.days < 5 ? 'dny' : 'dní'}`;
    case 'clear_due': return 'zrušit termín';
    case 'move_to_list': return `přesunout ${a.at === 'top' ? 'nahoru' : 'na konec'} sloupce „${list(a.list_id)}"`;
    case 'set_priority': return `nastavit prioritu ${a.priority}`;
    case 'add_checklist': return `přidat checklist „${a.name}" (${a.items.length} položek)`;
    case 'archive': return 'archivovat kartu';
  }
}
