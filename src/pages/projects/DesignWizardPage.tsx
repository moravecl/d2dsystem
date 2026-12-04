import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { AlertTriangle, ArrowLeft, ArrowRight, Check, Loader2, Lock } from 'lucide-react';
import { supabase } from '../../lib/supabase';
import { confirmDialog } from '../../lib/dialogs';
import { plural } from '../../lib/money';
import { useToast } from '../../components/ui/Toast';
import { useDesignElementTypes } from '../../hooks/useDesignElementTypes';
import { useProjectPricing } from '../../hooks/useDesignPricing';
import { DEFAULT_WALL_KIND } from '../../lib/designWalls';
import type { Floor, FloorScale, Room } from '../../hooks/useProjectState';
import { loadProjectById } from '../../components/catalog/SaveLoadModals';
import { createFloor, saveDesignFloors, toStoredFloors, uploadFloorImage } from '../../lib/projectFloors';
import type { ImportedFloorPage } from '../../lib/floorImport';
import { paletteTypes, symbolForType } from '../../lib/designDisciplines';
import { MISSING_BRIEF_COLUMN_MESSAGE, loadDesignBrief, saveDesignBrief } from '../../lib/designWizard/designBrief';
import { DEFAULT_BRIEF, guessRoomKind, isRoomKind, type DesignBrief } from '../../lib/designWizard/roomStandards';
import { WIZARD_PARAM, buildWizardElements } from '../../lib/designWizard/wizardGenerate';
import StepUnderlay from '../../components/designWizard/StepUnderlay';
import StepScale from '../../components/designWizard/StepScale';
import StepBrief from '../../components/designWizard/StepBrief';
import StepRooms from '../../components/designWizard/StepRooms';
import StepRoomList from '../../components/designWizard/StepRoomList';
import { btnGhost, btnPrimary } from '../../components/designWizard/ui';

const STEPS = [
  { n: 1, name: 'Podklad' },
  { n: 2, name: 'Měřítko' },
  { n: 3, name: 'Zadání' },
  { n: 4, name: 'Místnosti' },
  { n: 5, name: 'Seznam místností' },
] as const;

type LoadState = 'loading' | 'ready' | 'legacy' | 'missing';

/** Místnosti nakreslené dřív v návrháři typ nemají; průvodce ho odhadne z názvu. */
function withGuessedKinds(floors: Floor[]): Floor[] {
  return floors.map((floor) => {
    const rooms = floor.rooms ?? [];
    if (rooms.every((r) => isRoomKind(r.wizardKind) || !guessRoomKind(r.name))) return floor;
    return {
      ...floor,
      rooms: rooms.map((r) => {
        if (isRoomKind(r.wizardKind)) return r;
        const kind = guessRoomKind(r.name);
        return kind ? { ...r, wizardKind: kind } : r;
      }),
    };
  });
}
type SaveStatus = 'saved' | 'saving' | 'error';

const serialize = (floors: Floor[]) => JSON.stringify(toStoredFloors(floors));

/**
 * Průvodce návrhem: podklad, měřítko, zadání, místnosti a jejich vybavení.
 * Pracuje nad stejnými daty jako návrhář (projects.design_floors a značky
 * v project_design_elements), takže se mezi nimi dá kdykoli přejít.
 */
