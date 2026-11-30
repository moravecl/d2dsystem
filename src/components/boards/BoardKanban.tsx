import { useEffect, useMemo, useRef, useState } from 'react';
import {
  DndContext, DragOverlay, KeyboardSensor, MouseSensor, TouchSensor, closestCenter, closestCorners,
  getFirstCollision, pointerWithin, rectIntersection, useSensor, useSensors,
  type CollisionDetection, type DragEndEvent, type DragOverEvent, type DragStartEvent, type UniqueIdentifier,
} from '@dnd-kit/core';
import { SortableContext, arrayMove, horizontalListSortingStrategy, useSortable, verticalListSortingStrategy } from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import { Archive, CheckCircle2, Copy, MoreHorizontal, Plus, X } from 'lucide-react';
import type { BoardList, Card, Label, Member } from '../../lib/boards/types';
import CardTile from './CardTile';
import { Pop } from './ui';

const LIST_PREFIX = 'L:';
const listDndId = (id: string) => `${LIST_PREFIX}${id}`;
const isListDndId = (id: unknown) => String(id).startsWith(LIST_PREFIX);

interface Props {
  lists: BoardList[];
  /** Karty viditelné po filtru, seřazené podle pozice. */
  cards: Card[];
  labels: Label[];
  members: Member[];
  recurringIds: Set<string>;
  /** Názvy projektů podle id — zobrazí se na kartách úkolů z projektů. */
  projectNames?: Map<string, string>;
  onOpenCard: (id: string) => void;
  onToggleDone: (card: Card) => void;
  onMoveCard: (cardId: string, listId: string, afterId: string | null) => void;
  onMoveList: (listId: string, afterId: string | null) => void;
  onAddCard: (listId: string, title: string, at: 'top' | 'bottom') => Promise<unknown>;
  onAddList: (name: string) => void;
  onRenameList: (listId: string, name: string) => void;
  onToggleDoneList: (list: BoardList) => void;
  onArchiveList: (list: BoardList) => void;
  onAddFromTemplate: (listId: string) => void;
  hasTemplates: boolean;
}

type Order = Record<string, string[]>;

function buildOrder(lists: BoardList[], cards: Card[]): Order {
  const o: Order = {};
  for (const l of lists) o[l.id] = [];
  for (const c of cards) if (c.list_id && o[c.list_id]) o[c.list_id].push(c.id);
  return o;
}

