/**
 * Popisky místností vyčtené z textu PDF.
 *
 * Výkres z projekčního programu má názvy místností jako text: buď přímo
 * v půdorysu ("Koupelna", pod tím "8,61 m²"), nebo jako kód ("N1.03",
 * "104") a k němu řádek v legendě místností. Průvodce podle nich místnosti
 * pojmenuje, určí jejich typ a pozná, které nalezené plochy do domu patří.
 *
 * Čisté funkce bez prohlížeče; souřadnice jsou 0..1 v rámci listu.
 */
import { guessRoomKind, type RoomKind } from './roomStandards';

/** Kus textu z PDF: střed textu a výška písma, vše v poměru k listu. */
export interface PageTextItem {
  str: string;
  x: number;
  y: number;
  h: number;
}

export interface RoomLabel {
  x: number;
  y: number;
  name: string;
  kind: RoomKind | null;
  code?: string;
  areaM2?: number;
}

/** Označení místnosti: N1.03, 1.03, 2.05, 104. */
const CODE = /^(?:[A-Za-z]{1,2}\d{1,2}[.,]\d{2}|\d{1,2}[.,]\d{2}|\d{3})$/;
const AREA_WITH_UNIT = /^(\d{1,3}[.,]\d{1,2})\s*m\s?[2²]$/i;
const AREA_BARE = /^\d{1,3}[.,]\d{1,2}$/;
/** Krátký název bez čísel: "hobby", "wc+sk", "galerie". */
const PLAIN_NAME = /^[\p{L}][\p{L}+./ -]{2,23}$/u;

const toNumber = (text: string) => Number(text.replace(',', '.'));

function isShortName(text: string): boolean {
  return text.length <= 28 && text.split(/\s+/).length <= 4;
}

/** "OBÝVACÍ POKOJ" → "Obývací pokoj"; smíšená velikost písmen se nechá být. */
export function tidyRoomName(text: string): string {
  const trimmed = text.trim().replace(/\s+/g, ' ');
  if (!trimmed) return trimmed;
  const letters = trimmed.replace(/[^\p{L}]/gu, '');
  const shouting = letters.length > 2 && letters === letters.toUpperCase();
  if (/^wc\b/i.test(trimmed) && trimmed.length <= 3) return 'WC';
  const base = shouting ? trimmed.toLowerCase() : trimmed;
  return base.charAt(0).toUpperCase() + base.slice(1);
}

