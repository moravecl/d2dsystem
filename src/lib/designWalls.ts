/**
 * Stěny v půdorysném návrháři a standardy projektu, které se z nich a ze
 * značek odvozují: z jakého materiálu stěna je (a tím jaká krabice do ní
 * patří) a v jaké výšce se osazují vypínače a zásuvky.
 *
 * Stěna je lomená čára nakreslená přes stěnu ve výkresu. Kreslí se jen
 * stěny, které se liší od výchozího materiálu projektu. Čistá logika bez
 * Reactu a bez databáze.
 */
import type { PaletteDiscipline } from './designDisciplines';

export interface WallPoint { x: number; y: number }

// ===== Materiál stěny a druh krabice ========================================

export type WallKind = 'masonry' | 'airtight' | 'hollow' | 'fire';

export const WALL_KINDS: { id: WallKind; name: string; box: string; hint: string; color: string }[] = [
  { id: 'masonry', name: 'Zděná stěna', box: 'klasická do zdi', hint: 'Cihla, beton, pórobeton', color: '#f59e0b' },
  { id: 'airtight', name: 'Zděná stěna, těsná', box: 'těsná do zdi', hint: 'Obvodová stěna s požadavkem na vzduchotěsnost', color: '#06b6d4' },
  { id: 'hollow', name: 'Dutá stěna', box: 'do dutých stěn', hint: 'Sádrokarton, dřevostavba, předstěna', color: '#22c55e' },
  { id: 'fire', name: 'Protipožární stěna', box: 'protipožární', hint: 'Stěna s požární odolností', color: '#ef4444' },
];

export const DEFAULT_WALL_KIND: WallKind = 'masonry';

/** Největší násobnost krabice (krabice pro pětirámeček). */
export const MAX_GANG = 5;

const WALL_KIND_IDS = new Set<string>(WALL_KINDS.map((k) => k.id));

export function isWallKind(value: unknown): value is WallKind {
  return typeof value === 'string' && WALL_KIND_IDS.has(value);
}

export function wallKindName(kind: WallKind): string {
  return WALL_KINDS.find((k) => k.id === kind)?.name ?? kind;
}

export function wallKindColor(kind: WallKind): string {
  return WALL_KINDS.find((k) => k.id === kind)?.color ?? '#94a3b8';
}

/** Druh krabice slovy, například "do dutých stěn". */
export function boxKindName(kind: WallKind): string {
  return WALL_KINDS.find((k) => k.id === kind)?.box ?? kind;
}

/** Popis krabice pro řádek výkazu: druh a násobnost, například "do dutých stěn, 3násobná". */
export function boxLabel(kind: WallKind, gang: number): string {
  return gang > 1 ? `${boxKindName(kind)}, ${gang}násobná` : boxKindName(kind);
}

// ===== Nakreslené stěny =====================================================

export interface FloorWall {
  id: string;
  /** Lomená čára v poměru k listu (0 až 1 v obou osách). */
  points: WallPoint[];
  kind: WallKind;
}

/** Bezpečné načtení stěn patra z uložených dat; cokoli neplatného se zahodí. */
export function parseWalls(value: unknown): FloorWall[] {
  if (!Array.isArray(value)) return [];
  const out: FloorWall[] = [];
  for (const item of value) {
    if (!item || typeof item !== 'object') continue;
    const raw = item as Record<string, unknown>;
    if (typeof raw.id !== 'string' || !raw.id || !isWallKind(raw.kind) || !Array.isArray(raw.points)) continue;
    const points: WallPoint[] = [];
    for (const p of raw.points as unknown[]) {
      if (!p || typeof p !== 'object') continue;
      const { x, y } = p as Record<string, unknown>;
      if (typeof x === 'number' && typeof y === 'number' && Number.isFinite(x) && Number.isFinite(y)) points.push({ x, y });
    }
    if (points.length >= 2) out.push({ id: raw.id, points, kind: raw.kind });
  }
  return out;
}

/** Vzdálenost bodu od úsečky v jednotkách šířky listu (`ar` = šířka / výška listu). */
function distanceToSegment(p: WallPoint, a: WallPoint, b: WallPoint, ar: number): number {
  const dx = b.x - a.x;
  const dy = (b.y - a.y) / ar;
  const px = p.x - a.x;
  const py = (p.y - a.y) / ar;
  const len = dx * dx + dy * dy;
  const t = len === 0 ? 0 : Math.max(0, Math.min(1, (px * dx + py * dy) / len));
  return Math.hypot(px - dx * t, py - dy * t);
}

/** Nejbližší nakreslená stěna do vzdálenosti `reach`; null, když žádná není. */
export function nearestWall(walls: FloorWall[], p: WallPoint, ar = 1, reach = Infinity): { wall: FloorWall; distance: number } | null {
  let best: { wall: FloorWall; distance: number } | null = null;
  for (const wall of walls) {
    for (let i = 1; i < wall.points.length; i++) {
      const distance = distanceToSegment(p, wall.points[i - 1], wall.points[i], ar);
      if (distance <= reach && (!best || distance < best.distance)) best = { wall, distance };
    }
  }
  return best;
}

