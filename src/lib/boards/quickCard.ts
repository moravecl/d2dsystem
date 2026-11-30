import { supabase } from '../supabase';
import * as api from './api';
import { planAutomation } from './automation';
import { localDate } from './filters';
import type { Automation, BoardList, Card } from './types';

export interface QuickCardInput {
  title: string;
  boardId: string;
  listId: string;
  assigneeId: string | null;
  dueDate: string | null;
  projectId: string | null;
}

/**
 * Založí kartu mimo otevřenou nástěnku (tlačítko „Nový úkol"): nahoru do sloupce
 * a se stejnými pravidly nástěnky, jako kdyby vznikla přímo na ní.
 */
export async function createQuickCard(input: QuickCardInput, userId: string): Promise<Card> {
  const [lRes, aRes, position] = await Promise.all([
    supabase.from('task_lists').select('*').eq('board_id', input.boardId).eq('is_archived', false),
    supabase.from('task_automations').select('*').eq('board_id', input.boardId).eq('is_active', true),
    api.edgePosition(input.listId, 'top'),
  ]);
  const lists = (lRes.data || []) as BoardList[];
  let card = await api.createCard({
    title: input.title, created_by: userId, board_id: input.boardId, list_id: input.listId, position,
    member_ids: input.assigneeId ? [input.assigneeId] : [], assigned_to: input.assigneeId,
    due_date: input.dueDate, project_id: input.projectId,
  });
  const plan = planAutomation(card, { type: 'card_created', listId: input.listId }, {
    lists, automations: (aRes.data || []) as Automation[], actorId: userId, today: localDate(),
  });
  const patch: Partial<Card> = { ...plan.patch };
  if (plan.moveTo) patch.position = await api.edgePosition(plan.moveTo.listId, plan.moveTo.at);
  if (Object.keys(patch).length > 0) {
    await api.updateCard(card.id, patch);
    card = { ...card, ...patch };
  }
  api.logActivity(input.boardId, card.id, 'created', { list: lists.find(l => l.id === input.listId)?.name || '' });
  if (plan.fired.length > 0) api.logActivity(input.boardId, card.id, 'automation', { rules: plan.fired });
  let pos = Date.now() / 1000;
  for (const cl of plan.newChecklists) await api.createChecklist(card.id, cl.name, pos++, cl.items);
  return card;
}
