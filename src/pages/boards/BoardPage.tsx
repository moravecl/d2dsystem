import { confirmDialog } from '../../lib/dialogs';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { ArrowLeft, CalendarDays, Columns3, Filter, Loader2, Lock, MoreHorizontal, Search, X } from 'lucide-react';
import { useAuth } from '../../contexts/AuthContext';
import { useOrganization } from '../../contexts/OrganizationContext';
import { useToast } from '../../components/ui/Toast';
import Modal from '../../components/ui/Modal';
import * as api from '../../lib/boards/api';
import { EMPTY_FILTER, isFilterActive, localDate, matchesFilter, type CardFilter, type DueFilter } from '../../lib/boards/filters';
import { positionAtEnd } from '../../lib/boards/position';
import { BOARD_COLORS, LABEL_COLORS, type Board, type BoardList, type Card, type Member } from '../../lib/boards/types';
import BoardCalendar from '../../components/boards/BoardCalendar';
import BoardKanban from '../../components/boards/BoardKanban';
import BoardMenu from '../../components/boards/BoardMenu';
import CardModal, { type CardOps } from '../../components/boards/CardModal';
import QuickTaskModal from '../../components/boards/QuickTaskModal';
import { useBoard } from '../../components/boards/useBoard';
import { useTasksBase, useTasksHeader } from '../../components/boards/useTasksPlace';
import { Avatar, Pop, btnPrimary, inputCls } from '../../components/boards/ui';

const byPos = (a: { position: number }, b: { position: number }) => a.position - b.position;

const DUE_OPTIONS: { key: DueFilter; label: string }[] = [
  { key: 'any', label: 'Vše' },
  { key: 'open', label: 'Nedokončené' },
  { key: 'overdue', label: 'Po termínu' },
  { key: 'today', label: 'Dnes' },
  { key: 'week', label: 'Do 7 dnů' },
  { key: 'none', label: 'Bez termínu' },
  { key: 'done', label: 'Dokončené' },
];