/** Najde v textu listu popisky místností. */
export function findRoomLabels(source: PageTextItem[]): RoomLabel[] {
  const items = source
    .map((i) => ({ ...i, str: i.str.trim() }))
    .filter((i) => i.str && Number.isFinite(i.x) && Number.isFinite(i.y) && i.h > 0);
  const used = new Set<number>();
  const sameRow = (a: PageTextItem, b: PageTextItem) => Math.abs(a.y - b.y) < Math.max(a.h, b.h) * 0.6;

  // 1) Legenda místností: řádky "kód, název, plocha" pod sebou ve sloupci.
  const rows: { code: number; name: number; area: number | null }[] = [];
  items.forEach((item, i) => {
    if (!CODE.test(item.str)) return;
    let name = -1;
    items.forEach((other, j) => {
      if (j === i || !sameRow(item, other) || other.x <= item.x || other.x - item.x > 0.12) return;
      if (CODE.test(other.str) || AREA_BARE.test(other.str) || !/\p{L}{2}/u.test(other.str)) return;
      if (name < 0 || other.x < items[name].x) name = j;
    });
    if (name < 0) return;
    let area: number | null = null;
    items.forEach((other, j) => {
      if (j === i || j === name || !sameRow(item, other) || other.x <= items[name].x || other.x - item.x > 0.25) return;
      if (!AREA_BARE.test(other.str) && !AREA_WITH_UNIT.test(other.str)) return;
      if (area === null || other.x < items[area].x) area = j;
    });
    rows.push({ code: i, name, area });
  });
  // Řádek legendy má nad sebou nebo pod sebou další řádky ve stejném sloupci.
  const legendRows = rows.filter((row) =>
    rows.filter((other) => other !== row && Math.abs(items[other.code].x - items[row.code].x) < 0.006).length >= 2);
  const legend = new Map<string, { name: string; areaM2?: number }>();
  for (const row of legendRows) {
    used.add(row.code);
    used.add(row.name);
    if (row.area !== null) used.add(row.area);
    const area = row.area !== null ? toNumber(items[row.area].str.replace(/\s*m\s?[2²]$/i, '')) : NaN;
    legend.set(items[row.code].str, {
      name: items[row.name].str.replace(/\.{2,}$/, '').trim(),
      ...(Number.isFinite(area) && area > 0 ? { areaM2: area } : {}),
    });
  }

  const labels: RoomLabel[] = [];
  const push = (label: RoomLabel) => {
    const twin = labels.find((l) =>
      l.name === label.name && Math.abs(l.x - label.x) < 0.01 && Math.abs(l.y - label.y) < 0.01);
    if (!twin) labels.push(label);
  };

  // 2) Kódy v půdorysu, ke kterým legenda zná název.
  items.forEach((item, i) => {
    if (used.has(i)) return;
    const known = legend.get(item.str);
    if (!known) return;
    used.add(i);
    const name = tidyRoomName(known.name);
    push({
      x: item.x, y: item.y, name, kind: guessRoomKind(known.name, true), code: item.str,
      ...(known.areaM2 ? { areaM2: known.areaM2 } : {}),
    });
  });

  /** Plocha pod názvem ("8,61 m²") a kód nad ním nebo vlevo od něj. */
  const extras = (item: PageTextItem, self: number): { areaM2?: number; code?: string } => {
    const out: { areaM2?: number; code?: string } = {};
    let areaDistance = Infinity;
    let codeDistance = Infinity;
    items.forEach((other, j) => {
      if (j === self || used.has(j)) return;
      const dx = other.x - item.x;
      const dy = other.y - item.y;
      const area = AREA_WITH_UNIT.exec(other.str);
      if (area && dy > 0 && dy <= item.h * 3.5 && Math.abs(dx) < 0.06 && dy < areaDistance) {
        areaDistance = dy;
        out.areaM2 = toNumber(area[1]);
      }
      if (CODE.test(other.str)) {
        const above = dy < 0 && dy >= -item.h * 3 && Math.abs(dx) < 0.04;
        const left = sameRow(item, other) && dx < 0 && dx > -0.08;
        const distance = Math.hypot(dx, dy);
        if ((above || left) && distance < codeDistance) {
          codeDistance = distance;
          out.code = other.str;
        }
      }
    });
    return out;
  };

  // 3) Názvy přímo v půdorysu.
  items.forEach((item, i) => {
    if (used.has(i) || !isShortName(item.str)) return;
    const kind = guessRoomKind(item.str, true);
    if (!kind) return;
    used.add(i);
    push({ x: item.x, y: item.y, name: tidyRoomName(item.str), kind, ...extras(item, i) });
  });

  // 4) Neznámý název hned pod číslem místnosti ("102" a pod tím "hobby").
  const known = labels.filter((l) => l.code).map((l) => l.code);
  items.forEach((item, i) => {
    if (used.has(i) || !/^\d{3}$|^\d\.\d{2}$/.test(item.str) || known.includes(item.str)) return;
    let below = -1;
    items.forEach((other, j) => {
      if (j === i || used.has(j) || !PLAIN_NAME.test(other.str)) return;
      const dy = other.y - item.y;
      if (dy <= 0 || dy > item.h * 3 || Math.abs(other.x - item.x) > 0.03) return;
      if (below < 0 || dy < items[below].y - item.y) below = j;
    });
    // Aspoň jeden další popisek musí být skutečná místnost, jinak jde o kóty a poznámky.
    if (below < 0 || labels.length === 0) return;
    used.add(below);
    push({ x: items[below].x, y: items[below].y, name: tidyRoomName(items[below].str), kind: null, code: item.str });
  });

  return labels;
}

