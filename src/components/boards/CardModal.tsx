import { confirmDialog } from '../../lib/dialogs';
import { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlignLeft, Archive, CalendarClock, CheckCircle2, CheckSquare, Circle, Clock, Copy, FolderKanban, Image as ImageIcon,
  LayoutTemplate, Loader2, MoveRight, Repeat, Tag, Trash2, Users, X,
} from 'lucide-react';
import { supabase } from '../../lib/supabase';
import * as api from '../../lib/boards/api';
import type { CardDetail } from '../../lib/boards/api';
import type { BoardEvent } from '../../lib/boards/automation';
import { dueState, formatDue, localDate } from '../../lib/boards/filters';
import { positionAtEnd } from '../../lib/boards/position';
import { describeRecurrence } from '../../lib/boards/recurrence';
import { BOARD_COLORS, LABEL_COLORS, type Board, type BoardList, type Card, type Label, type Member } from '../../lib/boards/types';
import type { ActivityNote } from './useBoard';
import CardAttachments from './card/CardAttachments';
import CardChecklists from './card/CardChecklists';
import CardComments from './card/CardComments';
import { ColorSwatches, CopyPanel, DatesPanel, LabelsPanel, MembersPanel, MovePanel, ProjectPanel, RecurrencePanel } from './card/CardPanels';
import { Avatar, LabelChip, Pop, RichText, btnGhost, btnPrimary, sideBtn } from './ui';

export interface CardOps {
  patch: (patch: Partial<Card>, note?: ActivityNote) => Promise<void>;
  setDone: (done: boolean) => Promise<void>;
  toggleLabel: (labelId: string) => Promise<void>;
  toggleMember: (memberId: string, name: string) => Promise<void>;
  moveInBoard: (listId: string, at: 'top' | 'bottom') => Promise<void>;
  fireEvent: (event: BoardEvent) => Promise<void>;
  archive: () => Promise<void>;
  remove: () => Promise<void>;
  addLabel?: (name: string, color: string) => Promise<Label | null>;
  /** Karta odešla na jinou nástěnku. */
  movedAway: (boardName: string) => void;
  /** Přibyla kopie nebo se změnilo opakování — znovu načíst okolí. */
  refresh: () => void;
}

interface Props {
  card: Card;
  board: Board | null;
  lists: BoardList[];
  labels: Label[];
  members: Member[];
  userId: string;
  userName: string;
  ops: CardOps;
  onClose: () => void;
  onError: (msg: string) => void;
  onInfo: (msg: string) => void;
}

type Panel = 'members' | 'labels' | 'dates' | 'cover' | 'move' | 'copy' | 'template' | 'recurrence' | 'project' | null;

const EMPTY_DETAIL: CardDetail = { checklists: [], items: [], comments: [], attachments: [], activity: [], recurrence: null };

const DUE_CLS: Record<string, string> = {
  done: 'bg-emerald-400/20 text-emerald-300', overdue: 'bg-red-400/25 text-red-200', today: 'bg-amber-400/25 text-amber-200',
  soon: 'bg-amber-400/10 text-amber-300', later: 'bg-white/[0.08] text-slate-200', none: '',
};

