/**
 * Z místností a zadání udělá značky do návrhu: pro každou místnost spočítá
 * kusy podle standardu a rozmístí je. Výsledkem jsou řádky pro tabulku
 * project_design_elements; zápis do databáze dělá stránka průvodce.
 */
import type { Floor, Room } from '../../hooks/useProjectState';
import { polygonAreaM2 } from '../../components/catalog/floorplan/geometry';
import { drawingWidthM } from './drawingScale';
import { placeRoomItems } from './roomPlacement';
import {
  defaultWindowCount,
  isRoomKind,
  isStandardLevel,
  roomItems,
  type DesignBrief,
  type RoomInput,
  type RoomItem,
} from './roomStandards';

/** Značka, kterou rozmístil průvodce, se pozná podle params.wizard. */
export const WIZARD_PARAM = 'wizard';

export function floorAspectRatio(floor: Pick<Floor, 'imageWidth' | 'imageHeight' | 'scale'>): number {
  if (floor.imageWidth && floor.imageHeight) return floor.imageWidth / floor.imageHeight;
  return floor.scale?.aspectRatio && floor.scale.aspectRatio > 0 ? floor.scale.aspectRatio : 1;
}

/** Plocha místnosti v m²; bez měřítka null. */
export function roomAreaM2(room: Pick<Room, 'points'>, floor: Pick<Floor, 'scale' | 'imageWidth' | 'imageHeight'>): number | null {
  if (!floor.scale || room.points.length < 3) return null;
  const area = polygonAreaM2(room.points, { ...floor.scale, aspectRatio: floorAspectRatio(floor) });
  return area > 0 ? area : null;
}

/** Počet oken: ručně zadaný, jinak zakreslená okna, jinak odhad podle typu místnosti. */
export function roomWindowCount(room: Pick<Room, 'windowCount' | 'wizardWindows' | 'wizardKind'>): number {
  if (typeof room.windowCount === 'number') return room.windowCount;
  if (room.wizardWindows) return room.wizardWindows.length;
  return defaultWindowCount(isRoomKind(room.wizardKind) ? room.wizardKind : null);
}

/** Vstup pro výpočet standardu z uložené místnosti. */
export function roomInput(room: Room, floor: Pick<Floor, 'scale' | 'imageWidth' | 'imageHeight'>): RoomInput {
  const kind = isRoomKind(room.wizardKind) ? room.wizardKind : null;
  return {
    kind,
    level: isStandardLevel(room.wizardLevel) ? room.wizardLevel : null,
    areaM2: roomAreaM2(room, floor),
    windowCount: roomWindowCount(room),
    overrides: room.wizardCounts ?? null,
  };
}

export function itemsForRoom(room: Room, floor: Pick<Floor, 'scale' | 'imageWidth' | 'imageHeight'>, brief: DesignBrief): RoomItem[] {
  return roomItems(roomInput(room, floor), brief);
}

export interface WizardElementRow {
  element_type_id: string;
  floor_id: string;
  room_id: string;
  x: number;
  y: number;
  rotation: number;
  label: null;
  note: null;
  circuit_id: null;
  mounting_height: null;
  quantity: 1;
  params: Record<string, unknown>;
  sort_order: number;
}

export interface WizardBuildResult {
  rows: WizardElementRow[];
  /** Značky ze standardu, pro které v systému není typ prvku: klíč → počet kusů. */
  missing: Map<string, number>;
}

export function buildWizardElements(
  floors: Floor[],
  brief: DesignBrief,
  typeIdBySymbol: ReadonlyMap<string, string>,
  firstSortOrder = 0,
): WizardBuildResult {
  const rows: WizardElementRow[] = [];
  const missing = new Map<string, number>();
  let sort = firstSortOrder;
  for (const floor of floors) {
    const aspectRatio = floorAspectRatio(floor);
    const metersPerUnit = drawingWidthM(floor.scale ? { ...floor.scale, aspectRatio } : null);
    for (const room of floor.rooms ?? []) {
      if (room.points.length < 3) continue;
      const items = itemsForRoom(room, floor, brief).filter((item) => item.qty > 0);
      const placeable = items.filter((item) => {
        if (typeIdBySymbol.has(item.symbol)) return true;
        missing.set(item.symbol, (missing.get(item.symbol) ?? 0) + item.qty);
        return false;
      });
      const placed = placeRoomItems({ points: room.points, doors: room.doors, windows: room.wizardWindows }, placeable, { aspectRatio, metersPerUnit });
      for (const p of placed) {
        rows.push({
          element_type_id: typeIdBySymbol.get(p.symbol) as string,
          floor_id: floor.id,
          room_id: room.id,
          x: p.x,
          y: p.y,
          rotation: p.rotation,
          label: null,
          note: null,
          circuit_id: null,
          mounting_height: null,
          quantity: 1,
          params: { [WIZARD_PARAM]: true },
          sort_order: sort++,
        });
      }
    }
  }
  return { rows, missing };
}
