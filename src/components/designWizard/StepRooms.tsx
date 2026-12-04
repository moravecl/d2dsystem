import { useEffect, useMemo, useRef, useState, type PointerEvent } from 'react';
import { AppWindow, BrickWall, DoorOpen, Loader2, MousePointer2, PaintBucket, PenLine, Plus, ScanSearch, Sparkles, Trash2, X } from 'lucide-react';
import type { Floor, Room, RoomDoor } from '../../hooks/useProjectState';
import { findClosestWall, pointInPolygon, polygonCentroid, polylineLengthM } from '../../components/catalog/floorplan/geometry';
import { confirmDialog } from '../../lib/dialogs';
import { plural } from '../../lib/money';
import { DEFAULT_WALL_KIND, WALL_KINDS, isWallKind, wallKindColor, type FloorWall, type WallKind } from '../../lib/designWalls';
import { AiFloorplanError, readFloorplanWithAi } from '../../lib/designWizard/aiFloorplan';
import { aiLabels, mergeAiRooms, placeAiOpenings } from '../../lib/designWizard/aiRooms';
import {
  cleanWallPoints, fitWallsToDrawing, newWallLines, overlayThicknessPx, snapWallPoint, wallMask, wallMidpoint, wallsOnlyImages,
} from '../../lib/designWizard/drawnWalls';
import { drawingWidthM } from '../../lib/designWizard/drawingScale';
import { detectRoomAt, toGray, type GrayImage } from '../../lib/designWizard/roomDetect';
import {
  doorPlaces, insertVertex, moveOpening, moveVertex, openingPoint, openingWidthFromCm, removeVertex, twinDoors, type OpeningList,
} from '../../lib/designWizard/roomEdit';
import type { RoomLabel } from '../../lib/designWizard/roomLabels';
import {
  detectSizes, labelInside, prepareDetectImages, readRooms, uniqueRoomNames, type DetectImages,
} from '../../lib/designWizard/roomRead';
import { ROOM_KINDS, guessRoomKind, isRoomKind, roomKindName, type RoomKind } from '../../lib/designWizard/roomStandards';
import { floorAspectRatio, roomAreaM2 } from '../../lib/designWizard/wizardGenerate';
import WizardCanvas, { type NormPoint } from './WizardCanvas';
import { btnPrimary, btnSmall, card, fieldLabel, input, num } from './ui';

interface Props {
  floor: Floor;
  onRooms: (rooms: Room[]) => void;
  /** Ručně nakreslené stěny patra (stejné, jaké kreslí nástroj Stěny v návrháři). */
  onWalls: (walls: FloorWall[]) => void;
  /** Materiál stěn projektu (výkaz → Stěny a krabice); dostanou ho stěny od AI a nabídne se pro kreslení. */
  defaultWallKind?: WallKind;
  notify: (message: string, type?: 'success' | 'error' | 'info') => void;
}

type Mode = 'select' | 'fill' | 'draw' | 'door' | 'window' | 'wall';

/** Bez měřítka se počítá, jako by výkres měřil na šířku 20 m. */
const FALLBACK_WIDTH_M = 20;

/** Jak široký otvor ve stěně se ještě bere jako dveře. */
const GAPS = [
  { id: 's', name: 'Do 90 cm', meters: 0.95 },
  { id: 'm', name: 'Do 120 cm (běžné)', meters: 1.25 },
  { id: 'l', name: 'Do 160 cm', meters: 1.65 },
  { id: 'xl', name: 'Do 220 cm (dvoukřídlé, posuvné)', meters: 2.25 },
];

const AUTO_NAME = /^Místnost \d+$/;

/** Rozpracované tažení rohu obrysu nebo dveří a okna; ukládá se až po puštění. */
interface DragWork {
  kind: 'vertex' | 'opening';
  /** Pracovní kopie místnosti. */
  room: Room;
  /** Číslo taženého rohu. */
  index: number;
  list: OpeningList;
  openingId: string;
  /** Kde byl střed otvoru na začátku a kde ukazatel. */
  origin: NormPoint | null;
  start: NormPoint | null;
  moved: boolean;
}

/** Kratší stěna bod pro přidání rohu nedostane, ať se úchyty nepřekrývají (v poměru k šířce listu při zvětšení 1). */
const MIN_WALL_FOR_HANDLE = 0.035;

function loadImages(src: string): Promise<DetectImages> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => {
      // Velký výkres se nejdřív vykreslí ve dvoj- až trojnásobku a zmenší se
      // tak, aby tenké čáry nezmizely; na velkém se také pozná tloušťka čar.
      const { width, height, factor } = detectSizes(img.naturalWidth, img.naturalHeight);
      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext('2d', { willReadFrequently: true });
      if (!ctx) { reject(new Error('Obrázek se nepodařilo zpracovat.')); return; }
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, width, height);
      ctx.drawImage(img, 0, 0, width, height);
      resolve(prepareDetectImages(toGray(ctx.getImageData(0, 0, width, height).data, width, height), factor));
      canvas.width = 0;
      canvas.height = 0;
    };
    img.onerror = () => reject(new Error('Obrázek půdorysu se nepodařilo načíst.'));
    img.src = src;
  });
}

function nextRoomName(rooms: Room[]): string {
  let n = rooms.length + 1;
  while (rooms.some((r) => r.name === `Místnost ${n}`)) n += 1;
  return `Místnost ${n}`;
}

