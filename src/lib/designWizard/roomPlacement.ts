/**
 * Hrubé rozmístění značek v místnosti.
 *
 * Průvodce ví, kolik čeho do místnosti patří (roomStandards). Tady se z počtů
 * stanou pozice: vypínače vedle dveří, zásuvky rovnoměrně po stěnách, světla do
 * plochy, detektor do rohu naproti dveřím. Výsledek je výchozí rozvržení, které
 * projektant doladí posunutím; cílem je, aby značky ležely ve správné místnosti,
 * na správném druhu místa a nepřekrývaly se.
 *
 * Souřadnice místnosti jsou normalizované 0..1 v obou osách obrázku. Počítá se
 * v prostoru se stejným měřítkem v obou osách (y děleno poměrem stran).
 */
import type { PlaceKind } from './roomStandards';

export interface Pt { x: number; y: number }

export interface PlacementDoor { wallIndex: number; position: number; widthM?: number }

export interface PlacementRoom {
  points: Pt[];
  doors?: PlacementDoor[] | null;
  windows?: PlacementDoor[] | null;
}

export interface PlacementItem {
  symbol: string;
  place: PlaceKind;
  qty: number;
  /** Kus na každé okno (stínění, kontakt): umístí se k oknům, pokud je místnost má zakreslená. */
  perWindow?: boolean;
}

export interface PlacementOptions {
  /** Šířka obrázku / výška obrázku. */
  aspectRatio: number;
  /** Kolik metrů měří celá šířka obrázku. Bez měřítka null. */
  metersPerUnit: number | null;
}

export interface PlacedSymbol { symbol: string; x: number; y: number; rotation: number }

/** Bez měřítka se počítá, jako by výkres měřil na šířku 20 m. */
const FALLBACK_METERS_PER_UNIT = 20;

interface Wall {
  a: Pt; b: Pt; len: number;
  /** Jednotkový směr stěny. */
  ux: number; uy: number;
  /** Jednotková kolmice dovnitř místnosti. */
  nx: number; ny: number;
  /** Vzdálenost začátku stěny po obvodu. */
  start: number;
}

function inside(p: Pt, poly: Pt[]): boolean {
  let hit = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const a = poly[i];
    const b = poly[j];
    if ((a.y > p.y) !== (b.y > p.y) && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x) hit = !hit;
  }
  return hit;
}

function buildWalls(poly: Pt[]): Wall[] {
  const walls: Wall[] = [];
  let start = 0;
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i];
    const b = poly[(i + 1) % poly.length];
    const len = Math.hypot(b.x - a.x, b.y - a.y);
    const ux = len > 0 ? (b.x - a.x) / len : 1;
    const uy = len > 0 ? (b.y - a.y) / len : 0;
    let nx = -uy;
    let ny = ux;
    const mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
    const eps = Math.max(len * 0.01, 1e-5);
    if (!inside({ x: mid.x + nx * eps, y: mid.y + ny * eps }, poly)) { nx = -nx; ny = -ny; }
    walls.push({ a, b, len, ux, uy, nx, ny, start });
    start += len;
  }
  return walls;
}

/** Otočení značky tak, aby stěna byla "nahoře" (stejná úmluva jako v návrháři). */
function wallRotation(wall: Wall): number {
  // Směr od značky ke stěně je opačný než kolmice dovnitř.
  const deg = Math.atan2(-wall.nx, wall.ny) * (180 / Math.PI);
  return ((Math.round(deg) % 360) + 360) % 360;
}

function distToSegment(p: Pt, a: Pt, b: Pt): number {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const lenSq = dx * dx + dy * dy;
  const t = lenSq === 0 ? 0 : Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / lenSq));
  return Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy));
}

function distToWalls(p: Pt, walls: Wall[]): number {
  let best = Infinity;
  for (const w of walls) best = Math.min(best, distToSegment(p, w.a, w.b));
  return best;
}

interface Interval { from: number; to: number }

