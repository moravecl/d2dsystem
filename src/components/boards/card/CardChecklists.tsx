import { confirmDialog } from '../../../lib/dialogs';
import { useState } from 'react';
import { CheckSquare, Square, Trash2, X } from 'lucide-react';
import * as api from '../../../lib/boards/api';
import type { CardDetail } from '../../../lib/boards/api';
import { positionAtEnd } from '../../../lib/boards/position';
import type { Checklist, ChecklistItem } from '../../../lib/boards/types';

interface Props {
  cardId: string;
  detail: CardDetail;
  setDetail: (fn: (d: CardDetail) => CardDetail) => void;
  onError: (msg: string) => void;
  /** Právě byla odškrtnuta poslední položka všech checklistů. */
  onAllDone: () => void;
}

export default function CardChecklists({ cardId, detail, setDetail, onError, onAllDone }: Props) {
  const run = async (fn: () => Promise<unknown>) => {
    try { await fn(); } catch (e) { onError((e as Error).message); }
  };

  const toggle = (item: ChecklistItem) => {
    const next = !item.is_done;
    const items = detail.items.map(i => (i.id === item.id ? { ...i, is_done: next } : i));
    const wasAll = detail.items.length > 0 && detail.items.every(i => i.is_done);
    const isAll = items.length > 0 && items.every(i => i.is_done);
    setDetail(d => ({ ...d, items }));
    run(async () => {
      await api.updateChecklistItem(item.id, { is_done: next });
      if (isAll && !wasAll) onAllDone();
    });
  };

  return (
    <div className="space-y-5">
      {detail.checklists.map(cl => (
        <ChecklistBlock
          key={cl.id} checklist={cl} items={detail.items.filter(i => i.checklist_id === cl.id)}
          onToggle={toggle}
          onRename={name => { setDetail(d => ({ ...d, checklists: d.checklists.map(c => (c.id === cl.id ? { ...c, name } : c)) })); run(() => api.updateChecklist(cl.id, { name })); }}
          onDelete={async () => {
            if (!(await confirmDialog(`Smazat checklist „${cl.name}"?`))) return;
            setDetail(d => ({ ...d, checklists: d.checklists.filter(c => c.id !== cl.id), items: d.items.filter(i => i.checklist_id !== cl.id) }));
            run(() => api.deleteChecklist(cl.id));
          }}
          onAddItem={text => run(async () => {
            const item = await api.createChecklistItem(cl.id, cardId, text, positionAtEnd(detail.items.filter(i => i.checklist_id === cl.id)));
            setDetail(d => ({ ...d, items: [...d.items, item] }));
          })}
          onEditItem={(item, text) => { setDetail(d => ({ ...d, items: d.items.map(i => (i.id === item.id ? { ...i, text } : i)) })); run(() => api.updateChecklistItem(item.id, { text })); }}
          onDeleteItem={item => { setDetail(d => ({ ...d, items: d.items.filter(i => i.id !== item.id) })); run(() => api.deleteChecklistItem(item.id)); }}
        />
      ))}
    </div>
  );
}

