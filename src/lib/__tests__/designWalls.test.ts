import { describe, it, expect } from 'vitest';
import {
  WALL_REACH_FALLBACK, boxLabel, floorAspect, heightFromText, mountingHeightOf, nearestWall, parseHeights, parseWalls,
  wallKindAt, wallReach,
} from '../designWalls';
import type { FloorWall } from '../designWalls';

const wall = (id: string, kind: FloorWall['kind'], points: [number, number][]): FloorWall => ({
  id, kind, points: points.map(([x, y]) => ({ x, y })),
});

describe('nakreslené stěny', () => {
  const walls = [
    wall('a', 'hollow', [[0.2, 0.2], [0.6, 0.2], [0.6, 0.5]]),
    wall('b', 'fire', [[0.2, 0.8], [0.8, 0.8]]),
  ];

  it('nearestWall najde nejbližší stěnu v dosahu, i u lomené čáry', () => {
    expect(nearestWall(walls, { x: 0.4, y: 0.21 }, 1, 0.02)?.wall.id).toBe('a');
    expect(nearestWall(walls, { x: 0.61, y: 0.4 }, 1, 0.02)?.wall.id).toBe('a');
    expect(nearestWall(walls, { x: 0.5, y: 0.79 }, 1, 0.02)?.wall.id).toBe('b');
    expect(nearestWall(walls, { x: 0.4, y: 0.5 }, 1, 0.02)).toBeNull();
    expect(nearestWall([], { x: 0.4, y: 0.2 })).toBeNull();
  });

  it('vzdálenost se měří v jednotkách šířky listu, ne výšky', () => {
    // List na šířku 2 : 1: svislý rozdíl 0,03 výšky je jen 0,015 šířky.
    expect(nearestWall(walls, { x: 0.4, y: 0.23 }, 2, 0.02)?.wall.id).toBe('a');
    expect(nearestWall(walls, { x: 0.4, y: 0.23 }, 1, 0.02)).toBeNull();
  });

  it('dosah stěny se bere z měřítka, jinak z podílu šířky listu', () => {
    // 0,5 šířky listu = 10 m, takže 0,6 m je 0,03 šířky.
    const scale = { p1: { x: 0.1, y: 0.5 }, p2: { x: 0.6, y: 0.5 }, realDistanceM: 10 };
    expect(wallReach(scale, 1)).toBeCloseTo(0.03, 6);
    expect(wallReach(undefined, 1)).toBe(WALL_REACH_FALLBACK);
    expect(wallReach({ ...scale, realDistanceM: 0 }, 1)).toBe(WALL_REACH_FALLBACK);
    expect(floorAspect({ imageWidth: 3000, imageHeight: 2000 })).toBeCloseTo(1.5);
    expect(floorAspect({ scale: { ...scale, aspectRatio: 1.4 } })).toBeCloseTo(1.4);
    expect(floorAspect({})).toBe(1);
  });

  it('wallKindAt vrací materiál stěny u značky, jinak null', () => {
    const scale = { p1: { x: 0.1, y: 0.5 }, p2: { x: 0.6, y: 0.5 }, realDistanceM: 10 };
    const floor = { walls, scale, imageWidth: 1000, imageHeight: 1000 };
    expect(wallKindAt(floor, { x: 0.3, y: 0.22 })).toBe('hollow');
    expect(wallKindAt(floor, { x: 0.3, y: 0.82 })).toBe('fire');
    expect(wallKindAt(floor, { x: 0.3, y: 0.3 })).toBeNull();
    expect(wallKindAt({ walls: [] }, { x: 0.3, y: 0.2 })).toBeNull();
    expect(wallKindAt(undefined, { x: 0.3, y: 0.2 })).toBeNull();
  });

  it('parseWalls zahodí neplatné stěny', () => {
    expect(parseWalls(null)).toEqual([]);
    expect(parseWalls([
      { id: 'a', kind: 'hollow', points: [{ x: 0, y: 0 }, { x: 1, y: 1 }] },
      { id: 'b', kind: 'wood', points: [{ x: 0, y: 0 }, { x: 1, y: 1 }] },
      { id: 'c', kind: 'fire', points: [{ x: 0, y: 0 }] },
      { id: '', kind: 'fire', points: [{ x: 0, y: 0 }, { x: 1, y: 1 }] },
      { id: 'd', kind: 'fire', points: [{ x: 0, y: 0 }, { x: 'a', y: 1 }, { x: 1, y: 1 }] },
      'x',
    ])).toEqual([
      { id: 'a', kind: 'hollow', points: [{ x: 0, y: 0 }, { x: 1, y: 1 }] },
      { id: 'd', kind: 'fire', points: [{ x: 0, y: 0 }, { x: 1, y: 1 }] },
    ]);
  });

  it('boxLabel popíše druh a násobnost krabice', () => {
    expect(boxLabel('hollow', 1)).toBe('do dutých stěn');
    expect(boxLabel('hollow', 3)).toBe('do dutých stěn, 3násobná');
    expect(boxLabel('masonry', 1)).toBe('klasická do zdi');
  });
});

describe('standardní výšky osazení', () => {
  it('heightFromText čte centimetry, metry i milimetry', () => {
    expect(heightFromText('110')).toBe(110);
    expect(heightFromText(' 110 cm ')).toBe(110);
    expect(heightFromText('1,1 m')).toBe(110);
    expect(heightFromText('1100mm')).toBe(110);
    expect(heightFromText('u stropu')).toBeNull();
    expect(heightFromText('0')).toBeNull();
    expect(heightFromText('900')).toBeNull();
  });

  it('parseHeights bere jen známé obory a rozumné hodnoty', () => {
    expect(parseHeights({ switches: 110, sockets: '30', lights: 250, data: 0, loxone: 999 })).toEqual({ switches: 110, sockets: 30 });
    expect(parseHeights(null)).toEqual({});
    expect(parseHeights([110])).toEqual({});
  });

  it('vlastní výška značky má přednost před standardem projektu', () => {
    const heights = { switches: 110, sockets: 30 };
    expect(mountingHeightOf(null, 'switches', heights)).toEqual({ text: '110 cm', local: false });
    expect(mountingHeightOf('', 'sockets', heights)).toEqual({ text: '30 cm', local: false });
    expect(mountingHeightOf('120', 'sockets', heights)).toEqual({ text: '120 cm', local: true });
    expect(mountingHeightOf('nad linkou', 'sockets', heights)).toEqual({ text: 'nad linkou', local: true });
    expect(mountingHeightOf(null, 'lights', heights)).toEqual({ text: '', local: false });
    expect(mountingHeightOf(null, null, heights)).toEqual({ text: '', local: false });
  });
});
