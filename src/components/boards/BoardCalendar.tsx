import { useMemo, useState } from 'react';
import { DndContext, DragOverlay, MouseSensor, TouchSensor, useDraggable, useDroppable, useSensor, useSensors, type DragEndEvent } from '@dnd-kit/core';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { dueState, localDate } from '../../lib/boards/filters';
import { LABEL_COLORS, type Card, type Label } from '../../lib/boards/types';

interface Props {
  cards: Card[];
  labels: Label[];
  onOpenCard: (id: string) => void;
  onSetDue: (cardId: string, date: string) => void;
}

const WEEKDAYS = ['Po', 'Út', 'St', 'Čt', 'Pá', 'So', 'Ne'];
const iso = (d: Date) => localDate(d);

const CHIP: Record<string, string> = {
  done: 'bg-emerald-400/15 text-emerald-300 line-through decoration-emerald-400/50',
  overdue: 'bg-red-400/25 text-red-100',
  today: 'bg-amber-400/25 text-amber-100',
  soon: 'bg-blue-400/20 text-blue-100',
  later: 'bg-white/[0.08] text-slate-200',
  none: 'bg-white/[0.08] text-slate-200',
};

/** Měsíční kalendář karet podle termínu; přetažením na jiný den se termín změní. */
export default function BoardCalendar({ cards, labels, onOpenCard, onSetDue }: Props) {
  const today = localDate();
  const [month, setMonth] = useState(() => { const d = new Date(); return new Date(d.getFullYear(), d.getMonth(), 1); });
  const [selected, setSelected] = useState(today);
  const [dragId, setDragId] = useState<string | null>(null);
  const sensors = useSensors(
    useSensor(MouseSensor, { activationConstraint: { distance: 6 } }),
    useSensor(TouchSensor, { activationConstraint: { delay: 220, tolerance: 8 } }),
  );

  const days = useMemo(() => {
    const first = new Date(month.getFullYear(), month.getMonth(), 1);
    const offset = (first.getDay() + 6) % 7; // pondělí = 0
    const start = new Date(first.getFullYear(), first.getMonth(), 1 - offset);
    return Array.from({ length: 42 }, (_, i) => new Date(start.getFullYear(), start.getMonth(), start.getDate() + i));
  }, [month]);

  const byDay = useMemo(() => {
    const m = new Map<string, Card[]>();
    for (const c of cards) {
      if (!c.due_date) continue;
      const list = m.get(c.due_date) || [];
      list.push(c);
      m.set(c.due_date, list);
    }
    for (const list of m.values()) list.sort((a, b) => (a.due_time || '99').localeCompare(b.due_time || '99'));
    return m;
  }, [cards]);

  const noDue = cards.filter(c => !c.due_date && c.status !== 'done');
  const dragCard = dragId ? cards.find(c => c.id === dragId) : undefined;
  const selectedCards = byDay.get(selected) || [];

  const onDragEnd = (e: DragEndEvent) => {
    setDragId(null);
    if (!e.over) return;
    const date = String(e.over.id);
    const card = cards.find(c => c.id === String(e.active.id));
    if (card && /^\d{4}-\d{2}-\d{2}$/.test(date) && card.due_date !== date) onSetDue(card.id, date);
  };

  return (
    <DndContext sensors={sensors} onDragStart={e => setDragId(String(e.active.id))} onDragEnd={onDragEnd} onDragCancel={() => setDragId(null)}>
      <div className="flex h-full flex-col gap-3 overflow-y-auto px-3 pb-4 lg:flex-row">
        <div className="min-w-0 flex-1">
          <div className="mb-2 flex items-center gap-2">
            <button onClick={() => setMonth(m => new Date(m.getFullYear(), m.getMonth() - 1, 1))} className="rounded-lg bg-white/[0.08] p-1.5 text-slate-200 hover:bg-white/[0.15]"><ChevronLeft className="h-4 w-4" /></button>
            <button onClick={() => setMonth(m => new Date(m.getFullYear(), m.getMonth() + 1, 1))} className="rounded-lg bg-white/[0.08] p-1.5 text-slate-200 hover:bg-white/[0.15]"><ChevronRight className="h-4 w-4" /></button>
            <span className="text-sm font-extrabold capitalize text-white">{month.toLocaleDateString('cs-CZ', { month: 'long', year: 'numeric' })}</span>
            <button onClick={() => { const d = new Date(); setMonth(new Date(d.getFullYear(), d.getMonth(), 1)); setSelected(today); }} className="ml-auto rounded-lg bg-white/[0.08] px-2.5 py-1.5 text-xs font-semibold text-slate-200 hover:bg-white/[0.15]">Dnes</button>
          </div>
          <div className="grid grid-cols-7 gap-px overflow-hidden rounded-xl border border-white/[0.12] bg-[#22335c]">
            {WEEKDAYS.map(w => <div key={w} className="bg-[#0a1226] py-1 text-center text-[11px] font-bold text-slate-400">{w}</div>)}
            {days.map(d => {
              const key = iso(d);
              return (
                <DayCell
                  key={key} date={key} day={d.getDate()} inMonth={d.getMonth() === month.getMonth()} isToday={key === today}
                  isSelected={key === selected} cards={byDay.get(key) || []} labels={labels}
                  onSelect={() => setSelected(key)} onOpenCard={onOpenCard}
                />
              );
            })}
          </div>

          {/* telefon: agenda vybraného dne */}
          <div className="mt-3 md:hidden">
            <div className="mb-1.5 text-xs font-bold text-slate-300">{new Date(selected).toLocaleDateString('cs-CZ', { weekday: 'long', day: 'numeric', month: 'long' })}</div>
            {selectedCards.length === 0 ? <p className="text-xs text-slate-500">Žádné karty s tímto termínem.</p> : (
              <div className="space-y-1.5">
                {selectedCards.map(c => (
                  <button key={c.id} onClick={() => onOpenCard(c.id)} className={`block w-full truncate rounded-lg px-3 py-2 text-left text-sm font-semibold ${CHIP[dueState(c, today)]}`}>
                    {c.due_time && <span className="mr-1.5 opacity-70">{c.due_time.slice(0, 5)}</span>}{c.title}
                  </button>
                ))}
              </div>
            )}
          </div>
        </div>

        {noDue.length > 0 && (
          <div className="shrink-0 rounded-xl border border-white/[0.08] bg-navy-900/70 p-2.5 lg:w-60">
            <div className="mb-1.5 text-xs font-bold text-slate-300">Bez termínu ({noDue.length})</div>
            <p className="mb-2 hidden text-[11px] text-slate-500 md:block">Přetažením na den nastavíš termín.</p>
            <div className="max-h-64 space-y-1 overflow-y-auto lg:max-h-[60vh]">
              {noDue.slice(0, 80).map(c => <DragChip key={c.id} card={c} labels={labels} cls={CHIP.none} onOpen={() => onOpenCard(c.id)} />)}
            </div>
          </div>
        )}
      </div>
      <DragOverlay dropAnimation={null}>
        {dragCard && <div className="max-w-[12rem] truncate rounded bg-blue-600 px-2 py-1 text-xs font-semibold text-white shadow-xl">{dragCard.title}</div>}
      </DragOverlay>
    </DndContext>
  );
}