export default function DesignWizardPage() {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const { toast } = useToast();
  const { types, loading: typesLoading } = useDesignElementTypes();
  // Jen kvůli materiálu stěn projektu; výkaz se tady neupravuje.
  const { pricing } = useProjectPricing(id);

  const [loadState, setLoadState] = useState<LoadState>('loading');
  const [projectName, setProjectName] = useState('');
  const [floors, setFloors] = useState<Floor[]>([]);
  const [brief, setBrief] = useState<DesignBrief>({ ...DEFAULT_BRIEF });
  const [briefLocalOnly, setBriefLocalOnly] = useState(false);
  const [activeFloorId, setActiveFloorId] = useState<string | null>(null);
  const [saveStatus, setSaveStatus] = useState<SaveStatus>('saved');
  const [saveError, setSaveError] = useState<string | null>(null);
  const [generating, setGenerating] = useState(false);

  const floorsRef = useRef<Floor[]>([]);
  const briefRef = useRef<DesignBrief>(brief);
  /** Podoba pater uložená v databázi; null = projekt nový návrh ještě nemá. */
  const savedRef = useRef<string | null>(null);
  const briefDirtyRef = useRef(false);
  const saveChainRef = useRef<Promise<boolean>>(Promise.resolve(true));
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const requested = Number(searchParams.get('krok'));
  const step = STEPS.some((s) => s.n === requested) ? requested : 1;

  // ── Načtení ───────────────────────────────────────────────────────────────
  useEffect(() => {
    if (!id) return;
    let cancelled = false;
    (async () => {
      setLoadState('loading');
      const [design, loadedBrief] = await Promise.all([loadProjectById(id), loadDesignBrief(id)]);
      if (cancelled) return;
      if (!design) { setLoadState('missing'); return; }
      setProjectName(design.meta.project || '');
      if (design.format === 'legacy') { setLoadState('legacy'); return; }
      const stored = design.persisted && Array.isArray(design.floorsOrFp) ? design.floorsOrFp : [];
      // Odhad typů se uloží až s první další změnou nebo přechodem na jiný krok.
      const loaded = withGuessedKinds(stored);
      floorsRef.current = loaded;
      savedRef.current = design.persisted ? serialize(stored) : null;
      setFloors(loaded);
      setActiveFloorId(loaded.find((f) => f.floorplanImg)?.id ?? loaded[0]?.id ?? null);
      briefRef.current = loadedBrief.brief;
      setBrief(loadedBrief.brief);
      setBriefLocalOnly(loadedBrief.localOnly);
      setLoadState('ready');
    })();
    return () => { cancelled = true; };
  }, [id]);

  // ── Ukládání ──────────────────────────────────────────────────────────────
  const persist = useCallback((): Promise<boolean> => {
    if (!id) return Promise.resolve(true);
    if (timerRef.current) { clearTimeout(timerRef.current); timerRef.current = null; }
    saveChainRef.current = saveChainRef.current.then(async () => {
      let ok = true;
      const now = floorsRef.current;
      const serialized = serialize(now);
      const untouched = savedRef.current === null && now.length === 0;
      if (!untouched && serialized !== savedRef.current) {
        setSaveStatus('saving');
        const { error } = await saveDesignFloors(id, now);
        if (error) { setSaveError(error); ok = false; } else savedRef.current = serialized;
      }
      if (briefDirtyRef.current) {
        setSaveStatus('saving');
        briefDirtyRef.current = false;
        const result = await saveDesignBrief(id, briefRef.current);
        if (result.error) { setSaveError(result.error); briefDirtyRef.current = true; ok = false; }
        setBriefLocalOnly(result.localOnly);
      }
      setSaveStatus(ok ? 'saved' : 'error');
      if (ok) setSaveError(null);
      return ok;
    });
    return saveChainRef.current;
  }, [id]);

  const scheduleSave = useCallback(() => {
    setSaveStatus('saving');
    if (timerRef.current) clearTimeout(timerRef.current);
    timerRef.current = setTimeout(() => { void persist(); }, 700);
  }, [persist]);

  // Při odchodu ze stránky se rozdělaná změna ještě odešle.
  useEffect(() => () => { if (timerRef.current) void persist(); }, [persist]);

  const updateFloors = useCallback((change: (prev: Floor[]) => Floor[]) => {
    const next = change(floorsRef.current);
    floorsRef.current = next;
    setFloors(next);
    scheduleSave();
  }, [scheduleSave]);

  const updateBrief = useCallback((next: DesignBrief) => {
    briefRef.current = next;
    briefDirtyRef.current = true;
    setBrief(next);
    scheduleSave();
  }, [scheduleSave]);

  const patchFloor = useCallback((floorId: string, patch: Partial<Floor>) => {
    updateFloors((prev) => prev.map((f) => (f.id === floorId ? { ...f, ...patch } : f)));
  }, [updateFloors]);

  // ── Akce ──────────────────────────────────────────────────────────────────
  const handleImport = async (pages: ImportedFloorPage[]) => {
    if (!id || pages.length === 0) return;
    const uploaded: { page: ImportedFloorPage; patch: Partial<Floor> }[] = [];
    for (const page of pages) {
      const { path, dataUrl } = await uploadFloorImage(id, page.blob);
      uploaded.push({
        page,
        patch: {
          floorplanImg: dataUrl,
          imagePath: path,
          imageWidth: page.width,
          imageHeight: page.height,
          sourceName: page.sourceName,
          sourcePage: page.sourcePage,
          pageWidthMm: page.pageWidthMm,
          drawingRatios: page.drawingRatios,
          roomLabels: page.roomLabels,
        },
      });
    }
    // První stránka doplní patro, které ještě nemá podklad; ostatní přibudou.
    const fillId = floorsRef.current.find((f) => !f.floorplanImg)?.id ?? null;
    const [first, ...rest] = uploaded;
    const added: Floor[] = (fillId ? rest : uploaded).map((u) => ({ ...createFloor(u.page.name), ...u.patch }));
    updateFloors((prev) => [
      ...prev.map((f) => (f.id === fillId ? { ...f, ...first.patch, name: first.page.name.trim() || f.name, scale: undefined } : f)),
      ...added,
    ]);
    setActiveFloorId(fillId ?? added[0]?.id ?? null);
    await persist();
    toast(pages.length > 1 ? `Nahráno: ${plural(pages.length, 'půdorys', 'půdorysy', 'půdorysů')}` : 'Půdorys je nahraný', 'success');
  };

  const handleRemoveFloor = async (floor: Floor) => {
    if (!id) return;
    const { count } = await supabase
      .from('project_design_elements')
      .select('id', { count: 'exact', head: true })
      .eq('project_id', id)
      .eq('floor_id', floor.id);
    const marks = count ?? 0;
    const detail = marks > 0 ? ` včetně ${plural(marks, 'značky', 'značek', 'značek')}` : '';
    if (!(await confirmDialog(`Smazat patro „${floor.name}“${detail}? Tento krok nejde vrátit.`))) return;
    if (marks > 0) {
      const { error } = await supabase.from('project_design_elements').delete().eq('project_id', id).eq('floor_id', floor.id);
      if (error) { toast(`Patro se nepodařilo smazat: ${error.message}`, 'error'); return; }
    }
    updateFloors((prev) => prev.filter((f) => f.id !== floor.id));
    if (activeFloorId === floor.id) setActiveFloorId(floorsRef.current[0]?.id ?? null);
  };

  const typeIdBySymbol = useMemo(() => {
    const map = new Map<string, string>();
    for (const type of paletteTypes(types)) {
      const symbol = symbolForType(type);
      if (symbol && !map.has(symbol.key)) map.set(symbol.key, type.id);
    }
    return map;
  }, [types]);
  const knownSymbols = useMemo(() => new Set(typeIdBySymbol.keys()), [typeIdBySymbol]);

  const handleGenerate = async () => {
    if (!id || generating) return;
    setGenerating(true);
    try {
      if (!(await persist())) { toast('Návrh se nepodařilo uložit, značky proto nejdou rozmístit.', 'error'); return; }
      if (briefRef.current.underlay === 'keep') { navigate(`/projekty/${id}/navrh`); return; }

      const { data: existing, error: readError } = await supabase
        .from('project_design_elements')
        .select('id, floor_id, params, sort_order')
        .eq('project_id', id);
      if (readError) { toast(`Značky se nepodařilo načíst: ${readError.message}`, 'error'); return; }
      const floorIds = new Set(floorsRef.current.map((f) => f.id));
      const rowsNow = (existing ?? []) as { id: string; floor_id: string | null; params: Record<string, unknown> | null; sort_order: number | null }[];
      const mine = rowsNow.filter((e) => e.floor_id !== null && floorIds.has(e.floor_id) && e.params?.[WIZARD_PARAM] === true);

      const firstSort = rowsNow.reduce((max, e) => Math.max(max, (e.sort_order ?? 0) + 1), 0);
      const { rows, missing } = buildWizardElements(floorsRef.current, briefRef.current, typeIdBySymbol, firstSort);
      if (rows.length === 0) { toast('Není co rozmístit. Zkontrolujte typy místností a zvolené obory.', 'info'); return; }

      if (mine.length > 0) {
        const ok = await confirmDialog({
          title: 'Nahradit dřívější rozmístění?',
          message: `Průvodce už v návrhu rozmístil ${plural(mine.length, 'značku', 'značky', 'značek')}. Nové rozmístění je nahradí, i když jste je mezitím posunuli nebo zařadili do montážní skupiny. Značky přidané ručně zůstanou.`,
          confirmLabel: 'Nahradit',
        });
        if (!ok) return;
        for (let i = 0; i < mine.length; i += 100) {
          const { error } = await supabase.from('project_design_elements').delete().in('id', mine.slice(i, i + 100).map((e) => e.id));
          if (error) { toast(`Dřívější značky se nepodařilo odebrat: ${error.message}`, 'error'); return; }
        }
      }

      for (let i = 0; i < rows.length; i += 200) {
        const chunk = rows.slice(i, i + 200).map((row) => ({ ...row, project_id: id }));
        const { error } = await supabase.from('project_design_elements').insert(chunk);
        if (error) {
          toast(`Značky se nepodařilo rozmístit: ${error.message}${i > 0 ? ` Část (${i}) už v návrhu je.` : ''}`, 'error');
          return;
        }
      }
      const skipped = [...missing.values()].reduce((sum, n) => sum + n, 0);
      toast(
        `Rozmístěno: ${plural(rows.length, 'značka', 'značky', 'značek')}.${skipped > 0 ? ` Vynecháno ${skipped}, pro které chybí typ prvku.` : ''}`,
        'success',
      );
      navigate(`/projekty/${id}/navrh`);
    } finally {
      setGenerating(false);
    }
  };

  const leave = async (path: string) => {
    if (!(await persist())
      && !(await confirmDialog({ title: 'Poslední změny se nepodařilo uložit', message: 'Opustit průvodce i tak?', confirmLabel: 'Opustit průvodce', tone: 'danger' }))) return;
    navigate(path);
  };

  // ── Kroky ─────────────────────────────────────────────────────────────────
  const withImage = floors.filter((f) => f.floorplanImg);
  const activeFloor = withImage.find((f) => f.id === activeFloorId) ?? withImage[0] ?? null;
  const roomCount = floors.reduce((sum, f) => sum + (f.rooms ?? []).length, 0);

  /** Proč nejde pokračovat z daného kroku dál; null = jde. */
  const blocker = (n: number): string | null => {
    if (n >= 1 && withImage.length === 0) return 'Nejdřív nahrajte půdorys.';
    if (n >= 3 && brief.disciplines.length === 0) return 'Vyberte aspoň jeden obor.';
    if (n >= 4 && roomCount === 0) return 'Přidejte aspoň jednu místnost.';
    return null;
  };
  const canOpen = (n: number) => n === 1 || blocker(n - 1) === null;
  const goStep = (n: number) => {
    if (!canOpen(n)) return;
    setSearchParams(n === 1 ? {} : { krok: String(n) });
  };

  const blockerRef = useRef(blocker);
  blockerRef.current = blocker;
  useEffect(() => {
    // Krok z adresy, na který ještě nejde vstoupit, se vrátí na poslední dostupný.
    if (loadState !== 'ready' || step === 1) return;
    let allowed = step;
    while (allowed > 1 && blockerRef.current(allowed - 1) !== null) allowed -= 1;
    if (allowed !== step) setSearchParams(allowed === 1 ? {} : { krok: String(allowed) }, { replace: true });
  }, [loadState, step, setSearchParams]);

  if (loadState === 'loading') {
    return <div className="h-full flex items-center justify-center text-slate-400"><Loader2 className="w-5 h-5 animate-spin mr-2" /> Načítám návrh…</div>;
  }
  if (loadState === 'missing') {
    return (
      <div className="h-full flex flex-col items-center justify-center gap-3 text-slate-300">
        <p>Projekt se nepodařilo načíst.</p>
        <Link to="/projekty" className={btnGhost}>Zpět na projekty</Link>
      </div>
    );
  }
  if (loadState === 'legacy') {
    return (
      <div className="h-full flex flex-col items-center justify-center gap-3 text-center px-6">
        <Lock className="w-8 h-8 text-amber-300" />
        <p className="text-base font-extrabold text-white">Projekt má návrh z původního návrháře</p>
        <p className="text-sm text-slate-400 max-w-md">Průvodce pracuje jen s novým návrhem. Otevřete návrhář a zvolte „Začít nový návrh“; původní návrh zůstane uložený.</p>
        <Link to={`/projekty/${id}/navrh`} className={btnPrimary}>Otevřít návrhář</Link>
      </div>
    );
  }

  const nextBlocker = blocker(step);
  const floorTabs = withImage.length > 1 && (step === 2 || step === 4) && (
    <div className="flex flex-wrap gap-1.5 mb-3" role="tablist" aria-label="Patra">
      {withImage.map((f) => (
        <button
          key={f.id} type="button" role="tab" aria-selected={f.id === activeFloor?.id} onClick={() => setActiveFloorId(f.id)}
          className={`px-3 py-1.5 rounded-xl text-xs font-extrabold border transition ${f.id === activeFloor?.id ? 'bg-blue-600 border-blue-600 text-white' : 'bg-white/[0.04] border-white/[0.08] text-slate-300 hover:bg-white/[0.08]'}`}
        >
          {f.name}
          {step === 2 && (f.scale ? <Check className="inline w-3 h-3 ml-1.5 text-emerald-300" /> : <AlertTriangle className="inline w-3 h-3 ml-1.5 text-amber-300" />)}
          {step === 4 && <span className="ml-1.5 opacity-70">{(f.rooms ?? []).length}</span>}
        </button>
      ))}
    </div>
  );
  const noScaleFloors = withImage.filter((f) => !f.scale);

  return (
    <div className="flex flex-col h-full">
      <header className="shrink-0 border-b border-white/[0.08] bg-white/[0.04] px-3 py-2 flex items-center gap-3 flex-wrap">
        <button onClick={() => void leave(id ? `/projekty/${id}` : '/projekty')} className="flex items-center gap-1.5 text-slate-400 hover:text-white transition px-2 py-1.5 rounded-xl hover:bg-white/[0.06]">
          <ArrowLeft className="w-4 h-4" />
          <span className="text-sm font-extrabold hidden sm:inline">Zpět</span>
        </button>
        <div className="min-w-0">
          <p className="text-sm font-extrabold text-white truncate">Průvodce návrhem</p>
          {projectName && <p className="text-[11px] text-slate-400 truncate">{projectName}</p>}
        </div>

        <nav className="flex items-center gap-1 overflow-x-auto mx-auto" aria-label="Kroky průvodce">
          {STEPS.map((s, i) => {
            const open = canOpen(s.n);
            const current = s.n === step;
            const done = s.n < step;
            return (
              <div key={s.n} className="flex items-center gap-1 shrink-0">
                {i > 0 && <span className="w-4 h-px bg-white/15" />}
                <button
                  type="button" onClick={() => goStep(s.n)} disabled={!open} aria-current={current ? 'step' : undefined}
                  aria-label={`Krok ${s.n}: ${s.name}`} title={s.name}
                  className={`flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl text-xs font-extrabold transition ${current ? 'bg-blue-600 text-white' : open ? 'text-slate-300 hover:bg-white/[0.06]' : 'text-slate-600 cursor-not-allowed'}`}
                >
                  <span className={`w-5 h-5 rounded-full flex items-center justify-center text-[10px] ${current ? 'bg-white/20' : done ? 'bg-emerald-500/20 text-emerald-300' : 'bg-white/[0.08]'}`}>
                    {done ? <Check className="w-3 h-3" /> : s.n}
                  </span>
                  <span className="hidden md:inline">{s.name}</span>
                </button>
              </div>
            );
          })}
        </nav>

        <div className="flex items-center gap-2 shrink-0">
          {saveStatus === 'error' ? (
            <button onClick={() => void persist()} title={saveError ?? undefined} className="flex items-center gap-1 text-[11px] font-extrabold text-red-300 bg-red-500/10 border border-red-400/40 px-2 py-1.5 rounded-xl">
              <AlertTriangle className="w-3 h-3" /> Neuloženo, zkusit znovu
            </button>
          ) : (
            <span className="hidden sm:flex items-center gap-1 text-[11px] font-semibold text-slate-400" aria-live="polite">
              {saveStatus === 'saved' ? <><Check className="w-3 h-3 text-emerald-400" /> Uloženo</> : <><Loader2 className="w-3 h-3 animate-spin" /> Ukládám…</>}
            </span>
          )}
          <button onClick={() => void leave(`/projekty/${id}/navrh?pruvodce=ne`)} className="text-[11px] font-semibold text-slate-400 hover:text-white px-2 py-1.5 rounded-xl hover:bg-white/[0.06] transition" title="Otevřít návrhář bez průvodce">
            Přejít do návrháře
          </button>
        </div>
      </header>

      <main className="flex-1 overflow-y-auto px-4 py-5 lg:px-6">
        {briefLocalOnly && step >= 3 && (
          <p className="mb-4 flex items-start gap-2 text-xs text-amber-200 bg-amber-500/10 border border-amber-400/30 rounded-xl px-3 py-2">
            <AlertTriangle className="w-4 h-4 shrink-0" /> {MISSING_BRIEF_COLUMN_MESSAGE}
          </p>
        )}
        {floorTabs}

        {step === 1 && (
          <StepUnderlay
            floors={floors}
            underlay={brief.underlay}
            onUnderlay={(underlay) => updateBrief({ ...brief, underlay })}
            onImport={handleImport}
            onRename={(floorId, name) => patchFloor(floorId, { name })}
            onRemove={(floor) => void handleRemoveFloor(floor)}
          />
        )}
        {step === 2 && activeFloor && (
          <StepScale floor={activeFloor} onScale={(scale: FloorScale | undefined) => patchFloor(activeFloor.id, { scale })} />
        )}
        {step === 3 && <StepBrief brief={brief} onChange={updateBrief} />}
        {step === 4 && activeFloor && (
          <StepRooms
            floor={activeFloor}
            onRooms={(rooms: Room[]) => patchFloor(activeFloor.id, { rooms })}
            onWalls={(walls) => patchFloor(activeFloor.id, { walls })}
            defaultWallKind={pricing.wallKind ?? DEFAULT_WALL_KIND}
            notify={toast}
          />
        )}
        {step === 5 && (
          <StepRoomList
            floors={floors}
            brief={brief}
            knownSymbols={knownSymbols}
            typesLoaded={!typesLoading}
            generating={generating}
            onRoom={(floorId, roomId, patch) => updateFloors((prev) => prev.map((f) => (f.id === floorId
              ? { ...f, rooms: (f.rooms ?? []).map((r) => (r.id === roomId ? { ...r, ...patch } : r)) }
              : f)))}
            onGenerate={() => void handleGenerate()}
          />
        )}
      </main>

      <footer className="shrink-0 border-t border-white/[0.08] bg-white/[0.03] px-4 py-3 flex items-center gap-3">
        <button type="button" onClick={() => goStep(step - 1)} disabled={step === 1} className={btnGhost}>
          <ArrowLeft className="w-4 h-4" /> Zpět
        </button>
        <p className="flex-1 text-xs text-right text-slate-400" aria-live="polite">
          {step < 5 && nextBlocker}
          {step === 2 && !nextBlocker && noScaleFloors.length > 0 && (
            <span className="text-amber-300">Bez měřítka: {noScaleFloors.map((f) => f.name).join(', ')}. Pokračovat jde, počty podle plochy ale budou nejmenší možné.</span>
          )}
        </p>
        {step < 5 && (
          <button type="button" onClick={() => goStep(step + 1)} disabled={nextBlocker !== null} className={btnPrimary}>
            Pokračovat <ArrowRight className="w-4 h-4" />
          </button>
        )}
      </footer>
    </div>
  );
}
