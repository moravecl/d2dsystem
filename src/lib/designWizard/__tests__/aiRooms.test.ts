/** Čtení půdorysu pomocí AI: převod odpovědi a spojení s plochami z čar výkresu. */
import { describe, expect, it } from 'vitest';
import type { Room } from '../../../hooks/useProjectState';
import {
  aiLabels, cropAround, mergeAiRooms, overlap, parseAiReading, placeAiOpenings, squareUp, straightenLine, WHOLE_SHEET,
  type AiReading,
} from '../aiRooms';

const box = (x1: number, y1: number, x2: number, y2: number) => (
  [{ x: x1, y: y1 }, { x: x2, y: y1 }, { x: x2, y: y2 }, { x: x1, y: y2 }]
);

describe('cropAround', () => {
  const size = { width: 1400, height: 1000 };

  it('takes the plan box with a margin and stays on the sheet', () => {
    const crop = cropAround({ found: true, x0: 140, y0: 100, x1: 700, y1: 600, note: '' }, size);
    expect(crop.x0).toBeCloseTo(0.06, 6);
    expect(crop.y0).toBeCloseTo(0.06, 6);
    expect(crop.x1).toBeCloseTo(0.54, 6);
    expect(crop.y1).toBeCloseTo(0.64, 6);
    expect(cropAround({ found: true, x0: 0, y0: 0, x1: 1400, y1: 1000 }, size)).toEqual(WHOLE_SHEET);
  });

  it('falls back to the whole sheet on a useless answer', () => {
    expect(cropAround(null, size)).toEqual(WHOLE_SHEET);
    expect(cropAround({ found: false, x0: 0, y0: 0, x1: 0, y1: 0 }, size)).toEqual(WHOLE_SHEET);
    expect(cropAround({ found: true, x0: 100, y0: 100, x1: 130, y1: 900 }, size)).toEqual(WHOLE_SHEET);
    expect(cropAround({ found: true, x0: 'a', y0: 1, x1: 2, y1: 3 }, size)).toEqual(WHOLE_SHEET);
  });
});

describe('squareUp', () => {
  it('straightens nearly straight walls and keeps slanted ones', () => {
    const tidy = squareUp([{ x: 0.2, y: 0.2 }, { x: 0.6, y: 0.204 }, { x: 0.603, y: 0.5 }, { x: 0.198, y: 0.497 }]);
    expect(tidy).toHaveLength(4);
    expect(tidy[0].y).toBeCloseTo(tidy[1].y, 9);
    expect(tidy[1].x).toBeCloseTo(tidy[2].x, 9);
    expect(tidy[2].y).toBeCloseTo(tidy[3].y, 9);
    expect(tidy[3].x).toBeCloseTo(tidy[0].x, 9);
    const slanted = squareUp([{ x: 0.2, y: 0.2 }, { x: 0.6, y: 0.2 }, { x: 0.4, y: 0.5 }]);
    expect(slanted[2]).toEqual({ x: 0.4, y: 0.5 });
  });

  it('drops doubled corners and outlines that are not an area', () => {
    expect(squareUp([{ x: 0.2, y: 0.2 }, { x: 0.2, y: 0.2 }, { x: 0.6, y: 0.2 }, { x: 0.6, y: 0.5 }, { x: 0.2, y: 0.5 }])).toHaveLength(4);
    expect(squareUp([{ x: 0.2, y: 0.2 }, { x: 0.6, y: 0.2 }])).toEqual([]);
    expect(squareUp([{ x: 0.2, y: 0.2 }, { x: 0.4, y: 0.2 }, { x: 0.6, y: 0.2 }])).toEqual([]);
  });
});

describe('straightenLine', () => {
  it('squares an open wall and keeps a closed one closed', () => {
    const open = straightenLine([{ x: 0.1, y: 0.2 }, { x: 0.5, y: 0.205 }, { x: 0.502, y: 0.6 }]);
    expect(open).toEqual([{ x: 0.1, y: 0.2025 }, { x: 0.501, y: 0.2025 }, { x: 0.501, y: 0.6 }]);
    const closed = straightenLine([{ x: 0.1, y: 0.1 }, { x: 0.5, y: 0.1 }, { x: 0.5, y: 0.4 }, { x: 0.1, y: 0.4 }, { x: 0.1005, y: 0.1 }]);
    expect(closed).toHaveLength(5);
    expect(closed[4]).toEqual(closed[0]);
  });

  it('drops a wall that is a single point or too short', () => {
    expect(straightenLine([{ x: 0.1, y: 0.1 }])).toEqual([]);
    expect(straightenLine([{ x: 0.1, y: 0.1 }, { x: 0.101, y: 0.1 }])).toEqual([]);
  });
});

