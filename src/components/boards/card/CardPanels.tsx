import { useEffect, useMemo, useState } from 'react';
import { Check, Loader2, Plus } from 'lucide-react';
import * as api from '../../../lib/boards/api';
import type { CardDetail } from '../../../lib/boards/api';
import { addDays, localDate } from '../../../lib/boards/filters';
import { describeRecurrence, previewRuns } from '../../../lib/boards/recurrence';
import {
  LABEL_COLORS,
  type Board, type BoardList, type Card, type Label, type Member, type Recurrence, type RecurrenceFreq,
} from '../../../lib/boards/types';
import { Avatar, btnGhost, btnPrimary, inputCls } from '../ui';

const fmt = (d: string) => { const [y, m, day] = d.split('-').map(Number); return new Date(y, m - 1, day).toLocaleDateString('cs-CZ', { weekday: 'short', day: 'numeric', month: 'numeric', year: 'numeric' }); };

// ------------------------------------------------------------ členové
export function MembersPanel({ card, members, onToggle }: { card: Card; members: Member[]; onToggle: (id: string, name: string) => void }) {
  const [q, setQ] = useState('');
  const shown = members.filter(m => !q || m.name.toLowerCase().includes(q.toLowerCase()));
  return (
    <div>
      {members.length > 7 && <input value={q} onChange={e => setQ(e.target.value)} placeholder="Hledat…" className={`${inputCls} mb-2`} />}
      <div className="max-h-64 space-y-0.5 overflow-y-auto">
        {shown.map(m => (
          <button key={m.id} onClick={() => onToggle(m.id, m.name)} className="flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left hover:bg-white/[0.08]">
            <Avatar member={m} />
            <span className="min-w-0 flex-1 truncate text-sm text-slate-200">{m.name}</span>
            {card.member_ids.includes(m.id) && <Check className="h-4 w-4 text-emerald-400" />}
          </button>
        ))}
        {shown.length === 0 && <p className="px-2 py-2 text-xs text-slate-500">Nikdo nenalezen.</p>}
      </div>
    </div>
  );
}

// ------------------------------------------------------------ štítky
export function LabelsPanel({ card, labels, onToggle, onCreate }: {
  card: Card; labels: Label[]; onToggle: (id: string) => void; onCreate?: (name: string, color: string) => Promise<Label | null>;
}) {
  const [creating, setCreating] = useState(false);
  const [name, setName] = useState('');
  const [color, setColor] = useState('green');
  const create = async () => {
    if (!onCreate) return;
    const l = await onCreate(name.trim(), color);
    if (l) onToggle(l.id);
    setName(''); setCreating(false);
  };
  return (
    <div>
      <div className="max-h-64 space-y-1 overflow-y-auto">
        {labels.map(l => (
          <button key={l.id} onClick={() => onToggle(l.id)} className="flex w-full items-center gap-2 rounded-lg px-1.5 py-1 text-left hover:bg-white/[0.08]">
            <span className={`h-6 flex-1 truncate rounded px-2 text-xs font-semibold leading-6 ${LABEL_COLORS[l.color]?.chip || LABEL_COLORS.gray.chip}`}>{l.name || ' '}</span>
            <span className="w-4">{card.label_ids.includes(l.id) && <Check className="h-4 w-4 text-emerald-400" />}</span>
          </button>
        ))}
        {labels.length === 0 && <p className="px-1 py-1 text-xs text-slate-500">Nástěnka zatím nemá žádné štítky.</p>}
      </div>
      {onCreate && (creating ? (
        <div className="mt-2 space-y-2 border-t border-white/10 pt-2">
          <input autoFocus value={name} onChange={e => setName(e.target.value)} placeholder="Název štítku" className={inputCls} onKeyDown={e => { if (e.key === 'Enter') create(); }} />
          <ColorSwatches value={color} onChange={setColor} />
          <div className="flex gap-1">
            <button onClick={create} className={btnPrimary}>Vytvořit</button>
            <button onClick={() => setCreating(false)} className={btnGhost}>Zrušit</button>
          </div>
        </div>
      ) : (
        <button onClick={() => setCreating(true)} className="mt-2 flex w-full items-center justify-center gap-1.5 rounded-lg bg-white/[0.06] px-3 py-2 text-xs font-semibold text-slate-200 hover:bg-white/[0.12]">
          <Plus className="h-3.5 w-3.5" /> Nový štítek
        </button>
      ))}
    </div>
  );
}