export default function BoardPage() {
  const { boardId, cardId } = useParams<{ boardId: string; cardId?: string }>();
  const navigate = useNavigate();
  const base = useTasksBase();
  const { user, profile } = useAuth();
  const { organization } = useOrganization();
  const { toast } = useToast();
  const onError = useCallback((msg: string) => toast(msg, 'error'), [toast]);
  const onInfo = useCallback((msg: string) => toast(msg), [toast]);
  const b = useBoard(boardId, user?.id || '', onError);

  const [members, setMembers] = useState<Member[]>([]);
  const [recurringIds, setRecurringIds] = useState<Set<string>>(new Set());
  const [filter, setFilter] = useState<CardFilter>(EMPTY_FILTER);
  const [filterOpen, setFilterOpen] = useState(false);
  const [view, setView] = useState<'board' | 'calendar'>('board');
  const [menuOpen, setMenuOpen] = useState(false);
  const [extraCard, setExtraCard] = useState<Card | null>(null);
  const [templateUse, setTemplateUse] = useState<{ listId: string; template: Card | null } | null>(null);
  const [templates, setTemplates] = useState<Card[]>([]);
  const [projects, setProjects] = useState<{ id: string; project_name: string }[]>([]);
  const [quick, setQuick] = useState(false);
  const [allBoards, setAllBoards] = useState<Board[]>([]);

  useEffect(() => {
    if (organization) api.loadOrgMembers(organization.id).then(setMembers).catch(() => undefined);
  }, [organization]);
  useEffect(() => { api.listProjectsLite().then(setProjects).catch(() => undefined); }, []);

  // „Nový úkol" v záhlaví hlavního systému: předvyplní otevřenou nástěnku
  const newTask = useCallback(() => {
    api.listBoards().then(bs => setAllBoards(bs.filter(x => !x.is_archived))).catch(() => undefined);
    setQuick(true);
  }, []);
  useTasksHeader(b.board?.name || null, b.board ? newTask : null);

  const reloadSide = useCallback(() => {
    if (!boardId) return;
    api.listRecurringIds(boardId).then(ids => setRecurringIds(new Set(ids))).catch(() => undefined);
    api.loadTemplates(boardId).then(setTemplates).catch(() => undefined);
  }, [boardId]);
  useEffect(() => { reloadSide(); }, [reloadSide]);

  useEffect(() => {
    document.title = b.board ? `${b.board.name} · Úkoly` : 'Úkoly';
  }, [b.board]);

  // karta mimo načtené (archiv, šablona) se dotáhne zvlášť
  const boardCard = cardId ? b.cards.find(c => c.id === cardId) : undefined;
  useEffect(() => {
    if (!cardId || boardCard || b.loading) { if (!cardId) setExtraCard(null); return; }
    let alive = true;
    api.getCard(cardId).then(c => { if (alive) setExtraCard(c); }).catch(() => undefined);
    return () => { alive = false; };
  }, [cardId, boardCard, b.loading]);

  const today = localDate();
  const visible = useMemo(
    () => b.cards.filter(c => matchesFilter(c, filter, today)).sort(byPos),
    [b.cards, filter, today],
  );
  const filterOn = isFilterActive(filter);
  const projectNames = useMemo(() => new Map(projects.map(p => [p.id, p.project_name])), [projects]);
  // projekty, které mají na nástěnce aspoň jednu kartu
  const boardProjects = useMemo(() => {
    const used = new Set(b.cards.map(c => c.project_id).filter(Boolean) as string[]);
    return projects.filter(p => used.has(p.id)).sort((x, y) => x.project_name.localeCompare(y.project_name, 'cs'));
  }, [projects, b.cards]);

  const openCard = (id: string) => navigate(`${base}/b/${boardId}/c/${id}`);
  const closeCard = useCallback(() => { setExtraCard(null); navigate(`${base}/b/${boardId}`); }, [navigate, base, boardId]);

  if (b.loading) {
    return <div className="flex h-full items-center justify-center"><Loader2 className="h-8 w-8 animate-spin text-blue-400" /></div>;
  }
  if (b.notFound || b.fatal || !b.board) {
    return (
      <div className="flex h-full flex-col items-center justify-center gap-3 p-6 text-center">
        <p className="text-sm text-slate-300">{b.fatal || 'Nástěnka neexistuje nebo k ní nemáš přístup.'}</p>
        <Link to={base} className={btnPrimary}>Zpět na nástěnky</Link>
      </div>
    );
  }

  const board = b.board;
  const card = boardCard || (extraCard && extraCard.id === cardId ? extraCard : null);
  const userName = profile?.display_name || profile?.email || 'Já';

  let ops: CardOps | null = null;
  if (card && boardCard) {
    const id = card.id;
    ops = {
      patch: (patch, note) => b.patchCard(id, patch, note),
      setDone: done => b.setCardDone(id, done),
      toggleLabel: labelId => b.toggleLabel(id, labelId),
      toggleMember: (memberId, name) => b.toggleMember(id, memberId, name),
      moveInBoard: async (listId, at) => {
        const ordered = b.cards.filter(c => c.list_id === listId && c.id !== id).sort(byPos);
        await b.moveCard(id, listId, at === 'top' || ordered.length === 0 ? null : ordered[ordered.length - 1].id);
      },
      fireEvent: ev => b.fireEvent(id, ev),
      archive: async () => { closeCard(); await b.archiveCard(id); toast('Karta archivována'); },
      remove: async () => { closeCard(); await b.removeCard(id); },
      addLabel: b.addLabel,
      movedAway: name => { b.dropLocal(id); closeCard(); toast(`Karta přesunuta na nástěnku ${name}`); },
      refresh: () => { b.reload(); reloadSide(); },
    };
  } else if (card) {
    // archivovaná karta nebo šablona — mimo živý stav nástěnky
    const id = card.id;
    const direct = async (patch: Partial<Card>) => {
      setExtraCard(c => (c && c.id === id ? { ...c, ...patch } : c));
      try { await api.updateCard(id, patch); } catch (e) { onError((e as Error).message); }
    };
    const toggle = (arr: string[], v: string) => (arr.includes(v) ? arr.filter(x => x !== v) : [...arr, v]);
    ops = {
      patch: async patch => { await direct(patch); if (patch.is_archived === false) b.reload(); },
      setDone: done => direct({ status: done ? 'done' : 'todo' }),
      toggleLabel: labelId => direct({ label_ids: toggle(card.label_ids, labelId) }),
      toggleMember: memberId => { const member_ids = toggle(card.member_ids, memberId); return direct({ member_ids, assigned_to: member_ids[0] || null }); },
      moveInBoard: listId => direct({ list_id: listId }),
      fireEvent: async () => undefined,
      archive: () => direct({ is_archived: true }),
      remove: async () => { try { await api.deleteCard(id); closeCard(); reloadSide(); } catch (e) { onError((e as Error).message); } },
      addLabel: b.addLabel,
      movedAway: () => closeCard(),
      refresh: () => { b.reload(); reloadSide(); },
    };
  }

  const applyTemplate = async (template: Card, listId: string) => {
    try {
      const inList = b.cards.filter(c => c.list_id === listId);
      const copy = await api.copyCard(template, {
        title: template.title, boardId: board.id, listId, position: positionAtEnd(inList), userId: b.userId,
        keepChecklists: true, keepLabels: true, keepMembers: true, keepDue: false,
      });
      api.logActivity(board.id, copy.id, 'copied', { from: template.title });
      setTemplateUse(null);
      await b.reload();
      await b.fireEvent(copy.id, { type: 'card_created', listId });
      openCard(copy.id);
    } catch (e) {
      onError((e as Error).message);
    }
  };

  // Sloupec hlavní nástěnky je stav úkolu: základní stavy zůstávají a ostatní jdou schovat jen prázdné,
  // jinak by úkoly z projektů zmizely z nástěnky.
  const archiveList = async (l: BoardList) => {
    if (l.status_key === 'todo' || l.status_key === 'done') { onInfo(`Sloupec „${l.name}" je základní stav úkolů a archivovat nejde.`); return; }
    if (l.status_key && b.cards.some(c => c.list_id === l.id)) { onInfo('Nejdřív přesuň karty do jiného sloupce — sloupec se stavem úkolu jde archivovat jen prázdný.'); return; }
    if (await confirmDialog(`Archivovat sloupec „${l.name}"? Najdeš ho v Menu → Archiv.`)) b.patchList(l.id, { is_archived: true });
  };

  const toggleIn = (key: 'labelIds' | 'memberIds', id: string) =>
    setFilter(f => ({ ...f, [key]: f[key].includes(id) ? f[key].filter(x => x !== id) : [...f[key], id] }));
  const boardPeople = members.filter(m => b.cards.some(c => c.member_ids.includes(m.id)));

  return (
    <div className={`flex h-full flex-col bg-gradient-to-br ${BOARD_COLORS[board.color]?.bg || BOARD_COLORS.blue.bg}`}>
      {/* záhlaví nástěnky */}
      <div className="flex items-center gap-1.5 bg-black/25 px-2 py-2 backdrop-blur md:px-3">
        <Link to={base} className="rounded-lg p-2 text-white/80 hover:bg-white/15 hover:text-white" title="Všechny nástěnky"><ArrowLeft className="h-5 w-5" /></Link>
        <h1 className="min-w-0 flex-1 truncate text-base font-extrabold text-white md:flex-none md:text-lg">{board.name}</h1>
        {board.visibility === 'private' && <span title="Soukromá nástěnka"><Lock className="h-4 w-4 shrink-0 text-amber-300" /></span>}

        <div className="relative ml-2 hidden min-w-0 flex-1 md:block md:max-w-xs">
          <Search className="pointer-events-none absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-white/50" />
          <input
            value={filter.text} onChange={e => setFilter(f => ({ ...f, text: e.target.value }))} placeholder="Hledat karty…"
            className="no-dark w-full rounded-lg border border-white/10 bg-black/25 py-1.5 pl-8 pr-7 text-sm text-white placeholder:text-white/50 focus:border-white/40 focus:outline-none"
          />
          {filter.text && <button onClick={() => setFilter(f => ({ ...f, text: '' }))} className="absolute right-1.5 top-1/2 -translate-y-1/2 rounded p-0.5 text-white/60 hover:text-white"><X className="h-3.5 w-3.5" /></button>}
        </div>

        <div className="ml-auto flex items-center gap-1">
          <div className="flex rounded-lg bg-black/25 p-0.5">
            <button onClick={() => setView('board')} title="Nástěnka" className={`rounded-md p-1.5 ${view === 'board' ? 'bg-white/25 text-white' : 'text-white/70 hover:text-white'}`}><Columns3 className="h-4 w-4" /></button>
            <button onClick={() => setView('calendar')} title="Kalendář" className={`rounded-md p-1.5 ${view === 'calendar' ? 'bg-white/25 text-white' : 'text-white/70 hover:text-white'}`}><CalendarDays className="h-4 w-4" /></button>
          </div>
          <div className="relative">
            <button onClick={() => setFilterOpen(v => !v)} className={`flex items-center gap-1.5 rounded-lg px-2.5 py-2 text-sm font-semibold ${filterOn ? 'bg-white text-slate-900' : 'bg-black/25 text-white hover:bg-white/20'}`}>
              <Filter className="h-4 w-4" /> <span className="hidden sm:inline">Filtr</span>
              {filterOn && <span className="rounded-full bg-blue-600 px-1.5 text-[10px] font-bold text-white">{visible.length}</span>}
            </button>
            <Pop open={filterOpen} onClose={() => setFilterOpen(false)} title="Filtr karet" align="right" wide>
              <div className="space-y-3">
                <input value={filter.text} onChange={e => setFilter(f => ({ ...f, text: e.target.value }))} placeholder="Hledat v názvu a popisu…" className={`${inputCls} md:hidden`} />
                <div>
                  <div className="mb-1 text-[11px] font-bold uppercase tracking-wider text-slate-500">Termín a stav</div>
                  <div className="flex flex-wrap gap-1">
                    {DUE_OPTIONS.map(o => (
                      <button key={o.key} onClick={() => setFilter(f => ({ ...f, due: o.key }))} className={`rounded-lg px-2.5 py-1 text-xs font-semibold ${filter.due === o.key ? 'bg-blue-600 text-white' : 'bg-white/[0.06] text-slate-300 hover:bg-white/[0.12]'}`}>{o.label}</button>
                    ))}
                  </div>
                </div>
                {b.labels.length > 0 && (
                  <div>
                    <div className="mb-1 text-[11px] font-bold uppercase tracking-wider text-slate-500">Štítky</div>
                    <div className="flex flex-wrap gap-1">
                      {b.labels.map(l => (
                        <button key={l.id} onClick={() => toggleIn('labelIds', l.id)}
                          className={`max-w-[11rem] truncate rounded border px-2 py-0.5 text-xs font-semibold ${LABEL_COLORS[l.color]?.chip || LABEL_COLORS.gray.chip} ${filter.labelIds.includes(l.id) ? 'ring-2 ring-white' : 'opacity-70 hover:opacity-100'}`}>
                          {l.name || LABEL_COLORS[l.color]?.name}
                        </button>
                      ))}
                    </div>
                  </div>
                )}
                <div>
                  <div className="mb-1 text-[11px] font-bold uppercase tracking-wider text-slate-500">Členové</div>
                  <div className="flex flex-wrap gap-1">
                    {user && (
                      <button onClick={() => toggleIn('memberIds', user.id)} className={`rounded-lg px-2.5 py-1 text-xs font-semibold ${filter.memberIds.includes(user.id) ? 'bg-blue-600 text-white' : 'bg-white/[0.06] text-slate-300 hover:bg-white/[0.12]'}`}>Moje karty</button>
                    )}
                    <button onClick={() => toggleIn('memberIds', '__none__')} className={`rounded-lg px-2.5 py-1 text-xs font-semibold ${filter.memberIds.includes('__none__') ? 'bg-blue-600 text-white' : 'bg-white/[0.06] text-slate-300 hover:bg-white/[0.12]'}`}>Bez člena</button>
                    {boardPeople.filter(m => m.id !== user?.id).map(m => (
                      <button key={m.id} onClick={() => toggleIn('memberIds', m.id)} className={`flex items-center gap-1.5 rounded-lg py-0.5 pl-0.5 pr-2 text-xs font-semibold ${filter.memberIds.includes(m.id) ? 'bg-blue-600 text-white' : 'bg-white/[0.06] text-slate-300 hover:bg-white/[0.12]'}`}>
                        <Avatar member={m} size="xs" /> {m.name}
                      </button>
                    ))}
                  </div>
                </div>
                {boardProjects.length > 0 && (
                  <label className="block text-[11px] font-bold uppercase tracking-wider text-slate-500">Projekt
                    <select value={filter.projectId} onChange={e => setFilter(f => ({ ...f, projectId: e.target.value }))} className={`${inputCls} mt-1 normal-case`}>
                      <option value="" className="bg-navy-800">Všechny projekty</option>
                      <option value="__none__" className="bg-navy-800">Bez projektu</option>
                      {boardProjects.map(p => <option key={p.id} value={p.id} className="bg-navy-800">{p.project_name}</option>)}
                    </select>
                  </label>
                )}
                {filterOn && <button onClick={() => setFilter(EMPTY_FILTER)} className="w-full rounded-lg bg-white/[0.08] px-3 py-2 text-xs font-bold text-slate-200 hover:bg-white/[0.15]">Zrušit filtr</button>}
              </div>
            </Pop>
          </div>
          <button onClick={() => setMenuOpen(true)} className="rounded-lg bg-black/25 p-2 text-white hover:bg-white/20" title="Menu nástěnky"><MoreHorizontal className="h-4 w-4" /></button>
        </div>
      </div>

      {/* obsah */}
      <div className="min-h-0 flex-1 pt-2">
        {view === 'board' ? (
          <BoardKanban
            lists={b.lists} cards={visible} labels={b.labels} members={members} recurringIds={recurringIds}
            projectNames={projectNames}
            onOpenCard={openCard}
            onToggleDone={c => b.setCardDone(c.id, c.status !== 'done')}
            onMoveCard={b.moveCard} onMoveList={b.moveList}
            onAddCard={(listId, title, at) => b.addCard(listId, title, at)}
            onAddList={b.addList}
            onRenameList={(id, name) => b.patchList(id, { name })}
            onToggleDoneList={l => b.patchList(l.id, { is_done_list: !l.is_done_list })}
            onArchiveList={archiveList}
            onAddFromTemplate={listId => setTemplateUse({ listId, template: null })}
            hasTemplates={templates.length > 0}
          />
        ) : (
          <BoardCalendar
            cards={visible} labels={b.labels} onOpenCard={openCard}
            onSetDue={(id, date) => b.patchCard(id, { due_date: date }, { action: 'due_set', data: { due: new Date(date).toLocaleDateString('cs-CZ') } })}
          />
        )}
      </div>

      {menuOpen && (
        <BoardMenu
          b={b} members={members} onClose={() => { setMenuOpen(false); reloadSide(); }}
          onOpenCard={c => { setMenuOpen(false); setExtraCard(c); openCard(c.id); }}
          onUseTemplate={t => { setMenuOpen(false); setTemplateUse({ listId: b.lists[0]?.id || '', template: t }); }}
          onBoardGone={() => navigate(base)} onError={onError} onInfo={onInfo}
        />
      )}

      {user && (
        <QuickTaskModal open={quick} boards={allBoards.length > 0 ? allBoards : [board]} boardId={board.id} members={members} userId={user.id}
          onClose={() => setQuick(false)} onError={onError}
          onCreated={(c, target) => { setQuick(false); if (target.id === board.id) { b.reload(); openCard(c.id); } else onInfo(`Úkol přidán na nástěnku ${target.name}`); }} />
      )}

      {card && ops && user && (
        <CardModal
          key={card.id} card={card} board={board} lists={b.lists} labels={b.labels} members={members}
          userId={user.id} userName={userName} ops={ops} onClose={closeCard} onError={onError} onInfo={onInfo}
        />
      )}

      <Modal open={!!templateUse} onClose={() => setTemplateUse(null)} title="Nová karta ze šablony" size="sm">
        {templateUse && (
          <div className="space-y-3">
            <label className="block text-xs font-semibold text-slate-400">Šablona
              <select value={templateUse.template?.id || ''} onChange={e => setTemplateUse(v => v && ({ ...v, template: templates.find(t => t.id === e.target.value) || null }))} className={`${inputCls} mt-1`}>
                <option value="">— vyber šablonu —</option>
                {templates.map(t => <option key={t.id} value={t.id} className="bg-navy-800">{t.title}</option>)}
              </select>
            </label>
            <label className="block text-xs font-semibold text-slate-400">Do sloupce
              <select value={templateUse.listId} onChange={e => setTemplateUse(v => v && ({ ...v, listId: e.target.value }))} className={`${inputCls} mt-1`}>
                {b.lists.map(l => <option key={l.id} value={l.id} className="bg-navy-800">{l.name}</option>)}
              </select>
            </label>
            <button disabled={!templateUse.template || !templateUse.listId} onClick={() => templateUse.template && applyTemplate(templateUse.template, templateUse.listId)} className={`${btnPrimary} w-full`}>Vytvořit kartu</button>
          </div>
        )}
      </Modal>
    </div>
  );
}
