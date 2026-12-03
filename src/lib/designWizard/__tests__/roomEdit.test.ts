/** Ruční úprava místnosti: rohy obrysu, dveře a okna na stěnách. */
import { describe, expect, it } from 'vitest';
import type { Room } from '../../../hooks/useProjectState';
import {
  doorPlaces, insertVertex, moveOpening, moveVertex, openingPoint, openingWidthFromCm, removeVertex, twinDoors,
} from '../roomEdit';

/** Čtverec: stěna 0 nahoře, 1 vpravo, 2 dole, 3 vlevo. */
const square = (): Room => ({
  id: 'a', name: 'Pokoj',
  points: [{ x: 0.2, y: 0.2 }, { x: 0.6, y: 0.2 }, { x: 0.6, y: 0.6 }, { x: 0.2, y: 0.6 }],
  doors: [{ id: 'd1', wallIndex: 0, position: 0.75, widthM: 0.8 }, { id: 'd2', wallIndex: 2, position: 0.5, widthM: 0.9 }],
  wizardWindows: [{ id: 'w1', wallIndex: 1, position: 0.5, widthM: 1.2 }],
});

const at = (room: Room, id: string) => {
  const opening = [...(room.doors ?? []), ...(room.wizardWindows ?? [])].find((o) => o.id === id);
  const p = opening ? openingPoint(room, opening) : null;
  return p ? { x: +p.x.toFixed(4), y: +p.y.toFixed(4) } : null;
};

describe('roomEdit', () => {
  it('moves a corner and keeps it on the sheet', () => {
    const moved = moveVertex(square(), 1, { x: 0.7, y: 0.1 });
    expect(moved.points[1]).toEqual({ x: 0.7, y: 0.1 });
    expect(moveVertex(square(), 1, { x: 1.4, y: -0.2 }).points[1]).toEqual({ x: 1, y: 0 });
    expect(moveVertex(square(), 9, { x: 0.5, y: 0.5 }).points).toEqual(square().points);
  });

  it('adds a corner and leaves doors and windows where they were', () => {
    const room = square();
    const made = insertVertex(room, 0, 0.5);
    expect(made?.index).toBe(1);
    const next = made!.room;
    expect(next.points).toHaveLength(5);
    expect(next.points[1]).toEqual({ x: 0.4, y: 0.2 });
    // Dveře d1 ležely za půlkou stěny 0: patří nové stěně 1.
    expect(next.doors?.[0]).toMatchObject({ wallIndex: 1, position: 0.5 });
    expect(next.doors?.[1].wallIndex).toBe(3);
    expect(next.wizardWindows?.[0].wallIndex).toBe(2);
    for (const id of ['d1', 'd2', 'w1']) expect(at(next, id)).toEqual(at(room, id));
    expect(insertVertex(room, 7)).toBeNull();
  });

  it('removes a corner and moves openings to the merged wall', () => {
    const made = insertVertex(square(), 0, 0.5)!.room;
    const back = removeVertex(made, 1);
    expect(back?.points).toEqual(square().points);
    for (const id of ['d1', 'd2', 'w1']) expect(at(back!, id)).toEqual(at(square(), id));

    // Bez rohu 1 vznikne trojúhelník; dveře ze stěny 0 a okno ze stěny 1 skončí na přeponě.
    const triangle = removeVertex(square(), 1);
    expect(triangle?.points).toHaveLength(3);
    expect(triangle?.doors?.[0].wallIndex).toBe(0);
    expect(triangle?.wizardWindows?.[0]).toMatchObject({ wallIndex: 0 });
    expect(triangle?.doors?.[1].wallIndex).toBe(1);
    // První roh: spojená stěna je poslední.
    const first = removeVertex(square(), 0);
    expect(first?.doors?.[0].wallIndex).toBe(2);
    expect(first?.doors?.[1].wallIndex).toBe(1);
    expect(first?.wizardWindows?.[0].wallIndex).toBe(0);
    expect(removeVertex(triangle!, 0)).toBeNull();
  });

  it('slides a door along the walls and around a corner', () => {
    const room = square();
    const door = room.doors![0];
    const top = moveOpening(room, door, { x: 0.3, y: 0.22 });
    expect(top.wallIndex).toBe(0);
    expect(top.position).toBeCloseTo(0.25, 6);
    const right = moveOpening(room, door, { x: 0.62, y: 0.4 });
    expect(right.wallIndex).toBe(1);
    expect(right.position).toBeCloseTo(0.5, 6);
    // Do rohu se střed nedostane.
    expect(moveOpening(room, door, { x: 0.2, y: 0.2 }).position).toBeGreaterThanOrEqual(0.03);
    // Daleko od stěn se nic nemění.
    expect(moveOpening(room, door, { x: 0.9, y: 0.9 }, 1, 0.03)).toBe(door);
  });

  it('reads a width typed in centimetres', () => {
    expect(openingWidthFromCm('90')).toBe(0.9);
    expect(openingWidthFromCm('162,4')).toBe(1.62);
    expect(openingWidthFromCm('5')).toBe(0.4);
    expect(openingWidthFromCm('5000')).toBe(6);
    expect(openingWidthFromCm('abc')).toBeNull();
    expect(openingWidthFromCm('0')).toBeNull();
  });

  it('finds the same door written at the neighbouring room', () => {
    const left = square();
    const right: Room = {
      id: 'b', name: 'Chodba',
      points: [{ x: 0.61, y: 0.2 }, { x: 0.9, y: 0.2 }, { x: 0.9, y: 0.6 }, { x: 0.61, y: 0.6 }],
      doors: [{ id: 'x1', wallIndex: 3, position: 0.5, widthM: 0.8 }, { id: 'x2', wallIndex: 1, position: 0.5, widthM: 0.8 }],
    };
    const shared = { id: 'd3', wallIndex: 1, position: 0.5, widthM: 0.8 };
    left.doors = [...(left.doors ?? []), shared];
    expect(twinDoors([left, right], left, shared)).toEqual([{ roomId: 'b', doorId: 'x1' }]);
    expect(twinDoors([left, right], left, left.doors[0])).toEqual([]);
  });

  it('adds a clicked door to the wall and to the one room behind it', () => {
    const box = (id: string, x1: number, y1: number, x2: number, y2: number): Room => ({
      id, name: id, points: [{ x: x1, y: y1 }, { x: x2, y: y1 }, { x: x2, y: y2 }, { x: x1, y: y2 }],
    });
    // a vlevo, b vpravo za zdí, c pod b: místa u spodního konce zdi se dotýká jen rohem.
    const rooms = [box('a', 0.2, 0.2, 0.6, 0.6), box('b', 0.61, 0.2, 0.9, 0.6), box('c', 0.61, 0.61, 0.9, 0.9)];
    const near = doorPlaces(rooms, { x: 0.605, y: 0.595 });
    expect(near.map((p) => p.roomId)).toEqual(['a', 'b']);
    expect(near[0]).toMatchObject({ wallIndex: 1, position: 0.97 });
    expect(near[1].wallIndex).toBe(3);
    // Obvodová stěna: dveře má jen jedna místnost.
    const outer = doorPlaces(rooms, { x: 0.19, y: 0.4 });
    expect(outer).toHaveLength(1);
    expect(outer[0]).toMatchObject({ roomId: 'a', wallIndex: 3 });
    expect(outer[0].position).toBeCloseTo(0.5, 6);
    // Daleko od stěn nic.
    expect(doorPlaces(rooms, { x: 0.4, y: 0.4 })).toEqual([]);
  });
});
