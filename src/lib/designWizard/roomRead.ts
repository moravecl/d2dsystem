/**
 * Celé čtení místností z výkresu v jednom kroku: obrysy z obrázku, názvy a
 * typy z popisků v textu PDF a dohledání místností, které mají popisek, ale
 * napoprvé se nenašly.
 *
 * Čisté funkce bez prohlížeče, aby šly zkoušet na skutečných výkresech.
 */
import {
  boldLines, detectRooms, detectRoomsAt, shrinkKeepingInk, squeezeRoomsAt,
  type DetectedRoom, type GrayImage, type Pt,
} from './roomDetect';
import { distanceToOutline, labelRooms, pointInOutline, type RoomLabel } from './roomLabels';
import { guessRoomKind, type RoomKind } from './roomStandards';

/** Delší strana obrázku, na kterém se místnosti hledají. */
export const DETECT_LONG_SIDE = 1600;

export interface DetectImages {
  gray: GrayImage;
  /** Jen tlusté čáry (stěny), když je výkres kreslí zřetelně tlustší než zbytek. */
  bold: GrayImage | null;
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
  return { gray: shrinkKeepingInk(full, factor), bold: strong ? shrinkKeepingInk(strong, factor) : null };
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
  /** Popisky, ke kterým se místnost najít nepodařila. */
  missing: RoomLabel[];
}

export interface ReadOptions {
  pxPerM: number;
  maxDoorM: number;
  labels?: RoomLabel[];
}

/**
 * Najde místnosti, pojmenuje je podle popisků a dohledá ty, které chybí.
 *
 * Tlusté čáry ve výkresu bývají stěny, ale u výkresu elektroinstalace jsou to
 * kabely a značky. Když jsou k dispozici popisky a první čtení (tlusté čáry =
 * stěny) je všechny neumístí, zkusí se výkres přečíst i jako tenké čáry a
 * vyhraje čtení, které sedí na víc popisků.
 */
export function readRooms(images: DetectImages, opts: ReadOptions): ReadResult {
  const first = readOnce(images, opts, false);
  const labels = opts.labels ?? [];
  if (first.wallStyle === 'lines' || labels.length < 2) return first;
  const score = (result: ReadResult) => result.rooms.filter((room) => {
    if (!room.name) return false;
    if (!room.labelAreaM2) return true;
    const m2 = room.areaPx / (opts.pxPerM * opts.pxPerM);
    return Math.abs(m2 / room.labelAreaM2 - 1) <= 0.3;
  }).length;
  const firstScore = score(first);
  if (firstScore >= labels.length) return first;
  const second = readOnce(images, opts, true);
  return score(second) > firstScore ? second : first;
}

function readOnce(images: DetectImages, opts: ReadOptions, forceLines: boolean): ReadResult {
  const { gray, bold } = images;
  const labels = opts.labels ?? [];
  const detectOpts = { pxPerM: opts.pxPerM, maxDoorM: opts.maxDoorM, bold, forceLines };
  const aspect = gray.width / gray.height;
  const meter = opts.pxPerM / gray.height;
  const result = detectRooms(gray, detectOpts);
  const picked = labelRooms(result.rooms, labels, { aspectRatio: aspect, meter });

  const rooms: ReadRoom[] = [];
  // Index místnosti z detectRooms → index ve výsledku; vyřazené chybí.
  const remap = new Map<number, number>();
  for (const item of picked.rooms) {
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