/** Krok 4: místnosti patra. Automaticky, klepnutím dovnitř, nebo ručním obrysem. */
export default function StepRooms({ floor, onRooms, onWalls, defaultWallKind = DEFAULT_WALL_KIND, notify }: Props) {
  const rooms = useMemo(() => floor.rooms ?? [], [floor.rooms]);
  const drawnWalls = useMemo(() => floor.walls ?? [], [floor.walls]);
  const ar = floorAspectRatio(floor);
  const widthM = drawingWidthM(floor.scale ? { ...floor.scale, aspectRatio: ar } : null);
  /** Jak daleko od sebe smí být tytéž dveře zapsané u dvou místností: přes zeď do 60 cm. */
  const pairReach = widthM ? 0.6 / widthM : 0.015;
  /** Jak blízko jiné stěny se kreslený bod přichytí: 25 cm. */
  const snapReach = widthM ? Math.min(0.02, Math.max(0.006, 0.25 / widthM)) : 0.012;

  const [mode, setMode] = useState<Mode>('select');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [draft, setDraft] = useState<NormPoint[]>([]);
  const [hover, setHover] = useState<NormPoint | null>(null);
  const [gapId, setGapId] = useState('m');
  const [busy, setBusy] = useState(false);
  /** Který krok čtení pomocí AI právě běží; null = AI se nepoužívá. */
  const [aiStep, setAiStep] = useState<'locate' | 'rooms' | 'match' | null>(null);
  /** Místnosti, jejichž obrys je jen přibližný od AI (do příští úpravy nebo nového čtení). */
  const [approxIds, setApproxIds] = useState<Set<string>>(new Set());
  /** Co poslední čtení pomocí AI přineslo; zůstává v panelu, dokud se místnosti nenajdou znovu. */
  const [aiSummary, setAiSummary] = useState<string[] | null>(null);
  const imagesRef = useRef<{ key: string; images: Promise<DetectImages> } | null>(null);
  // Jak se výkres osvědčilo číst při posledním automatickém hledání (pro klepnutí do místnosti).
  const linesRef = useRef<{ floorId: string; forceLines: boolean; walls: GrayImage | null } | null>(null);
  const labels = useMemo(() => (floor.roomLabels ?? []) as RoomLabel[], [floor.roomLabels]);
  // Tažení rohu nebo otvoru: pracovní kopie místnosti, která se kreslí místo uložené.
  const dragRef = useRef<DragWork | null>(null);
  const [dragRoom, setDragRoom] = useState<Room | null>(null);
  const [dragging, setDragging] = useState(false);
  /** Dveře nebo okno, se kterým se právě pracuje (zvýrazní se ve výkresu i v seznamu). */
  const [activeOpening, setActiveOpening] = useState<string | null>(null);
  const deleteActiveRef = useRef<() => boolean>(() => false);
  /** Materiál stěny, která se bude kreslit, rozkreslená stěna a stěna označená v seznamu. */
  const [wallKind, setWallKind] = useState<WallKind | null>(null);
  const drawKind = wallKind ?? defaultWallKind;
  const [wallDraft, setWallDraft] = useState<NormPoint[]>([]);
  const [activeWallId, setActiveWallId] = useState<string | null>(null);
  const wallKeysRef = useRef<{ finish: () => boolean; cancel: () => boolean }>({ finish: () => false, cancel: () => false });
  const drawnRef = useRef<{ walls: FloorWall[]; width: number; height: number; thick: number; mask: GrayImage } | null>(null);

  useEffect(() => {
    setMode('select'); setSelectedId(null); setDraft([]); setActiveOpening(null); setWallDraft([]); setActiveWallId(null);
  }, [floor.id]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const typing = Boolean(target && /^(INPUT|SELECT|TEXTAREA)$/.test(target.tagName));
      if (e.key === 'Delete' || e.key === 'Backspace') {
        if (typing) return;
        if (deleteActiveRef.current()) e.preventDefault();
        return;
      }
      if (e.key === 'Enter') {
        if (!typing && wallKeysRef.current.finish()) e.preventDefault();
        return;
      }
      if (e.key !== 'Escape') return;
      // Rozkreslená stěna se nejdřív zahodí; nástroj zůstane.
      if (wallKeysRef.current.cancel()) return;
      setDraft([]);
      setMode('select');
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const getImages = (): Promise<DetectImages> => {
    const key = `${floor.id}|${floor.imagePath ?? ''}`;
    if (imagesRef.current?.key !== key) {
      imagesRef.current = { key, images: loadImages(floor.floorplanImg ?? '') };
    }
    return imagesRef.current.images;
  };

  /** Nakreslené stěny jako obrázek pro hledání; stejný objekt, dokud se stěny nezmění. */
  const drawnMask = (width: number, height: number, pxPerM: number): GrayImage | null => {
    if (drawnWalls.length === 0) return null;
    const thick = overlayThicknessPx(pxPerM);
    const kept = drawnRef.current;
    if (kept && kept.walls === drawnWalls && kept.width === width && kept.height === height && kept.thick === thick) return kept.mask;
    const mask = wallMask(drawnWalls, width, height, thick);
    drawnRef.current = { walls: drawnWalls, width, height, thick, mask };
    return mask;
  };

  const maxDoorM = () => (GAPS.find((g) => g.id === gapId) ?? GAPS[1]).meters;

  const detectOptions = (images: DetectImages) => {
    const pxPerM = images.gray.width / (widthM ?? FALLBACK_WIDTH_M);
    return { pxPerM, maxDoorM: maxDoorM(), drawn: drawnMask(images.gray.width, images.gray.height, pxPerM) };
  };

  /** Otvor nalezený ve výkresu převede na dveře nebo okno na nejbližší stěně místnosti. */
  const openingFor = (room: Room, at: { x: number; y: number; widthPx: number }, pxPerM: number): RoomDoor | null => {
    const hit = findClosestWall({ x: at.x, y: at.y }, [room], 0.05);
    if (!hit) return null;
    const widthMeters = Math.max(0.5, Math.round((at.widthPx / pxPerM) * 20) / 20);
    return { id: crypto.randomUUID(), wallIndex: hit.wallIndex, position: hit.position, widthM: widthMeters };
  };

  /**
   * Hledání místností. `drawing` čte výkres (a nakreslené stěny k němu přidá),
   * `walls` hledá jen podle nakreslených stěn a výkres nechá být.
   */
  const handleDetect = async (source: 'drawing' | 'walls' = 'drawing') => {
    if (busy) return;
    if (rooms.length > 0 && !(await confirmDialog({
      title: 'Najít místnosti znovu?',
      message: `Patro už má ${plural(rooms.length, 'místnost', 'místnosti', 'místností')}. Nově nalezené je nahradí, včetně jejich názvů a typů.`,
      confirmLabel: 'Nahradit',
    }))) return;
    setBusy(true);
    try {
      let images: DetectImages;
      let opts: { pxPerM: number; maxDoorM: number; drawn?: GrayImage | null };
      if (source === 'walls') {
        const made = wallsOnlyImages(drawnWalls, ar, widthM ?? FALLBACK_WIDTH_M);
        images = made.images;
        opts = { pxPerM: made.pxPerM, maxDoorM: maxDoorM() };
      } else {
        images = await getImages();
        opts = detectOptions(images);
      }
      // Výpočet chvíli trvá; nejdřív se musí stihnout vykreslit "Hledám…".
      await new Promise((resolve) => setTimeout(resolve, 30));
      const result = readRooms(images, { ...opts, labels });
      if (source === 'drawing') linesRef.current = { floorId: floor.id, forceLines: result.forceLines, walls: result.walls };
      // Okna jdou poznat jen u silných stěn. U nakreslených stěn jen tehdy, když
      // pro ně uživatel nechal mezery; jinak se počet odhadne podle typu místnosti.
      const windowsKnown = result.wallStyle === 'solid' && (source === 'drawing' || result.windows.length > 0);
      const order = result.rooms
        .map((room, index) => ({ room, index }))
        .sort((p, q) => Math.round(p.room.center.y * 8) - Math.round(q.room.center.y * 8) || p.room.center.x - q.room.center.x);
      const names = uniqueRoomNames(order.map(({ room }) => room.name));
      const byIndex = new Map<number, Room>();
      order.forEach(({ room, index }, i) => {
        byIndex.set(index, {
          id: crypto.randomUUID(), name: names[i], points: room.points, doors: [],
          ...(room.kind ? { wizardKind: room.kind } : {}),
          // U místnosti dohledané až podle popisku okna vyčtená nejsou.
          ...(windowsKnown && !room.seeded ? { wizardWindows: [] } : {}),
        });
      });
      for (const door of result.doors) {
        for (const idx of door.rooms) {
          const room = byIndex.get(idx);
          if (!room) continue;
          const made = openingFor(room, door, opts.pxPerM);
          if (made) room.doors = [...(room.doors ?? []), made];
        }
      }
      for (const win of result.windows) {
        const room = byIndex.get(win.room);
        if (!room) continue;
        const made = openingFor(room, win, opts.pxPerM);
        if (made) room.wizardWindows = [...(room.wizardWindows ?? []), made];
      }
      const found = order.map(({ index }) => byIndex.get(index) as Room);
      onRooms(found);
      setApproxIds(new Set());
      setAiSummary(null);
      setSelectedId(null);
      setWallDraft([]);
      setMode('select');
      if (found.length === 0) {
        notify(source === 'walls'
          ? 'Nakreslené stěny neuzavírají žádnou místnost. Dotáhněte je do rohů a mezery nechte jen v místě dveří.'
          : 'Žádnou uzavřenou místnost se najít nepodařilo. Zkuste jinou šířku otvorů, klepnutí do místnosti, ruční obrys nebo chybějící stěny dokreslete nástrojem Stěny.', 'info');
      } else {
        const doorCount = result.doors.length;
        const windowNote = windowsKnown
          ? `, ${plural(result.windows.length, 'okno', 'okna', 'oken')}`
          : source === 'walls'
            ? '. Okna doplňte nástrojem Okno nebo počtem v seznamu místností'
            : '. Okna se z tohoto výkresu poznat nedají, doplňte je nástrojem Okno nebo počtem v seznamu místností';
        const nameNote = result.named > 0 ? ` Názvy a typy jsou u ${result.named} z nich převzaté z popisků ve výkresu.` : '';
        const lost = [...new Set(result.missing.map((l) => l.name))];
        const lostNote = lost.length > 0
          ? ` Podle popisků ještě chybí: ${lost.slice(0, 6).join(', ')}${lost.length > 6 ? ' a další' : ''}. Doplňte je klepnutím do místnosti nebo obrysem.`
          : '';
        notify(`Nalezeno: ${plural(found.length, 'místnost', 'místnosti', 'místností')}, ${plural(doorCount, 'dveře', 'dveře', 'dveří')}${windowNote}.${nameNote}${lostNote} Zkontrolujte je${result.named < found.length ? ' a doplňte typy' : ''}.`, lost.length > 0 ? 'info' : 'success');
      }
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Místnosti se nepodařilo najít.', 'error');
    } finally {
      setBusy(false);
    }
  };

  /**
   * Čtení pomocí AI. AI řekne, které místnosti na výkresu jsou a kde; přesné
   * obrysy se podle toho dohledají v čarách výkresu a obrys od AI zůstane jen
   * tam, kde čáry místnost nedají.
   */
  const handleAi = async () => {
    if (busy) return;
    if (!(await confirmDialog({
      title: 'Vyčíst místnosti pomocí AI?',
      message: 'Výkres patra se odešle ke zpracování umělé inteligenci (Claude od společnosti Anthropic). Čtení trvá zhruba minutu a stojí řádově jednotky korun. Stěny, které AI najde, se přidají do karty Stěny.',
      detail: rooms.length > 0
        ? `Patro už má ${plural(rooms.length, 'místnost', 'místnosti', 'místností')}. Nově vyčtené je nahradí, včetně jejich názvů a typů.`
        : undefined,
      confirmLabel: 'Odeslat výkres',
    }))) return;
    setBusy(true);
    setAiStep('locate');
    try {
      const ai = await readFloorplanWithAi(floor.floorplanImg ?? '', floor.name, setAiStep);
      if (ai.reading.rooms.length === 0) {
        notify(`AI na výkresu žádnou místnost nenašla.${ai.reading.note ? ` ${ai.reading.note}` : ''}`, 'info');
        return;
      }
      setAiStep('match');
      const images = await getImages();
      await new Promise((resolve) => setTimeout(resolve, 30));
      const opts = detectOptions(images);
      const named = aiLabels(ai.reading);
      let read = readRooms(images, { ...opts, labels: named });
      // Stěny od AI se přichytí na čáry výkresu: u stavebního výkresu na tlusté čáry
      // stěn, jinak na všechny čáry. Stěny složené ze dvou tenkých čar se k tomu
      // nehodí, párují i kóty s líci stěn. Nové stěny pomohou i obrysům místností.
      const fit = ai.reading.walls.length > 0
        ? fitWallsToDrawing(ai.reading.walls, read.walls && read.walls === images.bold ? read.walls : images.gray, opts.pxPerM)
        : null;
      const aiWalls = fit ? newWallLines(fit.lines, drawnWalls, ar, widthM ? 0.3 / widthM : 0.01) : [];
      if (aiWalls.length > 0) {
        const all = [...drawnWalls, ...aiWalls.map((points) => ({ points }))];
        const drawn = wallMask(all, images.gray.width, images.gray.height, overlayThicknessPx(opts.pxPerM));
        read = readRooms(images, { ...opts, drawn, labels: named });
      }
      linesRef.current = { floorId: floor.id, forceLines: read.forceLines, walls: read.walls };
      const merged = mergeAiRooms(ai.reading, read.rooms);
      const order = merged.rooms
        .map((room) => ({ room, center: polygonCentroid(room.points) }))
        .sort((p, q) => Math.round(p.center.y * 8) - Math.round(q.center.y * 8) || p.center.x - q.center.x);
      const names = uniqueRoomNames(order.map(({ room }) => room.name || null));
      const approx = new Set<string>();
      const made = order.map(({ room }, i): Room => {
        const id = crypto.randomUUID();
        if (!room.exact) approx.add(id);
        return { id, name: names[i], points: room.points, doors: [], ...(room.kind ? { wizardKind: room.kind } : {}) };
      });
      const placed = placeAiOpenings(made, ai.reading, ar, widthM ? 0.8 / widthM : 0.02, pairReach);
      onRooms(placed.rooms);
      if (aiWalls.length > 0) {
        onWalls([...drawnWalls, ...aiWalls.map((points) => ({ id: crypto.randomUUID(), points, kind: defaultWallKind }))]);
      }
      setApproxIds(approx);
      setSelectedId(null);
      setMode('select');
      const headline = `AI vyčetla ${plural(made.length, 'místnost', 'místnosti', 'místností')}, ${plural(placed.doors, 'dveře', 'dveře', 'dveří')} a ${plural(placed.windows, 'okno', 'okna', 'oken')}.`;
      setAiSummary([
        headline,
        approx.size > 0
          ? `U ${approx.size} z nich je obrys jen přibližný (v seznamu jsou označené). Dolaďte ho tažením rohů.`
          : 'Všechny obrysy sedí na čáry výkresu.',
        merged.dropped.length > 0 ? `Bez obrysu zůstalo: ${merged.dropped.slice(0, 5).join(', ')}. Doplňte je klepnutím do místnosti nebo obrysem.` : '',
        fit && aiWalls.length > 0
          ? `AI nakreslila ${plural(aiWalls.length, 'stěnu', 'stěny', 'stěn')}${fit.segments > 0 ? `; na čáry výkresu se přichytilo ${fit.fitted} z ${fit.segments} rovných úseků` : ''}. Zkontrolujte je a materiál změňte v kartě Stěny.`
          : fit ? 'Stěny od AI se kryjí s už nakreslenými, nové se nepřidaly.' : '',
        ai.reading.note ? `Poznámka AI: ${ai.reading.note}` : '',
        ai.costUsd > 0 ? `Cena čtení: ${ai.costUsd.toLocaleString('cs-CZ', { minimumFractionDigits: 2 })} USD.` : '',
      ].filter(Boolean));
      notify(`${headline} Zkontrolujte je.`, approx.size > 0 || merged.dropped.length > 0 ? 'info' : 'success');
    } catch (err) {
      notify(err instanceof AiFloorplanError ? err.message : 'AI výkres nepřečetla. Zkuste to znovu.', 'error');
    } finally {
      setBusy(false);
      setAiStep(null);
    }
  };

  const addRoom = (points: NormPoint[]) => {
    // Leží uvnitř popisek z výkresu? Místnost po něm dostane název a typ.
    const label = labelInside(points, labels);
    const taken = label && rooms.some((r) => r.name === label.name);
    const kind = label ? label.kind ?? guessRoomKind(label.name) : null;
    const room: Room = {
      id: crypto.randomUUID(), name: label && !taken ? label.name : nextRoomName(rooms), points, doors: [],
      ...(kind ? { wizardKind: kind } : {}),
    };
    onRooms([...rooms, room]);
    setSelectedId(room.id);
  };

  const closeDraft = () => {
    const clean = draft.filter((p, i) => i === 0 || Math.hypot(p.x - draft[i - 1].x, (p.y - draft[i - 1].y) / ar) > 0.004);
    if (clean.length >= 3) addRoom(clean);
    setDraft([]);
    setMode('select');
  };

  /** Uloží rozkreslenou stěnu; nástroj zůstane zapnutý pro další. */
  const finishWall = (points: NormPoint[] = wallDraft): boolean => {
    if (mode !== 'wall' || points.length === 0) return false;
    const clean = cleanWallPoints(points, ar);
    if (clean) onWalls([...drawnWalls, { id: crypto.randomUUID(), points: clean, kind: drawKind }]);
    setWallDraft([]);
    return true;
  };

  const patchWall = (wallId: string, kind: WallKind) => {
    onWalls(drawnWalls.map((wall) => (wall.id === wallId ? { ...wall, kind } : wall)));
  };
  const removeWall = (wallId: string) => {
    onWalls(drawnWalls.filter((wall) => wall.id !== wallId));
    if (activeWallId === wallId) setActiveWallId(null);
  };

  useEffect(() => {
    wallKeysRef.current = {
      finish: () => finishWall(),
      cancel: () => {
        if (mode !== 'wall' || wallDraft.length === 0) return false;
        setWallDraft([]);
        return true;
      },
    };
  });

  const handlePoint = async (p: NormPoint) => {
    if (mode === 'wall') {
      const q = snapWallPoint(p, drawnWalls, wallDraft, ar, snapReach);
      const last = wallDraft[wallDraft.length - 1];
      // Druhé klepnutí na poslední bod (i dvojklik) stěnu dokončí.
      if (last && Math.hypot(q.x - last.x, (q.y - last.y) / ar) < 0.004) { finishWall(); return; }
      // Klepnutí na první bod stěnu uzavře do smyčky.
      if (wallDraft.length >= 3 && q === wallDraft[0]) { finishWall([...wallDraft, q]); return; }
      setWallDraft((prev) => [...prev, q]);
      return;
    }
    const inside = rooms.find((room) => pointInPolygon(p, room.points));
    if (mode === 'select') { setSelectedId(inside?.id ?? null); setActiveOpening(null); setActiveWallId(null); return; }
    if (mode === 'draw') {
      if (draft.length >= 3 && Math.hypot(p.x - draft[0].x, (p.y - draft[0].y) / ar) < 0.012) { closeDraft(); return; }
      setDraft((prev) => [...prev, p]);
      return;
    }
    if (mode === 'door') {
      // Dveře dostane nejbližší stěna a nejvýš jedna místnost hned za ní.
      const places = doorPlaces(rooms, p, ar, 0.025, pairReach);
      if (places.length === 0) { notify('Klepněte blíž ke stěně některé místnosti.', 'info'); return; }
      onRooms(rooms.map((room) => {
        const place = places.find((pl) => pl.roomId === room.id);
        if (!place) return room;
        const door: RoomDoor = { id: crypto.randomUUID(), wallIndex: place.wallIndex, position: place.position, widthM: 0.8 };
        return { ...room, doors: [...(room.doors ?? []), door] };
      }));
      return;
    }
    if (mode === 'window') {
      // Okno patří jedné místnosti: té, jejíž stěna je klepnutí nejblíž.
      const hit = findClosestWall(p, rooms, 0.025);
      if (!hit) { notify('Klepněte blíž ke stěně některé místnosti.', 'info'); return; }
      const win: RoomDoor = { id: crypto.randomUUID(), wallIndex: hit.wallIndex, position: hit.position, widthM: 1.2 };
      onRooms(rooms.map((room) => (room.id === hit.roomId
        ? { ...room, wizardWindows: [...(room.wizardWindows ?? []), win], windowCount: undefined }
        : room)));
      return;
    }
    // Režim "klepnout do místnosti".
    if (inside) { setSelectedId(inside.id); return; }
    if (busy) return;
    setBusy(true);
    try {
      const images = await getImages();
      // Stejný způsob čtení, jaký vyhrál při hledání místností.
      const read = linesRef.current?.floorId === floor.id ? linesRef.current : null;
      const walls = read ? read.walls : images.bold;
      const found = detectRoomAt(images.gray, p, {
        ...detectOptions(images), bold: walls, forceLines: read?.forceLines ?? false,
        doubleLine: walls !== null && walls !== images.bold,
      });
      if (found) addRoom(found.points);
      else notify('Tady se uzavřenou místnost najít nepodařilo. Nakreslete ji ručním obrysem.', 'info');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Místnost se nepodařilo najít.', 'error');
    } finally {
      setBusy(false);
    }
  };

  const patchRoom = (roomId: string, patch: Partial<Room>) => {
    onRooms(rooms.map((room) => (room.id === roomId ? { ...room, ...patch } : room)));
  };

  const setKind = (room: Room, kind: RoomKind | '') => {
    if (!kind) { patchRoom(room.id, { wizardKind: undefined }); return; }
    const patch: Partial<Room> = { wizardKind: kind, wizardCounts: undefined };
    const oldKindName = isRoomKind(room.wizardKind) ? roomKindName(room.wizardKind) : null;
    // Název, který uživatel nepsal sám, se řídí typem.
    if (AUTO_NAME.test(room.name) || (oldKindName && room.name.replace(/ \d+$/, '') === oldKindName)) {
      const base = roomKindName(kind).split(',')[0];
      const same = rooms.filter((r) => r.id !== room.id && r.name.replace(/ \d+$/, '') === base).length;
      patch.name = same > 0 ? `${base} ${same + 1}` : base;
    }
    patchRoom(room.id, patch);
  };

  const rename = (room: Room, name: string) => {
    const trimmed = name.trim();
    if (!trimmed || trimmed === room.name) return;
    const guessed = isRoomKind(room.wizardKind) ? null : guessRoomKind(trimmed);
    patchRoom(room.id, { name: trimmed, ...(guessed ? { wizardKind: guessed } : {}) });
  };

  /** Úprava dveří včetně těch samých dveří zapsaných u sousední místnosti; null = smazat. */
  const changeDoor = (room: Room, doorId: string, change: (door: RoomDoor, owner: Room) => RoomDoor | null) => {
    const door = (room.doors ?? []).find((d) => d.id === doorId);
    if (!door) return;
    const twins = twinDoors(rooms, room, door, ar, pairReach);
    onRooms(rooms.map((r) => {
      const ids = r.id === room.id ? [doorId] : twins.filter((t) => t.roomId === r.id).map((t) => t.doorId);
      if (ids.length === 0) return r;
      const doors = (r.doors ?? [])
        .map((d) => (ids.includes(d.id) ? change(d, r) : d))
        .filter((d): d is RoomDoor => d !== null);
      return { ...r, doors };
    }));
  };
  const removeDoor = (room: Room, doorId: string) => changeDoor(room, doorId, () => null);
  const removeWindow = (room: Room, windowId: string) => {
    patchRoom(room.id, { wizardWindows: (room.wizardWindows ?? []).filter((d) => d.id !== windowId), windowCount: undefined });
  };
  const removeOpening = (room: Room, list: OpeningList, id: string) => {
    if (list === 'doors') removeDoor(room, id); else removeWindow(room, id);
    if (activeOpening === id) setActiveOpening(null);
  };
  const setOpeningWidth = (room: Room, list: OpeningList, id: string, text: string) => {
    const widthM = openingWidthFromCm(text);
    const current = (room[list] ?? []).find((o) => o.id === id);
    if (widthM === null || !current || current.widthM === widthM) return;
    if (list === 'doors') changeDoor(room, id, (door) => ({ ...door, widthM }));
    else patchRoom(room.id, { wizardWindows: (room.wizardWindows ?? []).map((o) => (o.id === id ? { ...o, widthM } : o)) });
  };

  useEffect(() => {
    deleteActiveRef.current = () => {
      if (mode === 'wall') {
        // Rozkreslená stěna přijde o poslední bod, jinak se smaže stěna označená v seznamu.
        if (wallDraft.length > 0) { setWallDraft((prev) => prev.slice(0, -1)); return true; }
        if (activeWallId) { removeWall(activeWallId); return true; }
        return false;
      }
      const room = rooms.find((r) => r.id === selectedId);
      if (!room || !activeOpening || mode !== 'select') return false;
      const list: OpeningList | null = (room.doors ?? []).some((o) => o.id === activeOpening) ? 'doors'
        : (room.wizardWindows ?? []).some((o) => o.id === activeOpening) ? 'wizardWindows' : null;
      if (!list) return false;
      removeOpening(room, list, activeOpening);
      return true;
    };
  });

  /** Ručně upravený obrys už není „přibližný podle AI“. */
  const markChecked = (roomId: string) => {
    setApproxIds((prev) => {
      if (!prev.has(roomId)) return prev;
      const next = new Set(prev);
      next.delete(roomId);
      return next;
    });
  };

  const removeCorner = (room: Room, index: number) => {
    const next = removeVertex(room, index, ar);
    if (!next) { notify('Místnost musí mít aspoň tři rohy.', 'info'); return; }
    onRooms(rooms.map((r) => (r.id === room.id ? next : r)));
    markChecked(room.id);
  };

  const startDrag = (work: DragWork) => {
    dragRef.current = work;
    setDragRoom(work.room);
    setDragging(true);
  };
  /** Kde ve výkresu (0 až 1) ukazatel tažení začal. */
  const pointerAt = (e: PointerEvent<SVGElement>): NormPoint | null => {
    const rect = e.currentTarget.ownerSVGElement?.getBoundingClientRect();
    if (!rect || rect.width === 0 || rect.height === 0) return null;
    return { x: (e.clientX - rect.left) / rect.width, y: (e.clientY - rect.top) / rect.height };
  };
  const startVertexDrag = (e: PointerEvent<SVGElement>, room: Room, index: number, moved = false) => startDrag({
    kind: 'vertex', room, index, list: 'doors', openingId: '', origin: null, start: pointerAt(e), moved,
  });
  const startOpeningDrag = (e: PointerEvent<SVGElement>, room: Room, list: OpeningList, opening: RoomDoor) => startDrag({
    kind: 'opening', room, index: -1, list, openingId: opening.id, origin: openingPoint(room, opening), start: pointerAt(e), moved: false,
  });

  const dragMove = (p: NormPoint) => {
    const work = dragRef.current;
    if (!work) return;
    if (!work.start) work.start = p;
    // Malé cuknutí při klepnutí ještě není tažení.
    if (!work.moved && Math.hypot(p.x - work.start.x, (p.y - work.start.y) / ar) < 0.003) return;
    work.moved = true;
    if (work.kind === 'vertex') {
      work.room = moveVertex(work.room, work.index, p);
    } else if (work.origin) {
      const to = { x: work.origin.x + p.x - work.start.x, y: work.origin.y + p.y - work.start.y };
      const current = work.room;
      work.room = {
        ...current,
        [work.list]: (current[work.list] ?? []).map((o) => (o.id === work.openingId ? moveOpening(current, o, to, ar) : o)),
      };
    }
    setDragRoom(work.room);
  };

  const dragEnd = () => {
    const work = dragRef.current;
    dragRef.current = null;
    setDragging(false);
    setDragRoom(null);
    if (!work) return;
    if (work.kind === 'opening') { setSelectedId(work.room.id); setActiveOpening(work.openingId); }
    if (!work.moved) return;
    if (work.kind === 'vertex') markChecked(work.room.id);
    let next = rooms.map((r) => (r.id === work.room.id ? work.room : r));
    if (work.kind === 'opening' && work.list === 'doors') {
      // Stejné dveře u sousední místnosti se posunou s nimi.
      const original = rooms.find((r) => r.id === work.room.id);
      const before = original?.doors?.find((o) => o.id === work.openingId);
      const after = work.room.doors?.find((o) => o.id === work.openingId);
      const to = after ? openingPoint(work.room, after) : null;
      if (original && before && to) {
        for (const twin of twinDoors(rooms, original, before, ar, pairReach)) {
          next = next.map((r) => (r.id === twin.roomId
            ? { ...r, doors: (r.doors ?? []).map((o) => (o.id === twin.doorId ? moveOpening(r, o, to, ar, 0.03) : o)) }
            : r));
        }
      }
    }
    onRooms(next);
  };

  /** Úsečka otvoru na stěně v jednotkách kresby. */
  const openingLine = (room: Room, opening: RoomDoor, w: number, h: number) => {
    const a = room.points[opening.wallIndex];
    const b = room.points[(opening.wallIndex + 1) % room.points.length];
    if (!a || !b) return null;
    const ax = a.x * w; const ay = a.y * h; const bx = b.x * w; const by = b.y * h;
    const len = Math.hypot(bx - ax, by - ay) || 1;
    const half = Math.min(len / 2, widthM ? (opening.widthM / widthM) * w * 0.5 : 9);
    const cx = ax + (bx - ax) * opening.position;
    const cy = ay + (by - ay) * opening.position;
    const ux = (bx - ax) / len; const uy = (by - ay) / len;
    return { x1: cx - ux * half, y1: cy - uy * half, x2: cx + ux * half, y2: cy + uy * half };
  };

  const modeButton = (id: Mode, label: string, icon: JSX.Element, title: string) => (
    <button
      type="button"
      onClick={() => { setMode(id); setDraft([]); if (id !== mode) { setWallDraft([]); setActiveWallId(null); } }}
      aria-pressed={mode === id}
      title={title}
      className={`${btnSmall} ${mode === id ? '!bg-blue-600 !border-blue-600 !text-white' : ''}`}
    >
      {icon} {label}
    </button>
  );

  const hint: Record<Mode, string> = {
    select: selectedId
      ? 'Tažením rohu upravíte obrys, bod uprostřed stěny přidá roh, dvojklik na roh ho odebere. Dveře a okna jdou posouvat tažením.'
      : 'Klepnutím vyberete místnost. U vybrané pak jde upravit obrys, dveře a okna.',
    fill: 'Klepněte dovnitř místnosti, průvodce najde její obrys.',
    draw: draft.length < 3 ? 'Klepáním zadejte rohy místnosti.' : 'Klepněte na první bod nebo na „Dokončit obrys“.',
    door: 'Klepněte na stěnu v místě dveří; dveře mezi dvěma místnostmi se přidají oběma. Klepnutím na dveře je odeberete. Šířku nastavíte v seznamu u vybrané místnosti.',
    window: 'Klepněte na stěnu v místě okna. Klepnutím na okno ho odeberete. Šířku nastavíte v seznamu u vybrané místnosti.',
    wall: wallDraft.length === 0
      ? 'Klepněte na začátek stěny. V místě dveří nechte mezeru, průvodce ji vezme jako dveře.'
      : 'Klepáním přidávejte lomy stěny. Dvojklik nebo Enter stěnu dokončí, Esc ji zahodí.',
  };

  const wallHover = mode === 'wall' && hover ? snapWallPoint(hover, drawnWalls, wallDraft, ar, snapReach) : null;
  const wallScale = floor.scale ? { ...floor.scale, aspectRatio: ar } : null;

  const missingKind = rooms.filter((r) => !isRoomKind(r.wizardKind)).length;

  /** Dveře nebo okna vybrané místnosti: šířka, smazání a přidání dalšího. */
  const openingRows = (room: Room, list: OpeningList) => {
    const door = list === 'doors';
    const items = room[list] ?? [];
    const word = door ? 'Dveře' : 'Okno';
    return (
      <div>
        <div className="flex items-center justify-between gap-2">
          <span className="text-[11px] font-extrabold uppercase tracking-wide text-slate-400">{door ? 'Dveře' : 'Okna'} ({items.length})</span>
          <button
            type="button" className={btnSmall}
            onClick={(e) => { e.stopPropagation(); setMode(door ? 'door' : 'window'); setDraft([]); }}
            title={door ? 'Klepnutím na stěnu ve výkresu přidáte dveře' : 'Klepnutím na stěnu ve výkresu přidáte okno'}
          >
            <Plus className="w-3.5 h-3.5" /> {door ? 'Přidat dveře' : 'Přidat okno'}
          </button>
        </div>
        {items.length === 0 ? (
          <p className="text-[11px] text-slate-500 mt-1 leading-relaxed">
            {door ? 'Žádné dveře. Vypínače se pak umístí jen odhadem.'
              : room.wizardWindows ? 'Žádná okna.' : 'Okna nejsou zadaná, počet se odhadne podle typu místnosti.'}
          </p>
        ) : (
          <ul className="mt-1.5 space-y-1">
            {items.map((opening, k) => (
              <li
                key={opening.id}
                className={`flex items-center gap-2 rounded-lg border px-2 py-1 ${activeOpening === opening.id ? 'border-blue-400/60 bg-blue-500/10' : 'border-transparent bg-white/[0.03]'}`}
                onMouseEnter={() => setActiveOpening(opening.id)}
              >
                <span className="text-xs text-slate-300 flex-1">{word} {k + 1}</span>
                <input
                  className={`${input} !py-1 !w-20 text-right tabular-nums`}
                  inputMode="numeric"
                  defaultValue={Math.round(opening.widthM * 100)}
                  key={opening.widthM}
                  aria-label={`Šířka: ${word.toLowerCase()} ${k + 1} v centimetrech`}
                  onFocus={() => setActiveOpening(opening.id)}
                  onBlur={(e) => setOpeningWidth(room, list, opening.id, e.target.value)}
                  onKeyDown={(e) => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur(); }}
                />
                <span className="text-xs text-slate-400">cm</span>
                <button
                  type="button"
                  onClick={(e) => { e.stopPropagation(); removeOpening(room, list, opening.id); }}
                  className="p-1 rounded-lg text-slate-400 hover:text-red-300 hover:bg-red-500/10 transition shrink-0"
                  title={door ? 'Smazat dveře' : 'Smazat okno'}
                  aria-label={`Smazat: ${word.toLowerCase()} ${k + 1}`}
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
    );
  };

  return (
    <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_360px]">
      <div>
        <div className="flex flex-wrap items-center gap-2">
          {modeButton('select', 'Vybrat', <MousePointer2 className="w-3.5 h-3.5" />, 'Výběr místnosti')}
          {modeButton('fill', 'Klepnout do místnosti', <PaintBucket className="w-3.5 h-3.5" />, 'Najít obrys místnosti kolem bodu')}
          {modeButton('draw', 'Nakreslit obrys', <PenLine className="w-3.5 h-3.5" />, 'Ruční obrys po rozích')}
          {modeButton('door', 'Dveře', <DoorOpen className="w-3.5 h-3.5" />, 'Přidat dveře na stěnu')}
          {modeButton('window', 'Okno', <AppWindow className="w-3.5 h-3.5" />, 'Přidat okno na stěnu')}
          {modeButton('wall', 'Stěny', <BrickWall className="w-3.5 h-3.5" />, 'Nakreslit stěnu a určit její materiál')}
        </div>
        {/* Řádek s nápovědou má stálou výšku, aby výkres při kreslení neposkočil, když přibude tlačítko. */}
        <div className="flex items-center gap-2 min-h-[2.75rem] py-1">
          {mode === 'wall' && wallDraft.length >= 2 && (
            <button type="button" onClick={() => finishWall()} className={`${btnSmall} shrink-0 !bg-emerald-600 !border-emerald-600 !text-white`}>Dokončit stěnu</button>
          )}
          {mode === 'draw' && draft.length >= 3 && (
            <button type="button" onClick={closeDraft} className={`${btnSmall} shrink-0 !bg-emerald-600 !border-emerald-600 !text-white`}>Dokončit obrys</button>
          )}
          <span className="text-xs text-slate-400 leading-snug" aria-live="polite">
            {busy ? <span className="inline-flex items-center gap-1.5"><Loader2 className="w-3.5 h-3.5 animate-spin" /> {aiStep === 'locate' ? 'AI hledá na listu půdorys…' : aiStep === 'rooms' ? 'AI čte místnosti, dveře a okna…' : aiStep === 'match' ? 'Zpřesňuji obrysy podle čar výkresu…' : 'Hledám…'}</span> : hint[mode]}
          </span>
        </div>

        <WizardCanvas
          floor={floor}
          cursor={mode === 'select' ? 'default' : 'crosshair'}
          onPoint={(p) => void handlePoint(p)}
          onMove={mode === 'draw' || mode === 'wall' ? setHover : undefined}
          onDoubleClick={mode === 'draw' && draft.length >= 3 ? closeDraft : undefined}
          drag={dragging ? { onMove: dragMove, onEnd: dragEnd } : null}
        >
          {({ w, h, zoom }) => (
            <>
              {rooms.map((saved, i) => {
                const room = dragRoom?.id === saved.id ? dragRoom : saved;
                const selected = room.id === selectedId;
                const hue = (i * 47 + 210) % 360;
                const center = polygonCentroid(room.points);
                const area = roomAreaM2(room, floor);
                const openingMark = (list: OpeningList, opening: RoomDoor) => {
                  const line = openingLine(room, opening, w, h);
                  if (!line) return null;
                  const door = list === 'doors';
                  const tool = door ? 'door' : 'window';
                  const active = activeOpening === opening.id;
                  return (
                    <g key={opening.id}>
                      {active && <line {...line} stroke="#ffffff" strokeWidth={13} strokeLinecap="round" vectorEffect="non-scaling-stroke" style={{ pointerEvents: 'none' }} />}
                      <line
                        {...line}
                        stroke={door ? '#f59e0b' : '#06b6d4'} strokeWidth={active ? 9 : 7} strokeLinecap={door ? 'round' : 'butt'} vectorEffect="non-scaling-stroke"
                        style={{ cursor: mode === 'select' ? 'grab' : mode === tool ? 'pointer' : undefined, touchAction: mode === 'select' ? 'none' : undefined }}
                        onPointerDown={(e) => {
                          if (mode !== 'select' || e.button !== 0) return;
                          e.preventDefault();
                          e.stopPropagation();
                          startOpeningDrag(e, saved, list, opening);
                        }}
                        onClick={(e) => { if (mode === tool) { e.stopPropagation(); removeOpening(saved, list, opening.id); } }}
                      >
                        <title>
                          {door ? 'Dveře' : 'Okno'} {Math.round(opening.widthM * 100)} cm. {mode === tool ? 'Klepnutím odeberete.' : 'Tažením posunete, šířku nastavíte v seznamu.'}
                        </title>
                      </line>
                    </g>
                  );
                };
                return (
                  <g key={room.id}>
                    <polygon
                      points={room.points.map((p) => `${p.x * w},${p.y * h}`).join(' ')}
                      fill={`hsl(${hue} 80% 50% / ${selected ? 0.38 : 0.2})`}
                      stroke={`hsl(${hue} 80% 38%)`}
                      strokeWidth={selected ? 3.5 : 2}
                      vectorEffect="non-scaling-stroke"
                    />
                    {(room.wizardWindows ?? []).map((win) => openingMark('wizardWindows', win))}
                    {(room.doors ?? []).map((door) => openingMark('doors', door))}
                    <text
                      x={center.x * w} y={center.y * h} textAnchor="middle" fontSize={15} fontWeight={800}
                      fill="#0f172a" stroke="#ffffff" strokeWidth={4} paintOrder="stroke" style={{ pointerEvents: 'none' }}
                    >
                      <tspan x={center.x * w}>{room.name}</tspan>
                      {area !== null && <tspan x={center.x * w} dy={17} fontSize={12} fontWeight={700}>{num(area)} m²</tspan>}
                    </text>
                  </g>
                );
              })}
              {drawnWalls.map((wall, i) => {
                // Nakreslené stěny: barva podle materiálu. Číslo je vidět jen při kreslení stěn a označí stěnu v seznamu.
                const active = wall.id === activeWallId;
                const line = wall.points.map((p) => `${p.x * w},${p.y * h}`).join(' ');
                const mid = wallMidpoint(wall.points, ar);
                const color = wallKindColor(wall.kind);
                return (
                  <g key={wall.id} data-wall-id={wall.id}>
                    {active && <polyline points={line} fill="none" stroke="#ffffff" strokeWidth={11} strokeLinejoin="round" vectorEffect="non-scaling-stroke" style={{ pointerEvents: 'none' }} />}
                    <polyline
                      points={line} fill="none" stroke={color} strokeWidth={active ? 6.5 : 4.5} strokeLinejoin="round"
                      vectorEffect="non-scaling-stroke" style={{ pointerEvents: 'none' }}
                    />
                    {mode === 'wall' && (
                      <g
                        style={{ cursor: 'pointer' }}
                        onClick={(e) => { e.stopPropagation(); setActiveWallId(active ? null : wall.id); }}
                      >
                        <circle cx={mid.x * w} cy={mid.y * h} r={10 / zoom} fill={color} stroke="#ffffff" strokeWidth={2} vectorEffect="non-scaling-stroke" />
                        <text
                          x={mid.x * w} y={mid.y * h} dy={4 / zoom} textAnchor="middle" fontSize={11 / zoom} fontWeight={800}
                          fill="#0f172a" style={{ pointerEvents: 'none' }}
                        >
                          {i + 1}
                        </text>
                        <title>Stěna {i + 1}: klepnutím ji označíte v seznamu, klávesa Delete ji smaže</title>
                      </g>
                    )}
                  </g>
                );
              })}
              {mode === 'wall' && (wallDraft.length > 0 || wallHover) && (
                <g style={{ pointerEvents: 'none' }}>
                  {wallDraft.length > 0 && (
                    <polyline
                      points={[...wallDraft, ...(wallHover ? [wallHover] : [])].map((p) => `${p.x * w},${p.y * h}`).join(' ')}
                      fill="none" stroke={wallKindColor(drawKind)} strokeWidth={4.5} strokeDasharray="9 5" strokeLinejoin="round" vectorEffect="non-scaling-stroke"
                    />
                  )}
                  {wallDraft.map((p, i) => (
                    <circle key={i} cx={p.x * w} cy={p.y * h} r={4 / zoom} fill="#ffffff" stroke={wallKindColor(drawKind)} strokeWidth={2} vectorEffect="non-scaling-stroke" />
                  ))}
                  {wallHover && (
                    <circle cx={wallHover.x * w} cy={wallHover.y * h} r={5 / zoom} fill={wallKindColor(drawKind)} stroke="#ffffff" strokeWidth={2} vectorEffect="non-scaling-stroke" />
                  )}
                </g>
              )}
              {mode === 'select' && rooms.filter((r) => r.id === selectedId).map((saved) => {
                // Úchyty obrysu vybrané místnosti: rohy a body pro přidání rohu.
                const room = dragRoom?.id === saved.id ? dragRoom : saved;
                const pts = room.points;
                return (
                  <g key={`handles-${saved.id}`}>
                    {!dragging && pts.map((p, k) => {
                      const q = pts[(k + 1) % pts.length];
                      if (Math.hypot(q.x - p.x, (q.y - p.y) / ar) * zoom < MIN_WALL_FOR_HANDLE) return null;
                      return (
                        <circle
                          key={`mid-${k}`} cx={((p.x + q.x) / 2) * w} cy={((p.y + q.y) / 2) * h} r={7 / zoom}
                          fill="#ffffff" stroke="#2563eb" strokeWidth={2} vectorEffect="non-scaling-stroke"
                          style={{ cursor: 'copy', touchAction: 'none' }}
                          onPointerDown={(e) => {
                            if (e.button !== 0) return;
                            e.preventDefault();
                            e.stopPropagation();
                            const made = insertVertex(saved, k, 0.5);
                            if (made) startVertexDrag(e, made.room, made.index, true);
                          }}
                        >
                          <title>Přidat roh: táhněte na místo</title>
                        </circle>
                      );
                    })}
                    {pts.map((p, k) => (
                      <g
                        key={`corner-${k}`}
                        style={{ cursor: 'move', touchAction: 'none' }}
                        onPointerDown={(e) => {
                          if (e.button !== 0) return;
                          e.preventDefault();
                          e.stopPropagation();
                          startVertexDrag(e, saved, k);
                        }}
                        onDoubleClick={(e) => { e.stopPropagation(); removeCorner(saved, k); }}
                        onContextMenu={(e) => { e.preventDefault(); e.stopPropagation(); removeCorner(saved, k); }}
                      >
                        {/* Větší neviditelná plocha, ať se roh dá chytit i prstem. */}
                        <circle cx={p.x * w} cy={p.y * h} r={15 / zoom} fill="transparent" />
                        <circle cx={p.x * w} cy={p.y * h} r={9 / zoom} fill="#2563eb" stroke="#ffffff" strokeWidth={2.5} vectorEffect="non-scaling-stroke" />
                        <title>Roh: tažením posunete, dvojklikem odeberete</title>
                      </g>
                    ))}
                  </g>
                );
              })}
              {draft.length > 0 && (
                <g style={{ pointerEvents: 'none' }}>
                  <polyline
                    points={[...draft, ...(hover ? [hover] : [])].map((p) => `${p.x * w},${p.y * h}`).join(' ')}
                    fill="none" stroke="#dc2626" strokeWidth={2.5} vectorEffect="non-scaling-stroke"
                  />
                  {draft.map((p, i) => (
                    <circle key={i} cx={p.x * w} cy={p.y * h} r={i === 0 ? 7 : 4} fill={i === 0 ? '#16a34a' : '#dc2626'} stroke="#fff" strokeWidth={2} vectorEffect="non-scaling-stroke" />
                  ))}
                </g>
              )}
            </>
          )}
        </WizardCanvas>
      </div>

      <div className="space-y-4">
        <div className={card}>
          <p className="text-sm font-extrabold text-white">Najít místnosti automaticky</p>
          <p className="text-xs text-slate-400 mt-1 leading-relaxed">
Průvodce najde stěny, mezery v nich vezme jako dveře a okna a uzavřené plochy označí jako místnosti. {labels.length > 0 ? `Výkres obsahuje popisky místností (${labels.length}); podle nich místnosti rovnou pojmenuje a určí jejich typ. ` : ''}U čistého výkresu to vyjde hned, u hustého stavebního výkresu nebo skenu bude potřeba pár oprav.{drawnWalls.length > 0 ? ` Počítá i s nakreslenými stěnami (${drawnWalls.length}).` : ''}
          </p>
          <label className="block mt-3">
            <span className={fieldLabel}>Nejširší dveře ve výkresu</span>
            <select className={input} value={gapId} onChange={(e) => setGapId(e.target.value)}>
              {GAPS.map((g) => <option key={g.id} value={g.id}>{g.name}</option>)}
            </select>
          </label>
          <p className="text-[11px] text-slate-500 mt-1.5 leading-relaxed">
            Když se dvě místnosti slijí do jedné, zvolte širší dveře. Průchod bez dveří širší než tato mez nechá místnosti spojené.
            {!widthM && ' Bez měřítka se šířky jen odhadují; nastavte ho v kroku 2.'}
          </p>
          <button type="button" onClick={() => void handleDetect()} disabled={busy} className={`${btnPrimary} mt-3 w-full`}>
            {busy && !aiStep ? <Loader2 className="w-4 h-4 animate-spin" /> : <ScanSearch className="w-4 h-4" />} Najít místnosti
          </button>
          <div className="mt-3 pt-3 border-t border-white/[0.08]">
            <button type="button" onClick={() => void handleAi()} disabled={busy} className={`${btnSmall} w-full justify-center`}>
              {aiStep ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Sparkles className="w-3.5 h-3.5" />} Zkusit s AI
            </button>
            <p className="text-[11px] text-slate-500 mt-1.5 leading-relaxed">
              Pro skeny a husté výkresy, kde automatické hledání nestačí. Výkres se odešle AI, která místnosti pojmenuje a vyčte i dveře a okna. Trvá zhruba minutu.
            </p>
            {aiSummary && (
              <ul className="mt-2 rounded-lg border border-white/[0.08] bg-white/[0.03] px-2.5 py-2 space-y-1 text-[11px] text-slate-300 leading-relaxed" aria-label="Výsledek čtení pomocí AI">
                {aiSummary.map((line, i) => <li key={i} className={i === 0 ? 'font-bold text-white' : ''}>{line}</li>)}
              </ul>
            )}
          </div>
        </div>

        <div className={card}>
          <div className="flex items-center justify-between gap-2">
            <p className="text-sm font-extrabold text-white">Stěny ({drawnWalls.length})</p>
            {drawnWalls.length > 0 && (
              <button
                type="button"
                className="text-xs font-bold text-slate-400 hover:text-red-300"
                onClick={async () => {
                  if (await confirmDialog(`Smazat všechny nakreslené stěny patra „${floor.name}“? Místnosti zůstanou.`)) {
                    onWalls([]); setWallDraft([]); setActiveWallId(null);
                  }
                }}
              >
                Smazat stěny
              </button>
            )}
          </div>
          <p className="text-xs text-slate-400 mt-1 leading-relaxed">
            Kde výkres stěny nemá čitelné, nakreslete je. Hledání místností je bere jako stěny výkresu a mezeru v nich do šířky dveří jako dveře.
            Materiál stěny pak ve výkazu určí druh krabice.
          </p>
          <label className="block mt-3">
            <span className={fieldLabel}>Materiál kreslené stěny</span>
            <select
              className={input} value={drawKind} aria-label="Materiál kreslené stěny"
              onChange={(e) => { if (isWallKind(e.target.value)) setWallKind(e.target.value); }}
            >
              {WALL_KINDS.map((kind) => <option key={kind.id} value={kind.id}>{kind.name} (krabice {kind.box})</option>)}
            </select>
          </label>
          {mode === 'wall' ? (
            <button
              type="button" className={`${btnSmall} mt-2 w-full`}
              onClick={() => { finishWall(); setMode('select'); setActiveWallId(null); }}
            >
              Konec kreslení stěn
            </button>
          ) : (
            <button type="button" className={`${btnSmall} mt-2 w-full`} onClick={() => { setMode('wall'); setDraft([]); }}>
              <BrickWall className="w-3.5 h-3.5" /> Kreslit stěny
            </button>
          )}
          {drawnWalls.length > 0 && (
            <ul className="mt-3 space-y-1 max-h-44 overflow-y-auto pr-1" aria-label="Nakreslené stěny">
              {drawnWalls.map((wall, i) => {
                const active = wall.id === activeWallId;
                const meters = wallScale ? polylineLengthM(wall.points, wallScale) : 0;
                return (
                  <li
                    key={wall.id}
                    className={`flex items-center gap-2 rounded-lg border px-2 py-1 ${active ? 'border-blue-400/60 bg-blue-500/10' : 'border-transparent bg-white/[0.03]'}`}
                    onMouseEnter={() => setActiveWallId(wall.id)}
                    onMouseLeave={() => { if (mode !== 'wall') setActiveWallId(null); }}
                  >
                    <span className="flex items-center gap-1.5 shrink-0 text-xs font-extrabold text-slate-200 tabular-nums w-9">
                      <span className="w-3 h-3 rounded-full border border-white/40" style={{ backgroundColor: wallKindColor(wall.kind) }} />
                      {i + 1}
                    </span>
                    <select
                      className={`${input} !py-1 !px-2 !text-xs flex-1 min-w-0`}
                      value={wall.kind}
                      aria-label={`Materiál stěny ${i + 1}`}
                      onChange={(e) => { if (isWallKind(e.target.value)) patchWall(wall.id, e.target.value); }}
                    >
                      {WALL_KINDS.map((kind) => <option key={kind.id} value={kind.id}>{kind.name}</option>)}
                    </select>
                    {meters > 0 && <span className="text-xs text-slate-400 tabular-nums shrink-0">{num(meters)} m</span>}
                    <button
                      type="button"
                      onClick={() => removeWall(wall.id)}
                      className="p-1 rounded-lg text-slate-400 hover:text-red-300 hover:bg-red-500/10 transition shrink-0"
                      title="Smazat stěnu"
                      aria-label={`Smazat stěnu ${i + 1}`}
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
          <div className="mt-3 pt-3 border-t border-white/[0.08]">
            <button
              type="button" className={`${btnSmall} w-full`} disabled={busy || drawnWalls.length === 0}
              onClick={() => void handleDetect('walls')}
            >
              <ScanSearch className="w-3.5 h-3.5" /> Najít místnosti jen podle nakreslených stěn
            </button>
            <p className="text-[11px] text-slate-500 mt-1.5 leading-relaxed">
              Výkres se při tom nečte. Hodí se pro sken nebo hustý výkres: obtáhněte stěny a v místě dveří nechte mezeru.
              Širší mezera v obvodové stěně se vezme jako okno.
            </p>
          </div>
        </div>

        <div className={card}>
          <div className="flex items-center justify-between gap-2">
            <p className="text-sm font-extrabold text-white">Místnosti patra ({rooms.length})</p>
            {rooms.length > 0 && (
              <button
                type="button"
                className="text-xs font-bold text-slate-400 hover:text-red-300"
                onClick={async () => {
                  if (await confirmDialog(`Smazat všechny místnosti patra „${floor.name}“?`)) { onRooms([]); setSelectedId(null); }
                }}
              >
                Smazat vše
              </button>
            )}
          </div>
          {rooms.length === 0 ? (
            <p className="text-xs text-slate-400 mt-2">Zatím žádné. Spusťte automatické hledání, nebo místnost přidejte klepnutím či obrysem.</p>
          ) : (
            <>
              {missingKind > 0 && (
                <p className="text-xs text-amber-300 mt-2">U {plural(missingKind, 'místnosti', 'místností', 'místností')} chybí typ. Bez něj dostane jen obecné vybavení.</p>
              )}
              <ul className="mt-3 space-y-2 max-h-[46vh] overflow-y-auto pr-1">
                {rooms.map((room) => {
                  const area = roomAreaM2(room, floor);
                  const selected = room.id === selectedId;
                  return (
                    <li
                      key={room.id}
                      className={`rounded-xl border p-2.5 ${selected ? 'border-blue-400/60 bg-blue-500/10' : 'border-white/[0.08] bg-white/[0.02]'}`}
                      onClick={() => setSelectedId(room.id)}
                    >
                      <div className="flex items-center gap-2">
                        <input
                          className={`${input} !py-1.5`}
                          defaultValue={room.name}
                          key={room.name}
                          aria-label="Název místnosti"
                          onBlur={(e) => rename(room, e.target.value)}
                          onKeyDown={(e) => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur(); }}
                        />
                        <button
                          type="button"
                          onClick={(e) => { e.stopPropagation(); onRooms(rooms.filter((r) => r.id !== room.id)); if (selected) setSelectedId(null); }}
                          className="p-1.5 rounded-lg text-slate-400 hover:text-red-300 hover:bg-red-500/10 transition shrink-0"
                          title="Smazat místnost"
                          aria-label={`Smazat místnost ${room.name}`}
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </div>
                      <div className="mt-2 flex items-center gap-2">
                        <select
                          className={`${input} !py-1.5 ${isRoomKind(room.wizardKind) ? '' : '!border-amber-400/50'}`}
                          value={isRoomKind(room.wizardKind) ? room.wizardKind : ''}
                          aria-label="Typ místnosti"
                          onChange={(e) => setKind(room, e.target.value as RoomKind | '')}
                        >
                          <option value="">Vyberte typ…</option>
                          {ROOM_KINDS.map((k) => <option key={k.id} value={k.id}>{k.name}</option>)}
                        </select>
                        <span className="text-xs text-slate-400 whitespace-nowrap tabular-nums w-24 text-right">
                          {area !== null ? `${num(area)} m²` : 'bez měřítka'}
                          <span className="block text-[10px] text-slate-500">
                            {plural((room.doors ?? []).length, 'dveře', 'dveře', 'dveří')}
                            {room.wizardWindows ? `, ${plural(room.wizardWindows.length, 'okno', 'okna', 'oken')}` : ''}
                          </span>
                        </span>
                      </div>
                      {approxIds.has(room.id) && (
                        <p className="mt-1.5 text-[11px] text-amber-300">Obrys je jen přibližný podle AI. Dolaďte ho tažením rohů.</p>
                      )}
                      {selected && (
                        <div className="mt-2.5 pt-2.5 border-t border-white/[0.08] space-y-3">
                          {openingRows(room, 'doors')}
                          {openingRows(room, 'wizardWindows')}
                        </div>
                      )}
                    </li>
                  );
                })}
              </ul>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