export default function BoardKanban(p: Props) {
  const baseOrder = useMemo(() => buildOrder(p.lists, p.cards), [p.lists, p.cards]);
  const [dragOrder, setDragOrder] = useState<Order | null>(null);
  const [active, setActive] = useState<{ type: 'card' | 'list'; id: string } | null>(null);
  const order = dragOrder || baseOrder;
  const cardById = useMemo(() => new Map(p.cards.map(c => [c.id, c])), [p.cards]);
  const orderRef = useRef(order);
  orderRef.current = order;
  // poslední platný cíl: drží pořadí, když je ukazatel v mezeře mezi sloupci nebo se po přesunu přeskládá rozložení
  const lastOverId = useRef<UniqueIdentifier | null>(null);
  const recentlyMoved = useRef(false);
  useEffect(() => {
    const raf = requestAnimationFrame(() => { recentlyMoved.current = false; });
    return () => cancelAnimationFrame(raf);
  }, [dragOrder]);

  const sensors = useSensors(
    useSensor(MouseSensor, { activationConstraint: { distance: 6 } }),
    useSensor(TouchSensor, { activationConstraint: { delay: 220, tolerance: 8 } }),
    useSensor(KeyboardSensor),
  );

  const containerOf = (id: string, o: Order): string | null => {
    if (isListDndId(id)) return id.slice(LIST_PREFIX.length);
    for (const [listId, ids] of Object.entries(o)) if (ids.includes(id)) return listId;
    return null;
  };

  const collision: CollisionDetection = args => {
    if (active?.type === 'list') {
      return closestCenter({ ...args, droppableContainers: args.droppableContainers.filter(c => isListDndId(c.id)) });
    }
    const pointer = pointerWithin(args);
    const hits = pointer.length > 0 ? pointer : rectIntersection(args);
    let overId = getFirstCollision(hits, 'id');
    if (overId != null) {
      if (isListDndId(overId)) {
        const ids = orderRef.current[String(overId).slice(LIST_PREFIX.length)] || [];
        if (ids.length > 0) {
          const inner = closestCorners({ ...args, droppableContainers: args.droppableContainers.filter(c => ids.includes(String(c.id))) });
          if (inner.length > 0) overId = inner[0].id;
        }
      }
      lastOverId.current = overId;
      return [{ id: overId }];
    }
    // karta právě přešla do jiného sloupce a rozložení se ještě nepřeměřilo → cílem je ona sama
    if (recentlyMoved.current && active) lastOverId.current = active.id;
    return lastOverId.current != null ? [{ id: lastOverId.current }] : [];
  };

  const onDragStart = (e: DragStartEvent) => {
    const id = String(e.active.id);
    setActive(isListDndId(id) ? { type: 'list', id: id.slice(LIST_PREFIX.length) } : { type: 'card', id });
    setDragOrder(baseOrder);
    lastOverId.current = null;
  };

  const onDragOver = (e: DragOverEvent) => {
    if (!e.over || active?.type !== 'card') return;
    const activeId = String(e.active.id);
    const overId = String(e.over.id);
    // tažená karta je středem pod středem cílové → vložit za ni
    const translated = e.active.rect.current.translated;
    const below = !!translated && translated.top + translated.height / 2 > e.over.rect.top + e.over.rect.height / 2;
    setDragOrder(prev => {
      const o = prev || baseOrder;
      const from = containerOf(activeId, o);
      const to = containerOf(overId, o);
      if (!from || !to || from === to) return o;
      const toIds = o[to].filter(id => id !== activeId);
      const overIdx = isListDndId(overId) ? toIds.length : toIds.indexOf(overId);
      const insertAt = overIdx < 0 ? toIds.length : overIdx + (below && !isListDndId(overId) ? 1 : 0);
      recentlyMoved.current = true;
      return {
        ...o,
        [from]: o[from].filter(id => id !== activeId),
        [to]: [...toIds.slice(0, insertAt), activeId, ...toIds.slice(insertAt)],
      };
    });
  };

  const onDragEnd = (e: DragEndEvent) => {
    const act = active;
    const o = orderRef.current;
    setActive(null);
    setDragOrder(null);
    if (!act) return;
    // puštění mimo jakýkoli cíl: karta zůstane tam, kde ji uživatel při tažení viděl
    const overId = e.over ? String(e.over.id) : act.id;

    if (act.type === 'list') {
      if (!e.over || !isListDndId(overId)) return;
      const ids = p.lists.map(l => l.id);
      const from = ids.indexOf(act.id);
      const to = ids.indexOf(overId.slice(LIST_PREFIX.length));
      if (from < 0 || to < 0 || from === to) return;
      const moved = arrayMove(ids, from, to);
      const idx = moved.indexOf(act.id);
      p.onMoveList(act.id, idx > 0 ? moved[idx - 1] : null);
      return;
    }

    const listId = containerOf(act.id, o);
    if (!listId) return;
    let ids = o[listId];
    if (!isListDndId(overId) && overId !== act.id && ids.includes(overId)) {
      ids = arrayMove(ids, ids.indexOf(act.id), ids.indexOf(overId));
    }
    const idx = ids.indexOf(act.id);
    const afterId = idx > 0 ? ids[idx - 1] : null;
    const original = cardById.get(act.id);
    const baseIds = baseOrder[listId] || [];
    const unchanged = original?.list_id === listId && baseIds.indexOf(act.id) === idx;
    if (!unchanged) p.onMoveCard(act.id, listId, afterId);
  };

  const activeCard = active?.type === 'card' ? cardById.get(active.id) : undefined;
  const activeList = active?.type === 'list' ? p.lists.find(l => l.id === active.id) : undefined;

  return (
    <DndContext sensors={sensors} collisionDetection={collision} onDragStart={onDragStart} onDragOver={onDragOver} onDragEnd={onDragEnd} onDragCancel={() => { setActive(null); setDragOrder(null); }}>
      <div className={`flex h-full items-start gap-3 overflow-x-auto overflow-y-hidden px-3 pb-3 pt-1 ${active ? '' : 'snap-x snap-mandatory md:snap-none'}`}>
        <SortableContext items={p.lists.map(l => listDndId(l.id))} strategy={horizontalListSortingStrategy}>
          {p.lists.map(list => (
            <ListColumn
              key={list.id}
              list={list}
              cardIds={order[list.id] || []}
              cardById={cardById}
              p={p}
            />
          ))}
        </SortableContext>
        <AddList onAdd={p.onAddList} />
      </div>
      <DragOverlay dropAnimation={null}>
        {activeCard && <div className="w-[17rem]"><CardTile card={activeCard} labels={p.labels} members={p.members} projectName={activeCard.project_id ? p.projectNames?.get(activeCard.project_id) : undefined} dragging /></div>}
        {activeList && (
          <div className="w-72 rotate-1 rounded-xl border border-blue-400/50 bg-navy-900/95 p-3 shadow-2xl">
            <span className="text-sm font-bold text-white">{activeList.name}</span>
          </div>
        )}
      </DragOverlay>
    </DndContext>
  );
}

