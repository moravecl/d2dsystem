/**
 * Stěny nakreslené ručně v průvodci návrhem: přichytávání při kreslení a
 * převod na obrázek, ve kterém čtení místností (roomDetect) hledá uzavřené
 * plochy. Stěna je lomená čára v poměru k listu (viz designWalls).
 *
 * Dvě použití:
 * - nakreslené stěny doplní výkres tam, kde je nečitelný (`DetectOptions.drawn`),
 * - místnosti se najdou jen z nakreslených stěn (`wallsOnlyImages`), bez ohledu
 *   na výkres; mezera ve stěně do šířky dveří se vezme jako dveře.
 *
 * Čisté funkce bez prohlížeče.
 */
import type { GrayImage, Pt } from './roomDetect';
import { DETECT_LONG_SIDE, type DetectImages } from './roomRead';

interface WallLine { points: Pt[] }

/** Jak silně se nakreslená stěna vykreslí do obrázku pro hledání (m). */
export const DRAWN_WALL_M = 0.15;

/** Tloušťka nakreslené stěny v bodech obrázku. */
export function wallThicknessPx(pxPerM: number): number {
  return Math.max(3, Math.round(DRAWN_WALL_M * pxPerM));
}

/** Velikost obrázku pro hledání místností jen z nakreslených stěn. */
export function wallImageSize(aspectRatio: number): { width: number; height: number } {
  const ar = aspectRatio > 0 && Number.isFinite(aspectRatio) ? aspectRatio : 1;
  return ar >= 1
    ? { width: DETECT_LONG_SIDE, height: Math.max(1, Math.round(DETECT_LONG_SIDE / ar)) }
    : { width: Math.max(1, Math.round(DETECT_LONG_SIDE * ar)), height: DETECT_LONG_SIDE };
}

/**
 * Bílý obrázek s nakreslenými stěnami (černě). Úseky mají rovné konce, aby
 * mezera pro dveře měla rovné hrany; lom uvnitř čáry se vyplní kolečkem.
 */
export function wallMask(walls: WallLine[], width: number, height: number, thicknessPx: number): GrayImage {
  const data = new Uint8Array(width * height).fill(255);
  const r = Math.max(1, thicknessPx / 2);
  const disc = (cx: number, cy: number) => {
    const x0 = Math.max(0, Math.floor(cx - r));
    const x1 = Math.min(width - 1, Math.ceil(cx + r));
    const y0 = Math.max(0, Math.floor(cy - r));
    const y1 = Math.min(height - 1, Math.ceil(cy + r));
    for (let y = y0; y <= y1; y++) {
      for (let x = x0; x <= x1; x++) {
        if ((x + 0.5 - cx) ** 2 + (y + 0.5 - cy) ** 2 <= r * r) data[y * width + x] = 0;
      }
    }
  };
  const bar = (ax: number, ay: number, bx: number, by: number) => {
    const dx = bx - ax;
    const dy = by - ay;
    const len = Math.hypot(dx, dy);
    if (len < 0.5) return;
    const ux = dx / len;
    const uy = dy / len;
    const x0 = Math.max(0, Math.floor(Math.min(ax, bx) - r));
    const x1 = Math.min(width - 1, Math.ceil(Math.max(ax, bx) + r));
    const y0 = Math.max(0, Math.floor(Math.min(ay, by) - r));
    const y1 = Math.min(height - 1, Math.ceil(Math.max(ay, by) + r));
    for (let y = y0; y <= y1; y++) {
      for (let x = x0; x <= x1; x++) {
        const px = x + 0.5 - ax;
        const py = y + 0.5 - ay;
        const along = px * ux + py * uy;
        if (along < 0 || along > len) continue;
        if (Math.abs(px * uy - py * ux) <= r) data[y * width + x] = 0;
      }
    }
  };
  for (const wall of walls) {
    const pts = wall.points.map((p) => ({ x: p.x * width, y: p.y * height }));
    for (let i = 1; i < pts.length; i++) bar(pts[i - 1].x, pts[i - 1].y, pts[i].x, pts[i].y);
    for (let i = 1; i < pts.length - 1; i++) disc(pts[i].x, pts[i].y);
  }
  return { data, width, height };
}

