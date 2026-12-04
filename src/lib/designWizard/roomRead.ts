/**
 * Celé čtení místností z výkresu v jednom kroku: obrysy z obrázku, názvy a
 * typy z popisků v textu PDF a dohledání místností, které mají popisek, ale
 * napoprvé se nenašly.
 *
 * Čisté funkce bez prohlížeče, aby šly zkoušet na skutečných výkresech.
 */
import {
  boldLines, detectRooms, detectRoomsAt, shrinkKeepingInk, squeezeRoomsAt,
  type DetectedRoom, type DetectResult, type GrayImage, type Pt,
} from './roomDetect';
import { distanceToOutline, labelRooms, pointInOutline, type LabelledRooms, type RoomLabel } from './roomLabels';
import { guessRoomKind, type RoomKind } from './roomStandards';
import { doubleLineWalls } from './wallBodies';

/** Delší strana obrázku, na kterém se místnosti hledají. */
export const DETECT_LONG_SIDE = 1600;

export interface DetectImages {
  gray: GrayImage;
  /** Jen tlusté čáry (stěny), když je výkres kreslí zřetelně tlustší než zbytek. */
  bold: GrayImage | null;
  /** Velký obrázek před zmenšením; hledají se v něm stěny kreslené dvěma čarami. */
  full?: GrayImage;
  factor?: number;
  /** Naposledy spočítané stěny ze dvou čar a měřítko, pro které platí. */
  bodies?: { pxPerM: number; walls: GrayImage | null };
}

/** O kolik se má podklad před hledáním zvětšit a pak zmenšit, aby tenké čáry nezmizely. */
export function detectSizes(width: number, height: number): { width: number; height: number; factor: number } {
  const long = Math.max(width, height, 1);
  const ratio = Math.min(1, DETECT_LONG_SIDE / long);
  const factor = Math.max(1, Math.min(3, Math.floor(long / DETECT_LONG_SIDE)));
  return {
    width: Math.max(1, Math.round(width * ratio)) * factor,
    height: Math.max(1, Math.round(height * ratio)) * factor,
    factor,
  };
}

/** Z obrázku ve velikosti z `detectSizes` připraví obrázek pro hledání a masku stěn. */
export function prepareDetectImages(full: GrayImage, factor: number): DetectImages {
  const strong = boldLines(full);
  return { gray: shrinkKeepingInk(full, factor), bold: strong ? shrinkKeepingInk(strong, factor) : null, full, factor };
}

/** Stěny kreslené dvěma tenkými čarami (viz wallBodies), ve velikosti obrázku pro hledání. */
export function doubleLineImage(images: DetectImages, pxPerM: number): GrayImage | null {
  if (!images.full || !images.factor) return null;
  if (images.bodies && images.bodies.pxPerM === pxPerM) return images.bodies.walls;
  const found = doubleLineWalls(images.full, pxPerM * images.factor);
  const walls = found ? shrinkKeepingInk(found, images.factor) : null;
  images.bodies = { pxPerM, walls };
  return walls;
}

export interface ReadRoom {
  points: Pt[];
  center: Pt;
  areaPx: number;
  /** Název z popisku ve výkresu. */
  name: string | null;
  kind: RoomKind | null;
  /** Plocha uvedená ve výkresu u popisku. */
  labelAreaM2: number | null;
  /** Dohledaná podle popisku, ne v prvním průchodu; okna u ní nejsou vyčtená. */
  seeded: boolean;
}

export interface ReadOpening {
  x: number;
  y: number;
  widthPx: number;
}

export interface ReadResult {
  rooms: ReadRoom[];
  /** Dveře a místnosti, kterým patří (indexy do `rooms`). */
  doors: (ReadOpening & { rooms: number[] })[];
  windows: (ReadOpening & { room: number })[];
  wallStyle: 'solid' | 'lines';
  /** Kolik místností dostalo název z popisku. */
  named: number;
  /** Výkres se četl jako tenké čáry, přestože má i tlusté (viz DetectOptions.forceLines). */
  forceLines: boolean;
  /** Obrázek stěn, podle kterého se četlo (tlusté čáry, nebo stěny ze dvou čar); null = žádný. */
  walls: GrayImage | null;
  /** Popisky, ke kterým se místnost najít nepodařila. */
  missing: RoomLabel[];
}