describe('parseAiReading', () => {
  const crop = { x0: 0.1, y0: 0.2, x1: 0.6, y1: 0.7 };
  const size = { width: 1000, height: 1000 };

  it('maps crop pixels to the sheet and keeps what makes sense', () => {
    const reading = parseAiReading({
      rooms: [
        { name: ' Obývací pokoj ', kind: 'living', label_x: 300, label_y: 300, area_m2: 32.5,
          outline: [{ x: 100, y: 100 }, { x: 500, y: 100 }, { x: 500, y: 500 }, { x: 100, y: 500 }] },
        // Bod mimo vlastní obrys se přesune dovnitř; neznámý typ a nulová plocha vypadnou.
        { name: 'Sklad', kind: 'bunker', label_x: 950, label_y: 950, area_m2: 0,
          outline: [{ x: 600, y: 100 }, { x: 800, y: 100 }, { x: 800, y: 300 }, { x: 600, y: 300 }] },
        // Bez obrysu, ale s bodem: zůstane jako popisek.
        { name: 'WC', kind: 'wc', label_x: 700, label_y: 700, area_m2: null, outline: [] },
        { name: 'Nic', kind: 'other', label_x: 'x', label_y: 1, area_m2: null, outline: [] },
      ],
      doors: [{ x: 500, y: 300, width_cm: 80 }, { x: 'a', y: 1, width_cm: null }],
      windows: [{ x: 100, y: 300, width_cm: null }, { x: 300, y: 100, width_cm: 5 }],
      note: ' Schodiště se nepodařilo vyčíst. ',
    }, crop, size);

    expect(reading.rooms.map((r) => r.name)).toEqual(['Obývací pokoj', 'Sklad', 'WC']);
    expect(reading.rooms[0]).toMatchObject({ kind: 'living', areaM2: 32.5 });
    expect(reading.rooms[0].label.x).toBeCloseTo(0.25, 6);
    expect(reading.rooms[0].label.y).toBeCloseTo(0.35, 6);
    expect(reading.rooms[0].outline[2].x).toBeCloseTo(0.35, 6);
    expect(reading.rooms[1]).toMatchObject({ kind: null, areaM2: null });
    expect(reading.rooms[1].label.x).toBeCloseTo(0.45, 6);
    expect(reading.rooms[1].label.y).toBeCloseTo(0.3, 6);
    expect(reading.rooms[2].outline).toEqual([]);
    expect(reading.doors).toHaveLength(1);
    expect(reading.doors[0].widthM).toBe(0.8);
    expect(reading.windows.map((w) => w.widthM)).toEqual([null, 0.4]);
    expect(reading.note).toBe('Schodiště se nepodařilo vyčíst.');
    expect(aiLabels(reading)[0]).toMatchObject({ name: 'Obývací pokoj', kind: 'living', areaM2: 32.5 });
  });

  it('survives an answer that is not what was asked for', () => {
    expect(parseAiReading(null, crop, size)).toEqual({ rooms: [], walls: [], doors: [], windows: [], note: '' });
    expect(parseAiReading({ rooms: 'x', doors: [null, 3], windows: {} }, crop, size).rooms).toEqual([]);
  });

  it('puts the label inside an L-shaped room', () => {
    const reading = parseAiReading({
      rooms: [{ name: 'Chodba', kind: 'hall', label_x: 900, label_y: 900, area_m2: null,
        outline: [{ x: 0, y: 0 }, { x: 1000, y: 0 }, { x: 1000, y: 200 }, { x: 200, y: 200 }, { x: 200, y: 1000 }, { x: 0, y: 1000 }] }],
      doors: [], windows: [], note: '',
    }, WHOLE_SHEET, size);
    const { label, outline } = reading.rooms[0];
    expect(outline).toHaveLength(6);
    // Těžiště tvaru L leží mimo něj; bod musí skončit v rameni.
    expect(label.y < 0.2 || label.x < 0.2).toBe(true);
  });
});

describe('overlap', () => {
  it('measures how much two outlines cover each other', () => {
    expect(overlap(box(0.2, 0.2, 0.6, 0.6), box(0.2, 0.2, 0.6, 0.6))).toBeCloseTo(1, 6);
    expect(overlap(box(0.2, 0.2, 0.4, 0.6), box(0.2, 0.2, 0.6, 0.6))).toBeCloseTo(0.5, 1);
    expect(overlap(box(0.1, 0.1, 0.2, 0.2), box(0.5, 0.5, 0.6, 0.6))).toBe(0);
  });
});