export function ColorSwatches({ value, onChange, allowNone = false }: { value: string | null; onChange: (c: string) => void; allowNone?: boolean }) {
  return (
    <div className="flex flex-wrap gap-1.5">
      {Object.entries(LABEL_COLORS).map(([key, c]) => (
        <button key={key} type="button" onClick={() => onChange(key)} title={c.name}
          className={`h-7 w-9 rounded ${c.dot} ${value === key ? 'ring-2 ring-white ring-offset-2 ring-offset-navy-800' : 'opacity-80 hover:opacity-100'}`} />
      ))}
      {allowNone && (
        <button type="button" onClick={() => onChange('')} className={`h-7 rounded border border-white/15 px-2 text-xs text-slate-300 hover:bg-white/10 ${!value ? 'ring-2 ring-white' : ''}`}>Bez</button>
      )}
    </div>
  );
}

// ------------------------------------------------------------ termíny
export function DatesPanel({ card, onSave, onClose }: {
  card: Card; onSave: (patch: Partial<Card>) => void; onClose: () => void;
}) {
  const [start, setStart] = useState(card.start_date || '');
  const [due, setDue] = useState(card.due_date || '');
  const [time, setTime] = useState(card.due_time ? card.due_time.slice(0, 5) : '');
  const today = localDate();
  return (
    <div className="space-y-2.5">
      <div className="flex flex-wrap gap-1">
        {[['Dnes', today], ['Zítra', addDays(today, 1)], ['Za týden', addDays(today, 7)]].map(([label, d]) => (
          <button key={label} onClick={() => setDue(d)} className="rounded-lg bg-white/[0.06] px-2.5 py-1 text-xs font-semibold text-slate-200 hover:bg-white/[0.12]">{label}</button>
        ))}
      </div>
      <label className="block text-[11px] font-bold uppercase tracking-wider text-slate-500">Termín
        <div className="mt-1 flex gap-2">
          <input type="date" value={due} onChange={e => setDue(e.target.value)} className={inputCls} />
          <input type="time" value={time} onChange={e => setTime(e.target.value)} className={`${inputCls} w-28`} disabled={!due} />
        </div>
      </label>
      <label className="block text-[11px] font-bold uppercase tracking-wider text-slate-500">Začátek (volitelné)
        <input type="date" value={start} onChange={e => setStart(e.target.value)} className={`${inputCls} mt-1`} />
      </label>
      <div className="flex gap-1 pt-1">
        <button onClick={() => { onSave({ due_date: due || null, due_time: due && time ? `${time}:00` : null, start_date: start || null }); onClose(); }} className={btnPrimary}>Uložit</button>
        <button onClick={() => { onSave({ due_date: null, due_time: null, start_date: null }); onClose(); }} className={btnGhost}>Odebrat</button>
      </div>
    </div>
  );
}

// ------------------------------------------------------------ cíl přesunu / kopie
function useTarget(card: Card, currentLists: BoardList[]) {
  const [boards, setBoards] = useState<Board[]>([]);
  const [boardId, setBoardId] = useState(card.board_id || '');
  const [lists, setLists] = useState<BoardList[]>(currentLists);
  const [listId, setListId] = useState(card.list_id || currentLists[0]?.id || '');
  const [at, setAt] = useState<'top' | 'bottom'>('bottom');

  useEffect(() => { api.listBoards().then(b => setBoards(b.filter(x => !x.is_archived))).catch(() => undefined); }, []);
  useEffect(() => {
    if (!boardId) { setLists([]); setListId(''); return; }
    if (boardId === card.board_id) {
      setLists(currentLists);
      setListId(prev => (currentLists.some(l => l.id === prev) ? prev : currentLists[0]?.id || ''));
      return;
    }
    let alive = true;
    api.listListsOfBoard(boardId).then(l => { if (alive) { setLists(l); setListId(l[0]?.id || ''); } }).catch(() => undefined);
    return () => { alive = false; };
  }, [boardId, card.board_id, currentLists]);

  return { boards, boardId, setBoardId, lists, listId, setListId, at, setAt };
}