export interface ReadOptions {
  pxPerM: number;
  maxDoorM: number;
  labels?: RoomLabel[];
  /** Ručně nakreslené stěny (viz drawnWalls) ve velikosti obrázku pro hledání. */
  drawn?: GrayImage | null;
}

/** Nejmenší plocha, která u místnosti daného typu ještě dává smysl (m²). */
function smallestSensible(kind: RoomKind | null): number {
  if (kind === 'wc') return 0.8;
  if (kind === 'closet' || kind === 'pantry' || kind === 'utility' || kind === 'laundry') return 1;
  if (kind === 'hall' || kind === 'stairs') return 2;
  if (kind === 'bathroom') return 2.5;
  return 5;
}

/** První krok čtení: plochy z obrázku a popisky, které do nich padly. */
interface Base {
  walls: GrayImage | null;
  forceLines: boolean;
  found: DetectResult;
  picked: LabelledRooms<DetectedRoom>;
}

function detectOptions(images: DetectImages, opts: ReadOptions, base: { walls: GrayImage | null; forceLines: boolean }) {
  return {
    pxPerM: opts.pxPerM, maxDoorM: opts.maxDoorM, bold: base.walls, forceLines: base.forceLines,
    doubleLine: base.walls !== null && base.walls !== images.bold,
    drawn: opts.drawn ?? null,
  };
}

function readBase(images: DetectImages, opts: ReadOptions, walls: GrayImage | null, forceLines: boolean): Base {
  const { gray } = images;
  const found = detectRooms(gray, detectOptions(images, opts, { walls, forceLines }));
  const picked = labelRooms(found.rooms, opts.labels ?? [], {
    aspectRatio: gray.width / gray.height, meter: opts.pxPerM / gray.height,
  });
  return { walls, forceLines, found, picked };
}

/**
 * Jak dobře čtení sedí na popisky: kolik pojmenovaných místností má rozumnou
 * plochu (podle legendy, a kde plocha v legendě není, podle typu místnosti),
 * kolik popisků v nich leží, jak přesně plochy sedí na legendu (`match`, za
 * každou místnost 0 až 1) a jak velkou plochu dohromady zabírají. Kousek
 * místnosti odříznutý obloukem dveří nebo značkou tak prohraje s celou
 * místností a dvě místnosti slité do jedné s těmi samými dvěma zvlášť.
 */
function fit(base: Base, pxPerM: number): { labels: number; match: number; area: number } {
  let labels = 0;
  let match = 0;
  let area = 0;
  for (const item of base.picked.rooms) {
    if (!item.name) continue;
    const m2 = item.room.areaPx / (pxPerM * pxPerM);
    const kind = item.kind ?? guessRoomKind(item.name);
    const off = item.areaM2 ? Math.abs(m2 / item.areaM2 - 1) / 0.3 : m2 >= smallestSensible(kind) ? 0 : 2;
    if (off > 1) continue;
    labels += item.labels;
    match += 1 - off;
    area += m2;
  }
  return { labels, match, area };
}

/**
 * Najde místnosti, pojmenuje je podle popisků a dohledá ty, které chybí.
 *
 * Výkres jde číst třemi způsoby a předem se nepozná, který je správný:
 * 1. tlusté čáry jsou stěny (stavební výkres),
 * 2. stěny jsou dvojice tenkých čar (výkres elektroinstalace; tlusté čáry jsou
 *    tam kabely, které vedou i přes dveře),
 * 3. stěna je každá čára (jednoduchý náčrt).
 * Když jsou k dispozici popisky místností, vyhraje čtení, které na ně sedí
 * nejlíp. Bez popisků vyhraje to, které najde větší plochu místností.
 */