/** Popisky po otočení listu o násobek 90° ve směru hodinových ručiček. */
export function rotateRoomLabels(labels: RoomLabel[], rotation: number): RoomLabel[] {
  const turns = ((Math.round(rotation / 90) % 4) + 4) % 4;
  return labels.map((label) => {
    let { x, y } = label;
    for (let k = 0; k < turns; k++) [x, y] = [1 - y, x];
    return { ...label, x, y };
  });
}

/** Leží bod uvnitř obrysu? */
export function pointInOutline(points: { x: number; y: number }[], x: number, y: number): boolean {
  let hit = false;
  for (let i = 0, j = points.length - 1; i < points.length; j = i++) {
    const a = points[i];
    const b = points[j];
    if ((a.y > y) !== (b.y > y) && x < ((b.x - a.x) * (y - a.y)) / (b.y - a.y) + a.x) hit = !hit;
  }
  return hit;
}

/** Která místnost má před kterou přednost, když jich v jedné ploše leží víc. */
const KIND_PRIORITY: RoomKind[] = [
  'living', 'kitchen', 'dining', 'bedroom', 'kids', 'office', 'bathroom', 'garage',
  'hall', 'stairs', 'wc', 'utility', 'laundry', 'closet', 'pantry', 'terrace', 'other',
];

export interface LabelledRooms<T> {
  /** Místnosti, které do domu patří, s názvem a typem z popisků. */
  rooms: { room: T; name: string | null; kind: RoomKind | null; areaM2: number | null; labels: number }[];
  /** Popisky, které neleží v žádné nalezené místnosti. */
  missing: RoomLabel[];
}

/** Vzdálenost bodu od obrysu (0, když leží uvnitř). */
export function distanceToOutline(points: { x: number; y: number }[], x: number, y: number, aspect: number): number {
  if (pointInOutline(points, x, y)) return 0;
  let best = Infinity;
  for (let i = 0, j = points.length - 1; i < points.length; j = i++) {
    const ax = points[j].x * aspect; const ay = points[j].y;
    const bx = points[i].x * aspect; const by = points[i].y;
    const px = x * aspect;
    const len = (bx - ax) ** 2 + (by - ay) ** 2;
    const t = len === 0 ? 0 : Math.max(0, Math.min(1, ((px - ax) * (bx - ax) + (y - ay) * (by - ay)) / len));
    best = Math.min(best, Math.hypot(px - (ax + t * (bx - ax)), y - (ay + t * (by - ay))));
  }
  return best;
}

export interface LabelOptions {
  /** Poměr stran listu (šířka / výška), aby se vzdálenosti měřily stejně oběma směry. */
  aspectRatio: number;
  /** Jeden metr v poměru k výšce listu. */
  meter: number;
}

/**
 * Přiřadí popisky k nalezeným plochám. Plocha bez popisku zůstane jen tehdy,
 * když sousedí s popsanou místností (nebo s plochou, která s ní sousedí):
 * kótovací řetězce, rohové razítko a tabulky kolem půdorysu tím vypadnou.
 * Bez popisků se nic nevyřazuje.
 */