function TargetFields({ t }: { t: ReturnType<typeof useTarget> }) {
  return (
    <>
      <label className="block text-[11px] font-bold uppercase tracking-wider text-slate-500">Nástěnka
        <select value={t.boardId} onChange={e => t.setBoardId(e.target.value)} className={`${inputCls} mt-1`}>
          {!t.boardId && <option value="">— vyber nástěnku —</option>}
          {t.boards.map(b => <option key={b.id} value={b.id} className="bg-navy-800">{b.name}</option>)}
        </select>
      </label>
      <div className="grid grid-cols-[1fr_7rem] gap-2">
        <label className="block text-[11px] font-bold uppercase tracking-wider text-slate-500">Sloupec
          <select value={t.listId} onChange={e => t.setListId(e.target.value)} className={`${inputCls} mt-1`}>
            {t.lists.length === 0 && <option value="">—</option>}
            {t.lists.map(l => <option key={l.id} value={l.id} className="bg-navy-800">{l.name}</option>)}
          </select>
        </label>
        <label className="block text-[11px] font-bold uppercase tracking-wider text-slate-500">Pozice
          <select value={t.at} onChange={e => t.setAt(e.target.value as 'top' | 'bottom')} className={`${inputCls} mt-1`}>
            <option value="bottom" className="bg-navy-800">Dole</option>
            <option value="top" className="bg-navy-800">Nahoře</option>
          </select>
        </label>
      </div>
    </>
  );
}

export function MovePanel({ card, lists, onMoveInBoard, onMovedAway, onError, onClose }: {
  card: Card; lists: BoardList[]; onMoveInBoard: (listId: string, at: 'top' | 'bottom') => void;
  onMovedAway: (boardName: string) => void; onError: (m: string) => void; onClose: () => void;
}) {
  const t = useTarget(card, lists);
  const [busy, setBusy] = useState(false);
  const submit = async () => {
    if (!t.boardId || !t.listId) return;
    if (t.boardId === card.board_id) { onMoveInBoard(t.listId, t.at); onClose(); return; }
    setBusy(true);
    try {
      const position = await api.edgePosition(t.listId, t.at);
      await api.moveCardToBoard(card, t.boardId, t.listId, position);
      onMovedAway(t.boards.find(b => b.id === t.boardId)?.name || '');
    } catch (e) {
      onError((e as Error).message);
    }
    setBusy(false);
  };
  return (
    <div className="space-y-2.5">
      <TargetFields t={t} />
      {t.boardId && t.boardId !== card.board_id && card.label_ids.length > 0 && (
        <p className="text-[11px] text-amber-300">Štítky patří nástěnce — při přesunu jinam se z karty odeberou.</p>
      )}
      <button onClick={submit} disabled={busy || !t.listId} className={btnPrimary}>{busy && <Loader2 className="h-4 w-4 animate-spin" />} {card.board_id ? 'Přesunout' : 'Přidat na nástěnku'}</button>
    </div>
  );
}