export function readRooms(images: DetectImages, opts: ReadOptions): ReadResult {
  const labels = opts.labels ?? [];
  const first = readBase(images, opts, images.bold, false);
  const bodies = () => doubleLineImage(images, opts.pxPerM);
  if (labels.length < 2) {
    // Čtení po jednotlivých čarách rozseká místnosti na kousky; stěny ze dvou
    // čar, když ve výkresu jsou, dávají celé místnosti.
    if (first.found.wallStyle === 'solid') return finish(images, opts, first);
    const walls = bodies();
    if (!walls) return finish(images, opts, first);
    const second = readBase(images, opts, walls, false);
    const total = (base: Base) => base.found.rooms.reduce((sum, room) => sum + room.areaPx, 0);
    return finish(images, opts, second.found.rooms.length >= 2 && total(second) > total(first) ? second : first);
  }

  const firstFit = fit(first, opts.pxPerM);
  // Stavební výkres se silnými stěnami, na který popisky sedí: dál se nehledá.
  if (first.found.wallStyle === 'solid' && firstFit.labels >= labels.length * 0.5) return finish(images, opts, first);
  let best = first;
  let bestFit = firstFit;
  const consider = (base: Base) => {
    const f = fit(base, opts.pxPerM);
    const better = Math.abs(f.match - bestFit.match) > 0.25 ? f.match > bestFit.match : f.area > bestFit.area;
    if (better) { best = base; bestFit = f; }
  };
  const walls = bodies();
  if (walls) consider(readBase(images, opts, walls, false));
  if (first.found.wallStyle === 'solid' && bestFit.labels < labels.length * 0.5) consider(readBase(images, opts, null, true));
  return finish(images, opts, best);
}

