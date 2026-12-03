import { useEffect, useMemo, useRef, useState } from 'react';
import { AppWindow, DoorOpen, Loader2, MousePointer2, PaintBucket, PenLine, ScanSearch, Trash2 } from 'lucide-react';
import type { Floor, Room, RoomDoor } from '../../hooks/useProjectState';
import { findClosestWall, pointInPolygon, polygonCentroid } from '../../components/catalog/floorplan/geometry';
import { confirmDialog } from '../../lib/dialogs';
import { plural } from '../../lib/money';
import { drawingWidthM } from '../../lib/designWizard/drawingScale';
import { detectRoomAt, toGray, type GrayImage } from '../../lib/designWizard/roomDetect';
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
  notify: (message: string, type?: 'success' | 'error' | 'info') => void;
}

type Mode = 'select' | 'fill' | 'draw' | 'door' | 'window';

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
export default function StepRooms({ floor, onRooms, notify }: Props) {
  const rooms = useMemo(() => floor.rooms ?? [], [floor.rooms]);
  const ar = floorAspectRatio(floor);
  const widthM = drawingWidthM(floor.scale ? { ...floor.scale, aspectRatio: ar } : null);

  const [mode, setMode] = useState<Mode>('select');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [draft, setDraft] = useState<NormPoint[]>([]);
  const [hover, setHover] = useState<NormPoint | null>(null);
  const [gapId, setGapId] = useState('m');
  const [busy, setBusy] = useState(false);
  const imagesRef = useRef<{ key: string; images: Promise<DetectImages> } | null>(null);
  // Jak se výkres osvědčilo číst při posledním automatickém hledání (pro klepnutí do místnosti).
  const linesRef = useRef<{ floorId: string; forceLines: boolean; walls: GrayImage | null } | null>(null);
  const labels = useMemo(() => (floor.roomLabels ?? []) as RoomLabel[], [floor.roomLabels]);

  useEffect(() => { setMode('select'); setSelectedId(null); setDraft([]); }, [floor.id]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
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

  const detectOptions = (images: DetectImages) => {
    const gap = GAPS.find((g) => g.id === gapId) ?? GAPS[1];
    return { pxPerM: images.gray.width / (widthM ?? FALLBACK_WIDTH_M), maxDoorM: gap.meters };
  };

  /** Otvor nalezený ve výkresu převede na dveře nebo okno na nejbližší stěně místnosti. */
  const openingFor = (room: Room, at: { x: number; y: number; widthPx: number }, pxPerM: number): RoomDoor | null => {
    const hit = findClosestWall({ x: at.x, y: at.y }, [room], 0.05);
    if (!hit) return null;
    const widthMeters = Math.max(0.5, Math.round((at.widthPx / pxPerM) * 20) / 20);
    return { id: crypto.randomUUID(), wallIndex: hit.wallIndex, position: hit.position, widthM: widthMeters };
  };

  const handleDetect = async () => {
    if (busy) return;
    if (rooms.length > 0 && !(await confirmDialog({
      title: 'Najít místnosti znovu?',
      message: `Patro už má ${plural(rooms.length, 'místnost', 'místnosti', 'místností')}. Nově nalezené je nahradí, včetně jejich názvů a typů.`,
      confirmLabel: 'Nahradit',
    }))) return;
    setBusy(true);
    try {
      const images = await getImages();
      // Výpočet chvíli trvá; nejdřív se musí stihnout vykreslit "Hledám…".
      await new Promise((resolve) => setTimeout(resolve, 30));
      const opts = detectOptions(images);
      const result = readRooms(images, { ...opts, labels });
      linesRef.current = { floorId: floor.id, forceLines: result.forceLines, walls: result.walls };
      const order = result.rooms
        .map((room, index) => ({ room, index }))
        .sort((p, q) => Math.round(p.room.center.y * 8) - Math.round(q.room.center.y * 8) || p.room.center.x - q.room.center.x);
      const names = uniqueRoomNames(order.map(({ room }) => room.name));
      const byIndex = new Map<number, Room>();
      order.forEach(({ room, index }, i) => {
        byIndex.set(index, {
          id: crypto.randomUUID(), name: names[i], points: room.points, doors: [],
          ...(room.kind ? { wizardKind: room.kind } : {}),
          // Okna jdou poznat jen u výkresu se silnými stěnami a u místnosti nalezené
          // v prvním průchodu; jinak se počet odhadne podle typu.
          ...(result.wallStyle === 'solid' && !room.seeded ? { wizardWindows: [] } : {}),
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
      setSelectedId(null);
      setMode('select');
      if (found.length === 0) {
        notify('Žádnou uzavřenou místnost se najít nepodařilo. Zkuste jinou šířku otvorů, klepnutí do místnosti nebo ruční obrys.', 'info');
      } else {
        const doorCount = result.doors.length;
        const windowNote = result.wallStyle === 'solid'
          ? `, ${plural(result.windows.length, 'okno', 'okna', 'oken')}`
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

  const handlePoint = async (p: NormPoint) => {
    const inside = rooms.find((room) => pointInPolygon(p, room.points));
    if (mode === 'select') { setSelectedId(inside?.id ?? null); return; }
    if (mode === 'draw') {
      if (draft.length >= 3 && Math.hypot(p.x - draft[0].x, (p.y - draft[0].y) / ar) < 0.012) { closeDraft(); return; }
      setDraft((prev) => [...prev, p]);
      return;
    }
    if (mode === 'door') {
      let added = 0;
      const next = rooms.map((room) => {
        const hit = findClosestWall(p, [room], 0.025);
        if (!hit) return room;
        added += 1;
        const door: RoomDoor = { id: crypto.randomUUID(), wallIndex: hit.wallIndex, position: hit.position, widthM: 0.8 };
        return { ...room, doors: [...(room.doors ?? []), door] };
      });
      if (added === 0) notify('Klepněte blíž ke stěně některé místnosti.', 'info');
      else onRooms(next);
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

  const removeDoor = (room: Room, doorId: string) => {
    patchRoom(room.id, { doors: (room.doors ?? []).filter((d) => d.id !== doorId) });
  };
  const removeWindow = (room: Room, windowId: string) => {
    patchRoom(room.id, { wizardWindows: (room.wizardWindows ?? []).filter((d) => d.id !== windowId), windowCount: undefined });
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
      onClick={() => { setMode(id); setDraft([]); }}
      aria-pressed={mode === id}
      title={title}
      className={`${btnSmall} ${mode === id ? '!bg-blue-600 !border-blue-600 !text-white' : ''}`}
    >
      {icon} {label}
    </button>
  );

  const hint: Record<Mode, string> = {
    select: 'Klepnutím vyberete místnost.',
    fill: 'Klepněte dovnitř místnosti, průvodce najde její obrys.',
    draw: draft.length < 3 ? 'Klepáním zadejte rohy místnosti.' : 'Klepněte na první bod nebo na „Dokončit obrys“.',
    door: 'Klepněte na stěnu v místě dveří. Dveře mezi dvěma místnostmi se přidají oběma.',
    window: 'Klepněte na stěnu v místě okna. Klepnutím na okno ho odeberete.',
  };

  const missingKind = rooms.filter((r) => !isRoomKind(r.wizardKind)).length;

  return (
    <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_360px]">
      <div>
        <div className="flex flex-wrap items-center gap-2 mb-2">
          {modeButton('select', 'Vybrat', <MousePointer2 className="w-3.5 h-3.5" />, 'Výběr místnosti')}
          {modeButton('fill', 'Klepnout do místnosti', <PaintBucket className="w-3.5 h-3.5" />, 'Najít obrys místnosti kolem bodu')}
          {modeButton('draw', 'Nakreslit obrys', <PenLine className="w-3.5 h-3.5" />, 'Ruční obrys po rozích')}
          {modeButton('door', 'Dveře', <DoorOpen className="w-3.5 h-3.5" />, 'Přidat dveře na stěnu')}
          {modeButton('window', 'Okno', <AppWindow className="w-3.5 h-3.5" />, 'Přidat okno na stěnu')}
          {mode === 'draw' && draft.length >= 3 && (
            <button type="button" onClick={closeDraft} className={`${btnSmall} !bg-emerald-600 !border-emerald-600 !text-white`}>Dokončit obrys</button>
          )}
          <span className="text-xs text-slate-400 ml-1" aria-live="polite">
            {busy ? <span className="inline-flex items-center gap-1.5"><Loader2 className="w-3.5 h-3.5 animate-spin" /> Hledám…</span> : hint[mode]}
          </span>
        </div>

        <WizardCanvas
          floor={floor}
          cursor={mode === 'select' ? 'default' : 'crosshair'}
          onPoint={(p) => void handlePoint(p)}
          onMove={mode === 'draw' ? setHover : undefined}
          onDoubleClick={mode === 'draw' && draft.length >= 3 ? closeDraft : undefined}
        >
          {({ w, h }) => (
            <>
              {rooms.map((room, i) => {
                const selected = room.id === selectedId;
                const hue = (i * 47 + 210) % 360;
                const center = polygonCentroid(room.points);
                const area = roomAreaM2(room, floor);
                return (
                  <g key={room.id}>
                    <polygon
                      points={room.points.map((p) => `${p.x * w},${p.y * h}`).join(' ')}
                      fill={`hsl(${hue} 80% 50% / ${selected ? 0.38 : 0.2})`}
                      stroke={`hsl(${hue} 80% 38%)`}
                      strokeWidth={selected ? 3.5 : 2}
                      vectorEffect="non-scaling-stroke"
                    />
                    {(room.wizardWindows ?? []).map((win) => {
                      const line = openingLine(room, win, w, h);
                      if (!line) return null;
                      return (
                        <line
                          key={win.id} {...line}
                          stroke="#06b6d4" strokeWidth={7} strokeLinecap="butt" vectorEffect="non-scaling-stroke"
                          style={{ cursor: mode === 'window' || mode === 'select' ? 'pointer' : undefined }}
                          onClick={(e) => { if (mode === 'window' || mode === 'select') { e.stopPropagation(); removeWindow(room, win.id); } }}
                        >
                          <title>Okno {Math.round(win.widthM * 100)} cm. Klepnutím ho odeberete.</title>
                        </line>
                      );
                    })}
                    {(room.doors ?? []).map((door) => {
                      const line = openingLine(room, door, w, h);
                      if (!line) return null;
                      return (
                        <line
                          key={door.id} {...line}
                          stroke="#f59e0b" strokeWidth={7} strokeLinecap="round" vectorEffect="non-scaling-stroke"
                          style={{ cursor: mode === 'door' || mode === 'select' ? 'pointer' : undefined }}
                          onClick={(e) => { if (mode === 'door' || mode === 'select') { e.stopPropagation(); removeDoor(room, door.id); } }}
                        >
                          <title>Dveře {Math.round(door.widthM * 100)} cm. Klepnutím je odeberete.</title>
                        </line>
                      );
                    })}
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
Průvodce najde stěny, mezery v nich vezme jako dveře a okna a uzavřené plochy označí jako místnosti. {labels.length > 0 ? `Výkres obsahuje popisky místností (${labels.length}); podle nich místnosti rovnou pojmenuje a určí jejich typ. ` : ''}U čistého výkresu to vyjde hned, u hustého stavebního výkresu nebo skenu bude potřeba pár oprav.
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
            {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <ScanSearch className="w-4 h-4" />} Najít místnosti
          </button>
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
