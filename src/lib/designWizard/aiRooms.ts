/**
 * Čtení půdorysu pomocí AI: převod odpovědi na místnosti průvodce.
 *
 * AI pozná, které místnosti na výkresu jsou, jak se jmenují a kde zhruba leží,
 * ale souřadnice má jen přibližné. Proto se její místnosti použijí jako
 * popisky pro běžné čtení čar (`readRooms`) a obrys od AI zůstane jen tam, kde
 * čtení čar odpovídající místnost nenašlo.
 *
 * Čisté funkce bez prohlížeče a bez sítě. Souřadnice jsou v poměru k listu
 * (0 až 1); `ar` je poměr stran listu (šířka / výška).
 */
import type { Room, RoomDoor } from '../../hooks/useProjectState';
import { doorPlaces, openingPoint, OPENING_MAX_M, OPENING_MIN_M, type Pt } from './roomEdit';
import { pointInOutline, type RoomLabel } from './roomLabels';
import { isRoomKind, type RoomKind } from './roomStandards';

/** Obdélník na listu v poměru k jeho stranám. */
export interface SheetBox { x0: number; y0: number; x1: number; y1: number }

export const WHOLE_SHEET: SheetBox = { x0: 0, y0: 0, x1: 1, y1: 1 };

export interface AiRoom {
  name: string;
  kind: RoomKind | null;
  /** Bod uvnitř místnosti. */
  label: Pt;
  /** Plocha napsaná ve výkresu. */
  areaM2: number | null;
  /** Obrys podle AI; prázdný, když ho nedodala použitelný. */
  outline: Pt[];
}

export interface AiOpening { x: number; y: number; widthM: number | null }

export interface AiReading {
  rooms: AiRoom[];
  /** Stěny jako lomené čáry v ose stěny; v místě dveří přerušené. */
  walls: Pt[][];
  doors: AiOpening[];
  windows: AiOpening[];
  /** Co AI podle svých slov vyčíst nedokázala. */
  note: string;
}

const clamp01 = (v: number) => Math.max(0, Math.min(1, v));
const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);

/**
 * Výřez listu, který se pošle ke čtení místností: půdorys nalezený v prvním
 * kroku (v bodech obrázku `size`) s okrajem. Nesmyslná odpověď dá celý list.
 */
export function cropAround(
  box: unknown, size: { width: number; height: number }, pad = 0.04,
): SheetBox {
  const b = (box ?? {}) as Record<string, unknown>;
  const x0 = num(b.x0); const y0 = num(b.y0); const x1 = num(b.x1); const y1 = num(b.y1);
  if (b.found === false || x0 === null || y0 === null || x1 === null || y1 === null) return WHOLE_SHEET;
  const left = clamp01(Math.min(x0, x1) / size.width);
  const right = clamp01(Math.max(x0, x1) / size.width);
  const top = clamp01(Math.min(y0, y1) / size.height);
  const bottom = clamp01(Math.max(y0, y1) / size.height);
  // Příliš malý obdélník je spíš omyl než půdorys.
  if (right - left < 0.08 || bottom - top < 0.08) return WHOLE_SHEET;
  return {
    x0: clamp01(left - pad), y0: clamp01(top - pad),
    x1: clamp01(right + pad), y1: clamp01(bottom + pad),
  };
}

/** Plocha mnohoúhelníku v jednotkách listu (šířka × výška = 1). */
function outlineArea(points: Pt[]): number {
  let sum = 0;
  for (let i = 0; i < points.length; i++) {
    const a = points[i];
    const b = points[(i + 1) % points.length];
    sum += a.x * b.y - b.x * a.y;
  }
  return Math.abs(sum) / 2;
}

/**
 * Srovná skoro vodorovné a skoro svislé stěny obrysu do pravého úhlu a vyhodí
 * rohy, které leží na sobě. Šikmé stěny nechá být.
 */
