import { useCallback, useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Archive, CheckCircle2, Circle, Clock, DatabaseZap, Download, FolderKanban, Globe2, Home, LayoutDashboard, Loader2, Lock, Plus, RotateCcw, Smartphone } from 'lucide-react';
import { useAuth } from '../../contexts/AuthContext';
import { useOrganization } from '../../contexts/OrganizationContext';
import { useToast } from '../../components/ui/Toast';
import Modal from '../../components/ui/Modal';
import * as api from '../../lib/boards/api';
import type { MyCard } from '../../lib/boards/api';
import { completeCard } from '../../lib/boards/completeCard';
import { addDays, dueState, formatDue, localDate } from '../../lib/boards/filters';
import { BOARD_COLORS, type Board, type Card, type Member } from '../../lib/boards/types';
import CardModal, { type CardOps } from '../../components/boards/CardModal';
import InstallAppModal from '../../components/boards/InstallAppModal';
import QuickTaskModal from '../../components/boards/QuickTaskModal';
import TrelloImportModal from '../../components/boards/TrelloImportModal';
import { useTasksBase, useTasksHeader } from '../../components/boards/useTasksPlace';
import { Avatar, btnGhost, btnPrimary, inputCls } from '../../components/boards/ui';

const GROUPS: { key: string; label: string; cls: string }[] = [
  { key: 'overdue', label: 'Po termínu', cls: 'text-red-300' },
  { key: 'today', label: 'Dnes', cls: 'text-amber-300' },
  { key: 'week', label: 'Tento týden', cls: 'text-blue-300' },
  { key: 'later', label: 'Později', cls: 'text-slate-300' },
  { key: 'none', label: 'Bez termínu', cls: 'text-slate-400' },
];