describe('mergeAiRooms', () => {
  const reading = (rooms: AiReading['rooms']): AiReading => ({ rooms, walls: [], doors: [], windows: [], note: '' });
  const ai = (name: string, x: number, y: number, outline: { x: number; y: number }[]) => (
    { name, kind: null, label: { x, y }, areaM2: null, outline }
  );

  it('takes the outline from the drawing when it is the same room', () => {
    const found = [{ points: box(0.2, 0.2, 0.5, 0.5) }, { points: box(0.52, 0.2, 0.8, 0.5) }];
    const merged = mergeAiRooms(reading([
      ai('Pokoj', 0.35, 0.35, box(0.21, 0.19, 0.49, 0.52)),
      ai('Kuchyně', 0.66, 0.35, box(0.53, 0.2, 0.8, 0.5)),
    ]), found);
    expect(merged.rooms.map((r) => [r.name, r.exact])).toEqual([['Pokoj', true], ['Kuchyně', true]]);
    expect(merged.rooms[0].points).toBe(found[0].points);
    expect(merged.dropped).toEqual([]);
  });

  it('keeps the AI outline when the drawing merged two rooms or found a fragment', () => {
    const found = [
      // Dvě místnosti slité do jedné plochy.
      { points: box(0.2, 0.2, 0.8, 0.5) },
      // Zlomek koupelny.
      { points: box(0.2, 0.55, 0.25, 0.6) },
      // Plocha, kterou AI za místnost nemá.
      { points: box(0.85, 0.2, 0.95, 0.3) },
    ];
    const merged = mergeAiRooms(reading([
      ai('Pokoj', 0.35, 0.35, box(0.2, 0.2, 0.5, 0.5)),
      ai('Kuchyně', 0.65, 0.35, box(0.5, 0.2, 0.8, 0.5)),
      ai('Koupelna', 0.22, 0.57, box(0.2, 0.55, 0.45, 0.8)),
      ai('Komora', 0.6, 0.7, []),
    ]), found);
    expect(merged.rooms.map((r) => [r.name, r.exact])).toEqual([['Pokoj', false], ['Kuchyně', false], ['Koupelna', false]]);
    expect(merged.rooms[2].points).toEqual(box(0.2, 0.55, 0.45, 0.8));
    expect(merged.dropped).toEqual(['Komora']);
  });

  it('trusts the drawing when the AI gave only a point', () => {
    const merged = mergeAiRooms(reading([ai('WC', 0.3, 0.3, [])]), [{ points: box(0.25, 0.25, 0.35, 0.35) }]);
    expect(merged.rooms).toEqual([{ name: 'WC', kind: null, points: box(0.25, 0.25, 0.35, 0.35), exact: true }]);
  });
});

describe('placeAiOpenings', () => {
  const rooms = (): Room[] => [
    { id: 'a', name: 'Pokoj', points: box(0.2, 0.2, 0.5, 0.5), doors: [] },
    { id: 'b', name: 'Kuchyně', points: box(0.51, 0.2, 0.8, 0.5), doors: [] },
  ];

  it('snaps doors to both rooms and windows to one', () => {
    const placed = placeAiOpenings(rooms(), {
      rooms: [], walls: [], note: '',
      doors: [
        { x: 0.505, y: 0.35, widthM: 0.9 },
        // Totéž místo podruhé a dveře daleko od stěn se vynechají.
        { x: 0.506, y: 0.352, widthM: null },
        { x: 0.35, y: 0.35, widthM: null },
        // Vchodové dveře: jen jedna místnost.
        { x: 0.19, y: 0.4, widthM: null },
      ],
      windows: [{ x: 0.35, y: 0.19, widthM: 1.5 }, { x: 0.65, y: 0.51, widthM: null }],
    });
    const [a, b] = placed.rooms;
    expect(placed.doors).toBe(2);
    expect(placed.windows).toBe(2);
    expect(a.doors?.map((d) => [d.wallIndex, d.widthM])).toEqual([[1, 0.9], [3, 0.8]]);
    expect(b.doors?.map((d) => [d.wallIndex, d.widthM])).toEqual([[3, 0.9]]);
    expect(a.wizardWindows?.map((w) => [w.wallIndex, w.widthM])).toEqual([[0, 1.5]]);
    expect(b.wizardWindows?.map((w) => [w.wallIndex, w.widthM])).toEqual([[2, 1.2]]);
  });

  it('leaves window counts to the defaults when the AI read no windows', () => {
    const placed = placeAiOpenings(rooms(), { rooms: [], walls: [], note: '', doors: [], windows: [] });
    expect(placed.rooms[0].wizardWindows).toBeUndefined();
    expect(placed.windows).toBe(0);
  });
});

describe('parseAiReading walls', () => {
  it('moves the walls from the crop to the sheet', () => {
    const crop = { x0: 0.1, y0: 0.2, x1: 0.5, y1: 0.6 };
    const size = { width: 1000, height: 1000 };
    const reading = parseAiReading({
      rooms: [], doors: [], windows: [], note: '',
      walls: [
        { points: [{ x: 0, y: 500 }, { x: 1000, y: 502 }] },
        { points: [{ x: 10, y: 10 }] },
        { points: 'x' },
      ],
    }, crop, size);
    expect(reading.walls).toHaveLength(1);
    expect(reading.walls[0][0].x).toBeCloseTo(0.1, 6);
    expect(reading.walls[0][1].x).toBeCloseTo(0.5, 6);
    expect(reading.walls[0][0].y).toBeCloseTo(0.4004, 6);
    expect(reading.walls[0][1].y).toBeCloseTo(reading.walls[0][0].y, 9);
  });
});
