import { supabase } from '../supabase';
import {
  CARD_COLUMNS,
  type Activity, type Attachment, type Automation, type Board, type BoardList, type Card, type CardComment,
  type Checklist, type ChecklistItem, type Label, type Member, type Recurrence,
} from './types';
import { GAP } from './position';

/** Chyba z databáze s česky popsaným kontextem. */
function check(error: { message: string; code?: string } | null, what: string): void {
  if (error) throw new Error(`${what}: ${error.message}`);
}

/** Nástěnky ještě nejsou v databázi (migrace S32 neproběhla). */
export function isMissingSchema(err: unknown): boolean {
  const msg = String((err as { message?: string })?.message || err || '');
  return /task_boards|PGRST205|42P01|schema cache/i.test(msg);
}

// ============================================================ členové organizace
export async function loadOrgMembers(orgId: string): Promise<Member[]> {
  const { data: mem, error } = await supabase.from('organization_members').select('user_id').eq('organization_id', orgId);
  check(error, 'Načtení členů organizace');
  const ids = (mem || []).map(m => m.user_id as string);
  if (ids.length === 0) return [];
  const { data: profiles, error: pErr } = await supabase.from('profiles').select('id, display_name, email').in('id', ids);
  check(pErr, 'Načtení profilů');
  return ((profiles || []) as { id: string; display_name: string | null; email: string | null }[])
    .map(p => ({ id: p.id, name: p.display_name || p.email || 'Uživatel', email: p.email || '' }))
    .sort((a, b) => a.name.localeCompare(b.name, 'cs'));
}

// ============================================================ nástěnky
export async function listBoards(): Promise<Board[]> {
  const { data, error } = await supabase.from('task_boards').select('*').order('position').order('created_at');
  check(error, 'Načtení nástěnek');
  // hlavní nástěnka vždy první
  return ((data || []) as Board[]).sort((a, b) => Number(!!b.is_default) - Number(!!a.is_default));
}

/**
 * Hlavní nástěnka organizace (úkoly ze zbytku systému). Databáze ji založí, pokud ještě není.
 * Vrací její id; `'missing'`, když databáze sloučení úkolů s nástěnkami ještě neumí (migrace S34).
 */
export async function ensureDefaultBoard(): Promise<string | 'missing' | null> {
  const { data, error } = await supabase.rpc('ensure_default_task_board');
  if (error) {
    if (/PGRST202|42883|ensure_default_task_board|schema cache/i.test(`${error.code || ''} ${error.message}`)) return 'missing';
    throw new Error(`Hlavní nástěnka: ${error.message}`);
  }
  return (data as string | null) || null;
}

export async function createBoard(
  input: { name: string; color: string; visibility: 'org' | 'private'; description?: string },
  userId: string, memberIds: string[], listNames: string[], doneListName?: string,
): Promise<Board> {
  const { data, error } = await supabase.from('task_boards')
    .insert({ name: input.name, color: input.color, visibility: input.visibility, description: input.description || '', created_by: userId, position: Date.now() / 1000 })
    .select('*').single();
  check(error, 'Založení nástěnky');
  const board = data as Board;
  if (input.visibility === 'private' && memberIds.length > 0) {
    const { error: mErr } = await supabase.from('task_board_members')
      .insert(memberIds.filter(id => id !== userId).map(id => ({ board_id: board.id, user_id: id })));
    check(mErr, 'Uložení členů nástěnky');
  }
  if (listNames.length > 0) {
    const { error: lErr } = await supabase.from('task_lists').insert(
      listNames.map((name, i) => ({ board_id: board.id, name, position: (i + 1) * GAP, is_done_list: name === doneListName })));
    check(lErr, 'Založení sloupců');
  }
  return board;
}

export async function updateBoard(id: string, patch: Partial<Board>): Promise<void> {
  const { error } = await supabase.from('task_boards').update({ ...patch, updated_at: new Date().toISOString() }).eq('id', id);
  check(error, 'Uložení nástěnky');
}

