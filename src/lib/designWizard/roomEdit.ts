/**
 * Ruční úprava místnosti v průvodci: posun, přidání a odebrání rohu obrysu a
 * posun dveří a oken po stěnách. Dveře a okna se drží stěny číslem stěny a
 * polohou na ní (0 až 1), takže při změně počtu rohů se musí přepočítat.
 *
 * Souřadnice jsou v poměru k listu (0 až 1 v obou osách); `ar` je poměr stran
 * listu (šířka / výška), aby se vzdálenosti měřily oběma směry stejně.
 */
import type { Room, RoomDoor } from '../../hooks/useProjectState';

export interface Pt { x: number; y: number }

/** Které pole místnosti: dveře, nebo okna. */
export type OpeningList = 'doors' | 'wizardWindows';

/** Nejmenší a největší šířka dveří nebo okna, kterou jde zadat (m). */
export const OPENING_MIN_M = 0.4;
export const OPENING_MAX_M = 6;

function mapOpenings(room: Room, fn: (opening: RoomDoor) => RoomDoor): Pick<Room, OpeningList> {
  return {
    ...(room.doors ? { doors: room.doors.map(fn) } : {}),
    ...(room.wizardWindows ? { wizardWindows: room.wizardWindows.map(fn) } : {}),
  };
}

/** Nejbližší místo na úsečce a–b: poloha 0 až 1 a vzdálenost v jednotkách šířky listu. */
function projectOnSegment(p: Pt, a: Pt, b: Pt, ar: number): { t: number; distance: number } {
  const dx = b.x - a.x;
  const dy = (b.y - a.y) / ar;
  const len = dx * dx + dy * dy;
  const t = len === 0 ? 0 : Math.max(0, Math.min(1, ((p.x - a.x) * dx + ((p.y - a.y) / ar) * dy) / len));
  return { t, distance: Math.hypot(p.x - (a.x + (b.x - a.x) * t), (p.y - (a.y + (b.y - a.y) * t)) / ar) };
}

/** Střed dveří nebo okna ve výkresu; null, když stěna s tím číslem není. */
export function openingPoint(room: Pick<Room, 'points'>, opening: Pick<RoomDoor, 'wallIndex' | 'position'>): Pt | null {
  const a = room.points[opening.wallIndex];
  const b = room.points[(opening.wallIndex + 1) % room.points.length];
  if (!a || !b) return null;
  return { x: a.x + (b.x - a.x) * opening.position, y: a.y + (b.y - a.y) * opening.position };
}

/** Posune roh obrysu. Dveře a okna zůstanou na svých stěnách ve stejném poměru. */
export function moveVertex(room: Room, index: number, to: Pt): Room {
  if (index < 0 || index >= room.points.length) return room;
  const clamp = (v: number) => Math.max(0, Math.min(1, v));
  return { ...room, points: room.points.map((p, i) => (i === index ? { x: clamp(to.x), y: clamp(to.y) } : p)) };
}

/**
 * Přidá na stěnu nový roh v poloze `t` (0 až 1). Vrací místnost a číslo
 * nového rohu. Dveře a okna na rozdělené stěně zůstanou tam, kde byly.
 */
export function insertVertex(room: Room, wallIndex: number, t = 0.5): { room: Room; index: number } | null {
  const n = room.points.length;
  if (wallIndex < 0 || wallIndex >= n) return null;
  const at = Math.max(0.05, Math.min(0.95, t));
  const a = room.points[wallIndex];
  const b = room.points[(wallIndex + 1) % n];
  const point = { x: a.x + (b.x - a.x) * at, y: a.y + (b.y - a.y) * at };
  const points = [...room.points.slice(0, wallIndex + 1), point, ...room.points.slice(wallIndex + 1)];
  const openings = mapOpenings(room, (o) => {
    if (o.wallIndex < wallIndex) return o;
    if (o.wallIndex > wallIndex) return { ...o, wallIndex: o.wallIndex + 1 };
    return o.position <= at
      ? { ...o, position: o.position / at }
      : { ...o, wallIndex: wallIndex + 1, position: (o.position - at) / (1 - at) };
  });
  return { room: { ...room, points, ...openings }, index: wallIndex + 1 };
}

/**
 * Odebere roh obrysu; dvě stěny, které se v něm stýkaly, nahradí jedna.
 * Dveře a okna z nich se přenesou na nejbližší místo nové stěny. Místnost se
 * třemi rohy už zmenšit nejde (vrací null).
 */
export function removeVertex(room: Room, index: number, ar = 1): Room | null {
  const n = room.points.length;
  if (n <= 3 || index < 0 || index >= n) return null;
  const before = (index - 1 + n) % n;
  const points = room.points.filter((_, i) => i !== index);
  const merged = index === 0 ? n - 2 : index - 1;
  const a = points[merged];
  const b = points[(merged + 1) % points.length];
  const openings = mapOpenings(room, (o) => {
    if (o.wallIndex === before || o.wallIndex === index) {
      const at = openingPoint(room, o);
      return { ...o, wallIndex: merged, position: at ? projectOnSegment(at, a, b, ar).t : 0.5 };
    }
    return o.wallIndex > index ? { ...o, wallIndex: o.wallIndex - 1 } : o;
  });
  return { ...room, points, ...openings };
}

