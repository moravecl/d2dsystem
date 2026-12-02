import { confirmDialog } from '../../lib/dialogs';
import { timeAgo } from '../../lib/boards/filters';
import { useCallback, useEffect, useState } from 'react';
import {
  Activity as ActivityIcon, Archive, Globe2, LayoutTemplate, Loader2, Lock, Pencil, Plus, RotateCcw, Settings, Tag, Trash2, X, Zap,
} from 'lucide-react';
import * as api from '../../lib/boards/api';
import { describeActivity } from '../../lib/boards/activityText';
import { describeAction, describeTrigger } from '../../lib/boards/automation';
import {
  ACTOR, BOARD_COLORS, LABEL_COLORS, PRIORITY_LABELS,
  type Activity, type Automation, type AutomationAction, type AutomationTrigger, type BoardList, type Card, type Label, type Member,
} from '../../lib/boards/types';
import { ColorSwatches } from './card/CardPanels';
import type { BoardApi } from './useBoard';
import { Avatar, btnGhost, btnPrimary, inputCls } from './ui';

type Tab = 'settings' | 'labels' | 'automations' | 'templates' | 'archive' | 'activity';

interface Props {
  b: BoardApi;
  members: Member[];
  initialTab?: Tab;
  onClose: () => void;
  onOpenCard: (card: Card) => void;
  onUseTemplate: (template: Card) => void;
  onBoardGone: () => void;
  onError: (m: string) => void;
  onInfo: (m: string) => void;
}

const TABS: { key: Tab; label: string; icon: typeof Settings }[] = [
  { key: 'settings', label: 'Nastavení', icon: Settings },
  { key: 'labels', label: 'Štítky', icon: Tag },
  { key: 'automations', label: 'Automatizace', icon: Zap },
  { key: 'templates', label: 'Šablony', icon: LayoutTemplate },
  { key: 'archive', label: 'Archiv', icon: Archive },
  { key: 'activity', label: 'Aktivita', icon: ActivityIcon },
];