export function CopyPanel({ card, lists, userId, asTemplate = false, onDone, onError }: {
  card: Card; lists: BoardList[]; userId: string; asTemplate?: boolean;
  onDone: (copy: Card, sameBoard: boolean) => void; onError: (m: string) => void;
}) {
  const t = useTarget(card, lists);
  const [title, setTitle] = useState(asTemplate ? card.title : card.is_template ? card.title : `${card.title} (kopie)`);
  const [keep, setKeep] = useState({ checklists: true, labels: true, members: !asTemplate, due: false });
  const [busy, setBusy] = useState(false);
  const submit = async () => {
    if (!title.trim() || (!asTemplate && (!t.boardId || !t.listId))) return;
    setBusy(true);
    try {
      const boardId = asTemplate ? card.board_id : t.boardId;
      const listId = asTemplate ? card.list_id : t.listId;
      const position = asTemplate ? 0 : await api.edgePosition(listId!, t.at);
      const copy = await api.copyCard(card, {
        title: title.trim(), boardId, listId, position, userId,
        keepChecklists: keep.checklists, keepLabels: keep.labels, keepMembers: keep.members, keepDue: keep.due, asTemplate,
      });
      if (!asTemplate) api.logActivity(boardId, copy.id, 'copied', { from: card.title });
      onDone(copy, boardId === card.board_id);
    } catch (e) {
      onError((e as Error).message);
    }
    setBusy(false);
  };
  const Opt = ({ k, label }: { k: keyof typeof keep; label: string }) => (
    <label className="flex cursor-pointer items-center gap-2 text-sm text-slate-200">
      <input type="checkbox" checked={keep[k]} onChange={e => setKeep(v => ({ ...v, [k]: e.target.checked }))} className="h-4 w-4 rounded border-white/20 bg-navy-900" /> {label}
    </label>
  );
  return (
    <div className="space-y-2.5">
      <label className="block text-[11px] font-bold uppercase tracking-wider text-slate-500">Název
        <textarea rows={2} value={title} onChange={e => setTitle(e.target.value)} className={`${inputCls} mt-1 resize-none`} />
      </label>
      <div className="space-y-1.5">
        <Opt k="checklists" label="Zachovat checklisty" />
        <Opt k="labels" label="Zachovat štítky" />
        <Opt k="members" label="Zachovat členy" />
        {!asTemplate && <Opt k="due" label="Zachovat termín" />}
      </div>
      {!asTemplate && <TargetFields t={t} />}
      {asTemplate && <p className="text-[11px] text-slate-500">Šablona se uloží k nástěnce. Novou kartu z ní založíš v nabídce sloupce nebo v Menu → Šablony.</p>}
      <button onClick={submit} disabled={busy || !title.trim()} className={btnPrimary}>{busy && <Loader2 className="h-4 w-4 animate-spin" />} {asTemplate ? 'Uložit šablonu' : 'Vytvořit kopii'}</button>
    </div>
  );
}