/**
 * Přesune dveře nebo okno na místo stěny nejblíž bodu `to`. Když do
 * vzdálenosti `maxDistance` žádná stěna místnosti není, vrací otvor beze změny.
 */
export function moveOpening(room: Pick<Room, 'points'>, opening: RoomDoor, to: Pt, ar = 1, maxDistance = Infinity): RoomDoor {
  let best: { wallIndex: number; t: number; distance: number } | null = null;
  const n = room.points.length;
  for (let i = 0; i < n; i++) {
    const hit = projectOnSegment(to, room.points[i], room.points[(i + 1) % n], ar);
    if (hit.distance <= maxDistance && (!best || hit.distance < best.distance)) best = { wallIndex: i, ...hit };
  }
  if (!best) return opening;
  // Střed otvoru nemá sedět přímo v rohu.
  return { ...opening, wallIndex: best.wallIndex, position: Math.max(0.03, Math.min(0.97, best.t)) };
}

/**
 * Kam patří dveře přidané klepnutím do výkresu: na nejbližší stěnu (do
 * vzdálenosti `reach`) a k ní nejvýš na jednu stěnu sousední místnosti, která
 * leží hned za ní (do `pairReach`, tedy přes tloušťku zdi). Místnost, která se
 * místa dotýká jen rohem, dveře nedostane.
 */
export function doorPlaces(
  rooms: Pick<Room, 'id' | 'points'>[], to: Pt, ar = 1, reach = 0.025, pairReach = 0.015,
): { roomId: string; wallIndex: number; position: number }[] {
  const nearest = (room: Pick<Room, 'points'>, p: Pt) => {
    let best: { wallIndex: number; t: number; distance: number } | null = null;
    const n = room.points.length;
    for (let i = 0; i < n; i++) {
      const hit = projectOnSegment(p, room.points[i], room.points[(i + 1) % n], ar);
      if (!best || hit.distance < best.distance) best = { wallIndex: i, ...hit };
    }
    return best;
  };
  const place = (roomId: string, hit: { wallIndex: number; t: number }) => (
    { roomId, wallIndex: hit.wallIndex, position: Math.max(0.03, Math.min(0.97, hit.t)) }
  );

  let first: { room: Pick<Room, 'id' | 'points'>; wallIndex: number; t: number; distance: number } | null = null;
  for (const room of rooms) {
    const hit = nearest(room, to);
    if (hit && hit.distance <= reach && (!first || hit.distance < first.distance)) first = { room, ...hit };
  }
  if (!first) return [];
  const out = [place(first.room.id, first)];
  const at = openingPoint(first.room, { wallIndex: first.wallIndex, position: out[0].position });
  if (!at) return out;

  let pair: { roomId: string; wallIndex: number; t: number; distance: number } | null = null;
  for (const room of rooms) {
    if (room.id === first.room.id) continue;
    const hit = nearest(room, at);
    // Konec stěny znamená roh: ta místnost s dveřmi nesousedí.
    if (!hit || hit.distance > pairReach || hit.t <= 0.01 || hit.t >= 0.99) continue;
    if (!pair || hit.distance < pair.distance) pair = { roomId: room.id, ...hit };
  }
  if (pair) out.push(place(pair.roomId, pair));
  return out;
}

/** Šířka zadaná v centimetrech převedená na metry a držená v rozumných mezích; null, když to není číslo. */
export function openingWidthFromCm(text: string): number | null {
  const cm = Number(text.replace(',', '.'));
  if (!Number.isFinite(cm) || cm <= 0) return null;
  return Math.max(OPENING_MIN_M, Math.min(OPENING_MAX_M, Math.round(cm) / 100));
}

/**
 * Stejné dveře zapsané u sousední místnosti: dveře mezi dvěma místnostmi má
 * každá z nich zvlášť, takže se spolu mají posouvat, měnit i mazat.
 */
export function twinDoors(rooms: Room[], room: Room, door: RoomDoor, ar = 1, reach = 0.015): { roomId: string; doorId: string }[] {
  const at = openingPoint(room, door);
  if (!at) return [];
  const out: { roomId: string; doorId: string }[] = [];
  for (const other of rooms) {
    if (other.id === room.id) continue;
    for (const candidate of other.doors ?? []) {
      const p = openingPoint(other, candidate);
      if (p && Math.hypot(p.x - at.x, (p.y - at.y) / ar) <= reach) out.push({ roomId: other.id, doorId: candidate.id });
    }
  }
  return out;
}