function ListColumn({ list, cardIds, cardById, p }: { list: BoardList; cardIds: string[]; cardById: Map<string, Card>; p: Props }) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({ id: listDndId(list.id) });
  const [menu, setMenu] = useState(false);
  const [renaming, setRenaming] = useState(false);
  const [name, setName] = useState(list.name);
  const [adding, setAdding] = useState<'top' | 'bottom' | null>(null);
  useEffect(() => { setName(list.name); }, [list.name]);

  const commitName = () => {
    setRenaming(false);
    const n = name.trim();
    if (n && n !== list.name) p.onRenameList(list.id, n); else setName(list.name);
  };

  return (
    <div
      ref={setNodeRef}
      style={{ transform: CSS.Translate.toString(transform), transition }}
      className={`flex max-h-full w-[85vw] max-w-[19rem] shrink-0 snap-center flex-col rounded-xl border border-white/[0.06] bg-navy-900/85 backdrop-blur md:w-72 ${isDragging ? 'opacity-40' : ''}`}
    >
      <div className="flex select-none items-center gap-1 px-3 pb-1 pt-2.5" {...attributes} {...listeners} style={{ touchAction: 'manipulation' }}>
        {renaming ? (
          <input
            autoFocus value={name} onChange={e => setName(e.target.value)} onBlur={commitName}
            onKeyDown={e => { if (e.key === 'Enter') commitName(); if (e.key === 'Escape') { setName(list.name); setRenaming(false); } }}
            onPointerDown={e => e.stopPropagation()} onMouseDown={e => e.stopPropagation()} onTouchStart={e => e.stopPropagation()}
            className="min-w-0 flex-1 rounded border border-blue-400 bg-navy-800 px-1.5 py-0.5 text-sm font-bold text-white focus:outline-none"
          />
        ) : (
          <button onClick={() => setRenaming(true)} className="min-w-0 flex-1 truncate text-left text-sm font-bold text-slate-100" title="Přejmenovat sloupec">
            {list.is_done_list && <CheckCircle2 className="mr-1 inline h-3.5 w-3.5 text-emerald-400" />}
            {list.name}
          </button>
        )}
        <span className="rounded-full bg-white/[0.07] px-1.5 text-[11px] font-semibold text-slate-400">{cardIds.length}</span>
        <div className="relative" onPointerDown={e => e.stopPropagation()} onMouseDown={e => e.stopPropagation()} onTouchStart={e => e.stopPropagation()}>
          <button onClick={() => setMenu(v => !v)} className="rounded p-1 text-slate-400 hover:bg-white/10 hover:text-white"><MoreHorizontal className="h-4 w-4" /></button>
          <Pop open={menu} onClose={() => setMenu(false)} title="Sloupec" align="right">
            <div className="space-y-1">
              <MenuItem onClick={() => { setMenu(false); setAdding('top'); }}><Plus className="h-4 w-4" /> Přidat kartu nahoru</MenuItem>
              {p.hasTemplates && <MenuItem onClick={() => { setMenu(false); p.onAddFromTemplate(list.id); }}><Copy className="h-4 w-4" /> Přidat kartu ze šablony</MenuItem>}
              {list.status_key ? (
                <p className="px-2 py-1 text-[11px] leading-snug text-slate-500">Sloupec odpovídá stavu úkolu — karta přesunutá sem ten stav dostane v celém systému.</p>
              ) : (
                <>
                  <MenuItem onClick={() => { setMenu(false); p.onToggleDoneList(list); }}>
                    <CheckCircle2 className={`h-4 w-4 ${list.is_done_list ? 'text-emerald-400' : ''}`} />
                    {list.is_done_list ? 'Zrušit „sloupec dokončených"' : 'Nastavit jako sloupec dokončených'}
                  </MenuItem>
                  <p className="px-2 pb-1 text-[11px] leading-snug text-slate-500">Karta přesunutá do sloupce dokončených se sama označí jako hotová.</p>
                </>
              )}
              <MenuItem onClick={() => { setMenu(false); p.onArchiveList(list); }}><Archive className="h-4 w-4" /> Archivovat sloupec</MenuItem>
            </div>
          </Pop>
        </div>
      </div>

      <div className="min-h-[2.5rem] flex-1 space-y-2 overflow-y-auto px-2 py-1.5">
        {adding === 'top' && <QuickAdd onAdd={t => p.onAddCard(list.id, t, 'top')} onClose={() => setAdding(null)} />}
        <SortableContext items={cardIds} strategy={verticalListSortingStrategy}>
          {cardIds.map(id => {
            const card = cardById.get(id);
            return card ? <SortableCard key={id} card={card} p={p} /> : null;
          })}
        </SortableContext>
        {adding === 'bottom' && <QuickAdd onAdd={t => p.onAddCard(list.id, t, 'bottom')} onClose={() => setAdding(null)} />}
      </div>

      {adding !== 'bottom' && (
        <button onClick={() => setAdding('bottom')} className="m-2 mt-1 flex items-center gap-1.5 rounded-lg px-2 py-1.5 text-sm font-semibold text-slate-400 transition hover:bg-white/[0.07] hover:text-white">
          <Plus className="h-4 w-4" /> Přidat kartu
        </button>
      )}
    </div>
  );
}