export async function listBoardMemberIds(boardId: string): Promise<string[]> {
  const { data, error } = await supabase.from('task_board_members').select('user_id').eq('board_id', boardId);
  check(error, 'Načtení členů nástěnky');
  return (data || []).map(r => r.user_id as string);
}

export async function setBoardMembers(boardId: string, memberIds: string[]): Promise<void> {
  const current = await listBoardMemberIds(boardId);
  const toAdd = memberIds.filter(id => !current.includes(id));
  const toRemove = current.filter(id => !memberIds.includes(id));
  if (toRemove.length > 0) {
    const { error } = await supabase.from('task_board_members').delete().eq('board_id', boardId).in('user_id', toRemove);
    check(error, 'Odebrání členů nástěnky');
  }
  if (toAdd.length > 0) {
    const { error } = await supabase.from('task_board_members').insert(toAdd.map(id => ({ board_id: boardId, user_id: id })));
    check(error, 'Přidání členů nástěnky');
  }
}

/** Všechny řádky dotazu po stránkách (server vrací nejvýš 1000 řádků na dotaz). */
async function fetchAll<T>(page: (from: number, to: number) => PromiseLike<{ data: unknown; error: { message: string } | null }>, what: string): Promise<T[]> {
  const SIZE = 1000;
  const out: T[] = [];
  for (let from = 0; from < 20000; from += SIZE) {
    const { data, error } = await page(from, from + SIZE - 1);
    check(error, what);
    const rows = (data || []) as T[];
    out.push(...rows);
    if (rows.length < SIZE) break;
  }
  return out;
}

/**
 * Trvale smaže nástěnku i s kartami. Nejdřív nástěnku (smí jen autor nebo správce) —
 * kdyby ji databáze smazat nedovolila, karty musí zůstat.
 */
export async function deleteBoard(boardId: string): Promise<void> {
  const cards = await fetchAll<{ id: string }>(
    (from, to) => supabase.from('tasks').select('id').eq('board_id', boardId).order('id').range(from, to), 'Načtení karet nástěnky');
  const { data, error } = await supabase.from('task_boards').delete().eq('id', boardId).select('id');
  check(error, 'Smazání nástěnky');
  if (!data || data.length === 0) throw new Error('Nástěnku může smazat jen ten, kdo ji založil, nebo správce.');
  for (let i = 0; i < cards.length; i += 200) {
    const { error: cErr } = await supabase.from('tasks').delete().in('id', cards.slice(i, i + 200).map(c => c.id));
    check(cErr, 'Smazání karet nástěnky');
  }
}

export interface BoardData {
  board: Board;
  lists: BoardList[];
  cards: Card[];
  labels: Label[];
  automations: Automation[];
  boardMemberIds: string[];
}

export async function loadBoardData(boardId: string): Promise<BoardData | null> {
  const [bRes, lRes, cards, lbRes, aRes, mRes] = await Promise.all([
    supabase.from('task_boards').select('*').eq('id', boardId).maybeSingle(),
    supabase.from('task_lists').select('*').eq('board_id', boardId).eq('is_archived', false).order('position'),
    fetchAll<Card>((from, to) => supabase.from('tasks').select(CARD_COLUMNS).eq('board_id', boardId).eq('is_archived', false).eq('is_template', false)
      .order('position').order('id').range(from, to), 'Načtení karet'),
    supabase.from('task_labels').select('*').eq('board_id', boardId).order('created_at'),
    supabase.from('task_automations').select('*').eq('board_id', boardId).order('position'),
    supabase.from('task_board_members').select('user_id').eq('board_id', boardId),
  ]);
  check(bRes.error, 'Načtení nástěnky');
  if (!bRes.data) return null;
  check(lRes.error, 'Načtení sloupců');
  check(lbRes.error, 'Načtení štítků');
  check(aRes.error, 'Načtení automatizací');
  return {
    board: bRes.data as Board,
    lists: (lRes.data || []) as BoardList[],
    cards,
    labels: (lbRes.data || []) as Label[],
    automations: (aRes.data || []) as Automation[],
    boardMemberIds: (mRes.data || []).map(r => r.user_id as string),
  };
}

