import { supabase } from '../supabase';
import * as api from './api';
import { planAutomation } from './automation';
import { localDate } from './filters';
import type { Automation, BoardList, Card } from './types';

/**
 * Dokončení karty mimo otevřenou nástěnku (přehled „Moje úkoly"): uplatní
 * stejná pravidla nástěnky, jako kdyby ji uživatel odškrtl přímo na ní.
 */
export async function completeCard(card: Card, userId: string): Promise<void> {
  let patch: Partial<Card> = { status: 'done' };
  if (card.board_id) {
    const [lRes, aRes] = await Promise.all([
      supabase.from('task_lists').select('*').eq('board_id', card.board_id).eq('is_archived', false),
      supabase.from('task_automations').select('*').eq('board_id', card.board_id).eq('is_active', true),
    ]);
    const plan = planAutomation({ ...card, status: 'done' }, { type: 'card_completed' }, {
      lists: (lRes.data || []) as BoardList[], automations: (aRes.data || []) as Automation[], actorId: userId, today: localDate(),
    });
    patch = { ...patch, ...plan.patch };
    if (plan.moveTo) patch.position = await api.edgePosition(plan.moveTo.listId, plan.moveTo.at);
    if (plan.fired.length > 0) api.logActivity(card.board_id, card.id, 'automation', { rules: plan.fired });
    let pos = Date.now() / 1000;
    for (const cl of plan.newChecklists) await api.createChecklist(card.id, cl.name, pos++, cl.items);
  }
  await api.updateCard(card.id, patch);
  api.logActivity(card.board_id, card.id, 'done');
}