// ------------------------------------------------------------ opakování
export function RecurrencePanel({ card, lists, detail, onSaved, onError, onClose }: {
  card: Card; lists: BoardList[]; detail: CardDetail; onSaved: (r: Recurrence | null, text: string) => void; onError: (m: string) => void; onClose: () => void;
}) {
  const r = detail.recurrence;
  const [freq, setFreq] = useState<RecurrenceFreq>(r?.freq || 'weekly');
  const [interval, setIntervalN] = useState(String(r?.interval_n || 1));
  const [weekdaysOnly, setWeekdaysOnly] = useState(r?.weekdays_only || false);
  const [nextRun, setNextRun] = useState(r?.next_run || addDays(localDate(), 1));
  const [listId, setListId] = useState(r?.target_list_id || card.list_id || lists[0]?.id || '');
  const [offset, setOffset] = useState(String(r?.due_offset_days ?? 0));
  const [busy, setBusy] = useState(false);
  const n = Math.min(365, Math.max(1, parseInt(interval) || 1));
  const preview = useMemo(() => (nextRun ? previewRuns(nextRun, freq, n, weekdaysOnly, 3) : []), [nextRun, freq, n, weekdaysOnly]);

  const save = async () => {
    if (!card.board_id || !nextRun) return;
    setBusy(true);
    const row: Recurrence = {
      task_id: card.id, board_id: card.board_id, freq, interval_n: n, weekdays_only: freq === 'daily' && weekdaysOnly,
      next_run: nextRun, target_list_id: listId || null, due_offset_days: Math.max(0, parseInt(offset) || 0), is_active: true, last_run: r?.last_run || null,
    };
    try {
      await api.saveRecurrence(row);
      onSaved(row, `nastavil(a) opakování: ${describeRecurrence(row)}`);
      onClose();
    } catch (e) {
      onError((e as Error).message);
    }
    setBusy(false);
  };
  const stop = async () => {
    setBusy(true);
    try { await api.deleteRecurrence(card.id); onSaved(null, 'zrušil(a) opakování'); onClose(); } catch (e) { onError((e as Error).message); }
    setBusy(false);
  };

  if (!card.board_id) return <p className="text-xs text-slate-500">Opakování lze nastavit jen u karty na nástěnce.</p>;
  return (
    <div className="space-y-2.5">
      <p className="text-[11px] leading-snug text-slate-400">V daný den se do zvoleného sloupce založí kopie této karty — s popisem, štítky, členy a neodškrtnutými checklisty.</p>
      <div className="grid grid-cols-[5rem_1fr] gap-2">
        <label className="block text-[11px] font-bold uppercase tracking-wider text-slate-500">Každý
          <input type="number" min={1} max={365} value={interval} onChange={e => setIntervalN(e.target.value)} className={`${inputCls} mt-1`} />
        </label>
        <label className="block text-[11px] font-bold uppercase tracking-wider text-slate-500">Období
          <select value={freq} onChange={e => setFreq(e.target.value as RecurrenceFreq)} className={`${inputCls} mt-1`}>
            <option value="daily" className="bg-navy-800">den</option>
            <option value="weekly" className="bg-navy-800">týden</option>
            <option value="monthly" className="bg-navy-800">měsíc</option>
            <option value="yearly" className="bg-navy-800">rok</option>
          </select>
        </label>
      </div>
      {freq === 'daily' && (
        <label className="flex cursor-pointer items-center gap-2 text-sm text-slate-200">
          <input type="checkbox" checked={weekdaysOnly} onChange={e => setWeekdaysOnly(e.target.checked)} className="h-4 w-4" /> Jen pracovní dny
        </label>
      )}
      <label className="block text-[11px] font-bold uppercase tracking-wider text-slate-500">Příště založit
        <input type="date" value={nextRun} min={localDate()} onChange={e => setNextRun(e.target.value)} className={`${inputCls} mt-1`} />
      </label>
      <label className="block text-[11px] font-bold uppercase tracking-wider text-slate-500">Do sloupce
        <select value={listId} onChange={e => setListId(e.target.value)} className={`${inputCls} mt-1`}>
          {lists.map(l => <option key={l.id} value={l.id} className="bg-navy-800">{l.name}</option>)}
        </select>
      </label>
      <label className="block text-[11px] font-bold uppercase tracking-wider text-slate-500">Termín nové karty (dní po založení)
        <input type="number" min={0} max={365} value={offset} onChange={e => setOffset(e.target.value)} className={`${inputCls} mt-1`} />
      </label>
      {preview.length > 0 && (
        <p className="rounded-lg bg-white/[0.04] px-2.5 py-2 text-[11px] text-slate-400">
          <span className="font-semibold text-slate-300">{describeRecurrence({ freq, interval_n: n, weekdays_only: freq === 'daily' && weekdaysOnly })}</span> — nejbližší: {preview.map(fmt).join(', ')}
        </p>
      )}
      <div className="flex gap-1">
        <button onClick={save} disabled={busy || !nextRun || !listId} className={btnPrimary}>{busy && <Loader2 className="h-4 w-4 animate-spin" />} Uložit</button>
        {r && <button onClick={stop} disabled={busy} className={btnGhost}>Zrušit opakování</button>}
      </div>
    </div>
  );
}

// ------------------------------------------------------------ projekt
export function ProjectPanel({ card, onPick }: { card: Card; onPick: (projectId: string | null) => void }) {
  const [projects, setProjects] = useState<{ id: string; project_name: string }[] | null>(null);
  const [q, setQ] = useState('');
  useEffect(() => { api.listProjectsLite().then(setProjects); }, []);
  const shown = (projects || []).filter(p => !q || p.project_name.toLowerCase().includes(q.toLowerCase())).slice(0, 60);
  return (
    <div>
      <input autoFocus value={q} onChange={e => setQ(e.target.value)} placeholder="Hledat projekt…" className={`${inputCls} mb-2`} />
      <div className="max-h-60 space-y-0.5 overflow-y-auto">
        {projects === null && <Loader2 className="mx-auto my-3 h-4 w-4 animate-spin text-slate-400" />}
        {card.project_id && <button onClick={() => onPick(null)} className="w-full rounded-lg px-2 py-1.5 text-left text-sm text-amber-300 hover:bg-white/[0.08]">Zrušit vazbu na projekt</button>}
        {shown.map(p => (
          <button key={p.id} onClick={() => onPick(p.id)} className="flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left text-sm text-slate-200 hover:bg-white/[0.08]">
            <span className="min-w-0 flex-1 truncate">{p.project_name}</span>
            {card.project_id === p.id && <Check className="h-4 w-4 text-emerald-400" />}
          </button>
        ))}
      </div>
    </div>
  );
}