export function squareUp(points: Pt[], ar = 1): Pt[] {
  const out = points.map((p) => ({ x: clamp01(p.x), y: clamp01(p.y) }));
  const n = out.length;
  if (n < 3) return [];
  for (let i = 0; i < n; i++) {
    const a = out[i];
    const b = out[(i + 1) % n];
    const dx = Math.abs(b.x - a.x);
    const dy = Math.abs(b.y - a.y) / ar;
    const len = Math.hypot(dx, dy);
    if (len === 0) continue;
    // Odchylka do zhruba 7 stupňů.
    if (dx / len < 0.12) { const x = (a.x + b.x) / 2; a.x = x; b.x = x; }
    else if (dy / len < 0.12) { const y = (a.y + b.y) / 2; a.y = y; b.y = y; }
  }
  const clean = out.filter((p, i) => {
    const prev = out[(i - 1 + n) % n];
    return Math.hypot(p.x - prev.x, (p.y - prev.y) / ar) > 0.002;
  });
  return clean.length >= 3 && outlineArea(clean) > 1e-5 ? clean : [];
}

/**
 * Lomená čára stěny od AI: skoro vodorovné a skoro svislé úseky srovná,
 * body na sobě sloučí. Uzavřená čára (konec v prvním bodě) zůstane uzavřená.
 * Méně než dva body, nebo čára kratší než `minLength` (v šířkách listu), dá prázdné pole.
 */
export function straightenLine(points: Pt[], ar = 1, minLength = 0.004): Pt[] {
  const out = points.map((p) => ({ x: clamp01(p.x), y: clamp01(p.y) }));
  if (out.length < 2) return [];
  const closed = out.length >= 4 && Math.hypot(out[0].x - out[out.length - 1].x, (out[0].y - out[out.length - 1].y) / ar) < 0.003;
  if (closed) out.pop();
  const n = out.length;
  const segments = closed ? n : n - 1;
  for (let i = 0; i < segments; i++) {
    const a = out[i];
    const b = out[(i + 1) % n];
    const dx = Math.abs(b.x - a.x);
    const dy = Math.abs(b.y - a.y) / ar;
    const len = Math.hypot(dx, dy);
    if (len === 0) continue;
    if (dx / len < 0.12) { const x = (a.x + b.x) / 2; a.x = x; b.x = x; }
    else if (dy / len < 0.12) { const y = (a.y + b.y) / 2; a.y = y; b.y = y; }
  }
  const clean = out.filter((p, i) => i === 0 || Math.hypot(p.x - out[i - 1].x, (p.y - out[i - 1].y) / ar) > 0.002);
  if (closed && clean.length >= 3) clean.push({ ...clean[0] });
  let length = 0;
  for (let i = 1; i < clean.length; i++) length += Math.hypot(clean[i].x - clean[i - 1].x, (clean[i].y - clean[i - 1].y) / ar);
  return clean.length >= 2 && length >= minLength ? clean : [];
}

/**
 * Odpověď AI (souřadnice v bodech výřezu `size`) převedená na souřadnice
 * listu. Co nemá smysl (chybějící čísla, místnost bez názvu i obrysu), vypadne.
 */
export function parseAiReading(
  raw: unknown, crop: SheetBox, size: { width: number; height: number }, ar = 1,
): AiReading {
  const data = (raw ?? {}) as Record<string, unknown>;
  const toSheet = (x: unknown, y: unknown): Pt | null => {
    const px = num(x); const py = num(y);
    if (px === null || py === null) return null;
    return {
      x: clamp01(crop.x0 + (px / size.width) * (crop.x1 - crop.x0)),
      y: clamp01(crop.y0 + (py / size.height) * (crop.y1 - crop.y0)),
    };
  };
  const list = (v: unknown): Record<string, unknown>[] => (
    Array.isArray(v) ? v.filter((item): item is Record<string, unknown> => !!item && typeof item === 'object') : []
  );

  const rooms: AiRoom[] = [];
  for (const item of list(data.rooms)) {
    const outline = squareUp(
      list(item.outline).map((p) => toSheet(p.x, p.y)).filter((p): p is Pt => p !== null), ar,
    );
    let label = toSheet(item.label_x, item.label_y);
    // Bod mimo vlastní obrys by místnost pojmenoval špatně; střed obrysu je jistější.
    if (outline.length >= 3 && (!label || !pointInOutline(outline, label.x, label.y))) {
      const inside = innerPoint(outline);
      if (inside) label = inside;
    }
    if (!label) continue;
    const name = typeof item.name === 'string' ? item.name.trim().slice(0, 60) : '';
    const area = num(item.area_m2);
    rooms.push({
      name,
      kind: isRoomKind(item.kind) ? item.kind : null,
      label,
      areaM2: area !== null && area > 0.3 && area < 2000 ? area : null,
      outline,
    });
  }

  const walls = list(data.walls)
    .map((item) => straightenLine(list(item.points).map((p) => toSheet(p.x, p.y)).filter((p): p is Pt => p !== null), ar))
    .filter((line) => line.length >= 2)
    .slice(0, 400);

  const openings = (v: unknown): AiOpening[] => list(v).flatMap((item) => {
    const at = toSheet(item.x, item.y);
    if (!at) return [];
    const cm = num(item.width_cm);
    const widthM = cm !== null && cm > 0
      ? Math.max(OPENING_MIN_M, Math.min(OPENING_MAX_M, Math.round(cm) / 100))
      : null;
    return [{ ...at, widthM }];
  });

  return {
    rooms,
    walls,
    doors: openings(data.doors),
    windows: openings(data.windows),
    note: typeof data.note === 'string' ? data.note.trim().slice(0, 400) : '',
  };
}