export default function BoardMenu({ b, members, initialTab = 'settings', onClose, onOpenCard, onUseTemplate, onBoardGone, onError, onInfo }: Props) {
  const [tab, setTab] = useState<Tab>(initialTab);
  if (!b.board) return null;
  return (
    <div className="fixed inset-0 z-40 flex justify-end bg-black/50" onMouseDown={e => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="flex h-full w-full max-w-md flex-col border-l border-white/10 bg-navy-800 shadow-2xl" style={{ paddingTop: 'env(safe-area-inset-top)' }}>
        <div className="flex items-center justify-between border-b border-white/10 px-4 py-3">
          <span className="text-sm font-extrabold text-white">Menu nástěnky</span>
          <button onClick={onClose} className="rounded p-1 text-slate-400 hover:bg-white/10 hover:text-white"><X className="h-5 w-5" /></button>
        </div>
        <div className="flex gap-1 overflow-x-auto border-b border-white/10 px-2 py-2">
          {TABS.map(t => (
            <button key={t.key} onClick={() => setTab(t.key)}
              className={`flex shrink-0 items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-semibold transition ${tab === t.key ? 'bg-blue-600/25 text-blue-300' : 'text-slate-400 hover:bg-white/[0.06] hover:text-white'}`}>
              <t.icon className="h-3.5 w-3.5" /> {t.label}
            </button>
          ))}
        </div>
        <div className="flex-1 overflow-y-auto p-4">
          {tab === 'settings' && <SettingsTab b={b} members={members} onBoardGone={onBoardGone} onError={onError} />}
          {tab === 'labels' && <LabelsTab b={b} />}
          {tab === 'automations' && <AutomationsTab b={b} members={members} />}
          {tab === 'templates' && <TemplatesTab b={b} onOpenCard={onOpenCard} onUseTemplate={onUseTemplate} onError={onError} />}
          {tab === 'archive' && <ArchiveTab b={b} onOpenCard={onOpenCard} onError={onError} onInfo={onInfo} />}
          {tab === 'activity' && <ActivityTab boardId={b.board.id} members={members} />}
        </div>
      </div>
    </div>
  );
}

// ============================================================ nastavení
function SettingsTab({ b, members, onBoardGone, onError }: { b: BoardApi; members: Member[]; onBoardGone: () => void; onError: (m: string) => void }) {
  const board = b.board!;
  const [name, setName] = useState(board.name);
  const [description, setDescription] = useState(board.description || '');
  const [busy, setBusy] = useState(false);
  const canDelete = board.created_by === b.userId;

  return (
    <div className="space-y-5">
      <label className="block text-[11px] font-bold uppercase tracking-wider text-slate-500">Název
        <input value={name} onChange={e => setName(e.target.value)} onBlur={() => { const n = name.trim(); if (n && n !== board.name) b.patchBoard({ name: n }); else setName(board.name); }} className={`${inputCls} mt-1`} />
      </label>
      <label className="block text-[11px] font-bold uppercase tracking-wider text-slate-500">Popis
        <textarea rows={3} value={description} onChange={e => setDescription(e.target.value)} onBlur={() => { if (description !== (board.description || '')) b.patchBoard({ description }); }} className={`${inputCls} mt-1 resize-none`} />
      </label>
      <div>
        <div className="mb-1.5 text-[11px] font-bold uppercase tracking-wider text-slate-500">Barva</div>
        <div className="flex flex-wrap gap-1.5">
          {Object.entries(BOARD_COLORS).map(([key, c]) => (
            <button key={key} onClick={() => b.patchBoard({ color: key })} title={c.name}
              className={`h-8 w-12 rounded-lg bg-gradient-to-br ${c.bg} ${board.color === key ? 'ring-2 ring-white ring-offset-2 ring-offset-navy-800' : 'opacity-80 hover:opacity-100'}`} />
          ))}
        </div>
      </div>
      {board.is_default && (
        <p className="rounded-xl border border-blue-400/25 bg-blue-400/10 p-3 text-xs leading-relaxed text-blue-100">
          Toto je hlavní nástěnka firmy. Sbíhají se na ní úkoly z projektů, porad a dalších částí systému a její sloupce odpovídají stavům úkolu.
          Vidí ji celá firma a nejde archivovat ani smazat.
        </p>
      )}
      {!board.is_default && <div>
        <div className="mb-1.5 text-[11px] font-bold uppercase tracking-wider text-slate-500">Viditelnost</div>
        <div className="grid grid-cols-2 gap-2">
          <button onClick={() => b.patchBoard({ visibility: 'org' })} className={`rounded-xl border p-3 text-left ${board.visibility === 'org' ? 'border-blue-400/50 bg-blue-600/15' : 'border-white/10 hover:border-white/20'}`}>
            <Globe2 className="mb-1 h-4 w-4 text-blue-300" />
            <div className="text-sm font-bold text-white">Celá firma</div>
            <div className="text-[11px] text-slate-400">Vidí a upravuje každý člen organizace.</div>
          </button>
          <button onClick={() => b.patchBoard({ visibility: 'private' })} className={`rounded-xl border p-3 text-left ${board.visibility === 'private' ? 'border-amber-400/50 bg-amber-400/10' : 'border-white/10 hover:border-white/20'}`}>
            <Lock className="mb-1 h-4 w-4 text-amber-300" />
            <div className="text-sm font-bold text-white">Soukromá</div>
            <div className="text-[11px] text-slate-400">Jen zakladatel a vybraní členové.</div>
          </button>
        </div>
        {board.visibility === 'private' && (
          <div className="mt-3 space-y-0.5 rounded-xl border border-white/10 p-2">
            <div className="px-1 pb-1 text-[11px] font-bold uppercase tracking-wider text-slate-500">Členové nástěnky</div>
            {members.map(m => {
              const owner = m.id === board.created_by;
              const on = owner || b.boardMemberIds.includes(m.id);
              return (
                <label key={m.id} className={`flex items-center gap-2 rounded-lg px-2 py-1.5 ${owner ? 'opacity-70' : 'cursor-pointer hover:bg-white/[0.06]'}`}>
                  <input type="checkbox" checked={on} disabled={owner}
                    onChange={e => b.setBoardMembers(e.target.checked ? [...b.boardMemberIds, m.id] : b.boardMemberIds.filter(id => id !== m.id))} className="h-4 w-4" />
                  <Avatar member={m} />
                  <span className="min-w-0 flex-1 truncate text-sm text-slate-200">{m.name}</span>
                  {owner && <span className="text-[10px] text-slate-500">zakladatel</span>}
                </label>
              );
            })}
          </div>
        )}
      </div>}
      {!board.is_default && <div className="space-y-2 border-t border-white/10 pt-4">
        <button onClick={async () => { await b.patchBoard({ is_archived: true }); onBoardGone(); }} className={`${btnGhost} w-full justify-start bg-white/[0.06]`}>
          <Archive className="h-4 w-4" /> Archivovat nástěnku
        </button>
        {canDelete && (
          <button
            disabled={busy}
            onClick={async () => {
              if (!(await confirmDialog(`Trvale smazat nástěnku „${board.name}" včetně všech ${b.cards.length} karet? Tuto akci nelze vrátit.`))) return;
              setBusy(true);
              try { await api.deleteBoard(board.id); onBoardGone(); } catch (e) { onError((e as Error).message); setBusy(false); }
            }}
            className="flex w-full items-center gap-2 rounded-lg bg-red-400/10 px-3 py-2 text-sm font-semibold text-red-300 hover:bg-red-400/20 disabled:opacity-50"
          >
            {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Trash2 className="h-4 w-4" />} Smazat nástěnku natrvalo
          </button>
        )}
      </div>}
    </div>
  );
}

// ============================================================ štítky
function LabelsTab({ b }: { b: BoardApi }) {
  const [editing, setEditing] = useState<Label | 'new' | null>(null);
  const [name, setName] = useState('');
  const [color, setColor] = useState('green');
  const open = (l: Label | 'new') => { setEditing(l); setName(l === 'new' ? '' : l.name); setColor(l === 'new' ? 'green' : l.color); };
  const save = async () => {
    if (editing === 'new') await b.addLabel(name.trim(), color);
    else if (editing) await b.editLabel(editing.id, { name: name.trim(), color });
    setEditing(null);
  };
  return (
    <div className="space-y-2">
      {b.labels.map(l => (
        <div key={l.id} className="flex items-center gap-2">
          <span className={`h-8 flex-1 truncate rounded-lg border px-3 text-sm font-semibold leading-8 ${LABEL_COLORS[l.color]?.chip || LABEL_COLORS.gray.chip}`}>{l.name || ' '}</span>
          <span className="w-10 text-right text-[11px] text-slate-500">{b.cards.filter(c => c.label_ids.includes(l.id)).length}×</span>
          <button onClick={() => open(l)} className="rounded p-1.5 text-slate-400 hover:bg-white/10 hover:text-white"><Pencil className="h-3.5 w-3.5" /></button>
          <button onClick={async () => { if (await confirmDialog(`Smazat štítek „${l.name || LABEL_COLORS[l.color]?.name}"? Odebere se ze všech karet.`)) b.removeLabel(l); }} className="rounded p-1.5 text-slate-400 hover:bg-white/10 hover:text-red-400"><Trash2 className="h-3.5 w-3.5" /></button>
        </div>
      ))}
      {b.labels.length === 0 && !editing && <p className="text-xs text-slate-500">Nástěnka zatím nemá štítky.</p>}
      {editing ? (
        <div className="space-y-2 rounded-xl border border-white/10 p-3">
          <input autoFocus value={name} onChange={e => setName(e.target.value)} placeholder="Název štítku" className={inputCls} onKeyDown={e => { if (e.key === 'Enter') save(); }} />
          <ColorSwatches value={color} onChange={setColor} />
          <div className="flex gap-1">
            <button onClick={save} className={btnPrimary}>Uložit</button>
            <button onClick={() => setEditing(null)} className={btnGhost}>Zrušit</button>
          </div>
        </div>
      ) : (
        <button onClick={() => open('new')} className={`${btnGhost} w-full bg-white/[0.06]`}><Plus className="h-4 w-4" /> Nový štítek</button>
      )}
    </div>
  );
}

// ============================================================ automatizace
const TRIGGER_OPTIONS: { type: AutomationTrigger['type']; label: string }[] = [
  { type: 'moved_to_list', label: 'karta se přesune do sloupce' },
  { type: 'created_in_list', label: 'vznikne nová karta' },
  { type: 'completed', label: 'karta se označí jako dokončená' },
  { type: 'checklists_completed', label: 'se odškrtnou všechny položky checklistů' },
  { type: 'label_added', label: 'karta dostane štítek' },
];
const ACTION_OPTIONS: { type: AutomationAction['type']; label: string }[] = [
  { type: 'mark_done', label: 'označit jako dokončenou' },
  { type: 'mark_open', label: 'vrátit mezi nedokončené' },
  { type: 'move_to_list', label: 'přesunout do sloupce' },
  { type: 'add_label', label: 'přidat štítek' },
  { type: 'remove_label', label: 'odebrat štítek' },
  { type: 'add_member', label: 'přidat člena' },
  { type: 'clear_members', label: 'odebrat všechny členy' },
  { type: 'set_due_in_days', label: 'nastavit termín za N dní' },
  { type: 'clear_due', label: 'zrušit termín' },
  { type: 'set_priority', label: 'nastavit prioritu' },
  { type: 'add_checklist', label: 'přidat checklist' },
  { type: 'archive', label: 'archivovat kartu' },
];

function defaultTrigger(type: AutomationTrigger['type'], lists: BoardList[], labels: Label[]): AutomationTrigger {
  switch (type) {
    case 'moved_to_list': return { type, list_id: lists[0]?.id || '' };
    case 'created_in_list': return { type, list_id: '' };
    case 'label_added': return { type, label_id: labels[0]?.id || '' };
    case 'completed': return { type };
    case 'checklists_completed': return { type };
  }
}

function defaultAction(type: AutomationAction['type'], lists: BoardList[], labels: Label[]): AutomationAction {
  switch (type) {
    case 'move_to_list': return { type, list_id: lists[0]?.id || '', at: 'bottom' };
    case 'add_label': return { type, label_id: labels[0]?.id || '' };
    case 'remove_label': return { type, label_id: labels[0]?.id || '' };
    case 'add_member': return { type, user_id: ACTOR };
    case 'set_due_in_days': return { type, days: 1 };
    case 'set_priority': return { type, priority: 'high' };
    case 'add_checklist': return { type, name: 'Postup', items: [] };
    case 'mark_done': return { type };
    case 'mark_open': return { type };
    case 'clear_members': return { type };
    case 'clear_due': return { type };
    case 'archive': return { type };
  }
}

function AutomationsTab({ b, members }: { b: BoardApi; members: Member[] }) {
  const [editing, setEditing] = useState<Partial<Automation> | null>(null);
  const doneLists = b.lists.filter(l => l.is_done_list);

  const startNew = () => setEditing({ name: '', trigger: defaultTrigger('moved_to_list', b.lists, b.labels), actions: [defaultAction('mark_done', b.lists, b.labels)], is_active: true });
  const valid = (a: Partial<Automation>) => {
    const t = a.trigger;
    if (!t || !a.actions || a.actions.length === 0) return false;
    if (t.type === 'moved_to_list' && !t.list_id) return false;
    if (t.type === 'label_added' && !t.label_id) return false;
    return a.actions.every(x =>
      !((x.type === 'move_to_list' && !x.list_id) || ((x.type === 'add_label' || x.type === 'remove_label') && !x.label_id)));
  };

  if (editing) {
    const trigger = editing.trigger!;
    const actions = editing.actions || [];
    const setAction = (i: number, a: AutomationAction) => setEditing(e => ({ ...e!, actions: actions.map((x, j) => (j === i ? a : x)) }));
    return (
      <div className="space-y-4">
        <label className="block text-[11px] font-bold uppercase tracking-wider text-slate-500">Název pravidla
          <input value={editing.name || ''} onChange={e => setEditing(v => ({ ...v!, name: e.target.value }))} placeholder="např. Hotové uklidit" className={`${inputCls} mt-1`} />
        </label>

        <div className="rounded-xl border border-white/10 p-3">
          <div className="mb-2 text-xs font-extrabold uppercase tracking-wider text-blue-300">Když…</div>
          <select value={trigger.type} onChange={e => setEditing(v => ({ ...v!, trigger: defaultTrigger(e.target.value as AutomationTrigger['type'], b.lists, b.labels) }))} className={inputCls}>
            {TRIGGER_OPTIONS.map(o => <option key={o.type} value={o.type} className="bg-navy-800">{o.label}</option>)}
          </select>
          {(trigger.type === 'moved_to_list' || trigger.type === 'created_in_list') && (
            <select value={trigger.list_id} onChange={e => setEditing(v => ({ ...v!, trigger: { ...trigger, list_id: e.target.value } }))} className={`${inputCls} mt-2`}>
              {trigger.type === 'created_in_list' && <option value="" className="bg-navy-800">v kterémkoli sloupci</option>}
              {b.lists.map(l => <option key={l.id} value={l.id} className="bg-navy-800">{l.name}</option>)}
            </select>
          )}
          {trigger.type === 'label_added' && (
            <select value={trigger.label_id} onChange={e => setEditing(v => ({ ...v!, trigger: { ...trigger, label_id: e.target.value } }))} className={`${inputCls} mt-2`}>
              {b.labels.length === 0 && <option value="">— nejdřív založ štítek —</option>}
              {b.labels.map(l => <option key={l.id} value={l.id} className="bg-navy-800">{l.name || LABEL_COLORS[l.color]?.name}</option>)}
            </select>
          )}
        </div>

        <div className="rounded-xl border border-white/10 p-3">
          <div className="mb-2 text-xs font-extrabold uppercase tracking-wider text-emerald-300">Pak…</div>
          <div className="space-y-3">
            {actions.map((a, i) => (
              <div key={i} className="rounded-lg bg-white/[0.04] p-2">
                <div className="flex gap-1.5">
                  <select value={a.type} onChange={e => setAction(i, defaultAction(e.target.value as AutomationAction['type'], b.lists, b.labels))} className={inputCls}>
                    {ACTION_OPTIONS.map(o => <option key={o.type} value={o.type} className="bg-navy-800">{o.label}</option>)}
                  </select>
                  <button onClick={() => setEditing(v => ({ ...v!, actions: actions.filter((_, j) => j !== i) }))} className="rounded p-2 text-slate-400 hover:bg-white/10 hover:text-red-400"><X className="h-4 w-4" /></button>
                </div>
                {a.type === 'move_to_list' && (
                  <div className="mt-2 grid grid-cols-[1fr_6.5rem] gap-1.5">
                    <select value={a.list_id} onChange={e => setAction(i, { ...a, list_id: e.target.value })} className={inputCls}>
                      {b.lists.map(l => <option key={l.id} value={l.id} className="bg-navy-800">{l.name}</option>)}
                    </select>
                    <select value={a.at} onChange={e => setAction(i, { ...a, at: e.target.value as 'top' | 'bottom' })} className={inputCls}>
                      <option value="bottom" className="bg-navy-800">dolů</option>
                      <option value="top" className="bg-navy-800">nahoru</option>
                    </select>
                  </div>
                )}
                {(a.type === 'add_label' || a.type === 'remove_label') && (
                  <select value={a.label_id} onChange={e => setAction(i, { ...a, label_id: e.target.value })} className={`${inputCls} mt-2`}>
                    {b.labels.length === 0 && <option value="">— nejdřív založ štítek —</option>}
                    {b.labels.map(l => <option key={l.id} value={l.id} className="bg-navy-800">{l.name || LABEL_COLORS[l.color]?.name}</option>)}
                  </select>
                )}
                {a.type === 'add_member' && (
                  <select value={a.user_id} onChange={e => setAction(i, { ...a, user_id: e.target.value })} className={`${inputCls} mt-2`}>
                    <option value={ACTOR} className="bg-navy-800">toho, kdo akci provedl</option>
                    {members.map(m => <option key={m.id} value={m.id} className="bg-navy-800">{m.name}</option>)}
                  </select>
                )}
                {a.type === 'set_due_in_days' && (
                  <input type="number" min={0} max={365} value={a.days} onChange={e => setAction(i, { ...a, days: Math.max(0, parseInt(e.target.value) || 0) })} className={`${inputCls} mt-2`} />
                )}
                {a.type === 'set_priority' && (
                  <select value={a.priority} onChange={e => setAction(i, { ...a, priority: e.target.value })} className={`${inputCls} mt-2`}>
                    {Object.entries(PRIORITY_LABELS).map(([k, v]) => <option key={k} value={k} className="bg-navy-800">{v.label}</option>)}
                  </select>
                )}
                {a.type === 'add_checklist' && (
                  <div className="mt-2 space-y-1.5">
                    <input value={a.name} onChange={e => setAction(i, { ...a, name: e.target.value })} placeholder="Název checklistu" className={inputCls} />
                    <textarea rows={3} value={a.items.join('\n')} onChange={e => setAction(i, { ...a, items: e.target.value.split('\n') })} placeholder="Položky — každá na nový řádek" className={`${inputCls} resize-none`} />
                  </div>
                )}
              </div>
            ))}
          </div>
          <button onClick={() => setEditing(v => ({ ...v!, actions: [...actions, defaultAction('add_label', b.lists, b.labels)] }))} className={`${btnGhost} mt-2 bg-white/[0.06]`}><Plus className="h-4 w-4" /> Další akce</button>
        </div>

        <div className="flex gap-1">
          <button
            disabled={!valid(editing)}
            onClick={async () => {
              const clean = { ...editing, actions: actions.map(a => (a.type === 'add_checklist' ? { ...a, items: a.items.map(s => s.trim()).filter(Boolean) } : a)) };
              await b.saveAutomation(clean);
              setEditing(null);
            }}
            className={btnPrimary}
          >Uložit pravidlo</button>
          <button onClick={() => setEditing(null)} className={btnGhost}>Zrušit</button>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-3">
      <p className="text-xs leading-relaxed text-slate-400">
        Pravidla se spouštějí sama při práci s kartami. Nejjednodušší automatizace je <span className="font-semibold text-slate-200">sloupec dokončených</span> (nabídka sloupce ⋯) — karta, která do něj přijde, se označí jako hotová.
        {doneLists.length > 0 && <> Teď ho má: <span className="font-semibold text-emerald-300">{doneLists.map(l => l.name).join(', ')}</span>.</>}
      </p>
      {b.automations.map(a => (
        <div key={a.id} className={`rounded-xl border p-3 ${a.is_active ? 'border-white/10' : 'border-white/5 opacity-60'}`}>
          <div className="flex items-start gap-2">
            <Zap className={`mt-0.5 h-4 w-4 shrink-0 ${a.is_active ? 'text-amber-300' : 'text-slate-500'}`} />
            <div className="min-w-0 flex-1 text-sm">
              {a.name && <div className="font-bold text-white">{a.name}</div>}
              <div className="text-slate-300"><span className="font-semibold text-blue-300">Když</span> {describeTrigger(a.trigger, b.lists, b.labels)},</div>
              <div className="text-slate-300"><span className="font-semibold text-emerald-300">pak</span> {a.actions.map(x => describeAction(x, b.lists, b.labels, members)).join(' a ')}.</div>
            </div>
          </div>
          <div className="mt-2 flex items-center gap-1 pl-6">
            <button onClick={() => b.saveAutomation({ ...a, is_active: !a.is_active })} className="rounded-lg bg-white/[0.06] px-2.5 py-1 text-xs font-semibold text-slate-300 hover:bg-white/[0.12]">{a.is_active ? 'Vypnout' : 'Zapnout'}</button>
            <button onClick={() => setEditing(a)} className="rounded-lg bg-white/[0.06] px-2.5 py-1 text-xs font-semibold text-slate-300 hover:bg-white/[0.12]">Upravit</button>
            <button onClick={async () => { if (await confirmDialog('Smazat pravidlo?')) b.removeAutomation(a.id); }} className="rounded-lg px-2.5 py-1 text-xs font-semibold text-slate-400 hover:bg-white/10 hover:text-red-400">Smazat</button>
          </div>
        </div>
      ))}
      <button onClick={startNew} className={`${btnPrimary} w-full`}><Plus className="h-4 w-4" /> Nové pravidlo</button>
    </div>
  );
}

// ============================================================ šablony
function TemplatesTab({ b, onOpenCard, onUseTemplate, onError }: { b: BoardApi; onOpenCard: (c: Card) => void; onUseTemplate: (c: Card) => void; onError: (m: string) => void }) {
  const [templates, setTemplates] = useState<Card[] | null>(null);
  const [title, setTitle] = useState('');
  const boardId = b.board!.id;
  const load = useCallback(() => api.loadTemplates(boardId).then(setTemplates).catch(e => onError((e as Error).message)), [boardId, onError]);
  useEffect(() => { load(); }, [load]);

  const create = async () => {
    const t = title.trim();
    if (!t) return;
    try {
      const card = await api.createCard({ title: t, created_by: b.userId, board_id: b.board!.id, list_id: b.lists[0]?.id || null, is_template: true });
      setTitle('');
      await load();
      onOpenCard(card);
    } catch (e) {
      onError((e as Error).message);
    }
  };

  return (
    <div className="space-y-3">
      <p className="text-xs leading-relaxed text-slate-400">Šablona je předpřipravená karta (popis, checklisty, štítky, členové). Novou kartu z ní založíš tady, nebo v nabídce sloupce ⋯ → Přidat kartu ze šablony. Z běžné karty uděláš šablonu tlačítkem „Šablona" v jejím detailu.</p>
      {templates === null ? <Loader2 className="mx-auto h-5 w-5 animate-spin text-slate-500" /> : templates.map(t => (
        <div key={t.id} className="flex items-center gap-2 rounded-xl border border-white/10 p-2.5">
          <LayoutTemplate className="h-4 w-4 shrink-0 text-purple-300" />
          <button onClick={() => onOpenCard(t)} className="min-w-0 flex-1 truncate text-left text-sm font-semibold text-slate-100 hover:text-blue-300">{t.title}</button>
          {t.checklist_total > 0 && <span className="text-[11px] text-slate-500">{t.checklist_total} pol.</span>}
          <button onClick={() => onUseTemplate(t)} className="rounded-lg bg-blue-600 px-2.5 py-1 text-xs font-bold text-white hover:bg-blue-700">Použít</button>
          <button onClick={async () => { if (!(await confirmDialog(`Smazat šablonu „${t.title}"?`))) return; try { await api.deleteCard(t.id); load(); } catch (e) { onError((e as Error).message); } }} className="rounded p-1.5 text-slate-400 hover:bg-white/10 hover:text-red-400"><Trash2 className="h-3.5 w-3.5" /></button>
        </div>
      ))}
      {templates !== null && templates.length === 0 && <p className="text-xs text-slate-500">Zatím žádné šablony.</p>}
      <div className="flex gap-1.5">
        <input value={title} onChange={e => setTitle(e.target.value)} placeholder="Název nové šablony…" className={inputCls} onKeyDown={e => { if (e.key === 'Enter') create(); }} />
        <button onClick={create} disabled={!title.trim()} className={btnPrimary}><Plus className="h-4 w-4" /></button>
      </div>
    </div>
  );
}

// ============================================================ archiv
function ArchiveTab({ b, onOpenCard, onError, onInfo }: { b: BoardApi; onOpenCard: (c: Card) => void; onError: (m: string) => void; onInfo: (m: string) => void }) {
  const [data, setData] = useState<{ cards: Card[]; lists: BoardList[] } | null>(null);
  const boardId = b.board!.id;
  const load = useCallback(() => api.loadArchived(boardId).then(setData).catch(e => onError((e as Error).message)), [boardId, onError]);
  useEffect(() => { load(); }, [load]);
  if (!data) return <Loader2 className="mx-auto h-5 w-5 animate-spin text-slate-500" />;

  const restoreCard = async (c: Card) => {
    try {
      // sloupec karty mohl být mezitím archivován nebo smazán → první aktivní sloupec
      const listOk = b.lists.some(l => l.id === c.list_id);
      await api.updateCard(c.id, { is_archived: false, ...(listOk ? {} : { list_id: b.lists[0]?.id || null }) });
      api.logActivity(b.board!.id, c.id, 'restored');
      onInfo('Karta obnovena');
      await load();
      b.reload();
    } catch (e) { onError((e as Error).message); }
  };

  return (
    <div className="space-y-5">
      <div>
        <div className="mb-2 text-[11px] font-bold uppercase tracking-wider text-slate-500">Archivované sloupce ({data.lists.length})</div>
        {data.lists.length === 0 && <p className="text-xs text-slate-500">Žádné.</p>}
        {data.lists.map(l => (
          <div key={l.id} className="mb-1.5 flex items-center gap-2 rounded-xl border border-white/10 p-2.5">
            <span className="min-w-0 flex-1 truncate text-sm font-semibold text-slate-100">{l.name}</span>
            <button onClick={async () => { try { await api.updateList(l.id, { is_archived: false }); await load(); b.reload(); } catch (e) { onError((e as Error).message); } }} className="inline-flex items-center gap-1 rounded-lg bg-white/[0.08] px-2.5 py-1 text-xs font-semibold text-slate-200 hover:bg-white/[0.15]"><RotateCcw className="h-3 w-3" /> Obnovit</button>
            {!l.status_key && <button onClick={async () => { if (!(await confirmDialog(`Trvale smazat sloupec „${l.name}" i s jeho kartami?`))) return; try { await api.deleteList(l.id); load(); } catch (e) { onError((e as Error).message); } }} className="rounded p-1.5 text-slate-400 hover:bg-white/10 hover:text-red-400"><Trash2 className="h-3.5 w-3.5" /></button>}
          </div>
        ))}
      </div>
      <div>
        <div className="mb-2 text-[11px] font-bold uppercase tracking-wider text-slate-500">Archivované karty ({data.cards.length})</div>
        {data.cards.length === 0 && <p className="text-xs text-slate-500">Žádné.</p>}
        {data.cards.map(c => (
          <div key={c.id} className="mb-1.5 flex items-center gap-2 rounded-xl border border-white/10 p-2.5">
            <button onClick={() => onOpenCard(c)} className="min-w-0 flex-1 truncate text-left text-sm font-semibold text-slate-100 hover:text-blue-300">{c.title}</button>
            <button onClick={() => restoreCard(c)} className="inline-flex items-center gap-1 rounded-lg bg-white/[0.08] px-2.5 py-1 text-xs font-semibold text-slate-200 hover:bg-white/[0.15]"><RotateCcw className="h-3 w-3" /> Obnovit</button>
            <button onClick={async () => { if (!(await confirmDialog(`Trvale smazat kartu „${c.title}"?`))) return; try { await api.deleteCard(c.id); load(); } catch (e) { onError((e as Error).message); } }} className="rounded p-1.5 text-slate-400 hover:bg-white/10 hover:text-red-400"><Trash2 className="h-3.5 w-3.5" /></button>
          </div>
        ))}
      </div>
    </div>
  );
}

// ============================================================ aktivita
function ActivityTab({ boardId, members }: { boardId: string; members: Member[] }) {
  const [rows, setRows] = useState<(Activity & { tasks: { title: string } | null })[] | null>(null);
  useEffect(() => { api.loadBoardActivity(boardId).then(setRows).catch(() => setRows([])); }, [boardId]);
  if (!rows) return <Loader2 className="mx-auto h-5 w-5 animate-spin text-slate-500" />;
  if (rows.length === 0) return <p className="text-xs text-slate-500">Zatím žádná aktivita.</p>;
  return (
    <div className="space-y-3">
      {rows.map(a => {
        const who = members.find(m => m.id === a.user_id);
        return (
          <div key={a.id} className="flex items-start gap-2 text-xs text-slate-400">
            <Avatar member={who} />
            <p className="min-w-0 flex-1 pt-0.5">
              <span className="font-semibold text-slate-200">{who?.name || 'Systém'}</span> {describeActivity(a)}
              {a.tasks?.title && <> — <span className="text-slate-300">{a.tasks.title}</span></>}
              <span className="ml-1.5 text-slate-500">· {timeAgo(a.created_at)}</span>
            </p>
          </div>
        );
      })}
    </div>
  );
}