function MenuItem({ onClick, children }: { onClick: () => void; children: React.ReactNode }) {
  return (
    <button onClick={onClick} className="flex w-full items-center gap-2 rounded-lg px-2 py-2 text-left text-sm text-slate-200 hover:bg-white/[0.08]">
      {children}
    </button>
  );
}

function SortableCard({ card, p }: { card: Card; p: Props }) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({ id: card.id });
  return (
    <div
      ref={setNodeRef} {...attributes} {...listeners}
      style={{ transform: CSS.Translate.toString(transform), transition, touchAction: 'manipulation' }}
      className={`select-none ${isDragging ? 'opacity-30' : ''}`}
    >
      <CardTile
        card={card} labels={p.labels} members={p.members} recurring={p.recurringIds.has(card.id)}
        projectName={card.project_id ? p.projectNames?.get(card.project_id) : undefined}
        onOpen={() => p.onOpenCard(card.id)} onToggleDone={() => p.onToggleDone(card)}
      />
    </div>
  );
}

/** Rychlé přidávání: Enter založí kartu a pole zůstane otevřené pro další. */
function QuickAdd({ onAdd, onClose }: { onAdd: (title: string) => Promise<unknown>; onClose: () => void }) {
  const [title, setTitle] = useState('');
  const [busy, setBusy] = useState(false);
  const ref = useRef<HTMLTextAreaElement>(null);
  const submit = async () => {
    const t = title.trim();
    if (!t || busy) return;
    setBusy(true);
    setTitle('');
    await onAdd(t);
    setBusy(false);
    ref.current?.focus();
  };
  return (
    <div className="rounded-lg border border-blue-400/40 bg-navy-700 p-2">
      <textarea
        ref={ref} autoFocus rows={2} value={title} onChange={e => setTitle(e.target.value)}
        onKeyDown={e => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); submit(); } if (e.key === 'Escape') onClose(); }}
        placeholder="Název karty…"
        className="no-dark w-full resize-none border-0 bg-transparent text-sm text-slate-100 placeholder:text-slate-500 focus:outline-none"
      />
      <div className="mt-1 flex items-center gap-1">
        <button onClick={submit} disabled={!title.trim() || busy} className="rounded-lg bg-blue-600 px-3 py-1.5 text-xs font-bold text-white hover:bg-blue-700 disabled:opacity-50">Přidat</button>
        <button onClick={onClose} className="rounded p-1.5 text-slate-400 hover:bg-white/10 hover:text-white"><X className="h-4 w-4" /></button>
      </div>
    </div>
  );
}

function AddList({ onAdd }: { onAdd: (name: string) => void }) {
  const [open, setOpen] = useState(false);
  const [name, setName] = useState('');
  const submit = () => {
    const n = name.trim();
    if (!n) return;
    onAdd(n);
    setName('');
  };
  if (!open) {
    return (
      <button onClick={() => setOpen(true)} className="flex w-[85vw] max-w-[19rem] shrink-0 snap-center items-center gap-1.5 rounded-xl border border-dashed border-white/15 bg-white/[0.04] px-3 py-2.5 text-sm font-semibold text-slate-300 transition hover:bg-white/[0.08] md:w-72">
        <Plus className="h-4 w-4" /> Přidat sloupec
      </button>
    );
  }
  return (
    <div className="w-[85vw] max-w-[19rem] shrink-0 snap-center rounded-xl border border-white/10 bg-navy-900/90 p-2 md:w-72">
      <input
        autoFocus value={name} onChange={e => setName(e.target.value)} placeholder="Název sloupce…"
        onKeyDown={e => { if (e.key === 'Enter') submit(); if (e.key === 'Escape') setOpen(false); }}
        className="w-full rounded-lg border border-white/10 bg-navy-800 px-2.5 py-2 text-sm text-white placeholder:text-slate-500 focus:border-blue-400 focus:outline-none"
      />
      <div className="mt-2 flex items-center gap-1">
        <button onClick={submit} disabled={!name.trim()} className="rounded-lg bg-blue-600 px-3 py-1.5 text-xs font-bold text-white hover:bg-blue-700 disabled:opacity-50">Přidat sloupec</button>
        <button onClick={() => setOpen(false)} className="rounded p-1.5 text-slate-400 hover:bg-white/10 hover:text-white"><X className="h-4 w-4" /></button>
      </div>
    </div>
  );
}