/** Druhý krok: dohledání místností podle popisků, dveře a okna. */
function finish(images: DetectImages, opts: ReadOptions, base: Base): ReadResult {
  const { gray } = images;
  const { forceLines, picked } = base;
  const result = base.found;
  const detectOpts = detectOptions(images, opts, base);
  const aspect = gray.width / gray.height;
  const meter = opts.pxPerM / gray.height;

  const rooms: ReadRoom[] = [];
  // Index místnosti z detectRooms → index ve výsledku; vyřazené chybí.
  const remap = new Map<number, number>();
  // Schodiště se dvěma rameny dělí středová zeď a ramena spojuje jen podesta,
  // která vypadá jako průchod. Malá plocha bez popisku, ze které se dá projít
  // na schodiště, je proto jeho druhé rameno, ne další místnost.
  const kindOf = new Map<number, RoomKind | null>();
  for (const item of picked.rooms) {
    kindOf.set(result.rooms.indexOf(item.room), item.name ? item.kind ?? guessRoomKind(item.name) : null);
  }
  const secondFlight = (item: (typeof picked.rooms)[number]): boolean => {
    if (item.name || item.room.areaPx > 4 * opts.pxPerM * opts.pxPerM) return false;
    const index = result.rooms.indexOf(item.room);
    const next = result.doors
      .filter((door) => door.a === index || door.b === index)
      .map((door) => (door.a === index ? door.b : door.a))
      .filter((other) => kindOf.has(other));
    return next.some((other) => kindOf.get(other) === 'stairs');
  };
  for (const item of picked.rooms) {
    if (secondFlight(item)) continue;
    remap.set(result.rooms.indexOf(item.room), rooms.length);
    rooms.push({
      points: item.room.points, center: item.room.center, areaPx: item.room.areaPx,
      name: item.name, kind: item.kind ?? (item.name ? guessRoomKind(item.name) : null),
      labelAreaM2: item.areaM2, seeded: false,
    });
  }

  // Místnosti, které mají popisek, ale nenašly se (vytekly otevřeným průchodem,
  // jsou úzké, splynuly s venkem): zkusí se znovu od popisku.
  const missing: RoomLabel[] = [];
  if (picked.missing.length > 0) {
    const minSeedPx = opts.pxPerM * opts.pxPerM;
    const usable = (seed: DetectedRoom | null): seed is DetectedRoom =>
      seed !== null && seed.areaPx >= minSeedPx && !rooms.some((room) =>
        pointInOutline(room.points, seed.center.x, seed.center.y) || pointInOutline(seed.points, room.center.x, room.center.y));
    const add = (label: RoomLabel, seed: DetectedRoom) => rooms.push({
      points: seed.points, center: seed.center, areaPx: seed.areaPx,
      name: label.name, kind: label.kind ?? guessRoomKind(label.name),
      labelAreaM2: label.areaM2 ?? null, seeded: true,
    });
    const seeds = detectRoomsAt(gray, picked.missing.map((l) => ({ x: l.x, y: l.y })), detectOpts);
    const left: RoomLabel[] = [];
    picked.missing.forEach((label, i) => {
      const seed = seeds[i];
      if (usable(seed)) add(label, seed); else left.push(label);
    });
    // Co stále chybí, zkusí se se zúženým prostorem (jen u výkresu se silnými stěnami).
    const squeezed = result.wallStyle === 'solid' && left.length > 0
      ? squeezeRoomsAt(
        gray, left.map((l) => ({ x: l.x, y: l.y })), detectOpts,
        left.map((l) => l.areaM2), rooms.map((room) => room.center),
      )
      : left.map(() => null);
    left.forEach((label, i) => {
      const seed = squeezed[i];
      if (usable(seed)) add(label, seed); else missing.push(label);
    });
  }

  // Dveře patří i dohledané místnosti, když leží u její stěny.
  const reach = meter * 0.45;
  const doors: ReadResult['doors'] = [];
  for (const door of result.doors) {
    const owners = [door.a, door.b]
      .map((index) => (index >= 0 ? remap.get(index) : undefined))
      .filter((index): index is number => index !== undefined);
    rooms.forEach((room, index) => {
      if (!room.seeded || owners.includes(index)) return;
      if (distanceToOutline(room.points, door.x, door.y, aspect) <= reach) owners.push(index);
    });
    if (owners.length > 0) doors.push({ x: door.x, y: door.y, widthPx: door.widthPx, rooms: owners });
  }
  // Dohledaná místnost v prvním průchodu nebyla, takže její dveře nikdo
  // nepotvrdil: vezmou se mezery s nakresleným křídlem, které leží v její stěně.
  const sameSpot = meter * 0.5;
  for (const gap of result.gaps) {
    rooms.forEach((room, index) => {
      if (!room.seeded || distanceToOutline(room.points, gap.x, gap.y, aspect) > reach) return;
      const known = doors.find((d) => Math.hypot((d.x - gap.x) * aspect, d.y - gap.y) < sameSpot);
      if (!known) doors.push({ x: gap.x, y: gap.y, widthPx: gap.widthPx, rooms: [index] });
      else if (!known.rooms.includes(index)) known.rooms.push(index);
    });
  }
  const windows: ReadResult['windows'] = [];
  for (const win of result.windows) {
    const room = remap.get(win.room);
    if (room !== undefined) windows.push({ x: win.x, y: win.y, widthPx: win.widthPx, room });
  }

  return {
    rooms, doors, windows, wallStyle: result.wallStyle,
    named: rooms.filter((room) => room.name).length,
    forceLines,
    walls: forceLines ? null : base.walls,
    missing,
  };
}

/** Název z popisku, který leží uvnitř obrysu (pro místnost přidanou klepnutím). */
export function labelInside(points: Pt[], labels: RoomLabel[] | null | undefined): RoomLabel | null {
  return (labels ?? []).find((label) => pointInOutline(points, label.x, label.y)) ?? null;
}

/** Jména místností bez opakování: druhá "Pokoj" bude "Pokoj 2". */
export function uniqueRoomNames(names: (string | null)[]): string[] {
  const taken = new Set<string>();
  let auto = 0;
  return names.map((name) => {
    let out: string;
    if (!name) {
      do { auto += 1; out = `Místnost ${auto}`; } while (taken.has(out));
    } else {
      out = name;
      for (let n = 2; taken.has(out); n++) out = `${name} ${n}`;
    }
    taken.add(out);
    return out;
  });
}
