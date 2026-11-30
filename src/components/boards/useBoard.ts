import { useCallback, useEffect, useRef, useState } from 'react';
import { supabase } from '../../lib/supabase';
import * as api from '../../lib/boards/api';
import { planAutomation, type BoardEvent } from '../../lib/boards/automation';
import { localDate } from '../../lib/boards/filters';
import { GAP, needsRebalance, positionAfter, positionAtEnd, positionAtStart, rebalanced } from '../../lib/boards/position';
import type { Automation, Board, BoardList, Card, Label } from '../../lib/boards/types';

interface State {
  board: Board | null;
  lists: BoardList[];
  cards: Card[];
  labels: Label[];
  automations: Automation[];
  boardMemberIds: string[];
}

const EMPTY: State = { board: null, lists: [], cards: [], labels: [], automations: [], boardMemberIds: [] };
const byPos = (a: { position: number }, b: { position: number }) => a.position - b.position;

export interface ActivityNote { action: string; data?: Record<string, unknown> }

/**
 * Stav jedné nástěnky + všechny operace nad ní. Změny se projeví hned
 * (optimisticky) a zapisují se na pozadí; změny kolegů dotahuje realtime
 * kanál s pojistkou v podobě občasného znovunačtení.
 */
export function useBoard(boardId: string | undefined, userId: string, onError: (msg: string) => void) {
  const [state, setState] = useState<State>(EMPTY);
  const [loading, setLoading] = useState(true);
  const [notFound, setNotFound] = useState(false);
  const [fatal, setFatal] = useState<string | null>(null);
  const ref = useRef<State>(EMPTY);
  const onErrorRef = useRef(onError);
  onErrorRef.current = onError;
  const pending = useRef(0);
  const reloadWanted = useRef(false);
  ref.current = state;

  const apply = useCallback((fn: (s: State) => State) => {
    setState(prev => {
      const next = fn(prev);
      ref.current = next;
      return next;
    });
  }, []);

  const reload = useCallback(async () => {
    if (!boardId) return;
    if (pending.current > 0) { reloadWanted.current = true; return; }
    try {
      const data = await api.loadBoardData(boardId);
      if (!data) { setNotFound(true); setLoading(false); return; }
      if (pending.current > 0) { reloadWanted.current = true; return; }
      apply(() => data);
      setNotFound(false);
      setFatal(null);
    } catch (e) {
      setFatal((e as Error).message);
    } finally {
      setLoading(false);
    }
  }, [boardId, apply]);

  /** Zápis na pozadí; při chybě ohlásí a srovná stav se serverem. */
  const write = useCallback(async (fn: () => Promise<unknown>) => {
    pending.current++;
    try {
      await fn();
    } catch (e) {
      onErrorRef.current((e as Error).message);
      reloadWanted.current = true;
    } finally {
      pending.current--;
      if (pending.current === 0 && reloadWanted.current) {
        reloadWanted.current = false;
        reload();
      }
    }
  }, [reload]);

  // první načtení, realtime, pojistné dotahování
  useEffect(() => {
    if (!boardId) return;
    setLoading(true);
    apply(() => EMPTY);
    reload();
    api.spawnRecurring().then(n => { if (n > 0) reload(); });

    let timer: ReturnType<typeof setTimeout> | null = null;
    const soon = () => {
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => reload(), 500);
    };
    const channel = supabase.channel(`board-${boardId}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'tasks', filter: `board_id=eq.${boardId}` }, soon)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'task_lists', filter: `board_id=eq.${boardId}` }, soon)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'task_labels', filter: `board_id=eq.${boardId}` }, soon)
      .subscribe();
    const poll = setInterval(() => { if (document.visibilityState === 'visible') reload(); }, 45000);
    const onVisible = () => { if (document.visibilityState === 'visible') reload(); };
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      if (timer) clearTimeout(timer);
      clearInterval(poll);
      document.removeEventListener('visibilitychange', onVisible);
      supabase.removeChannel(channel);
    };
  }, [boardId, reload, apply]);

  // ------------------------------------------------------------ automatizace
  const automate = useCallback((card: Card, event: BoardEvent) => {
    const s = ref.current;
    const plan = planAutomation(card, event, { lists: s.lists, automations: s.automations, actorId: userId, today: localDate() });
    const patch: Partial<Card> = { ...plan.patch };
    if (plan.moveTo) {
      const target = s.cards.filter(c => c.list_id === plan.moveTo!.listId && c.id !== card.id);
      patch.position = plan.moveTo.at === 'top' ? positionAtStart(target) : positionAtEnd(target);
    }
    return { patch, plan };
  }, [userId]);

  const afterAutomation = useCallback((card: Card, plan: ReturnType<typeof planAutomation>) => {
    if (plan.fired.length > 0) api.logActivity(card.board_id, card.id, 'automation', { rules: plan.fired });
    if (plan.newChecklists.length > 0) {
      write(async () => {
        let pos = Date.now() / 1000;
        for (const cl of plan.newChecklists) await api.createChecklist(card.id, cl.name, pos++, cl.items);
      });
    }
  }, [write]);

  const setCardLocal = useCallback((id: string, patch: Partial<Card>) => {
    apply(s => ({ ...s, cards: s.cards.map(c => (c.id === id ? { ...c, ...patch } : c)) }));
  }, [apply]);

  // ------------------------------------------------------------ karty
  const patchCard = useCallback(async (id: string, patch: Partial<Card>, note?: ActivityNote) => {
    const card = ref.current.cards.find(c => c.id === id);
    setCardLocal(id, patch);
    await write(() => api.updateCard(id, patch));
    if (note && card) api.logActivity(card.board_id, id, note.action, note.data);
  }, [setCardLocal, write]);

  /** Událost na kartě (už uložené) → dopočítá a uloží, co k ní patří podle pravidel. */
  const fireEvent = useCallback(async (id: string, event: BoardEvent) => {
    const card = ref.current.cards.find(c => c.id === id);
    if (!card) return;
    const { patch, plan } = automate(card, event);
    if (Object.keys(patch).length > 0) {
      setCardLocal(id, patch);
      await write(() => api.updateCard(id, patch));
    }
    afterAutomation(card, plan);
  }, [automate, afterAutomation, setCardLocal, write]);

  const addCard = useCallback(async (listId: string, title: string, at: 'top' | 'bottom' = 'bottom', extra: Partial<Card> = {}): Promise<Card | null> => {
    const s = ref.current;
    if (!s.board) return null;
    const inList = s.cards.filter(c => c.list_id === listId);
    const position = at === 'top' ? positionAtStart(inList) : positionAtEnd(inList);
    try {
      pending.current++;
      let card = await api.createCard({ title, created_by: userId, board_id: s.board.id, list_id: listId, position, ...extra });
      const { patch, plan } = automate(card, { type: 'card_created', listId });
      if (Object.keys(patch).length > 0) {
        await api.updateCard(card.id, patch);
        card = { ...card, ...patch };
      }
      apply(st => ({ ...st, cards: st.cards.some(c => c.id === card.id) ? st.cards : [...st.cards, card] }));
      api.logActivity(s.board.id, card.id, 'created', { list: s.lists.find(l => l.id === listId)?.name || '' });
      afterAutomation(card, plan);
      return card;
    } catch (e) {
      onErrorRef.current((e as Error).message);
      return null;
    } finally {
      pending.current--;
    }
  }, [userId, automate, afterAutomation, apply]);

  const moveCard = useCallback(async (id: string, toListId: string, afterId: string | null) => {
    const s = ref.current;
    const card = s.cards.find(c => c.id === id);
    if (!card) return;
    const ordered = s.cards.filter(c => c.list_id === toListId && c.id !== id).sort(byPos);
    const position = positionAfter(ordered, afterId);
    const fromListId = card.list_id;
    let patch: Partial<Card> = { list_id: toListId, position };
    let plan: ReturnType<typeof planAutomation> | null = null;
    if (fromListId !== toListId) {
      const res = automate({ ...card, ...patch }, { type: 'card_moved', fromListId, toListId });
      patch = { ...patch, ...res.patch };
      plan = res.plan;
    }
    setCardLocal(id, patch);

    // sousedé příliš blízko → přečíslovat celý sloupec
    const idx = afterId === null ? 0 : ordered.findIndex(c => c.id === afterId) + 1;
    const prev = ordered[idx - 1];
    const next = ordered[idx];
    const tight = (prev && needsRebalance(prev.position, position)) || (next && needsRebalance(next.position, position));
    if (tight && !plan?.moveTo) {
      const seq = [...ordered.slice(0, idx), { ...card, ...patch } as Card, ...ordered.slice(idx)];
      const pos = rebalanced(seq.length);
      apply(st => ({ ...st, cards: st.cards.map(c => { const i = seq.findIndex(x => x.id === c.id); return i >= 0 ? { ...c, position: pos[i] } : c; }) }));
      await write(async () => {
        await api.updateCard(id, { ...patch, position: pos[idx] });
        await Promise.all(seq.map((c, i) => (c.id === id ? null : api.updateCard(c.id, { position: pos[i] }))));
      });
    } else {
      await write(() => api.updateCard(id, patch));
    }
    if (fromListId !== toListId) {
      const name = (lid: string | null) => s.lists.find(l => l.id === lid)?.name || '';
      api.logActivity(card.board_id, id, 'moved', { from: name(fromListId), to: name(toListId) });
    }
    if (plan) afterAutomation(card, plan);
  }, [automate, afterAutomation, apply, setCardLocal, write]);

  const setCardDone = useCallback(async (id: string, done: boolean) => {
    const card = ref.current.cards.find(c => c.id === id);
    if (!card || (card.status === 'done') === done) return;
    let patch: Partial<Card> = { status: done ? 'done' : 'todo' };
    // pravidla nástěnky při dokončení; na hlavní nástěnce navíc přesun do sloupce stavu (oběma směry)
    const res = automate({ ...card, ...patch }, { type: done ? 'card_completed' : 'card_reopened' });
    patch = { ...patch, ...res.patch };
    // čas dokončení nastavuje databáze; lokálně jen pro okamžité zobrazení
    setCardLocal(id, { ...patch, completed_at: patch.status === 'done' ? new Date().toISOString() : null });
    await write(() => api.updateCard(id, patch));
    api.logActivity(card.board_id, id, done ? 'done' : 'reopened');
    afterAutomation(card, res.plan);
  }, [automate, afterAutomation, setCardLocal, write]);

  const toggleLabel = useCallback(async (id: string, labelId: string) => {
    const s = ref.current;
    const card = s.cards.find(c => c.id === id);
    if (!card) return;
    const has = card.label_ids.includes(labelId);
    const label_ids = has ? card.label_ids.filter(l => l !== labelId) : [...card.label_ids, labelId];
    let patch: Partial<Card> = { label_ids };
    let plan: ReturnType<typeof planAutomation> | null = null;
    if (!has) {
      const res = automate({ ...card, label_ids }, { type: 'label_added', labelId });
      patch = { ...patch, ...res.patch };
      plan = res.plan;
    }
    setCardLocal(id, patch);
    await write(() => api.updateCard(id, patch));
    api.logActivity(card.board_id, id, has ? 'label_removed' : 'label_added', { name: s.labels.find(l => l.id === labelId)?.name || '' });
    if (plan) afterAutomation(card, plan);
  }, [automate, afterAutomation, setCardLocal, write]);

  const toggleMember = useCallback(async (id: string, memberId: string, memberName: string) => {
    const card = ref.current.cards.find(c => c.id === id);
    if (!card) return;
    const has = card.member_ids.includes(memberId);
    const member_ids = has ? card.member_ids.filter(m => m !== memberId) : [...card.member_ids, memberId];
    await patchCard(id, { member_ids, assigned_to: member_ids[0] || null }, { action: has ? 'member_removed' : 'member_added', data: { name: memberName } });
  }, [patchCard]);

  const archiveCard = useCallback(async (id: string, archived = true) => {
    const card = ref.current.cards.find(c => c.id === id);
    apply(s => ({ ...s, cards: archived ? s.cards.filter(c => c.id !== id) : s.cards }));
    await write(() => api.updateCard(id, { is_archived: archived }));
    api.logActivity(card?.board_id || boardId || null, id, archived ? 'archived' : 'restored');
    if (!archived) reload();
  }, [apply, write, reload, boardId]);

  const removeCard = useCallback(async (id: string) => {
    apply(s => ({ ...s, cards: s.cards.filter(c => c.id !== id) }));
    await write(() => api.deleteCard(id));
  }, [apply, write]);

  /** Karta odešla na jinou nástěnku nebo přibyla kopie — jen srovnat stav. */
  const dropLocal = useCallback((id: string) => {
    apply(s => ({ ...s, cards: s.cards.filter(c => c.id !== id) }));
  }, [apply]);

  // ------------------------------------------------------------ sloupce
  const addList = useCallback(async (name: string) => {
    const s = ref.current;
    if (!s.board) return;
    await write(async () => {
      const list = await api.createList(s.board!.id, name, positionAtEnd(s.lists));
      apply(st => ({ ...st, lists: [...st.lists, list] }));
    });
  }, [apply, write]);

  const patchList = useCallback(async (id: string, patch: Partial<BoardList>) => {
    apply(s => ({
      ...s,
      lists: patch.is_archived ? s.lists.filter(l => l.id !== id) : s.lists.map(l => (l.id === id ? { ...l, ...patch } : l)),
      cards: patch.is_archived ? s.cards.filter(c => c.list_id !== id) : s.cards,
    }));
    await write(() => api.updateList(id, patch));
  }, [apply, write]);

  const moveList = useCallback(async (id: string, afterId: string | null) => {
    const ordered = ref.current.lists.filter(l => l.id !== id).sort(byPos);
    const position = positionAfter(ordered, afterId);
    apply(s => ({ ...s, lists: s.lists.map(l => (l.id === id ? { ...l, position } : l)).sort(byPos) }));
    await write(() => api.updateList(id, { position }));
  }, [apply, write]);

  // ------------------------------------------------------------ štítky, nástěnka, pravidla
  const addLabel = useCallback(async (name: string, color: string): Promise<Label | null> => {
    const s = ref.current;
    if (!s.board) return null;
    let created: Label | null = null;
    await write(async () => {
      created = await api.createLabel(s.board!.id, name, color);
      apply(st => ({ ...st, labels: [...st.labels, created!] }));
    });
    return created;
  }, [apply, write]);

  const editLabel = useCallback(async (id: string, patch: Partial<Label>) => {
    apply(s => ({ ...s, labels: s.labels.map(l => (l.id === id ? { ...l, ...patch } : l)) }));
    await write(() => api.updateLabel(id, patch));
  }, [apply, write]);

  const removeLabel = useCallback(async (label: Label) => {
    apply(s => ({
      ...s,
      labels: s.labels.filter(l => l.id !== label.id),
      cards: s.cards.map(c => (c.label_ids.includes(label.id) ? { ...c, label_ids: c.label_ids.filter(l => l !== label.id) } : c)),
    }));
    await write(() => api.deleteLabel(label));
  }, [apply, write]);

  const patchBoard = useCallback(async (patch: Partial<Board>) => {
    const s = ref.current;
    if (!s.board) return;
    apply(st => ({ ...st, board: st.board ? { ...st.board, ...patch } : st.board }));
    await write(() => api.updateBoard(s.board!.id, patch));
  }, [apply, write]);

  const setBoardMembers = useCallback(async (ids: string[]) => {
    const s = ref.current;
    if (!s.board) return;
    apply(st => ({ ...st, boardMemberIds: ids }));
    await write(() => api.setBoardMembers(s.board!.id, ids));
  }, [apply, write]);

  const saveAutomation = useCallback(async (a: Partial<Automation>) => {
    const s = ref.current;
    if (!s.board) return;
    await write(async () => {
      const saved = await api.saveAutomation({ ...a, board_id: s.board!.id });
      apply(st => ({
        ...st,
        automations: st.automations.some(x => x.id === saved.id)
          ? st.automations.map(x => (x.id === saved.id ? saved : x)) : [...st.automations, saved],
      }));
    });
  }, [apply, write]);

  const removeAutomation = useCallback(async (id: string) => {
    apply(s => ({ ...s, automations: s.automations.filter(a => a.id !== id) }));
    await write(() => api.deleteAutomation(id));
  }, [apply, write]);

  return {
    ...state, loading, notFound, fatal, userId, reload,
    patchCard, fireEvent, addCard, moveCard, setCardDone, toggleLabel, toggleMember, archiveCard, removeCard, dropLocal,
    addList, patchList, moveList, addLabel, editLabel, removeLabel, patchBoard, setBoardMembers, saveAutomation, removeAutomation,
    nextListPosition: () => positionAtEnd(ref.current.lists) || GAP,
  };
}

export type BoardApi = ReturnType<typeof useBoard>;
