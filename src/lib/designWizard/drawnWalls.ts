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
import { inkThreshold, type GrayImage, type Pt } from './roomDetect';
import { DETECT_LONG_SIDE, type DetectImages } from './roomRead';

interface WallLine { points: Pt[] }

/** Jak silně se nakreslená stěna vykreslí do obrázku pro hledání (m). */
export const DRAWN_WALL_M = 0.15;

/** Tloušťka nakreslené stěny v bodech obrázku. */
export function wallThicknessPx(pxPerM: number): number {
  return Math.max(3, Math.round(DRAWN_WALL_M * pxPerM));
}

/**
 * Tloušťka nakreslené stěny, když se přidává k čarám výkresu. Stačí, aby
 * zavřela mezeru; silnější by místnostem kolem ubrala plochu.
 */
export function overlayThicknessPx(pxPerM: number): number {
  return Math.max(3, Math.round(0.06 * pxPerM));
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

// ===== Stěny od AI ===========================================================

/** Úsek stěny je vodorovný nebo svislý, když se odchyluje nejvýš o tolik (tangens úhlu). */
const AXIS_SLOPE = 0.12;
/** Kolik délky úseku musí ležet na čáře výkresu, aby se k ní přichytil (dveře a okna jsou mezery). */
const MIN_COVER = 0.4;
/** Nejširší stěna kreslená dvěma čarami, jejíž osa se hledá mezi nimi (m). */
const TWIN_FACE_M = 0.25;

export interface FittedWalls {
  lines: Pt[][];
  /** Kolik vodorovných a svislých úseků se přichytilo na čáru výkresu. */
  fitted: number;
  /** Kolik vodorovných a svislých úseků se dalo zkusit přichytit. */
  segments: number;
}

/**
 * Stěny od AI mají souřadnice jen přibližné. Každý vodorovný a svislý úsek se
 * posune kolmo k sobě (nejvýš o `reachM`) na místo, kde ve výkresu leží stěna
 * stejného směru, a rohy se dopočítají z posunutých úseků. Úsek, kolem kterého
 * žádná souvislá čára není, zůstane, kde je; šikmé úseky se nemění.
 *
 * `mask` je obrázek, ve kterém se stěny hledají (tlusté čáry, stěny ze dvou
 * čar, nebo celý výkres), `pxPerM` kolik jeho bodů je metr.
 */
export function fitWallsToDrawing(lines: Pt[][], mask: GrayImage, pxPerM: number, reachM = 0.5): FittedWalls {
  const { width, height, data } = mask;
  const thr = inkThreshold(mask);
  const dark = (x: number, y: number) => x >= 0 && y >= 0 && x < width && y < height && data[y * width + x] < thr;
  const reach = Math.max(2, Math.round(reachM * pxPerM));
  // Konce úseku se nepočítají: tam se stěna potkává s jinou a obě by se "viděly".
  const endSkip = Math.max(2, Math.round(0.25 * pxPerM));
  let fitted = 0;
  let segments = 0;

  /** Posun úseku (v bodech) na nejbližší výraznou čáru; null = žádná. */
  const bestShift = (along: [number, number], across: number, horizontal: boolean): number | null => {
    const from = Math.round(Math.min(along[0], along[1])) + endSkip;
    const to = Math.round(Math.max(along[0], along[1])) - endSkip;
    if (to - from < Math.max(4, 0.3 * pxPerM)) return null;
    segments += 1;
    const cover: number[] = [];
    for (let off = -reach; off <= reach; off++) {
      const v = Math.round(across) + off;
      let count = 0;
      for (let u = from; u <= to; u++) if (horizontal ? dark(u, v) : dark(v, u)) count += 1;
      cover.push(count / (to - from + 1));
    }
    const top = Math.max(...cover);
    if (top < MIN_COVER) return null;
    // Souvislé pásy s výraznou čarou; vyhraje ten nejsilnější, a když jsou dva
    // podobně silné, ten blíž k místu, kam stěnu dala AI.
    const runs: { centre: number; peak: number; score: number }[] = [];
    let start = -1;
    for (let i = 0; i <= cover.length; i++) {
      const strong = i < cover.length && cover[i] >= Math.max(MIN_COVER, top * 0.6);
      if (strong && start < 0) start = i;
      if (!strong && start >= 0) {
        let peak = 0;
        for (let k = start; k < i; k++) peak = Math.max(peak, cover[k]);
        const centre = (start + i - 1) / 2 - reach;
        runs.push({ centre, peak, score: peak - 0.25 * (Math.abs(centre) / reach) });
        start = -1;
      }
    }
    if (runs.length === 0) return null;
    const best = runs.reduce((p, q) => (q.score > p.score ? q : p));
    // Stěna kreslená dvěma čarami (líci): podobně silná čára těsně vedle je druhý
    // líc a stěna patří doprostřed. Dál než 25 cm už bývá kóta nebo jiná stěna.
    const twin = runs
      .filter((r) => r !== best && Math.abs(r.centre - best.centre) <= TWIN_FACE_M * pxPerM && r.peak >= best.peak * 0.7)
      .sort((p, q) => Math.abs(p.centre - best.centre) - Math.abs(q.centre - best.centre))[0];
    fitted += 1;
    return twin ? (best.centre + twin.centre) / 2 : best.centre;
  };

  const out = lines.map((line) => {
    const pts = line.map((p) => ({ x: p.x * width, y: p.y * height }));
    if (pts.length < 2) return line;
    const closed = pts.length >= 4 && Math.hypot(pts[0].x - pts[pts.length - 1].x, pts[0].y - pts[pts.length - 1].y) < 1;
    const n = closed ? pts.length - 1 : pts.length;
    // Pro každý úsek: směr a nová poloha (y vodorovného, x svislého).
    const seg: ({ dir: 'h' | 'v'; at: number } | null)[] = [];
    for (let i = 0; i < (closed ? n : n - 1); i++) {
      const a = pts[i];
      const b = pts[(i + 1) % n];
      const dx = Math.abs(b.x - a.x);
      const dy = Math.abs(b.y - a.y);
      if (dy <= dx * AXIS_SLOPE) {
        const y = (a.y + b.y) / 2;
        const shift = bestShift([a.x, b.x], y, true);
        seg.push({ dir: 'h', at: y + (shift ?? 0) });
      } else if (dx <= dy * AXIS_SLOPE) {
        const x = (a.x + b.x) / 2;
        const shift = bestShift([a.y, b.y], x, false);
        seg.push({ dir: 'v', at: x + (shift ?? 0) });
      } else {
        seg.push(null);
      }
    }
    const moved = pts.slice(0, n).map((p, i) => {
      const before = closed ? seg[(i - 1 + seg.length) % seg.length] : i > 0 ? seg[i - 1] : null;
      const after = closed || i < seg.length ? seg[i % seg.length] : null;
      const q = { ...p };
      const ys = [before, after].filter((s) => s?.dir === 'h').map((s) => (s as { at: number }).at);
      const xs = [before, after].filter((s) => s?.dir === 'v').map((s) => (s as { at: number }).at);
      if (ys.length > 0) q.y = ys.reduce((sum, v) => sum + v, 0) / ys.length;
      if (xs.length > 0) q.x = xs.reduce((sum, v) => sum + v, 0) / xs.length;
      return { x: Math.min(1, Math.max(0, q.x / width)), y: Math.min(1, Math.max(0, q.y / height)) };
    });
    if (closed) moved.push({ ...moved[0] });
    return moved;
  });
  return { lines: out, fitted, segments };
}

/**
 * Stěny od AI, které ještě nakreslené nejsou: čára, jejíž body leží většinou
 * do `reach` (v šířkách listu) od už nakreslené stěny, se vynechá. Opakované
 * čtení pomocí AI tak stěny nezdvojí.
 */
export function newWallLines(candidates: Pt[][], existing: WallLine[], ar: number, reach: number): Pt[][] {
  if (existing.length === 0) return candidates;
  const near = (p: Pt) => existing.some((wall) => {
    for (let i = 1; i < wall.points.length; i++) {
      if (distanceToSegment(p, wall.points[i - 1], wall.points[i], ar) <= reach) return true;
    }
    return false;
  });
  return candidates.filter((line) => {
    const samples = sampleLine(line, ar, 12);
    return samples.filter(near).length < samples.length * 0.6;
  });
}

function distanceToSegment(p: Pt, a: Pt, b: Pt, ar: number): number {
  return dist(p, projectOnSegment(p, a, b, ar), ar);
}

/** Body rovnoměrně po délce čáry. */
function sampleLine(points: Pt[], ar: number, count: number): Pt[] {
  let total = 0;
  for (let i = 1; i < points.length; i++) total += dist(points[i - 1], points[i], ar);
  if (total === 0) return [points[0]];
  const out: Pt[] = [];
  for (let k = 0; k < count; k++) {
    let left = (total * (k + 0.5)) / count;
    for (let i = 1; i < points.length; i++) {
      const len = dist(points[i - 1], points[i], ar);
      if (len >= left && len > 0) {
        const t = left / len;
        out.push({ x: points[i - 1].x + (points[i].x - points[i - 1].x) * t, y: points[i - 1].y + (points[i].y - points[i - 1].y) * t });
        break;
      }
      left -= len;
    }
  }
  return out;
}