function DayCell({ date, day, inMonth, isToday, isSelected, cards, labels, onSelect, onOpenCard }: {
  date: string; day: number; inMonth: boolean; isToday: boolean; isSelected: boolean; cards: Card[]; labels: Label[];
  onSelect: () => void; onOpenCard: (id: string) => void;
}) {
  const { setNodeRef, isOver } = useDroppable({ id: date });
  const today = localDate();
  const MAX = 3;
  return (
    <div
      ref={setNodeRef} onClick={onSelect}
      className={`min-h-[3.5rem] p-1 md:min-h-[6.5rem] ${inMonth ? 'bg-[#101d3b]' : 'bg-[#0a1226]'} ${isOver ? 'ring-2 ring-inset ring-blue-400' : ''} ${isSelected ? 'ring-1 ring-inset ring-white/40 md:ring-0' : ''}`}
    >
      <div className="mb-0.5 flex justify-end">
        <span className={`inline-flex h-5 min-w-[1.25rem] items-center justify-center rounded-full px-1 text-[11px] font-bold ${isToday ? 'bg-blue-600 text-white' : inMonth ? 'text-slate-300' : 'text-slate-600'}`}>{day}</span>
      </div>
      {/* desktop: štítky karet */}
      <div className={`hidden space-y-0.5 md:block ${inMonth ? '' : 'opacity-50'}`}>
        {cards.slice(0, MAX).map(c => <DragChip key={c.id} card={c} labels={labels} cls={CHIP[dueState(c, today)]} onOpen={() => onOpenCard(c.id)} />)}
        {cards.length > MAX && <div className="px-1 text-[10px] font-semibold text-slate-400">+{cards.length - MAX} dalších</div>}
      </div>
      {/* telefon: tečky */}
      <div className="flex flex-wrap justify-center gap-0.5 md:hidden">
        {cards.slice(0, 4).map(c => {
          const st = dueState(c, today);
          return <span key={c.id} className={`h-1.5 w-1.5 rounded-full ${st === 'overdue' ? 'bg-red-400' : st === 'done' ? 'bg-emerald-400' : st === 'today' ? 'bg-amber-400' : 'bg-blue-400'}`} />;
        })}
      </div>
    </div>
  );
}

function DragChip({ card, labels, cls, onOpen }: { card: Card; labels: Label[]; cls: string; onOpen: () => void }) {
  const { attributes, listeners, setNodeRef, isDragging } = useDraggable({ id: card.id });
  const first = labels.find(l => card.label_ids.includes(l.id));
  return (
    <button
      ref={setNodeRef} {...attributes} {...listeners}
      onClick={e => { e.stopPropagation(); onOpen(); }}
      style={{ touchAction: 'manipulation' }}
      className={`flex w-full items-center gap-1 truncate rounded px-1.5 py-0.5 text-left text-[11px] font-semibold ${cls} ${isDragging ? 'opacity-30' : ''}`}
      title={card.title}
    >
      {first && <span className={`h-1.5 w-1.5 shrink-0 rounded-full ${LABEL_COLORS[first.color]?.dot || 'bg-[#94a3b8]'}`} />}
      {card.due_time && <span className="shrink-0 opacity-70">{card.due_time.slice(0, 5)}</span>}
      <span className="truncate">{card.title}</span>
    </button>
  );
}