export async function loadArchived(boardId: string): Promise<{ cards: Card[]; lists: BoardList[] }> {
  const [cRes, lRes] = await Promise.all([
    supabase.from('tasks').select(CARD_COLUMNS).eq('board_id', boardId).eq('is_archived', true).order('updated_at', { ascending: false }).limit(500),
    supabase.from('task_lists').select('*').eq('board_id', boardId).eq('is_archived', true).order('position'),
  ]);
  check(cRes.error, 'Načtení archivu karet');
  check(lRes.error, 'Načtení archivu sloupců');
  return { cards: (cRes.data || []) as unknown as Card[], lists: (lRes.data || []) as BoardList[] };
}

export async function loadTemplates(boardId: string): Promise<Card[]> {
  const { data, error } = await supabase.from('tasks').select(CARD_COLUMNS).eq('board_id', boardId).eq('is_template', true).eq('is_archived', false).order('title');
  check(error, 'Načtení šablon');
  return (data || []) as unknown as Card[];
}

// ============================================================ sloupce
export async function createList(boardId: string, name: string, position: number): Promise<BoardList> {
  const { data, error } = await supabase.from('task_lists').insert({ board_id: boardId, name, position }).select('*').single();
  check(error, 'Založení sloupce');
  return data as BoardList;
}

export async function updateList(id: string, patch: Partial<BoardList>): Promise<void> {
  const { error } = await supabase.from('task_lists').update(patch).eq('id', id);
  check(error, 'Uložení sloupce');
}

export async function deleteList(id: string): Promise<void> {
  const { error: cErr } = await supabase.from('tasks').delete().eq('list_id', id);
  check(cErr, 'Smazání karet sloupce');
  const { error } = await supabase.from('task_lists').delete().eq('id', id);
  check(error, 'Smazání sloupce');
}

// ============================================================ štítky
export async function createLabel(boardId: string, name: string, color: string): Promise<Label> {
  const { data, error } = await supabase.from('task_labels').insert({ board_id: boardId, name, color }).select('*').single();
  check(error, 'Založení štítku');
  return data as Label;
}

export async function updateLabel(id: string, patch: Partial<Label>): Promise<void> {
  const { error } = await supabase.from('task_labels').update(patch).eq('id', id);
  check(error, 'Uložení štítku');
}

export async function deleteLabel(label: Label): Promise<void> {
  const { data, error } = await supabase.from('tasks').select('id, label_ids').eq('board_id', label.board_id).contains('label_ids', [label.id]);
  check(error, 'Načtení karet se štítkem');
  for (const row of (data || []) as { id: string; label_ids: string[] }[]) {
    await supabase.from('tasks').update({ label_ids: row.label_ids.filter(id => id !== label.id) }).eq('id', row.id);
  }
  const { error: dErr } = await supabase.from('task_labels').delete().eq('id', label.id);
  check(dErr, 'Smazání štítku');
}

// ============================================================ karty
export async function createCard(row: Partial<Card> & { title: string; created_by: string }): Promise<Card> {
  const { data, error } = await supabase.from('tasks')
    .insert({ status: 'todo', priority: 'medium', description: '', ...row })
    .select(CARD_COLUMNS).single();
  check(error, 'Založení karty');
  return data as unknown as Card;
}

export async function updateCard(id: string, patch: Partial<Card>): Promise<void> {
  const { error } = await supabase.from('tasks').update({ ...patch, updated_at: new Date().toISOString() }).eq('id', id);
  check(error, 'Uložení karty');
}

export async function deleteCard(id: string): Promise<void> {
  const { error } = await supabase.from('tasks').delete().eq('id', id);
  check(error, 'Smazání karty');
}

export async function getCard(id: string): Promise<Card | null> {
  const { data, error } = await supabase.from('tasks').select(CARD_COLUMNS).eq('id', id).maybeSingle();
  check(error, 'Načtení karty');
  return (data as unknown as Card) || null;
}