export default function BoardsHomePage() {
  const { user, profile } = useAuth();
  const { organization } = useOrganization();
  const { toast } = useToast();
  const navigate = useNavigate();
  const base = useTasksBase();
  const onError = useCallback((m: string) => toast(m, 'error'), [toast]);

  const [boards, setBoards] = useState<Board[] | null>(null);
  const [myCards, setMyCards] = useState<MyCard[]>([]);
  const [members, setMembers] = useState<Member[]>([]);
  const [schemaMissing, setSchemaMissing] = useState(false);
  const [mergeMissing, setMergeMissing] = useState(false);
  const [showQuick, setShowQuick] = useState(false);
  const [showInstall, setShowInstall] = useState(false);
  const [showCreate, setShowCreate] = useState(false);
  const [showImport, setShowImport] = useState(false);
  const [showArchived, setShowArchived] = useState(false);
  const [openTask, setOpenTask] = useState<MyCard | null>(null);

  const load = useCallback(async () => {
    if (!user) return;
    try {
      // hlavní nástěnku (úkoly ze zbytku systému) si databáze založí sama, pokud ještě není
      const main = await api.ensureDefaultBoard().catch(() => null);
      setBoards(await api.listBoards());
      setSchemaMissing(false);
      setMergeMissing(main === 'missing');
    } catch (e) {
      if (api.isMissingSchema(e)) setSchemaMissing(true); else onError((e as Error).message);
      setBoards([]);
    }
    api.loadMyCards(user.id).then(setMyCards).catch(() => setMyCards([]));
  }, [user, onError]);

  useEffect(() => {
    document.title = 'Úkoly';
    load();
    api.spawnRecurring().then(n => { if (n > 0) load(); });
  }, [load]);
  useEffect(() => {
    if (organization) api.loadOrgMembers(organization.id).then(setMembers).catch(() => undefined);
  }, [organization]);

  const today = localDate();
  const grouped = useMemo(() => {
    const g: Record<string, MyCard[]> = { overdue: [], today: [], week: [], later: [], none: [] };
    for (const c of myCards) {
      const st = dueState(c, today);
      if (st === 'none') g.none.push(c);
      else if (st === 'overdue') g.overdue.push(c);
      else if (st === 'today') g.today.push(c);
      else if (c.due_date && c.due_date <= addDays(today, 7)) g.week.push(c);
      else g.later.push(c);
    }
    return g;
  }, [myCards, today]);

  const openMine = (c: MyCard) => {
    if (c.board_id) navigate(`${base}/b/${c.board_id}/c/${c.id}`);
    else setOpenTask(c);
  };

  const finish = async (c: MyCard) => {
    if (!user) return;
    setMyCards(prev => prev.filter(x => x.id !== c.id));
    try { await completeCard(c, user.id); toast('Hotovo'); } catch (e) { onError((e as Error).message); load(); }
  };

  const active = (boards || []).filter(b => !b.is_archived);
  const archived = (boards || []).filter(b => b.is_archived);
  const canAddTask = active.length > 0;
  const newTask = useCallback(() => setShowQuick(true), []);
  const inMainApp = useTasksHeader(null, canAddTask ? newTask : null);

  // úkol bez nástěnky (např. z projektu) otevřený přímo tady
  let taskOps: CardOps | null = null;
  if (openTask) {
    const id = openTask.id;
    const direct = async (patch: Partial<Card>) => {
      setOpenTask(t => (t && t.id === id ? { ...t, ...patch } : t));
      setMyCards(prev => prev.map(x => (x.id === id ? { ...x, ...patch } : x)));
      try { await api.updateCard(id, patch); } catch (e) { onError((e as Error).message); }
    };
    const toggle = (arr: string[], v: string) => (arr.includes(v) ? arr.filter(x => x !== v) : [...arr, v]);
    taskOps = {
      patch: patch => direct(patch),
      setDone: done => direct({ status: done ? 'done' : 'todo' }),
      toggleLabel: async () => undefined,
      toggleMember: memberId => { const member_ids = toggle(openTask.member_ids, memberId); return direct({ member_ids, assigned_to: member_ids[0] || null }); },
      moveInBoard: async () => undefined,
      fireEvent: async () => undefined,
      archive: async () => { await direct({ is_archived: true }); setOpenTask(null); load(); },
      remove: async () => { try { await api.deleteCard(id); setOpenTask(null); load(); } catch (e) { onError((e as Error).message); } },
      movedAway: name => { setOpenTask(null); toast(`Úkol přidán na nástěnku ${name}`); load(); },
      refresh: () => load(),
    };
  }

  if (boards === null) return <div className="flex h-full items-center justify-center"><Loader2 className="h-8 w-8 animate-spin text-blue-400" /></div>;

  return (
    <div className="h-full overflow-y-auto">
      <div className="mx-auto max-w-5xl space-y-8 px-4 py-6">
        {schemaMissing && (
          <div className="flex items-start gap-3 rounded-2xl border border-amber-400/30 bg-amber-400/10 p-4 text-sm text-amber-100">
            <DatabaseZap className="mt-0.5 h-5 w-5 shrink-0" />
            <div>
              <div className="font-bold">Úkoly ještě nejsou připravené v databázi</div>
              <div className="text-amber-200/80">Správce musí v Supabase spustit migrace S32–S34 (nástěnky úkolů). Potom tuto stránku obnov.</div>
            </div>
          </div>
        )}
        {!schemaMissing && mergeMissing && (
          <div className="flex items-start gap-3 rounded-2xl border border-amber-400/30 bg-amber-400/10 p-4 text-sm text-amber-100">
            <DatabaseZap className="mt-0.5 h-5 w-5 shrink-0" />
            <div>
              <div className="font-bold">Dosavadní úkoly tu zatím nejsou vidět</div>
              <div className="text-amber-200/80">Úkoly z projektů a dalších částí systému se na nástěnky převedou migrací S34. Správce ji musí spustit v Supabase, potom tuto stránku obnov.</div>
            </div>
          </div>
        )}

        {/* ------------------------------------------------ moje úkoly */}
        <section data-tour="tasks-mine">
          <div className="mb-3 flex items-center gap-2">
            <h2 className="flex items-center gap-2 text-sm font-extrabold uppercase tracking-wider text-slate-300">
              <CheckCircle2 className="h-4 w-4 text-emerald-400" /> Moje úkoly
              <span className="rounded-full bg-white/10 px-2 text-xs font-bold text-slate-300">{myCards.length}</span>
            </h2>
            {canAddTask && !inMainApp && <button onClick={newTask} className={`${btnPrimary} ml-auto text-xs`}><Plus className="h-3.5 w-3.5" /> Nový úkol</button>}
            {inMainApp && (
              <button onClick={() => setShowInstall(true)} title="Přidat Úkoly na plochu telefonu nebo počítače" className="ml-auto inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-semibold text-slate-400 transition hover:bg-white/[0.08] hover:text-slate-200">
                <Smartphone className="h-3.5 w-3.5" /> Úkoly na plochu
              </button>
            )}
          </div>
          {myCards.length === 0 ? (
            <p className="rounded-2xl border border-white/[0.06] bg-white/[0.03] px-4 py-6 text-center text-sm text-slate-500">Nemáš žádné otevřené úkoly. 🎉</p>
          ) : (
            <div className="space-y-4">
              {GROUPS.filter(g => grouped[g.key].length > 0).map(g => (
                <div key={g.key}>
                  <div className={`mb-1.5 text-xs font-bold ${g.cls}`}>{g.label} ({grouped[g.key].length})</div>
                  <div className="overflow-hidden rounded-2xl border border-white/[0.07] bg-navy-800/70">
                    {grouped[g.key].map(c => (
                      <div key={c.id} className="flex items-center gap-2.5 border-b border-white/[0.05] px-3 py-2.5 last:border-b-0 hover:bg-white/[0.04]">
                        <button onClick={() => finish(c)} title="Označit jako dokončené" className="shrink-0 text-slate-500 hover:text-emerald-400"><Circle className="h-5 w-5" /></button>
                        <button onClick={() => openMine(c)} className="min-w-0 flex-1 text-left">
                          <div className="truncate text-sm font-semibold text-slate-100">{c.title}</div>
                          <div className="flex flex-wrap items-center gap-x-2.5 text-[11px] text-slate-500">
                            {c.board_name && <span className="inline-flex items-center gap-1"><LayoutDashboard className="h-3 w-3" /> {c.board_name}</span>}
                            {c.project_name && <span className="inline-flex items-center gap-1"><FolderKanban className="h-3 w-3" /> {c.project_name}</span>}
                            {c.checklist_total > 0 && <span>{c.checklist_done}/{c.checklist_total}</span>}
                          </div>
                        </button>
                        {c.due_date && (
                          <span className={`inline-flex shrink-0 items-center gap-1 rounded px-1.5 py-0.5 text-[11px] font-semibold ${g.key === 'overdue' ? 'bg-red-400/20 text-red-200' : g.key === 'today' ? 'bg-amber-400/20 text-amber-200' : 'bg-white/[0.06] text-slate-300'}`}>
                            <Clock className="h-3 w-3" /> {formatDue(c)}
                          </span>
                        )}
                      </div>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>

        {/* ------------------------------------------------ nástěnky */}
        <section data-tour="tasks-boards">
          <div className="mb-3 flex flex-wrap items-center gap-2">
            <h2 className="flex items-center gap-2 text-sm font-extrabold uppercase tracking-wider text-slate-300"><LayoutDashboard className="h-4 w-4 text-blue-400" /> Nástěnky</h2>
            <div className="ml-auto flex items-center gap-1.5">
              <button onClick={() => setShowImport(true)} disabled={schemaMissing} className="inline-flex items-center gap-1.5 rounded-lg bg-white/[0.07] px-3 py-2 text-xs font-bold text-slate-200 hover:bg-white/[0.12] disabled:opacity-40"><Download className="h-3.5 w-3.5" /> Import z Trella</button>
              <button onClick={() => setShowCreate(true)} disabled={schemaMissing} className={`${btnPrimary} text-xs`}><Plus className="h-3.5 w-3.5" /> Nová nástěnka</button>
            </div>
          </div>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
            {active.map(b => (
              <button key={b.id} onClick={() => navigate(`${base}/b/${b.id}`)}
                className={`relative h-24 overflow-hidden rounded-2xl bg-gradient-to-br ${BOARD_COLORS[b.color]?.bg || BOARD_COLORS.blue.bg} p-3 text-left shadow-lg ring-1 ring-white/10 transition hover:scale-[1.02] hover:ring-white/30`}>
                <div className="line-clamp-2 text-sm font-extrabold leading-snug text-white">{b.name}</div>
                <div className="absolute bottom-2.5 left-3 flex items-center gap-1 text-[11px] font-semibold text-white/70">
                  {b.is_default ? <><Home className="h-3 w-3" /> Úkoly z celého systému</>
                    : b.visibility === 'private' ? <><Lock className="h-3 w-3" /> Soukromá</> : <><Globe2 className="h-3 w-3" /> Firma</>}
                </div>
              </button>
            ))}
            {!schemaMissing && (
              <button onClick={() => setShowCreate(true)} className="flex h-24 items-center justify-center gap-1.5 rounded-2xl border-2 border-dashed border-white/15 text-sm font-semibold text-slate-400 transition hover:border-blue-400/50 hover:text-white">
                <Plus className="h-4 w-4" /> Nová nástěnka
              </button>
            )}
          </div>
          {archived.length > 0 && (
            <div className="mt-4">
              <button onClick={() => setShowArchived(v => !v)} className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-400 hover:text-white"><Archive className="h-3.5 w-3.5" /> Archivované nástěnky ({archived.length})</button>
              {showArchived && (
                <div className="mt-2 space-y-1.5">
                  {archived.map(b => (
                    <div key={b.id} className="flex items-center gap-2 rounded-xl border border-white/[0.07] bg-white/[0.03] px-3 py-2">
                      <span className="min-w-0 flex-1 truncate text-sm font-semibold text-slate-300">{b.name}</span>
                      <button onClick={async () => { try { await api.updateBoard(b.id, { is_archived: false }); load(); } catch (e) { onError((e as Error).message); } }} className="inline-flex items-center gap-1 rounded-lg bg-white/[0.08] px-2.5 py-1 text-xs font-semibold text-slate-200 hover:bg-white/[0.15]"><RotateCcw className="h-3 w-3" /> Obnovit</button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </section>
      </div>

      {showCreate && user && (
        <CreateBoardModal members={members} userId={user.id} onClose={() => setShowCreate(false)} onError={onError}
          onCreated={b => { setShowCreate(false); navigate(`${base}/b/${b.id}`); }} />
      )}
      {organization && user && (
        <TrelloImportModal open={showImport} orgId={organization.id} userId={user.id} members={members}
          onClose={() => { setShowImport(false); load(); }}
          onImported={id => { setShowImport(false); navigate(`${base}/b/${id}`); }} />
      )}
      {user && (
        <QuickTaskModal open={showQuick} boards={active} boardId={null} members={members} userId={user.id}
          onClose={() => setShowQuick(false)} onError={onError}
          onCreated={(_card, b) => { setShowQuick(false); toast(`Úkol přidán na nástěnku ${b.name}`); load(); }} />
      )}
      <InstallAppModal open={showInstall} onClose={() => setShowInstall(false)} inMainApp />
      {openTask && taskOps && user && (
        <CardModal
          key={openTask.id} card={openTask} board={null} lists={[]} labels={[]} members={members}
          userId={user.id} userName={profile?.display_name || profile?.email || 'Já'}
          ops={taskOps} onClose={() => { setOpenTask(null); load(); }} onError={onError} onInfo={m => toast(m)}
        />
      )}
    </div>
  );
}

function CreateBoardModal({ members, userId, onClose, onCreated, onError }: {
  members: Member[]; userId: string; onClose: () => void; onCreated: (b: Board) => void; onError: (m: string) => void;
}) {
  const [name, setName] = useState('');
  const [color, setColor] = useState('blue');
  const [visibility, setVisibility] = useState<'org' | 'private'>('org');
  const [memberIds, setMemberIds] = useState<string[]>([]);
  const [preset, setPreset] = useState(true);
  const [busy, setBusy] = useState(false);

  const create = async () => {
    if (!name.trim() || busy) return;
    setBusy(true);
    try {
      const board = await api.createBoard({ name: name.trim(), color, visibility }, userId, memberIds,
        preset ? ['K vyřízení', 'Rozpracováno', 'Hotovo'] : [], 'Hotovo');
      onCreated(board);
    } catch (e) {
      onError((e as Error).message);
      setBusy(false);
    }
  };

  return (
    <Modal open onClose={onClose} title="Nová nástěnka" size="md"
      footer={<>
        <button onClick={onClose} className={btnGhost}>Zrušit</button>
        <button onClick={create} disabled={!name.trim() || busy} className={btnPrimary}>{busy && <Loader2 className="h-4 w-4 animate-spin" />} Vytvořit</button>
      </>}>
      <div className="space-y-4">
        <div className={`flex h-20 items-end rounded-xl bg-gradient-to-br ${BOARD_COLORS[color].bg} p-3`}>
          <span className="truncate text-sm font-extrabold text-white">{name || 'Název nástěnky'}</span>
        </div>
        <input autoFocus value={name} onChange={e => setName(e.target.value)} placeholder="Název nástěnky" className={inputCls} onKeyDown={e => { if (e.key === 'Enter') create(); }} />
        <div className="flex flex-wrap gap-1.5">
          {Object.entries(BOARD_COLORS).map(([key, c]) => (
            <button key={key} onClick={() => setColor(key)} title={c.name} className={`h-8 w-11 rounded-lg bg-gradient-to-br ${c.bg} ${color === key ? 'ring-2 ring-white ring-offset-2 ring-offset-navy-800' : 'opacity-80 hover:opacity-100'}`} />
          ))}
        </div>
        <div className="grid grid-cols-2 gap-2">
          <button onClick={() => setVisibility('org')} className={`rounded-xl border p-3 text-left ${visibility === 'org' ? 'border-blue-400/50 bg-blue-600/15' : 'border-white/10'}`}>
            <Globe2 className="mb-1 h-4 w-4 text-blue-300" /><div className="text-sm font-bold text-white">Celá firma</div>
            <div className="text-[11px] text-slate-400">Vidí každý člen organizace.</div>
          </button>
          <button onClick={() => setVisibility('private')} className={`rounded-xl border p-3 text-left ${visibility === 'private' ? 'border-amber-400/50 bg-amber-400/10' : 'border-white/10'}`}>
            <Lock className="mb-1 h-4 w-4 text-amber-300" /><div className="text-sm font-bold text-white">Soukromá</div>
            <div className="text-[11px] text-slate-400">Jen já a vybraní kolegové.</div>
          </button>
        </div>
        {visibility === 'private' && members.filter(m => m.id !== userId).length > 0 && (
          <div className="max-h-40 space-y-0.5 overflow-y-auto rounded-xl border border-white/10 p-2">
            {members.filter(m => m.id !== userId).map(m => (
              <label key={m.id} className="flex cursor-pointer items-center gap-2 rounded-lg px-2 py-1.5 hover:bg-white/[0.06]">
                <input type="checkbox" checked={memberIds.includes(m.id)} onChange={e => setMemberIds(v => (e.target.checked ? [...v, m.id] : v.filter(x => x !== m.id)))} className="h-4 w-4" />
                <Avatar member={m} /> <span className="truncate text-sm text-slate-200">{m.name}</span>
              </label>
            ))}
          </div>
        )}
        <label className="flex cursor-pointer items-center gap-2 text-sm text-slate-200">
          <input type="checkbox" checked={preset} onChange={e => setPreset(e.target.checked)} className="h-4 w-4" />
          Založit sloupce K vyřízení · Rozpracováno · Hotovo
        </label>
      </div>
    </Modal>
  );
}