function ChecklistBlock({ checklist, items, onToggle, onRename, onDelete, onAddItem, onEditItem, onDeleteItem }: {
  checklist: Checklist; items: ChecklistItem[];
  onToggle: (i: ChecklistItem) => void; onRename: (name: string) => void; onDelete: () => void;
  onAddItem: (text: string) => void; onEditItem: (i: ChecklistItem, text: string) => void; onDeleteItem: (i: ChecklistItem) => void;
}) {
  const [name, setName] = useState(checklist.name);
  const [editingName, setEditingName] = useState(false);
  const [newText, setNewText] = useState('');
  const [adding, setAdding] = useState(false);
  const [editId, setEditId] = useState<string | null>(null);
  const [editText, setEditText] = useState('');
  const [hideDone, setHideDone] = useState(false);
  const done = items.filter(i => i.is_done).length;
  const pct = items.length ? Math.round((done / items.length) * 100) : 0;
  const shown = hideDone ? items.filter(i => !i.is_done) : items;

  const addItem = () => {
    // více řádků najednou = více položek (vložení seznamu ze schránky)
    const lines = newText.split('\n').map(l => l.trim()).filter(Boolean);
    if (lines.length === 0) return;
    lines.forEach(onAddItem);
    setNewText('');
  };

  return (
    <div>
      <div className="mb-1.5 flex items-center gap-2">
        <CheckSquare className="h-4 w-4 shrink-0 text-slate-400" />
        {editingName ? (
          <input
            autoFocus value={name} onChange={e => setName(e.target.value)}
            onBlur={() => { setEditingName(false); const n = name.trim(); if (n && n !== checklist.name) onRename(n); else setName(checklist.name); }}
            onKeyDown={e => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur(); }}
            className="min-w-0 flex-1 rounded border border-blue-400 bg-navy-900 px-2 py-0.5 text-sm font-bold text-white focus:outline-none"
          />
        ) : (
          <button onClick={() => setEditingName(true)} className="min-w-0 flex-1 truncate text-left text-sm font-bold text-white">{checklist.name}</button>
        )}
        {done > 0 && (
          <button onClick={() => setHideDone(v => !v)} className="shrink-0 rounded px-2 py-1 text-[11px] font-semibold text-slate-400 hover:bg-white/10 hover:text-white">
            {hideDone ? `Zobrazit hotové (${done})` : 'Skrýt hotové'}
          </button>
        )}
        <button onClick={onDelete} title="Smazat checklist" className="shrink-0 rounded p-1 text-slate-500 hover:bg-white/10 hover:text-red-400"><Trash2 className="h-3.5 w-3.5" /></button>
      </div>
      <div className="mb-2 flex items-center gap-2">
        <span className="w-8 text-right text-[11px] tabular-nums text-slate-400">{pct}%</span>
        <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-white/10">
          <div className={`h-full rounded-full transition-all ${pct === 100 ? 'bg-[#10b981]' : 'bg-[#3b82f6]'}`} style={{ width: `${pct}%` }} />
        </div>
      </div>
      <div className="space-y-0.5">
        {shown.map(item => (
          <div key={item.id} className="group flex items-start gap-2 rounded-lg px-1 py-1 hover:bg-white/[0.04]">
            <button onClick={() => onToggle(item)} className={`mt-0.5 shrink-0 ${item.is_done ? 'text-emerald-400' : 'text-slate-500 hover:text-white'}`}>
              {item.is_done ? <CheckSquare className="h-4 w-4" /> : <Square className="h-4 w-4" />}
            </button>
            {editId === item.id ? (
              <input
                autoFocus value={editText} onChange={e => setEditText(e.target.value)}
                onBlur={() => { const t = editText.trim(); if (t && t !== item.text) onEditItem(item, t); setEditId(null); }}
                onKeyDown={e => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur(); if (e.key === 'Escape') setEditId(null); }}
                className="min-w-0 flex-1 rounded border border-blue-400 bg-navy-900 px-2 py-0.5 text-sm text-white focus:outline-none"
              />
            ) : (
              <span
                onClick={() => { setEditId(item.id); setEditText(item.text); }}
                className={`min-w-0 flex-1 cursor-text break-words text-sm ${item.is_done ? 'text-slate-500 line-through' : 'text-slate-200'}`}
              >
                {item.text}
              </span>
            )}
            <button onClick={() => onDeleteItem(item)} className="shrink-0 rounded p-0.5 text-slate-600 hover:text-red-400 md:opacity-0 md:group-hover:opacity-100"><X className="h-3.5 w-3.5" /></button>
          </div>
        ))}
      </div>
      {adding ? (
        <div className="mt-1.5 pl-7">
          <textarea
            autoFocus rows={2} value={newText} onChange={e => setNewText(e.target.value)} placeholder="Přidat položku…"
            onKeyDown={e => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); addItem(); } if (e.key === 'Escape') setAdding(false); }}
            className="w-full resize-none rounded-lg border border-white/10 bg-navy-900 px-2.5 py-1.5 text-sm text-white placeholder:text-slate-500 focus:border-blue-400 focus:outline-none"
          />
          <div className="mt-1 flex items-center gap-1">
            <button onClick={addItem} disabled={!newText.trim()} className="rounded-lg bg-blue-600 px-3 py-1.5 text-xs font-bold text-white hover:bg-blue-700 disabled:opacity-50">Přidat</button>
            <button onClick={() => setAdding(false)} className="rounded-lg px-3 py-1.5 text-xs font-semibold text-slate-400 hover:bg-white/10 hover:text-white">Zavřít</button>
          </div>
        </div>
      ) : (
        <button onClick={() => setAdding(true)} className="ml-7 mt-1.5 rounded-lg bg-white/[0.06] px-3 py-1.5 text-xs font-semibold text-slate-300 hover:bg-white/[0.12]">Přidat položku</button>
      )}
    </div>
  );
}