/**
 * Obrázky pro hledání místností jen z nakreslených stěn: stěny jsou jediná
 * kresba a čtou se jako silné stěny stavebního výkresu.
 */
export function wallsOnlyImages(walls: WallLine[], aspectRatio: number, widthM: number): { images: DetectImages; pxPerM: number } {
  const { width, height } = wallImageSize(aspectRatio);
  const pxPerM = width / Math.max(0.1, widthM);
  const mask = wallMask(walls, width, height, wallThicknessPx(pxPerM));
  return { images: { gray: mask, bold: mask }, pxPerM };
}

function dist(a: Pt, b: Pt, ar: number): number {
  return Math.hypot(a.x - b.x, (a.y - b.y) / ar);
}

/** Nejbližší bod na úsečce (v jednotkách šířky listu). */
function projectOnSegment(p: Pt, a: Pt, b: Pt, ar: number): Pt {
  const dx = b.x - a.x;
  const dy = (b.y - a.y) / ar;
  const len = dx * dx + dy * dy;
  const t = len === 0 ? 0 : Math.max(0, Math.min(1, ((p.x - a.x) * dx + ((p.y - a.y) / ar) * dy) / len));
  return { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t };
}

/** O kolik se může úsek odchýlit od vodorovné nebo svislé, aby se ještě srovnal (tangens úhlu). */
const ORTHO_SLOPE = 0.07;

/**
 * Bod právě kreslené stěny po přichycení:
 * 1. na konec nebo lom jiné stěny (i na začátek té rozkreslené), aby stěny navazovaly,
 * 2. jinak se úsek blízký vodorovné nebo svislé srovná,
 * 3. a bod u jiné stěny se na ni položí (napojení příčky do stěny).
 * `reach` je dosah přichycení v jednotkách šířky listu.
 */
export function snapWallPoint(p: Pt, walls: WallLine[], draft: Pt[], ar: number, reach: number): Pt {
  const corners: Pt[] = walls.flatMap((wall) => wall.points);
  if (draft.length >= 3) corners.push(draft[0]);
  let best: Pt | null = null;
  let bestD = reach;
  for (const q of corners) {
    const d = dist(p, q, ar);
    if (d <= bestD) { best = q; bestD = d; }
  }
  if (best) return best;

  let out = p;
  const last = draft[draft.length - 1];
  if (last) {
    const dx = Math.abs(p.x - last.x);
    const dy = Math.abs(p.y - last.y) / ar;
    if (dy <= dx * ORTHO_SLOPE) out = { x: p.x, y: last.y };
    else if (dx <= dy * ORTHO_SLOPE) out = { x: last.x, y: p.y };
  }

  let onWall: Pt | null = null;
  let onWallD = reach;
  for (const wall of walls) {
    for (let i = 1; i < wall.points.length; i++) {
      const q = projectOnSegment(out, wall.points[i - 1], wall.points[i], ar);
      const d = dist(out, q, ar);
      if (d <= onWallD) { onWall = q; onWallD = d; }
    }
  }
  return onWall ?? out;
}

/** Bod v polovině délky stěny (pro popisek s číslem). */
export function wallMidpoint(points: Pt[], ar: number): Pt {
  if (points.length === 0) return { x: 0, y: 0 };
  let total = 0;
  for (let i = 1; i < points.length; i++) total += dist(points[i - 1], points[i], ar);
  let left = total / 2;
  for (let i = 1; i < points.length; i++) {
    const len = dist(points[i - 1], points[i], ar);
    if (len >= left && len > 0) {
      const t = left / len;
      return { x: points[i - 1].x + (points[i].x - points[i - 1].x) * t, y: points[i - 1].y + (points[i].y - points[i - 1].y) * t };
    }
    left -= len;
  }
  return points[points.length - 1];
}

/** Body stěny bez opakování téhož místa (dvojklik přidá bod dvakrát); null, když nezbydou aspoň dva. */
export function cleanWallPoints(points: Pt[], ar: number, minGap = 0.004): Pt[] | null {
  const out: Pt[] = [];
  for (const p of points) {
    if (out.length === 0 || dist(p, out[out.length - 1], ar) > minGap) out.push(p);
  }
  return out.length >= 2 ? out : null;
}