/** Bod uvnitř obrysu: těžiště, a když padne ven (místnost tvaru L), střed nejdelšího vodorovného řezu. */
function innerPoint(points: Pt[]): Pt | null {
  let cx = 0; let cy = 0;
  for (const p of points) { cx += p.x; cy += p.y; }
  cx /= points.length; cy /= points.length;
  if (pointInOutline(points, cx, cy)) return { x: cx, y: cy };
  const xs = points.map((p) => p.x);
  const ys = points.map((p) => p.y);
  const minX = Math.min(...xs); const maxX = Math.max(...xs);
  const minY = Math.min(...ys); const maxY = Math.max(...ys);
  let best: { x: number; y: number; run: number } | null = null;
  for (let row = 1; row < 12; row++) {
    const y = minY + ((maxY - minY) * row) / 12;
    let start: number | null = null;
    for (let col = 0; col <= 48; col++) {
      const x = minX + ((maxX - minX) * col) / 48;
      const inside = col < 48 && pointInOutline(points, x, y);
      if (inside && start === null) start = x;
      if (!inside && start !== null) {
        const run = x - start;
        if (!best || run > best.run) best = { x: start + run / 2, y, run };
        start = null;
      }
    }
  }
  return best ? { x: best.x, y: best.y } : null;
}

/** Místnosti od AI jako popisky pro čtení čar. */
export function aiLabels(reading: AiReading): RoomLabel[] {
  return reading.rooms.map((room) => ({
    x: room.label.x,
    y: room.label.y,
    name: room.name || 'Místnost',
    kind: room.kind,
    ...(room.areaM2 !== null ? { areaM2: room.areaM2 } : {}),
  }));
}

/** Jak moc se dva obrysy kryjí (průnik / sjednocení), odhadem na mřížce bodů. */
export function overlap(a: Pt[], b: Pt[]): number {
  if (a.length < 3 || b.length < 3) return 0;
  const all = [...a, ...b];
  const minX = Math.min(...all.map((p) => p.x)); const maxX = Math.max(...all.map((p) => p.x));
  const minY = Math.min(...all.map((p) => p.y)); const maxY = Math.max(...all.map((p) => p.y));
  const steps = 36;
  let both = 0; let any = 0;
  for (let i = 0; i < steps; i++) {
    for (let j = 0; j < steps; j++) {
      const x = minX + ((maxX - minX) * (i + 0.5)) / steps;
      const y = minY + ((maxY - minY) * (j + 0.5)) / steps;
      const inA = pointInOutline(a, x, y);
      const inB = pointInOutline(b, x, y);
      if (inA || inB) any += 1;
      if (inA && inB) both += 1;
    }
  }
  return any === 0 ? 0 : both / any;
}

export interface MergedRoom {
  name: string;
  kind: RoomKind | null;
  points: Pt[];
  /** true = obrys je z čar výkresu (přesný), false = jen podle AI (přibližný). */
  exact: boolean;
}

export interface MergeResult {
  rooms: MergedRoom[];
  /** Názvy místností od AI, které nemají použitelný obrys ani odpovídající plochu ve výkresu. */
  dropped: string[];
}

