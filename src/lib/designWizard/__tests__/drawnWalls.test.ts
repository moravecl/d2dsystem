/**
 * Ručně nakreslené stěny v průvodci: přichytávání, převod na obrázek a
 * hledání místností podle nich.
 */
import { describe, expect, it } from 'vitest';
import { detectRooms, type GrayImage } from '../roomDetect';
import { readRooms } from '../roomRead';
import {
  cleanWallPoints, snapWallPoint, wallImageSize, wallMask, wallMidpoint, wallThicknessPx, wallsOnlyImages,
} from '../drawnWalls';

const wall = (...xy: number[]) => {
  const points = [];
  for (let i = 0; i < xy.length; i += 2) points.push({ x: xy[i], y: xy[i + 1] });
  return { points };
};

/** Dům 10 x 6 m na listu 20 x 15 m: obvod, příčka uprostřed s mezerou 90 cm pro dveře. */
const HOUSE = [
  wall(0.2, 0.2, 0.7, 0.2, 0.7, 0.6, 0.2, 0.6, 0.2, 0.2),
  wall(0.45, 0.2, 0.45, 0.36),
  wall(0.45, 0.42, 0.45, 0.6),
];

describe('wallMask', () => {
  it('draws straight bars of the given thickness with square ends', () => {
    const mask = wallMask([wall(0.25, 0.5, 0.75, 0.5)], 200, 100, 6);
    const dark = (x: number, y: number) => mask.data[y * 200 + x] < 128;
    expect(dark(100, 50)).toBe(true);
    expect(dark(100, 47)).toBe(true);
    expect(dark(100, 52)).toBe(true);
    expect(dark(100, 44)).toBe(false);
    expect(dark(100, 56)).toBe(false);
    // Konec je rovný: za koncem úseku už nic není.
    expect(dark(49, 50)).toBe(false);
    expect(dark(50, 50)).toBe(true);
    expect(dark(150, 50)).toBe(false);
  });

  it('fills the corner of a bent wall', () => {
    const mask = wallMask([wall(0.2, 0.2, 0.8, 0.2, 0.8, 0.8)], 100, 100, 8);
    expect(mask.data[20 * 100 + 80]).toBe(0);
    // Vnější roh, kam žádný z obou úseků nedosáhne.
    expect(mask.data[18 * 100 + 82]).toBe(0);
  });

  it('keeps the wall at least three points thick', () => {
    expect(wallThicknessPx(5)).toBe(3);
    expect(wallThicknessPx(80)).toBe(12);
  });
});

describe('rooms from drawn walls only', () => {
  it('sizes the image by the sheet', () => {
    expect(wallImageSize(4 / 3)).toEqual({ width: 1600, height: 1200 });
    expect(wallImageSize(0.5)).toEqual({ width: 800, height: 1600 });
  });

  it('finds two rooms and the door in the gap between them', () => {
    const { images, pxPerM } = wallsOnlyImages(HOUSE, 4 / 3, 20);
    expect(pxPerM).toBe(80);
    const result = readRooms(images, { pxPerM, maxDoorM: 1.25 });
    expect(result.wallStyle).toBe('solid');
    expect(result.rooms).toHaveLength(2);
    const areas = result.rooms.map((room) => room.areaPx / (pxPerM * pxPerM)).sort((a, b) => a - b);
    // 5 x 6 m bez tloušťky stěn.
    expect(areas[0]).toBeGreaterThan(26);
    expect(areas[1]).toBeLessThan(31);
    expect(result.doors).toHaveLength(1);
    expect(result.doors[0].rooms).toHaveLength(2);
    expect(result.doors[0].x).toBeCloseTo(0.45, 2);
    expect(result.doors[0].y).toBeCloseTo(0.39, 2);
    expect(result.doors[0].widthPx / pxPerM).toBeCloseTo(0.9, 1);
  });

  it('joins rooms through a gap wider than a door and reads a gap in the outer wall as a window', () => {
    const open = [
      // Obvod s mezerou 2 m v horní stěně.
      wall(0.3, 0.2, 0.2, 0.2, 0.2, 0.6, 0.7, 0.6, 0.7, 0.2, 0.4, 0.2),
      wall(0.45, 0.2, 0.45, 0.3),
      wall(0.45, 0.5, 0.45, 0.6),
    ];
    const { images, pxPerM } = wallsOnlyImages(open, 4 / 3, 20);
    const result = readRooms(images, { pxPerM, maxDoorM: 1.25 });
    expect(result.rooms).toHaveLength(1);
    expect(result.doors).toHaveLength(0);
    expect(result.windows).toHaveLength(1);
    expect(result.windows[0].widthPx / pxPerM).toBeCloseTo(2, 0);
  });

  it('finds nothing when the walls do not close', () => {
    const { images, pxPerM } = wallsOnlyImages([wall(0.2, 0.2, 0.7, 0.2, 0.7, 0.6)], 4 / 3, 20);
    expect(readRooms(images, { pxPerM, maxDoorM: 1.25 }).rooms).toHaveLength(0);
  });
});

