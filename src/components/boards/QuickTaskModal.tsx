import { useEffect, useState } from 'react';
import { Loader2 } from 'lucide-react';
import Modal from '../ui/Modal';
import * as api from '../../lib/boards/api';
import { createQuickCard } from '../../lib/boards/quickCard';
import type { Board, BoardList, Card, Member } from '../../lib/boards/types';
import { btnGhost, btnPrimary, inputCls } from './ui';

interface Props {
  open: boolean;
  /** Nástěnky, na které lze úkol založit (nearchivované). */
  boards: Board[];
  /** Předvybraná nástěnka — otevřená, jinak hlavní. */
  boardId: string | null;
  members: Member[];
  userId: string;
  onClose: () => void;
  onCreated: (card: Card, board: Board) => void;
  onError: (msg: string) => void;
}

const labelCls = 'block text-[11px] font-bold uppercase tracking-wider text-slate-500';

/** Rychlé založení úkolu odkudkoli: název, kam patří, kdo ho řeší a do kdy. */
export default function QuickTaskModal({ open, boards, boardId, members, userId, onClose, onCreated, onError }: Props) {
  const [title, setTitle] = useState('');
  const [board, setBoard] = useState('');
  const [lists, setLists] = useState<BoardList[]>([]);
  const [list, setList] = useState('');
  const [assignee, setAssignee] = useState(userId);
  const [due, setDue] = useState('');
  const [project, setProject] = useState('');
  const [projects, setProjects] = useState<{ id: string; project_name: string }[]>([]);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!open) return;
    setTitle(''); setDue(''); setProject(''); setAssignee(userId); setBusy(false);
    setBoard(boardId && boards.some(b => b.id === boardId) ? boardId : (boards.find(b => b.is_default) || boards[0])?.id || '');
    api.listProjectsLite().then(setProjects).catch(() => setProjects([]));
    // jen při otevření: změna seznamu nástěnek na pozadí nesmí přepsat rozepsaný úkol
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  useEffect(() => {
    if (!open || !board) { setLists([]); setList(''); return; }
    let alive = true;
    api.listListsOfBoard(board).then(ls => {
      if (!alive) return;
      setLists(ls);
      // nový úkol patří do prvního sloupce, který není „hotovo"
      setList((ls.find(l => !l.is_done_list) || ls[0])?.id || '');
    }).catch(() => { if (alive) { setLists([]); setList(''); } });
    return () => { alive = false; };
  }, [open, board]);

  const create = async () => {
    const b = boards.find(x => x.id === board);
    if (!title.trim() || !b || !list || busy) return;
    setBusy(true);
    try {
      const card = await createQuickCard({
        title: title.trim(), boardId: b.id, listId: list,
        assigneeId: assignee || null, dueDate: due || null, projectId: project || null,
      }, userId);
      onCreated(card, b);
    } catch (e) {
      onError((e as Error).message);
      setBusy(false);
    }
  };

  return (
    <Modal open={open} onClose={onClose} title="Nový úkol" size="md"
      footer={<>
        <button onClick={onClose} className={btnGhost}>Zrušit</button>
        <button onClick={create} disabled={!title.trim() || !list || busy} className={btnPrimary}>{busy && <Loader2 className="h-4 w-4 animate-spin" />} Přidat úkol</button>
      </>}>
      <div className="space-y-3">
        <input autoFocus value={title} onChange={e => setTitle(e.target.value)} placeholder="Co je potřeba udělat?" className={inputCls}
          onKeyDown={e => { if (e.key === 'Enter') create(); }} />
        <div className="grid grid-cols-2 gap-3">
          <label className={labelCls}>Nástěnka
            <select value={board} onChange={e => setBoard(e.target.value)} className={`${inputCls} mt-1`}>
              {boards.map(b => <option key={b.id} value={b.id} className="bg-navy-800">{b.name}</option>)}
            </select>
          </label>
          <label className={labelCls}>Sloupec
            <select value={list} onChange={e => setList(e.target.value)} className={`${inputCls} mt-1`}>
              {lists.length === 0 && <option value="">—</option>}
              {lists.map(l => <option key={l.id} value={l.id} className="bg-navy-800">{l.name}</option>)}
            </select>
          </label>
          <label className={labelCls}>Řešitel
            <select value={assignee} onChange={e => setAssignee(e.target.value)} className={`${inputCls} mt-1`}>
              <option value="" className="bg-navy-800">Nikdo</option>
              {members.map(m => <option key={m.id} value={m.id} className="bg-navy-800">{m.name}</option>)}
            </select>
          </label>
          <label className={labelCls}>Termín
            <input type="date" value={due} onChange={e => setDue(e.target.value)} className={`${inputCls} mt-1`} />
          </label>
        </div>
        <label className={labelCls}>Projekt
          <select value={project} onChange={e => setProject(e.target.value)} className={`${inputCls} mt-1`}>
            <option value="" className="bg-navy-800">Bez projektu</option>
            {projects.map(p => <option key={p.id} value={p.id} className="bg-navy-800">{p.project_name}</option>)}
          </select>
        </label>
        {boards.length > 0 && lists.length === 0 && board && <p className="text-xs text-amber-200">Tato nástěnka zatím nemá žádný sloupec — založ ho na nástěnce.</p>}
      </div>
    </Modal>
  );
}