/** Zápis do historie; selhání historie nesmí shodit akci uživatele. */
export function logActivity(boardId: string | null, taskId: string | null, action: string, data: Record<string, unknown> = {}): void {
  if (!boardId) return;
  supabase.from('task_activity').insert({ board_id: boardId, task_id: taskId, action, data }).then(() => undefined, () => undefined);
}

// ============================================================ detail karty
export interface CardDetail {
  checklists: Checklist[];
  items: ChecklistItem[];
  comments: CardComment[];
  attachments: Attachment[];
  activity: Activity[];
  recurrence: Recurrence | null;
}

export async function loadCardDetail(cardId: string): Promise<CardDetail> {
  const [clRes, itRes, coRes, atRes, acRes, reRes] = await Promise.all([
    supabase.from('task_checklists').select('*').eq('task_id', cardId).order('position'),
    supabase.from('task_checklist_items').select('*').eq('task_id', cardId).order('position'),
    supabase.from('task_comments').select('*').eq('task_id', cardId).order('created_at', { ascending: false }),
    supabase.from('task_attachments').select('*').eq('task_id', cardId).order('created_at', { ascending: false }),
    supabase.from('task_activity').select('*').eq('task_id', cardId).order('created_at', { ascending: false }).limit(60),
    supabase.from('task_recurrences').select('*').eq('task_id', cardId).maybeSingle(),
  ]);
  check(clRes.error, 'Načtení checklistů');
  check(itRes.error, 'Načtení položek');
  check(coRes.error, 'Načtení komentářů');
  check(atRes.error, 'Načtení příloh');
  return {
    checklists: (clRes.data || []) as Checklist[],
    items: (itRes.data || []) as ChecklistItem[],
    comments: (coRes.data || []) as CardComment[],
    attachments: (atRes.data || []) as Attachment[],
    activity: (acRes.data || []) as Activity[],
    recurrence: (reRes.data as Recurrence | null) || null,
  };
}

export async function createChecklist(taskId: string, name: string, position: number, items: string[] = []): Promise<Checklist> {
  const { data, error } = await supabase.from('task_checklists').insert({ task_id: taskId, name, position }).select('*').single();
  check(error, 'Založení checklistu');
  const cl = data as Checklist;
  if (items.length > 0) {
    const { error: iErr } = await supabase.from('task_checklist_items')
      .insert(items.map((text, i) => ({ checklist_id: cl.id, task_id: taskId, text, position: (i + 1) * GAP })));
    check(iErr, 'Založení položek checklistu');
  }
  return cl;
}

export async function updateChecklist(id: string, patch: Partial<Checklist>): Promise<void> {
  const { error } = await supabase.from('task_checklists').update(patch).eq('id', id);
  check(error, 'Uložení checklistu');
}

export async function deleteChecklist(id: string): Promise<void> {
  const { error } = await supabase.from('task_checklists').delete().eq('id', id);
  check(error, 'Smazání checklistu');
}

export async function createChecklistItem(checklistId: string, taskId: string, text: string, position: number): Promise<ChecklistItem> {
  const { data, error } = await supabase.from('task_checklist_items').insert({ checklist_id: checklistId, task_id: taskId, text, position }).select('*').single();
  check(error, 'Přidání položky');
  return data as ChecklistItem;
}

export async function updateChecklistItem(id: string, patch: Partial<ChecklistItem>): Promise<void> {
  const { error } = await supabase.from('task_checklist_items').update(patch).eq('id', id);
  check(error, 'Uložení položky');
}

export async function deleteChecklistItem(id: string): Promise<void> {
  const { error } = await supabase.from('task_checklist_items').delete().eq('id', id);
  check(error, 'Smazání položky');
}

export async function addComment(taskId: string, body: string, userId: string, authorName: string): Promise<CardComment> {
  const { data, error } = await supabase.from('task_comments').insert({ task_id: taskId, body, user_id: userId, author_name: authorName }).select('*').single();
  check(error, 'Uložení komentáře');
  return data as CardComment;
}

export async function updateComment(id: string, body: string): Promise<void> {
  const { error } = await supabase.from('task_comments').update({ body, updated_at: new Date().toISOString() }).eq('id', id);
  check(error, 'Uložení komentáře');
}