/** Jak daleko od nakreslené stěny může značka ležet, aby k ní ještě patřila (m). */
export const WALL_REACH_M = 0.6;
/** Totéž u patra bez měřítka: podíl šířky listu. */
export const WALL_REACH_FALLBACK = 0.02;

interface ScaleLike { p1: WallPoint; p2: WallPoint; realDistanceM: number; aspectRatio?: number }

/** Poměr stran listu patra (šířka / výška). */
export function floorAspect(floor: { imageWidth?: number; imageHeight?: number; scale?: ScaleLike }): number {
  if (floor.imageWidth && floor.imageHeight) return floor.imageWidth / floor.imageHeight;
  return floor.scale?.aspectRatio ?? 1;
}

/** Dosah stěny přepočtený na jednotky šířky listu. */
export function wallReach(scale: ScaleLike | undefined, ar: number): number {
  if (!scale || !(scale.realDistanceM > 0)) return WALL_REACH_FALLBACK;
  const calib = Math.hypot(scale.p2.x - scale.p1.x, (scale.p2.y - scale.p1.y) / ar);
  if (!(calib > 0)) return WALL_REACH_FALLBACK;
  return (WALL_REACH_M / scale.realDistanceM) * calib;
}

/**
 * Materiál stěny, na které značka leží: nejbližší nakreslená stěna v dosahu,
 * jinak null (platí výchozí materiál projektu).
 */
export function wallKindAt(
  floor: { walls?: FloorWall[]; imageWidth?: number; imageHeight?: number; scale?: ScaleLike } | undefined,
  p: WallPoint,
): WallKind | null {
  const walls = floor?.walls;
  if (!floor || !walls || walls.length === 0) return null;
  const ar = floorAspect(floor);
  return nearestWall(walls, p, ar, wallReach(floor.scale, ar))?.wall.kind ?? null;
}

// ===== Standardní výšky osazení =============================================

/** Obory značek, pro které se nastavuje standardní výška (cm od podlahy). */
export const HEIGHT_DISCIPLINES: { id: PaletteDiscipline; name: string; suggested: number }[] = [
  { id: 'switches', name: 'Vypínače a ovladače', suggested: 110 },
  { id: 'sockets', name: 'Zásuvky a vývody', suggested: 30 },
  { id: 'data', name: 'Datové zásuvky', suggested: 30 },
  { id: 'loxone', name: 'Ovladače Loxone', suggested: 110 },
];

const HEIGHT_DISCIPLINE_IDS = new Set<string>(HEIGHT_DISCIPLINES.map((d) => d.id));
export const HEIGHT_MAX_CM = 400;

export type StandardHeights = Partial<Record<PaletteDiscipline, number>>;

/** Bezpečné načtení standardních výšek z uložených dat. */
export function parseHeights(value: unknown): StandardHeights {
  const out: StandardHeights = {};
  if (!value || typeof value !== 'object' || Array.isArray(value)) return out;
  for (const [key, raw] of Object.entries(value as Record<string, unknown>)) {
    if (!HEIGHT_DISCIPLINE_IDS.has(key)) continue;
    const cm = typeof raw === 'number' ? raw : Number(raw);
    if (Number.isFinite(cm) && cm > 0 && cm <= HEIGHT_MAX_CM) out[key as PaletteDiscipline] = Math.round(cm);
  }
  return out;
}

/** Výška zadaná textem ("110", "110 cm", "1,1 m") v centimetrech; null, když to není výška. */
export function heightFromText(text: string): number | null {
  const match = /^\s*(\d+(?:[.,]\d+)?)\s*(cm|mm|m)?\s*$/i.exec(text);
  if (!match) return null;
  const value = Number(match[1].replace(',', '.'));
  const unit = (match[2] ?? 'cm').toLowerCase();
  const cm = unit === 'm' ? value * 100 : unit === 'mm' ? value / 10 : value;
  return Number.isFinite(cm) && cm > 0 && cm <= HEIGHT_MAX_CM ? Math.round(cm) : null;
}

export interface MountingHeight {
  /** Text k zobrazení, například "110 cm"; prázdný, když výška není známá. */
  text: string;
  /** Výška je zadaná přímo u značky (liší se od standardu projektu). */
  local: boolean;
}

/**
 * Výška osazení značky: vlastní výška značky má přednost, jinak standard
 * projektu pro její obor.
 */
export function mountingHeightOf(
  own: string | null | undefined, discipline: PaletteDiscipline | null | undefined, heights: StandardHeights,
): MountingHeight {
  const text = (own ?? '').trim();
  if (text) {
    const cm = heightFromText(text);
    return { text: cm !== null ? `${cm} cm` : text, local: true };
  }
  const standard = discipline ? heights[discipline] : undefined;
  return { text: standard ? `${standard} cm` : '', local: false };
}