/** Sjednotí překrývající se úseky a ořízne je na 0..total. */
function mergeIntervals(list: Interval[], total: number): Interval[] {
  const parts: Interval[] = [];
  for (const it of list) {
    const from = Math.max(0, it.from);
    const to = Math.min(total, it.to);
    if (it.from < 0) parts.push({ from: total + it.from, to: total });
    if (it.to > total) parts.push({ from: 0, to: it.to - total });
    if (to > from) parts.push({ from, to });
  }
  parts.sort((a, b) => a.from - b.from);
  const merged: Interval[] = [];
  for (const p of parts) {
    const last = merged[merged.length - 1];
    if (last && p.from <= last.to) last.to = Math.max(last.to, p.to);
    else merged.push({ ...p });
  }
  return merged;
}

export function placeRoomItems(room: PlacementRoom, items: PlacementItem[], opts: PlacementOptions): PlacedSymbol[] {
  const ar = opts.aspectRatio > 0 ? opts.aspectRatio : 1;
  const poly = room.points.map((p) => ({ x: p.x, y: p.y / ar }));
  if (poly.length < 3) return [];
  const walls = buildWalls(poly);
  const perimeter = walls.reduce((sum, w) => sum + w.len, 0);
  if (!(perimeter > 0)) return [];

  const mpu = opts.metersPerUnit && opts.metersPerUnit > 0 ? opts.metersPerUnit : FALLBACK_METERS_PER_UNIT;
  /** Metry → jednotky výkresu. */
  const L = (meters: number) => meters / mpu;

  const out: PlacedSymbol[] = [];
  const push = (symbol: string, p: Pt, rotation: number) => {
    out.push({
      symbol,
      x: Math.round(Math.min(1, Math.max(0, p.x)) * 1e4) / 1e4,
      y: Math.round(Math.min(1, Math.max(0, p.y * ar)) * 1e4) / 1e4,
      rotation,
    });
  };
  const onWall = (wall: Wall, along: number, inset: number): Pt => {
    const t = Math.max(0, Math.min(wall.len, along));
    return { x: wall.a.x + wall.ux * t + wall.nx * inset, y: wall.a.y + wall.uy * t + wall.ny * inset };
  };

  const wallInset = Math.min(L(0.15), perimeter * 0.02);

  // ── Dveře ────────────────────────────────────────────────────────────────
  interface DoorSlot { wall: Wall; along: number; half: number; side: 1 | -1; used: number }
  const doors: DoorSlot[] = [];
  for (const door of room.doors ?? []) {
    const wall = walls[door.wallIndex];
    if (!wall || !(wall.len > 0)) continue;
    const along = Math.max(0, Math.min(1, door.position)) * wall.len;
    const half = Math.min(L((door.widthM && door.widthM > 0 ? door.widthM : 0.8) / 2), wall.len / 2);
    // Ovládání přijde na stranu, kde zbývá víc stěny.
    const side: 1 | -1 = wall.len - along >= along ? 1 : -1;
    doors.push({ wall, along, half, side, used: 0 });
  }
  if (doors.length === 0) {
    // Bez zakreslených dveří: začátek nejdelší stěny.
    const longest = walls.reduce((best, w) => (w.len > best.len ? w : best), walls[0]);
    doors.push({ wall: longest, along: longest.len * 0.08, half: 0, side: 1, used: 0 });
  }

  const doorStep = L(0.28);
  const doorGap = L(0.2);
  const placeAtDoor = (symbol: string, door: DoorSlot) => {
    let along = door.along + door.side * (door.half + doorGap + door.used * doorStep);
    if (along < 0 || along > door.wall.len) {
      // Stěna na té straně došla, zkusí se druhá strana dveří.
      along = door.along - door.side * (door.half + doorGap + door.used * doorStep);
    }
    door.used += 1;
    push(symbol, onWall(door.wall, along, wallInset), wallRotation(door.wall));
  };

  for (const item of items) {
    if (item.place !== 'door') continue;
    for (let i = 0; i < item.qty; i++) placeAtDoor(item.symbol, doors[i % doors.length]);
  }

  for (const item of items) {
    if (item.place !== 'doorway') continue;
    for (let i = 0; i < item.qty; i++) {
      const door = doors[i % doors.length];
      push(item.symbol, onWall(door.wall, door.along, wallInset * 0.6), wallRotation(door.wall));
    }
  }

  // ── Rohy ─────────────────────────────────────────────────────────────────
  const mainDoor = doors[0];
  const doorPoint = onWall(mainDoor.wall, mainDoor.along, 0);
  const corners = poly
    .map((v, i) => {
      const prev = walls[(i + poly.length - 1) % poly.length];
      const next = walls[i];
      const bx = prev.nx + next.nx;
      const by = prev.ny + next.ny;
      const bl = Math.hypot(bx, by) || 1;
      const inset = Math.min(L(0.3), perimeter * 0.03);
      const p = { x: v.x + (bx / bl) * inset, y: v.y + (by / bl) * inset };
      return { p, wall: next, convex: inside(p, poly), far: Math.hypot(v.x - doorPoint.x, v.y - doorPoint.y) };
    })
    .filter((c) => c.convex)
    .sort((a, b) => b.far - a.far);
  for (const item of items) {
    if (item.place !== 'corner') continue;
    for (let i = 0; i < item.qty; i++) {
      const corner = corners[i % Math.max(1, corners.length)];
      if (corner) push(item.symbol, corner.p, wallRotation(corner.wall));
      else push(item.symbol, onWall(walls[0], 0, wallInset), wallRotation(walls[0]));
    }
  }

  // ── Okna ─────────────────────────────────────────────────────────────────
  const windows = (room.windows ?? [])
    .map((win) => ({ wall: walls[win.wallIndex], position: win.position }))
    .filter((win) => win.wall && win.wall.len > 0);
  const atWindows = items.filter((item) => item.perWindow && item.qty > 0 && windows.length > 0 && item.place === 'walls');
  atWindows.forEach((item, k) => {
    for (let i = 0; i < item.qty; i++) {
      const win = windows[i % windows.length];
      // Druhý druh značky u téhož okna se posune vedle, další kolo o kus dál.
      const shift = (k - (atWindows.length - 1) / 2) * L(0.3) + Math.floor(i / windows.length) * L(0.3);
      const along = Math.max(0, Math.min(1, win.position)) * win.wall.len + shift;
      push(item.symbol, onWall(win.wall, along, wallInset), wallRotation(win.wall));
    }
  });

  // ── Stěny ────────────────────────────────────────────────────────────────
  const wallItems = items.filter((item) => item.place === 'walls' && item.qty > 0 && !atWindows.includes(item));
  const wallTotal = wallItems.reduce((sum, item) => sum + item.qty, 0);
  if (wallTotal > 0) {
    const margin = L(0.15);
    const blocked = mergeIntervals(
      doors.map((door) => {
        const center = door.wall.start + door.along;
        const reach = door.half + margin + (door.used > 0 ? doorGap + door.used * doorStep : 0);
        return door.side === 1
          ? { from: center - door.half - margin, to: center + reach }
          : { from: center - reach, to: center + door.half + margin };
      }),
      perimeter,
    );
    const free: Interval[] = [];
    let cursor = 0;
    for (const b of blocked) {
      if (b.from > cursor) free.push({ from: cursor, to: b.from });
      cursor = Math.max(cursor, b.to);
    }
    if (cursor < perimeter) free.push({ from: cursor, to: perimeter });
    const usable = free.length > 0 ? free : [{ from: 0, to: perimeter }];
    const freeLen = usable.reduce((sum, f) => sum + (f.to - f.from), 0);

    // Každý druh se rozprostře rovnoměrně; seřazením podle ideální polohy se
    // druhy prostřídají a žádné dvě značky nedostanou stejné místo.
    const order: { ideal: number; symbol: string }[] = [];
    wallItems.forEach((item, k) => {
      for (let j = 0; j < item.qty; j++) order.push({ ideal: (j + 0.5) / item.qty + k * 1e-3, symbol: item.symbol });
    });
    order.sort((a, b) => a.ideal - b.ideal);

    order.forEach((entry, i) => {
      let rest = ((i + 0.5) / wallTotal) * freeLen;
      let at = usable[usable.length - 1].to;
      for (const f of usable) {
        const span = f.to - f.from;
        if (rest <= span) { at = f.from + rest; break; }
        rest -= span;
      }
      const wall = [...walls].reverse().find((w) => at >= w.start) ?? walls[0];
      push(entry.symbol, onWall(wall, at - wall.start, wallInset), wallRotation(wall));
    });
  }

  // ── Strop ────────────────────────────────────────────────────────────────
  const ceilingItems = items
    .filter((item) => item.place === 'ceiling' && item.qty > 0)
    .sort((a, b) => Number(b.symbol.startsWith('light')) - Number(a.symbol.startsWith('light')));
  if (ceilingItems.length > 0) {
    let minX = Infinity; let minY = Infinity; let maxX = -Infinity; let maxY = -Infinity;
    for (const p of poly) {
      minX = Math.min(minX, p.x); maxX = Math.max(maxX, p.x);
      minY = Math.min(minY, p.y); maxY = Math.max(maxY, p.y);
    }
    const w = maxX - minX;
    const h = maxY - minY;
    const step = Math.max(w, h) / 40;
    const candidates: { p: Pt; clear: number; used: boolean }[] = [];
    for (let gx = 0; gx <= 40; gx++) {
      for (let gy = 0; gy <= 40; gy++) {
        const p = { x: minX + gx * step + step / 2, y: minY + gy * step + step / 2 };
        if (p.x > maxX || p.y > maxY || !inside(p, poly)) continue;
        candidates.push({ p, clear: distToWalls(p, walls), used: false });
      }
    }
    const maxClear = candidates.reduce((best, c) => Math.max(best, c.clear), 0);
    // Značky na stropě drží odstup od stěn, pokud to tvar místnosti dovolí.
    const wantClear = Math.min(L(0.4), maxClear * 0.6);
    const spacing = Math.max(L(0.3), step * 1.5);
    const taken: Pt[] = [];
    const snap = (target: Pt): Pt => {
      let best: { p: Pt; used: boolean } | null = null;
      let bestScore = Infinity;
      for (const c of candidates) {
        if (c.used || c.clear < wantClear) continue;
        if (taken.some((t) => Math.hypot(t.x - c.p.x, t.y - c.p.y) < spacing)) continue;
        const score = Math.hypot(c.p.x - target.x, c.p.y - target.y);
        if (score < bestScore) { bestScore = score; best = c; }
      }
      if (!best) return target;
      best.used = true;
      taken.push(best.p);
      return best.p;
    };

    const horizontal = w >= h;
    const longSide = horizontal ? w : h;
    const shortSide = horizontal ? h : w;
    ceilingItems.forEach((item, g) => {
      const rows = item.qty >= 4 && shortSide / longSide > 0.5 ? 2 : 1;
      const cols = Math.ceil(item.qty / rows);
      // Další druhy se kolem prvního rozestoupí do kruhu, aby neležely na sobě.
      const ring = g === 0 ? 0 : L(0.55) * (1 + Math.floor((g - 1) / 4));
      const angle = ((45 + 90 * (g - 1)) * Math.PI) / 180;
      const ox = g === 0 ? 0 : Math.cos(angle) * ring;
      const oy = g === 0 ? 0 : Math.sin(angle) * ring;
      for (let i = 0; i < item.qty; i++) {
        const col = i % cols;
        const row = Math.floor(i / cols);
        const u = (col + 0.5) / cols;
        const v = (row + 0.5) / rows;
        const target = horizontal
          ? { x: minX + u * w + ox, y: minY + v * h + oy }
          : { x: minX + v * w + ox, y: minY + u * h + oy };
        push(item.symbol, snap(target), 0);
      }
    });
  }

  return out;
}