export async function deleteComment(id: string): Promise<void> {
  const { error } = await supabase.from('task_comments').delete().eq('id', id);
  check(error, 'Smazání komentáře');
}

const MAX_FILE = 50 * 1024 * 1024;

export async function uploadAttachment(taskId: string, file: File, userId: string): Promise<Attachment> {
  if (file.size > MAX_FILE) throw new Error('Soubor je větší než 50 MB.');
  const safe = file.name.normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-zA-Z0-9_.-]/g, '_');
  const path = `tasks/${taskId}/${Date.now()}_${safe}`;
  const { error: upErr } = await supabase.storage.from('uploads').upload(path, file);
  check(upErr, 'Nahrání souboru');
  const { data: urlData } = supabase.storage.from('uploads').getPublicUrl(path);
  const { data, error } = await supabase.from('task_attachments').insert({
    task_id: taskId, name: file.name, url: urlData.publicUrl, kind: 'file', mime: file.type || '', size_bytes: file.size,
    storage_path: path, created_by: userId,
  }).select('*').single();
  check(error, 'Uložení přílohy');
  return data as Attachment;
}

export async function addLinkAttachment(taskId: string, url: string, name: string, userId: string): Promise<Attachment> {
  const { data, error } = await supabase.from('task_attachments')
    .insert({ task_id: taskId, name: name || url, url, kind: 'link', created_by: userId }).select('*').single();
  check(error, 'Uložení odkazu');
  return data as Attachment;
}

export async function deleteAttachment(a: Attachment): Promise<void> {
  if (a.storage_path) await supabase.storage.from('uploads').remove([a.storage_path]);
  const { error } = await supabase.from('task_attachments').delete().eq('id', a.id);
  check(error, 'Smazání přílohy');
}

// ============================================================ opakování, automatizace
export async function saveRecurrence(r: Recurrence): Promise<void> {
  const { error } = await supabase.from('task_recurrences').upsert(r, { onConflict: 'task_id' });
  check(error, 'Uložení opakování');
}

export async function deleteRecurrence(taskId: string): Promise<void> {
  const { error } = await supabase.from('task_recurrences').delete().eq('task_id', taskId);
  check(error, 'Zrušení opakování');
}

/** Založí karty, jejichž opakování už mělo proběhnout (totéž dělá denně pg_cron). */
export async function spawnRecurring(): Promise<number> {
  const { data, error } = await supabase.rpc('spawn_recurring_tasks');
  if (error) return 0;
  return Number(data) || 0;
}

export async function saveAutomation(a: Partial<Automation> & { board_id: string }): Promise<Automation> {
  if (a.id) {
    const { data, error } = await supabase.from('task_automations')
      .update({ name: a.name, trigger: a.trigger, actions: a.actions, is_active: a.is_active }).eq('id', a.id).select('*').single();
    check(error, 'Uložení pravidla');
    return data as Automation;
  }
  const { data, error } = await supabase.from('task_automations')
    .insert({ board_id: a.board_id, name: a.name || '', trigger: a.trigger, actions: a.actions, is_active: a.is_active ?? true, position: Date.now() / 1000 })
    .select('*').single();
  check(error, 'Uložení pravidla');
  return data as Automation;
}

export async function deleteAutomation(id: string): Promise<void> {
  const { error } = await supabase.from('task_automations').delete().eq('id', id);
  check(error, 'Smazání pravidla');
}

// ============================================================ kopie, šablony
export interface CopyOptions {
  title: string;
  boardId: string | null;
  listId: string | null;
  position: number;
  userId: string;
  keepChecklists: boolean;
  keepLabels: boolean;
  keepMembers: boolean;
  keepDue: boolean;
  asTemplate?: boolean;
}