describe('drawn walls on top of a drawing', () => {
  /** Výkres tenkými čarami: obdélník 10 x 6 m, který má vpravo díru 3 m. */
  function leaky(): GrayImage {
    const width = 800;
    const height = 600;
    const data = new Uint8Array(width * height).fill(255);
    const h = (y: number, x1: number, x2: number) => { for (let x = x1; x <= x2; x++) { data[y * width + x] = 0; data[(y + 1) * width + x] = 0; } };
    const v = (x: number, y1: number, y2: number) => { for (let y = y1; y <= y2; y++) { data[y * width + x] = 0; data[y * width + x + 1] = 0; } };
    h(120, 160, 560); h(360, 160, 560); v(160, 120, 360);
    v(560, 120, 180); v(560, 300, 360);
    return { data, width, height };
  }

  it('closes the room that leaks without them', () => {
    const img = leaky();
    const opts = { pxPerM: 40, maxDoorM: 1.25 };
    expect(detectRooms(img, opts).rooms).toHaveLength(0);
    const drawn = wallMask([wall(0.7, 0.3, 0.7, 0.5)], img.width, img.height, wallThicknessPx(40));
    const found = detectRooms(img, { ...opts, drawn });
    expect(found.rooms).toHaveLength(1);
    expect(found.rooms[0].areaPx / (40 * 40)).toBeGreaterThan(50);
  });

  it('splits a room with a drawn partition and reads its gap as a door', () => {
    const img = leaky();
    const closed = [wall(0.7, 0.3, 0.7, 0.5)];
    const partition = [wall(0.45, 0.2, 0.45, 0.38), wall(0.45, 0.43, 0.45, 0.6)];
    const drawn = wallMask([...closed, ...partition], img.width, img.height, wallThicknessPx(40));
    const found = detectRooms(img, { pxPerM: 40, maxDoorM: 1.25, drawn });
    expect(found.rooms).toHaveLength(2);
    expect(found.doors).toHaveLength(1);
  });
});

describe('snapWallPoint', () => {
  const walls = [wall(0.2, 0.2, 0.7, 0.2)];

  it('snaps to the end of another wall', () => {
    expect(snapWallPoint({ x: 0.205, y: 0.207 }, walls, [], 1, 0.012)).toEqual({ x: 0.2, y: 0.2 });
  });

  it('lays the point on a wall it is near to', () => {
    const p = snapWallPoint({ x: 0.45, y: 0.206 }, walls, [], 1, 0.012);
    expect(p.x).toBeCloseTo(0.45, 6);
    expect(p.y).toBeCloseTo(0.2, 6);
  });

  it('straightens a nearly vertical or horizontal stretch', () => {
    expect(snapWallPoint({ x: 0.452, y: 0.5 }, [], [{ x: 0.45, y: 0.3 }], 1, 0.012)).toEqual({ x: 0.45, y: 0.5 });
    expect(snapWallPoint({ x: 0.6, y: 0.303 }, [], [{ x: 0.45, y: 0.3 }], 1, 0.012)).toEqual({ x: 0.6, y: 0.3 });
    // Šikmá stěna zůstane šikmá.
    expect(snapWallPoint({ x: 0.6, y: 0.4 }, [], [{ x: 0.45, y: 0.3 }], 1, 0.012)).toEqual({ x: 0.6, y: 0.4 });
  });

  it('closes the loop on the first point of the wall being drawn', () => {
    const draft = [{ x: 0.3, y: 0.3 }, { x: 0.6, y: 0.3 }, { x: 0.6, y: 0.5 }];
    expect(snapWallPoint({ x: 0.304, y: 0.305 }, [], draft, 1, 0.012)).toEqual({ x: 0.3, y: 0.3 });
  });
});

describe('wallMidpoint', () => {
  it('lies half way along the wall, not between its ends', () => {
    const mid = wallMidpoint([{ x: 0.1, y: 0.1 }, { x: 0.5, y: 0.1 }, { x: 0.5, y: 0.2 }], 1);
    expect(mid.x).toBeCloseTo(0.35, 6);
    expect(mid.y).toBeCloseTo(0.1, 6);
  });
});

describe('cleanWallPoints', () => {
  it('drops a repeated point and needs at least two', () => {
    expect(cleanWallPoints([{ x: 0.1, y: 0.1 }, { x: 0.5, y: 0.1 }, { x: 0.5, y: 0.1005 }], 1)).toHaveLength(2);
    expect(cleanWallPoints([{ x: 0.1, y: 0.1 }, { x: 0.1005, y: 0.1 }], 1)).toBeNull();
  });
});
