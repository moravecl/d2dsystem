import { supabase } from '../supabase';
import type { ParsedTrello } from './trelloParse';

// ============================================================ zápis do databáze
export interface TrelloImportOptions {
  orgId: string;
  userId: string;
  /** id člena v Trellu → id uživatele v organizaci (null = nemapovat). */
  memberMap: Record<string, string | null>;
  includeArchived: boolean;
  onProgress: (step: string, done: number, total: number) => void;
  onLog: (level: 'info' | 'warn' | 'error', text: string) => void;
}

export interface TrelloImportResult {
  boardId: string;
  counts: Record<string, number>;
}

const BATCH = 100;

async function upsertAll(
  table: string, rows: Record<string, unknown>[], step: string, o: TrelloImportOptions,
): Promise<Map<string, string>> {
  const ids = new Map<string, string>();
  for (let i = 0; i < rows.length; i += BATCH) {
    const batch = rows.slice(i, i + BATCH);
    const { data, error } = await supabase.from(table).upsert(batch, { onConflict: 'organization_id,import_ref' }).select('id, import_ref');
    if (error) o.onLog('error', `${step}: dávka ${i + 1}–${i + batch.length} selhala — ${error.message}`);
    for (const d of (data || []) as { id: string; import_ref: string }[]) ids.set(d.import_ref, d.id);
    o.onProgress(step, Math.min(i + BATCH, rows.length), rows.length);
  }
  return ids;
}

/** Naimportuje nástěnku; opakované spuštění existující záznamy aktualizuje (import_ref). */
export async function runTrelloImport(p: ParsedTrello, o: TrelloImportOptions): Promise<TrelloImportResult> {
  const org = o.orgId;
  const { data: board, error: bErr } = await supabase.from('task_boards')
    .upsert({ organization_id: org, import_ref: p.board.ref, name: p.board.name, description: p.board.description, created_by: o.userId },
      { onConflict: 'organization_id,import_ref' })
    .select('id').single();
  if (bErr || !board) throw new Error(`Nástěnku se nepodařilo založit: ${bErr?.message || 'neznámá chyba'}`);
  const boardId = board.id as string;

  const lists = p.lists.filter(l => o.includeArchived || !l.archived);
  const listIds = await upsertAll('task_lists', lists.map(l => ({
    organization_id: org, import_ref: l.ref, board_id: boardId, name: l.name || '(bez názvu)', position: l.position, is_archived: l.archived,
  })), 'Sloupce', o);

  const labelIds = await upsertAll('task_labels', p.labels.map(l => ({
    organization_id: org, import_ref: l.ref, board_id: boardId, name: l.name, color: l.color,
  })), 'Štítky', o);

  const cards = p.cards.filter(c => listIds.has(c.listRef) && (o.includeArchived || !c.archived));
  const skipped = p.cards.length - cards.length;
  const cardIds = await upsertAll('tasks', cards.map(c => {
    const members = [...new Set(c.memberRefs.map(m => o.memberMap[m]).filter((v): v is string => !!v))];
    return {
      organization_id: org, import_ref: c.ref, board_id: boardId, list_id: listIds.get(c.listRef), position: c.position,
      title: c.title, description: c.description, status: c.done ? 'done' : 'todo', priority: 'medium',
      member_ids: members, assigned_to: members[0] || null,
      label_ids: c.labelRefs.map(r => labelIds.get(r)).filter((v): v is string => !!v),
      created_by: o.userId, due_date: c.dueDate, due_time: c.dueTime, start_date: c.startDate,
      is_archived: c.archived, is_template: c.isTemplate, cover_color: c.coverColor,
    };
  }), 'Karty', o);

  const checklists = p.checklists.filter(cl => cardIds.has(cl.cardRef));
  const clIds = await upsertAll('task_checklists', checklists.map(cl => ({
    organization_id: org, import_ref: cl.ref, task_id: cardIds.get(cl.cardRef), name: cl.name, position: cl.position,
  })), 'Checklisty', o);
  const items: Record<string, unknown>[] = [];
  for (const cl of checklists) {
    const clId = clIds.get(cl.ref); if (!clId) continue;
    for (const i of cl.items) {
      items.push({ organization_id: org, import_ref: i.ref, checklist_id: clId, task_id: cardIds.get(cl.cardRef), text: i.text, is_done: i.done, position: i.position });
    }
  }
  const itemIds = await upsertAll('task_checklist_items', items, 'Položky checklistů', o);

  const comments = p.comments.filter(c => cardIds.has(c.cardRef));
  const commentIds = await upsertAll('task_comments', comments.map(c => ({
    organization_id: org, import_ref: c.ref, task_id: cardIds.get(c.cardRef),
    user_id: (c.memberRef && o.memberMap[c.memberRef]) || null, author_name: c.authorName, body: c.body, created_at: c.createdAt,
  })), 'Komentáře', o);

  const atts = p.attachments.filter(a => cardIds.has(a.cardRef));
  const attIds = await upsertAll('task_attachments', atts.map(a => ({
    organization_id: org, import_ref: a.ref, task_id: cardIds.get(a.cardRef), name: a.name, url: a.url, kind: 'link',
    mime: a.mime, size_bytes: a.bytes, created_by: o.userId, ...(a.createdAt ? { created_at: a.createdAt } : {}),
  })), 'Přílohy (odkazy)', o);

  if (skipped > 0) o.onLog('info', `${skipped} archivovaných karet přeskočeno.`);
  if (attIds.size > 0) o.onLog('warn', `Přílohy jsou naimportované jako odkazy — soubory nahrané do Trella zůstávají uložené v Trellu a otevřou se jen přihlášenému uživateli Trella. Důležité soubory si před zrušením účtu stáhni a nahraj ke kartě znovu.`);
  if (p.comments.length >= 990) o.onLog('warn', 'Export z Trella obsahuje nejvýš 1000 posledních akcí — starší komentáře v něm nejsou.');

  return {
    boardId,
    counts: {
      'Sloupce': listIds.size, 'Štítky': labelIds.size, 'Karty': cardIds.size, 'Checklisty': clIds.size,
      'Položky checklistů': itemIds.size, 'Komentáře': commentIds.size, 'Přílohy (odkazy)': attIds.size,
    },
  };
}