/** Kopie karty (i mezi nástěnkami — štítky se přenášejí jen v rámci téže nástěnky). */
export async function copyCard(source: Card, o: CopyOptions): Promise<Card> {
  const sameBoard = source.board_id === o.boardId;
  const created = await createCard({
    title: o.title, description: source.description, priority: source.priority, created_by: o.userId,
    board_id: o.boardId, list_id: o.listId, position: o.position,
    label_ids: o.keepLabels && sameBoard ? source.label_ids : [],
    member_ids: o.keepMembers ? source.member_ids : [],
    due_date: o.keepDue ? source.due_date : null, due_time: o.keepDue ? source.due_time : null,
    cover_color: source.cover_color, project_id: source.project_id, is_template: !!o.asTemplate,
  });
  if (o.keepChecklists) {
    const [clRes, itRes] = await Promise.all([
      supabase.from('task_checklists').select('*').eq('task_id', source.id).order('position'),
      supabase.from('task_checklist_items').select('*').eq('task_id', source.id).order('position'),
    ]);
    for (const cl of (clRes.data || []) as Checklist[]) {
      const items = ((itRes.data || []) as ChecklistItem[]).filter(i => i.checklist_id === cl.id).map(i => i.text);
      await createChecklist(created.id, cl.name, cl.position, items);
    }
  }
  return created;
}

// ============================================================ moje úkoly
export interface MyCard extends Card {
  board_name: string | null;
  project_name: string | null;
}

export async function loadMyCards(userId: string): Promise<MyCard[]> {
  const { data, error } = await supabase.from('tasks')
    .select(`${CARD_COLUMNS}, task_boards(name), projects(project_name)`)
    .or(`member_ids.cs.{${userId}},assigned_to.eq.${userId}`)
    .neq('status', 'done').eq('is_archived', false).eq('is_template', false)
    .order('due_date', { ascending: true, nullsFirst: false }).limit(300);
  check(error, 'Načtení mých úkolů');
  return ((data || []) as unknown as (Card & { task_boards: { name: string } | null; projects: { project_name: string } | null })[])
    .map(r => ({ ...r, board_name: r.task_boards?.name || null, project_name: r.projects?.project_name || null }));
}

export async function listProjectsLite(): Promise<{ id: string; project_name: string }[]> {
  const { data } = await supabase.from('projects').select('id, project_name').order('project_name').limit(2000);
  return (data || []) as { id: string; project_name: string }[];
}

// ============================================================ přesun a kopie mezi nástěnkami
export async function listListsOfBoard(boardId: string): Promise<BoardList[]> {
  const { data, error } = await supabase.from('task_lists').select('*').eq('board_id', boardId).eq('is_archived', false).order('position');
  check(error, 'Načtení sloupců');
  return (data || []) as BoardList[];
}

/** Pozice pro vložení na začátek / konec sloupce, jehož karty nejsou načtené. */
export async function edgePosition(listId: string, at: 'top' | 'bottom'): Promise<number> {
  const { data } = await supabase.from('tasks').select('position').eq('list_id', listId).eq('is_archived', false)
    .order('position', { ascending: at === 'top' }).limit(1);
  const edge = (data || [])[0]?.position as number | undefined;
  if (typeof edge !== 'number') return GAP;
  return at === 'top' ? edge - GAP : edge + GAP;
}

export async function listRecurringIds(boardId: string): Promise<string[]> {
  const { data } = await supabase.from('task_recurrences').select('task_id').eq('board_id', boardId).eq('is_active', true);
  return (data || []).map(r => r.task_id as string);
}

export async function loadBoardActivity(boardId: string): Promise<(Activity & { tasks: { title: string } | null })[]> {
  const { data, error } = await supabase.from('task_activity').select('*, tasks(title)').eq('board_id', boardId)
    .order('created_at', { ascending: false }).limit(100);
  check(error, 'Načtení aktivity');
  return (data || []) as (Activity & { tasks: { title: string } | null })[];
}

/** Přesun karty na jinou nástěnku (štítky patří nástěnce, proto se nepřenášejí). */
export async function moveCardToBoard(card: Card, boardId: string, listId: string, position: number): Promise<void> {
  await updateCard(card.id, { board_id: boardId, list_id: listId, position, label_ids: [] });
  await supabase.from('task_recurrences').update({ board_id: boardId, target_list_id: null }).eq('task_id', card.id);
}