export default function CardModal({ card, board, lists, labels, members, userId, userName, ops, onClose, onError, onInfo }: Props) {
  const [detail, setDetailState] = useState<CardDetail>(EMPTY_DETAIL);
  const [loading, setLoading] = useState(true);
  const [panel, setPanel] = useState<Panel>(null);
  const [title, setTitle] = useState(card.title);
  const [editDesc, setEditDesc] = useState(false);
  const [desc, setDesc] = useState(card.description || '');
  const [projectName, setProjectName] = useState<string | null>(null);
  const titleRef = useRef<HTMLTextAreaElement>(null);

  const setDetail = useCallback((fn: (d: CardDetail) => CardDetail) => setDetailState(fn), []);
  const onErrorRef = useRef(onError);
  onErrorRef.current = onError;
  const loadDetail = useCallback(async () => {
    try {
      const d = await api.loadCardDetail(card.id);
      setDetailState(d);
    } catch (e) {
      onErrorRef.current((e as Error).message);
    } finally {
      setLoading(false);
    }
  }, [card.id]);

  useEffect(() => {
    setLoading(true);
    loadDetail();
    let timer: ReturnType<typeof setTimeout> | null = null;
    const soon = () => { if (timer) clearTimeout(timer); timer = setTimeout(loadDetail, 600); };
    const filter = `task_id=eq.${card.id}`;
    const channel = supabase.channel(`card-${card.id}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'task_comments', filter }, soon)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'task_checklist_items', filter }, soon)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'task_checklists', filter }, soon)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'task_attachments', filter }, soon)
      .subscribe();
    return () => { if (timer) clearTimeout(timer); supabase.removeChannel(channel); };
  }, [card.id, loadDetail]);

  useEffect(() => { setTitle(card.title); }, [card.title]);
  useEffect(() => { if (!editDesc) setDesc(card.description || ''); }, [card.description, editDesc]);
  useEffect(() => {
    if (!card.project_id) { setProjectName(null); return; }
    supabase.from('projects').select('project_name').eq('id', card.project_id).maybeSingle()
      .then(({ data }) => setProjectName((data?.project_name as string) || null));
  }, [card.project_id]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    document.addEventListener('keydown', onKey);
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => { document.removeEventListener('keydown', onKey); document.body.style.overflow = prev; };
  }, [onClose]);

  useEffect(() => {
    const el = titleRef.current;
    if (el) { el.style.height = 'auto'; el.style.height = `${el.scrollHeight}px`; }
  }, [title]);

  const log = (action: string, data: Record<string, unknown> = {}) => api.logActivity(card.board_id, card.id, action, data);
  const done = card.status === 'done';
  const due = dueState(card, localDate());
  const list = lists.find(l => l.id === card.list_id);
  const cardLabels = card.label_ids.map(id => labels.find(l => l.id === id)).filter((l): l is Label => !!l);
  const cardMembers = card.member_ids.map(id => members.find(m => m.id === id)).filter((m): m is Member => !!m);
  const coverCls = card.cover_color ? (LABEL_COLORS[card.cover_color]?.dot || BOARD_COLORS[card.cover_color]?.solid || 'bg-[#64748b]') : '';

  const commitTitle = () => {
    const t = title.trim();
    if (!t) { setTitle(card.title); return; }
    if (t !== card.title) ops.patch({ title: t }, { action: 'renamed', data: { title: t } });
  };

  const addChecklist = async () => {
    try {
      const cl = await api.createChecklist(card.id, 'Checklist', positionAtEnd(detail.checklists));
      setDetail(d => ({ ...d, checklists: [...d.checklists, cl] }));
      log('checklist_added', { name: cl.name });
    } catch (e) {
      onError((e as Error).message);
    }
  };

  return (
    <div className="fixed inset-0 z-50 overflow-y-auto bg-black/65 backdrop-blur-sm" onMouseDown={e => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="relative mx-auto min-h-full w-full bg-navy-800 shadow-2xl md:my-10 md:min-h-0 md:max-w-3xl md:rounded-2xl md:border md:border-white/10">
        {card.cover_url
          ? <img src={card.cover_url} alt="" className="max-h-56 w-full object-cover md:rounded-t-2xl" />
          : coverCls && <div className={`h-14 w-full md:rounded-t-2xl ${coverCls}`} />}

        <button onClick={onClose} className="absolute right-3 top-3 z-10 rounded-full bg-black/40 p-1.5 text-slate-200 hover:bg-black/60 hover:text-white" style={{ marginTop: 'env(safe-area-inset-top)' }}>
          <X className="h-5 w-5" />
        </button>

        <div className="p-4 md:p-6" style={{ paddingTop: card.cover_url || coverCls ? undefined : 'max(1rem, env(safe-area-inset-top))' }}>
          {card.is_template && (
            <div className="mb-3 flex flex-wrap items-center gap-2 rounded-lg border border-purple-400/30 bg-purple-500/10 px-3 py-2 text-xs text-purple-200">
              <LayoutTemplate className="h-4 w-4" /> Toto je šablona karty — na nástěnce se nezobrazuje.
            </div>
          )}
          {card.is_archived && (
            <div className="mb-3 flex flex-wrap items-center gap-2 rounded-lg border border-amber-400/30 bg-amber-400/10 px-3 py-2 text-xs text-amber-200">
              <Archive className="h-4 w-4" /> Karta je archivovaná.
              <button onClick={() => ops.patch({ is_archived: false }, { action: 'restored' }).then(ops.refresh)} className="font-bold underline">Obnovit</button>
            </div>
          )}

          {/* název */}
          <div className="flex items-start gap-2 pr-10">
            <button onClick={() => ops.setDone(!done)} title={done ? 'Vrátit mezi nedokončené' : 'Označit jako dokončené'} className={`mt-1 shrink-0 ${done ? 'text-emerald-400' : 'text-slate-500 hover:text-emerald-400'}`}>
              {done ? <CheckCircle2 className="h-6 w-6" /> : <Circle className="h-6 w-6" />}
            </button>
            <textarea
              ref={titleRef} rows={1} value={title} onChange={e => setTitle(e.target.value)} onBlur={commitTitle}
              onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); (e.target as HTMLTextAreaElement).blur(); } }}
              className={`no-dark min-w-0 flex-1 resize-none overflow-hidden rounded-lg border border-transparent bg-transparent px-1.5 py-0.5 text-lg font-extrabold leading-snug focus:border-blue-400 focus:bg-navy-900 focus:outline-none ${done ? 'text-slate-400 line-through' : 'text-white'}`}
            />
          </div>
          <div className="ml-8 mt-0.5 text-xs text-slate-400">
            {board ? (
              <>na nástěnce <span className="font-semibold text-slate-300">{board.name}</span>{list && <> ve sloupci <button onClick={() => setPanel('move')} className="font-semibold text-slate-200 underline decoration-dotted">{list.name}</button></>}</>
            ) : 'úkol bez nástěnky'}
          </div>

          <div className="mt-4 gap-5 md:grid md:grid-cols-[minmax(0,1fr)_11.5rem]">
            {/* ------------------------------------------------ hlavní sloupec */}
            <div className="min-w-0 space-y-6">
              {(cardLabels.length > 0 || cardMembers.length > 0 || card.due_date || card.start_date || projectName || detail.recurrence) && (
                <div className="flex flex-wrap items-start gap-x-5 gap-y-3">
                  {cardMembers.length > 0 && (
                    <Meta label="Členové">
                      <div className="flex flex-wrap gap-1">{cardMembers.map(m => <Avatar key={m.id} member={m} size="md" />)}</div>
                    </Meta>
                  )}
                  {cardLabels.length > 0 && (
                    <Meta label="Štítky">
                      <div className="flex flex-wrap gap-1">{cardLabels.map(l => <LabelChip key={l.id} label={l} onClick={() => setPanel('labels')} />)}</div>
                    </Meta>
                  )}
                  {(card.due_date || card.start_date) && (
                    <Meta label={card.due_date ? 'Termín' : 'Začátek'}>
                      <button onClick={() => setPanel('dates')} className={`inline-flex items-center gap-1.5 rounded-lg px-2 py-1 text-xs font-semibold ${card.due_date ? DUE_CLS[due] : 'bg-white/[0.08] text-slate-200'}`}>
                        <Clock className="h-3.5 w-3.5" />
                        {card.start_date && `${new Date(card.start_date).toLocaleDateString('cs-CZ', { day: 'numeric', month: 'numeric' })}${card.due_date ? ' – ' : ''}`}
                        {formatDue(card)}
                        {due === 'overdue' && ' · po termínu'}{due === 'done' && ' · hotovo'}
                      </button>
                    </Meta>
                  )}
                  {projectName && (
                    <Meta label="Projekt">
                      <a href={`/projekty/${card.project_id}`} className="inline-flex items-center gap-1.5 rounded-lg bg-white/[0.08] px-2 py-1 text-xs font-semibold text-slate-200 hover:text-blue-300">
                        <FolderKanban className="h-3.5 w-3.5" /> {projectName}
                      </a>
                    </Meta>
                  )}
                  {detail.recurrence && (
                    <Meta label="Opakování">
                      <button onClick={() => setPanel('recurrence')} className="inline-flex items-center gap-1.5 rounded-lg bg-white/[0.08] px-2 py-1 text-xs font-semibold text-slate-200">
                        <Repeat className="h-3.5 w-3.5" /> {describeRecurrence(detail.recurrence)}
                      </button>
                    </Meta>
                  )}
                </div>
              )}

              {/* popis */}
              <div>
                <div className="mb-1.5 flex items-center gap-2">
                  <AlignLeft className="h-4 w-4 text-slate-400" />
                  <span className="text-sm font-bold text-white">Popis</span>
                  {!editDesc && card.description && <button onClick={() => setEditDesc(true)} className="ml-auto rounded-lg bg-white/[0.06] px-2.5 py-1 text-xs font-semibold text-slate-300 hover:bg-white/[0.12]">Upravit</button>}
                </div>
                {editDesc ? (
                  <div>
                    <textarea autoFocus rows={6} value={desc} onChange={e => setDesc(e.target.value)} placeholder="Podrobnější popis…"
                      className="w-full rounded-lg border border-blue-400 bg-navy-900 px-3 py-2 text-sm text-white placeholder:text-slate-500 focus:outline-none" />
                    <div className="mt-1 flex gap-1">
                      <button onClick={() => { setEditDesc(false); if (desc !== (card.description || '')) ops.patch({ description: desc }, { action: 'description' }); }} className={btnPrimary}>Uložit</button>
                      <button onClick={() => { setEditDesc(false); setDesc(card.description || ''); }} className={btnGhost}>Zrušit</button>
                    </div>
                  </div>
                ) : card.description ? (
                  <div onClick={() => setEditDesc(true)} className="cursor-text rounded-lg px-1 py-0.5 hover:bg-white/[0.03]"><RichText text={card.description} className="text-sm text-slate-200" /></div>
                ) : (
                  <button onClick={() => setEditDesc(true)} className="w-full rounded-lg bg-white/[0.05] px-3 py-3 text-left text-sm text-slate-500 hover:bg-white/[0.09]">Přidat podrobnější popis…</button>
                )}
              </div>

              {loading ? <Loader2 className="mx-auto h-5 w-5 animate-spin text-slate-500" /> : (
                <>
                  {detail.checklists.length > 0 && (
                    <CardChecklists cardId={card.id} detail={detail} setDetail={setDetail} onError={onError} onAllDone={() => ops.fireEvent({ type: 'checklists_completed' })} />
                  )}
                  <CardAttachments
                    card={card} detail={detail} setDetail={setDetail} userId={userId} onError={onError} onLog={log}
                    onSetCover={url => ops.patch({ cover_url: url })}
                  />
                  <CardComments cardId={card.id} detail={detail} setDetail={setDetail} members={members} userId={userId} userName={userName} onError={onError} />
                </>
              )}
            </div>

            {/* ------------------------------------------------ postranní akce */}
            <div className="mt-6 md:mt-0">
              <div className="mb-1.5 text-[11px] font-bold uppercase tracking-wider text-slate-500">Přidat na kartu</div>
              <div className="grid grid-cols-2 gap-1.5 md:grid-cols-1">
                <Side panel={panel} setPanel={setPanel} id="members" icon={<Users className="h-4 w-4" />} label="Členové">
                  <MembersPanel card={card} members={members} onToggle={(id, name) => ops.toggleMember(id, name)} />
                </Side>
                {board && (
                  <Side panel={panel} setPanel={setPanel} id="labels" icon={<Tag className="h-4 w-4" />} label="Štítky">
                    <LabelsPanel card={card} labels={labels} onToggle={id => ops.toggleLabel(id)} onCreate={ops.addLabel} />
                  </Side>
                )}
                <button onClick={addChecklist} className={sideBtn}><CheckSquare className="h-4 w-4" /> Checklist</button>
                <Side panel={panel} setPanel={setPanel} id="dates" icon={<CalendarClock className="h-4 w-4" />} label="Termín">
                  <DatesPanel card={card} onClose={() => setPanel(null)} onSave={patch => ops.patch(patch, patch.due_date ? { action: 'due_set', data: { due: formatDue({ due_date: patch.due_date, due_time: patch.due_time ?? null }) } } : { action: 'due_cleared' })} />
                </Side>
                <Side panel={panel} setPanel={setPanel} id="cover" icon={<ImageIcon className="h-4 w-4" />} label="Obal">
                  <ColorSwatches value={card.cover_color} allowNone onChange={c => { ops.patch({ cover_color: c || null, ...(c ? {} : { cover_url: null }) }); setPanel(null); }} />
                  <p className="mt-2 text-[11px] text-slate-500">Obrázek jako obal nastavíš u přílohy.</p>
                </Side>
                <Side panel={panel} setPanel={setPanel} id="project" icon={<FolderKanban className="h-4 w-4" />} label="Projekt">
                  <ProjectPanel card={card} onPick={id => { ops.patch({ project_id: id }); setPanel(null); }} />
                </Side>
              </div>

              <div className="mb-1.5 mt-5 text-[11px] font-bold uppercase tracking-wider text-slate-500">Akce</div>
              <div className="grid grid-cols-2 gap-1.5 md:grid-cols-1">
                <Side panel={panel} setPanel={setPanel} id="move" icon={<MoveRight className="h-4 w-4" />} label={board ? 'Přesunout' : 'Na nástěnku'} wide>
                  <MovePanel card={card} lists={lists} onError={onError} onClose={() => setPanel(null)}
                    onMoveInBoard={(listId, at) => ops.moveInBoard(listId, at)}
                    onMovedAway={name => { log('moved_board', { to: name }); ops.movedAway(name); }} />
                </Side>
                <Side panel={panel} setPanel={setPanel} id="copy" icon={<Copy className="h-4 w-4" />} label={card.is_template ? 'Vytvořit kartu' : 'Kopírovat'} wide>
                  <CopyPanel card={card} lists={lists} userId={userId} onError={onError}
                    onDone={(_copy, same) => { setPanel(null); onInfo('Kopie vytvořena'); if (same) ops.refresh(); }} />
                </Side>
                {board && !card.is_template && (
                  <Side panel={panel} setPanel={setPanel} id="template" icon={<LayoutTemplate className="h-4 w-4" />} label="Šablona" wide>
                    <CopyPanel card={card} lists={lists} userId={userId} asTemplate onError={onError}
                      onDone={() => { setPanel(null); onInfo('Šablona uložena'); ops.refresh(); }} />
                  </Side>
                )}
                {board && (
                  <Side panel={panel} setPanel={setPanel} id="recurrence" icon={<Repeat className="h-4 w-4" />} label="Opakování" wide>
                    <RecurrencePanel card={card} lists={lists} detail={detail} onError={onError} onClose={() => setPanel(null)}
                      onSaved={(r, text) => { setDetail(d => ({ ...d, recurrence: r })); log('recurrence', { text }); ops.refresh(); }} />
                  </Side>
                )}
                {!card.is_archived && (
                  <button onClick={() => ops.archive()} className={sideBtn}><Archive className="h-4 w-4" /> Archivovat</button>
                )}
                {(card.is_archived || card.is_template || !board) && (
                  <button onClick={async () => { if (await confirmDialog('Kartu trvale smazat? Tuto akci nelze vrátit.')) ops.remove(); }} className={`${sideBtn} text-red-300 hover:bg-red-400/20`}>
                    <Trash2 className="h-4 w-4" /> Smazat
                  </button>
                )}
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

/** Tlačítko postranního panelu s vyskakovacím oknem (samostatná komponenta, aby si okno drželo stav). */
function Side({ panel, setPanel, id, icon, label, children, wide }: {
  panel: Panel; setPanel: (p: Panel) => void; id: Exclude<Panel, null>; icon: React.ReactNode; label: string; children: React.ReactNode; wide?: boolean;
}) {
  return (
    <div className="relative">
      <button onClick={() => setPanel(panel === id ? null : id)} className={sideBtn}>{icon} <span className="truncate">{label}</span></button>
      <Pop open={panel === id} onClose={() => setPanel(null)} title={label} align="right" wide={wide}>{children}</Pop>
    </div>
  );
}

function Meta({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div>
      <div className="mb-1 text-[11px] font-bold uppercase tracking-wider text-slate-500">{label}</div>
      {children}
    </div>
  );
}