export function labelRooms<T extends { points: { x: number; y: number }[]; center: { x: number; y: number } }>(
  rooms: T[], labels: RoomLabel[], opts: LabelOptions,
): LabelledRooms<T> {
  const plain = () => rooms.map((room) => ({ room, name: null, kind: null, areaM2: null, labels: 0 }));
  if (labels.length === 0) return { rooms: plain(), missing: [] };
  const aspect = opts.aspectRatio > 0 ? opts.aspectRatio : 1;
  // Popisek těsně vedle obrysu (ve výseči dveří, na čáře) patří nejbližší místnosti.
  const near = opts.meter * 0.6;
  const owner = labels.map((label) => {
    let best = -1;
    let bestDistance = near;
    rooms.forEach((room, r) => {
      const d = distanceToOutline(room.points, label.x, label.y, aspect);
      if (d < bestDistance || (d === 0 && bestDistance > 0)) { bestDistance = d; best = r; }
    });
    return best;
  });
  const missing = labels.filter((_, i) => owner[i] < 0);
  const labelled = rooms.map((_, r) => labels.filter((_, i) => owner[i] === r));
  if (labelled.every((list) => list.length === 0)) return { rooms: plain(), missing };

  // Sousedství: obdélníky kolem místností se po rozšíření o tloušťku stěny překrývají.
  const reach = opts.meter * 0.8;
  const boxes = rooms.map((room) => {
    let minX = Infinity; let maxX = -Infinity; let minY = Infinity; let maxY = -Infinity;
    for (const p of room.points) {
      minX = Math.min(minX, p.x * aspect); maxX = Math.max(maxX, p.x * aspect);
      minY = Math.min(minY, p.y); maxY = Math.max(maxY, p.y);
    }
    return { minX, maxX, minY, maxY };
  });
  const touches = (a: number, b: number) =>
    boxes[a].minX - reach <= boxes[b].maxX && boxes[b].minX - reach <= boxes[a].maxX
    && boxes[a].minY - reach <= boxes[b].maxY && boxes[b].minY - reach <= boxes[a].maxY;
  const keep = labelled.map((list) => list.length > 0);
  for (let changed = true; changed;) {
    changed = false;
    for (let r = 0; r < rooms.length; r++) {
      if (keep[r]) continue;
      if (rooms.some((_, other) => keep[other] && touches(r, other))) { keep[r] = true; changed = true; }
    }
  }

  const out: LabelledRooms<T>['rooms'] = [];
  rooms.forEach((room, r) => {
    if (!keep[r]) return;
    const mine = [...labelled[r]].sort((a, b) =>
      KIND_PRIORITY.indexOf(a.kind ?? 'other') - KIND_PRIORITY.indexOf(b.kind ?? 'other'));
    if (mine.length === 0) { out.push({ room, name: null, kind: null, areaM2: null, labels: 0 }); return; }
    const names = [...new Set(mine.map((l) => l.name))];
    const areas = mine.map((l) => l.areaM2).filter((v): v is number => typeof v === 'number');
    out.push({
      room,
      name: names.slice(0, 2).join(' + '),
      kind: mine[0].kind,
      areaM2: areas.length > 0 ? areas.reduce((sum, v) => sum + v, 0) : null,
      labels: mine.length,
    });
  });
  return { rooms: out, missing };
}

/** Tvar položky textu z pdf.js, jen to, co je potřeba. */
export interface PdfTextLike {
  str?: string;
  transform?: number[];
  width?: number;
}

/**
 * Položky textu strany PDF převede na středy textů v poměru k listu.
 * `toViewport` je převod bodu PDF na bod stránky bez zvětšení
 * (viewport.convertToViewportPoint), `pageWidth` a `pageHeight` její rozměr.
 */
export function pageTextItems(
  items: PdfTextLike[],
  toViewport: (x: number, y: number) => number[],
  pageWidth: number,
  pageHeight: number,
): PageTextItem[] {
  const out: PageTextItem[] = [];
  if (!(pageWidth > 0) || !(pageHeight > 0)) return out;
  for (const item of items) {
    const str = item.str?.trim();
    const t = item.transform;
    if (!str || !t || t.length < 6) continue;
    const [a, b, c, d, e, f] = t;
    const along = Math.hypot(a, b) || 1;
    const up = Math.hypot(c, d) || 1;
    const half = (item.width ?? 0) / 2;
    // Střed textu: polovina délky po směru psaní a polovina výšky písma kolmo.
    const cx = e + (a / along) * half + (c / up) * (up / 2);
    const cy = f + (b / along) * half + (d / up) * (up / 2);
    const [x, y] = toViewport(cx, cy);
    out.push({ str, x: x / pageWidth, y: y / pageHeight, h: up / pageHeight });
  }
  return out;
}