/** Od jakého krytí se plocha z čar výkresu bere jako tatáž místnost, kterou obkreslila AI. */
const SAME_ROOM = 0.5;

/**
 * Spojí místnosti od AI s plochami, které našlo čtení čar. Plocha z čar se
 * použije, když v ní leží bod právě jedné místnosti od AI a kryje se s jejím
 * obrysem; jinak zůstane obrys od AI. Plochy z čar, které AI za místnost
 * nepovažuje, se zahodí.
 */
export function mergeAiRooms(reading: AiReading, found: { points: Pt[] }[]): MergeResult {
  const rooms: MergedRoom[] = [];
  const dropped: string[] = [];
  const used = new Set<number>();
  // Kolik bodů od AI leží v které ploše: plocha se dvěma body jsou dvě slité místnosti.
  const hits = found.map((f) => reading.rooms.filter((r) => pointInOutline(f.points, r.label.x, r.label.y)).length);

  for (const room of reading.rooms) {
    let match = -1;
    let score = 0;
    found.forEach((f, index) => {
      if (used.has(index) || hits[index] !== 1) return;
      if (!pointInOutline(f.points, room.label.x, room.label.y)) return;
      // Bez obrysu od AI není s čím srovnávat; plocha kolem jejího bodu stačí.
      const s = room.outline.length >= 3 ? overlap(f.points, room.outline) : 1;
      if (s >= SAME_ROOM && s > score) { match = index; score = s; }
    });
    const name = room.name || '';
    if (match >= 0) {
      used.add(match);
      rooms.push({ name, kind: room.kind, points: found[match].points, exact: true });
    } else if (room.outline.length >= 3) {
      rooms.push({ name, kind: room.kind, points: room.outline, exact: false });
    } else {
      dropped.push(name || 'místnost bez názvu');
    }
  }
  return { rooms, dropped };
}

export interface PlacedOpenings {
  rooms: Room[];
  doors: number;
  windows: number;
}

/**
 * Dveře a okna od AI přichytí na stěny místností. Dveře dostane nejbližší
 * stěna a místnost hned za ní, okno jen nejbližší stěna. Co je od stěn dál
 * než `reach`, nebo těsně u už umístěného otvoru, se vynechá.
 */
export function placeAiOpenings(
  rooms: Room[], reading: AiReading, ar = 1, reach = 0.02, pairReach = 0.015,
): PlacedOpenings {
  const next = rooms.map((room) => ({ ...room, doors: [...(room.doors ?? [])] }));
  const byId = new Map(next.map((room) => [room.id, room]));
  const taken = (room: Room, list: RoomDoor[], place: { wallIndex: number; position: number }) => {
    const at = openingPoint(room, place);
    return !at || list.some((o) => {
      const p = openingPoint(room, o);
      return p !== null && Math.hypot(p.x - at.x, (p.y - at.y) / ar) < pairReach;
    });
  };

  let doors = 0;
  for (const door of reading.doors) {
    const places = doorPlaces(next, door, ar, reach, pairReach);
    if (places.length === 0) continue;
    const first = byId.get(places[0].roomId);
    if (!first || taken(first, first.doors ?? [], places[0])) continue;
    for (const place of places) {
      const room = byId.get(place.roomId);
      if (!room) continue;
      room.doors = [...(room.doors ?? []), {
        id: crypto.randomUUID(), wallIndex: place.wallIndex, position: place.position, widthM: door.widthM ?? 0.8,
      }];
    }
    doors += 1;
  }

  let windows = 0;
  if (reading.windows.length > 0) {
    // Okna jsou vyčtená: místnost bez okna ho opravdu nemá, počet se neodhaduje.
    for (const room of next) { room.wizardWindows = []; room.windowCount = undefined; }
    for (const win of reading.windows) {
      const [place] = doorPlaces(next, win, ar, reach, -1);
      const room = place ? byId.get(place.roomId) : undefined;
      if (!place || !room || taken(room, room.wizardWindows ?? [], place)) continue;
      room.wizardWindows = [...(room.wizardWindows ?? []), {
        id: crypto.randomUUID(), wallIndex: place.wallIndex, position: place.position, widthM: win.widthM ?? 1.2,
      }];
      windows += 1;
    }
  }
  return { rooms: next, doors, windows };
}
