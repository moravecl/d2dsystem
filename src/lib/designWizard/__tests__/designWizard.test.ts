import { describe, expect, it } from 'vitest';
import { getSymbol } from '../../floorplanSymbols';
import {
  DEFAULT_BRIEF,
  ROOM_KINDS,
  ROOM_STANDARDS,
  guessRoomKind,
  parseBrief,
  resolveQty,
  roomItems,
  totalPieces,
  totalsBySymbol,
  type DesignBrief,
} from '../roomStandards';
import { drawingWidthM, findRatiosInText, parseRatio, ratioFromScale, scaleFromRatio, scaleWarning } from '../drawingScale';
import { placeRoomItems } from '../roomPlacement';
import { detectRoomAt, detectRooms, shrinkKeepingInk, simplifyPolygon, toGray, type GrayImage } from '../roomDetect';
import { WIZARD_PARAM, buildWizardElements, itemsForRoom, roomAreaM2 } from '../wizardGenerate';
import type { Floor } from '../../../hooks/useProjectState';

const brief = (patch: Partial<DesignBrief> = {}): DesignBrief => ({ ...DEFAULT_BRIEF, ...patch });

describe('roomStandards', () => {
  it('every symbol in the default set exists in the symbol library', () => {
    for (const kind of ROOM_KINDS) {
      for (const def of ROOM_STANDARDS[kind.id]) {
        expect(getSymbol(def.symbol), `${kind.id}: ${def.symbol}`).toBeDefined();
      }
    }
  });

  it('guesses the room kind from a Czech label', () => {
    expect(guessRoomKind('1.03 Obývací pokoj + KK')).toBe('kitchen');
    expect(guessRoomKind('Obývací pokoj')).toBe('living');
    expect(guessRoomKind('LOŽNICE')).toBe('bedroom');
    expect(guessRoomKind('Dětský pokoj 2')).toBe('kids');
    expect(guessRoomKind('Pokoj')).toBe('bedroom');
    expect(guessRoomKind('Koupelna + WC')).toBe('bathroom');
    expect(guessRoomKind('WC')).toBe('wc');
    expect(guessRoomKind('Zádveří')).toBe('hall');
    expect(guessRoomKind('TM')).toBe('utility');
    expect(guessRoomKind('Tmavá komora')).toBe('pantry');
    expect(guessRoomKind('Garáž')).toBe('garage');
    expect(guessRoomKind('')).toBeNull();
    expect(guessRoomKind('xyz')).toBeNull();
  });

  it('resolves quantities by area within limits', () => {
    expect(resolveQty(3, 20)).toBe(3);
    expect(resolveQty({ per: 5, min: 4 }, 12)).toBe(4);
    expect(resolveQty({ per: 5, min: 4 }, 31)).toBe(7);
    expect(resolveQty({ per: 8, min: 1, max: 3 }, 60)).toBe(3);
    expect(resolveQty({ per: 5, min: 4 }, null)).toBe(4);
  });

  it('keeps only chosen disciplines', () => {
    const items = roomItems({ kind: 'living', areaM2: 25 }, brief({ disciplines: ['power'] }));
    expect(items.length).toBeGreaterThan(0);
    expect(items.every((i) => i.discipline === 'power')).toBe(true);
  });

  it('switches between classic and smart-home control', () => {
    const classic = roomItems({ kind: 'bedroom', areaM2: 14 }, brief());
    const smart = roomItems({ kind: 'bedroom', areaM2: 14 }, brief({ smartHome: true }));
    expect(classic.some((i) => i.symbol === 'switch_toggle' && i.qty === 2)).toBe(true);
    expect(classic.some((i) => i.symbol.startsWith('loxone'))).toBe(false);
    expect(smart.some((i) => i.symbol === 'loxone_touch' && i.qty === 1)).toBe(true);
    expect(smart.some((i) => i.symbol.startsWith('switch_'))).toBe(false);
  });

  it('gives more pieces at a higher level', () => {
    const count = (level: DesignBrief['level']) => totalPieces(roomItems({ kind: 'living', areaM2: 30 }, brief({ level })));
    expect(count('basic')).toBeLessThan(count('standard'));
    expect(count('standard')).toBeLessThan(count('comfort'));
  });

  it('a room level overrides the project level', () => {
    const a = roomItems({ kind: 'kitchen', areaM2: 12, level: 'comfort' }, brief({ level: 'basic' }));
    const b = roomItems({ kind: 'kitchen', areaM2: 12 }, brief({ level: 'comfort' }));
    expect(a).toEqual(b);
  });

  it('multiplies per-window items by the window count', () => {
    const b = brief({ disciplines: ['security'] });
    const none = roomItems({ kind: 'living', areaM2: 25, windowCount: 0 }, b);
    const three = roomItems({ kind: 'living', areaM2: 25, windowCount: 3 }, b);
    expect(none.find((i) => i.symbol === 'eps_magnetic')?.qty).toBe(0);
    expect(three.find((i) => i.symbol === 'eps_magnetic')?.qty).toBe(3);
  });

  it('applies manual overrides and remembers the standard count', () => {
    const items = roomItems({ kind: 'wc', areaM2: 1.5, overrides: { light_ceiling: 2, outlet_fan: 0 } }, brief());
    const light = items.find((i) => i.symbol === 'light_ceiling');
    expect(light?.qty).toBe(2);
    expect(light?.standardQty).toBe(1);
    expect(items.find((i) => i.symbol === 'outlet_fan')?.qty).toBe(0);
  });

  it('falls back to the generic room for an unknown kind', () => {
    const items = roomItems({ kind: null, areaM2: 10 }, brief());
    expect(items.some((i) => i.symbol === 'light_ceiling')).toBe(true);
  });

  it('sums pieces across rooms', () => {
    const b = brief({ disciplines: ['lighting'] });
    const totals = totalsBySymbol([
      roomItems({ kind: 'wc', areaM2: 1.5 }, b),
      roomItems({ kind: 'pantry', areaM2: 3 }, b),
    ]);
    expect(totals.get('light_ceiling')).toBe(2);
    expect(totals.get('switch_single')).toBe(2);
  });

  it('parses a stored brief defensively', () => {
    expect(parseBrief(null)).toEqual(DEFAULT_BRIEF);
    expect(parseBrief({ disciplines: ['power', 'nonsense', 'power'], level: 'x', smartHome: true, underlay: 'keep' })).toEqual({
      disciplines: ['power'], level: 'standard', smartHome: true, underlay: 'keep',
    });
  });
});

describe('drawingScale', () => {
  it('parses ratios in common notations', () => {
    expect(parseRatio('1:50')).toBe(50);
    expect(parseRatio(' 1 : 100 ')).toBe(100);
    expect(parseRatio('M 1:50')).toBe(50);
    expect(parseRatio('75')).toBe(75);
    expect(parseRatio('')).toBeNull();
    expect(parseRatio('abc')).toBeNull();
    expect(parseRatio('1:0')).toBeNull();
  });

  it('finds scale notes in drawing text and ranks them', () => {
    expect(findRatiosInText('PŮDORYS 1.NP  M 1:50  detail 1:20, řez 1 : 50, spád 1:3')).toEqual([50, 20]);
    expect(findRatiosInText('datum 11:50, kóta 2100')).toEqual([]);
    expect(findRatiosInText('MĚŘÍTKO 1:100')).toEqual([100]);
  });

  it('builds a scale from the ratio and the sheet width', () => {
    // A3 na šířku v měřítku 1:50 je 21 m skutečnosti.
    const scale = scaleFromRatio(50, 420, 420 / 297);
    expect(scale?.realDistanceM).toBeCloseTo(21);
    expect(drawingWidthM(scale)).toBeCloseTo(21);
    expect(ratioFromScale(scale, 420)).toBe(50);
    expect(scaleFromRatio(0, 420, 1)).toBeNull();
    expect(scaleFromRatio(50, 0, 1)).toBeNull();
  });

  it('measures the drawing width from two picked points', () => {
    // Úsečka přes čtvrtinu šířky měří 5 m, celý výkres tedy 20 m.
    expect(drawingWidthM({ p1: { x: 0.2, y: 0.4 }, p2: { x: 0.45, y: 0.4 }, realDistanceM: 5, aspectRatio: 1.4 })).toBeCloseTo(20);
    // Svislá úsečka: výška obrázku je 1/1,5 šířky.
    expect(drawingWidthM({ p1: { x: 0.5, y: 0.2 }, p2: { x: 0.5, y: 0.8 }, realDistanceM: 6, aspectRatio: 1.5 })).toBeCloseTo(15);
  });

  it('warns about implausible scales', () => {
    expect(scaleWarning(scaleFromRatio(50, 420, 1.4))).toBeNull();
    expect(scaleWarning(scaleFromRatio(1, 420, 1.4))).toMatch(/užší/);
    expect(scaleWarning(scaleFromRatio(5000, 420, 1.4))).toMatch(/širší/);
    expect(scaleWarning(undefined)).toBeNull();
  });
});

describe('roomPlacement', () => {
  // Místnost 4 × 3 m ve výkresu širokém 20 m, obrázek 2 : 1.
  const ar = 2;
  const room = {
    points: [{ x: 0.2, y: 0.2 }, { x: 0.4, y: 0.2 }, { x: 0.4, y: 0.5 }, { x: 0.2, y: 0.5 }],
    doors: [{ wallIndex: 0, position: 0.25, widthM: 0.8 }],
  };
  const opts = { aspectRatio: ar, metersPerUnit: 20 };
  const insideRoom = (p: { x: number; y: number }) => p.x >= 0.2 && p.x <= 0.4 && p.y >= 0.2 && p.y <= 0.5;

  it('places every requested piece inside the room', () => {
    const placed = placeRoomItems(room, [
      { symbol: 'switch_single', place: 'door', qty: 2 },
      { symbol: 'outlet_double', place: 'walls', qty: 5 },
      { symbol: 'data_rj45', place: 'walls', qty: 2 },
      { symbol: 'light_ceiling', place: 'ceiling', qty: 2 },
      { symbol: 'fire_smoke', place: 'ceiling', qty: 1 },
      { symbol: 'eps_motion', place: 'corner', qty: 1 },
      { symbol: 'eps_magnetic', place: 'doorway', qty: 1 },
    ], opts);
    expect(placed).toHaveLength(14);
    expect(placed.every(insideRoom)).toBe(true);
  });

  it('never puts two symbols on the same spot', () => {
    const placed = placeRoomItems(room, [
      { symbol: 'switch_single', place: 'door', qty: 3 },
      { symbol: 'outlet_double', place: 'walls', qty: 6 },
      { symbol: 'outlet_antenna', place: 'walls', qty: 1 },
      { symbol: 'light_ceiling', place: 'ceiling', qty: 4 },
      { symbol: 'loxone_presence', place: 'ceiling', qty: 1 },
      { symbol: 'fire_smoke', place: 'ceiling', qty: 1 },
    ], opts);
    const keys = new Set(placed.map((p) => `${p.x.toFixed(3)}|${p.y.toFixed(3)}`));
    expect(keys.size).toBe(placed.length);
  });

  it('puts the switch next to the door on the same wall, facing the wall', () => {
    const [sw] = placeRoomItems(room, [{ symbol: 'switch_single', place: 'door', qty: 1 }], opts);
    // Dveře jsou na horní stěně v x = 0,25; vypínač leží těsně pod stěnou vpravo od nich.
    expect(sw.y).toBeGreaterThan(0.2);
    expect(sw.y).toBeLessThan(0.23);
    expect(sw.x).toBeGreaterThan(0.25 + 0.02);
    expect(sw.x).toBeLessThan(0.25 + 0.06);
    expect(sw.rotation).toBe(0);
  });

  it('keeps wall items out of the door opening', () => {
    const placed = placeRoomItems(room, [{ symbol: 'outlet_double', place: 'walls', qty: 12 }], opts);
    const inDoor = placed.filter((p) => p.y < 0.22 && Math.abs(p.x - 0.25) < 0.02);
    expect(inDoor).toHaveLength(0);
  });

  it('rotates symbols to face their wall', () => {
    const placed = placeRoomItems({ points: room.points }, [{ symbol: 'outlet_double', place: 'walls', qty: 8 }], opts);
    const rotations = new Set(placed.map((p) => p.rotation));
    expect([...rotations].sort((a, b) => a - b)).toEqual([0, 90, 180, 270]);
    // Značka u pravé stěny má stěnu vpravo.
    const right = placed.find((p) => p.x > 0.39);
    expect(right?.rotation).toBe(90);
  });

  it('puts the detector in the corner farthest from the door', () => {
    const [det] = placeRoomItems(room, [{ symbol: 'eps_motion', place: 'corner', qty: 1 }], opts);
    expect(det.x).toBeGreaterThan(0.37);
    expect(det.y).toBeGreaterThan(0.44);
  });

  it('centres a single ceiling light and spreads several along the long side', () => {
    const [one] = placeRoomItems(room, [{ symbol: 'light_ceiling', place: 'ceiling', qty: 1 }], opts);
    expect(one.x).toBeCloseTo(0.3, 1);
    expect(one.y).toBeCloseTo(0.35, 1);
    const two = placeRoomItems(room, [{ symbol: 'light_ceiling', place: 'ceiling', qty: 2 }], opts);
    expect(Math.abs(two[0].x - two[1].x)).toBeGreaterThan(0.07);
  });

  it('works without a scale and without doors', () => {
    const placed = placeRoomItems({ points: room.points }, [
      { symbol: 'switch_single', place: 'door', qty: 1 },
      { symbol: 'outlet_double', place: 'walls', qty: 3 },
      { symbol: 'light_ceiling', place: 'ceiling', qty: 1 },
    ], { aspectRatio: ar, metersPerUnit: null });
    expect(placed).toHaveLength(5);
    expect(placed.every(insideRoom)).toBe(true);
  });

  it('handles an L-shaped room', () => {
    const L = {
      points: [
        { x: 0.1, y: 0.1 }, { x: 0.5, y: 0.1 }, { x: 0.5, y: 0.3 },
        { x: 0.3, y: 0.3 }, { x: 0.3, y: 0.6 }, { x: 0.1, y: 0.6 },
      ],
    };
    const placed = placeRoomItems(L, [
      { symbol: 'light_ceiling', place: 'ceiling', qty: 3 },
      { symbol: 'outlet_double', place: 'walls', qty: 6 },
      { symbol: 'eps_motion', place: 'corner', qty: 1 },
    ], { aspectRatio: 1, metersPerUnit: 15 });
    expect(placed).toHaveLength(10);
    const inL = (p: { x: number; y: number }) =>
      p.x >= 0.1 && p.y >= 0.1 && ((p.x <= 0.5 && p.y <= 0.3) || (p.x <= 0.3 && p.y <= 0.6));
    expect(placed.every(inL)).toBe(true);
  });

  it('puts per-window items at the windows', () => {
    const withWindows = { ...room, windows: [{ wallIndex: 2, position: 0.3 }, { wallIndex: 1, position: 0.5 }] };
    const placed = placeRoomItems(withWindows, [
      { symbol: 'eps_magnetic', place: 'walls', qty: 2, perWindow: true },
      { symbol: 'outlet_double', place: 'walls', qty: 2 },
    ], opts);
    const contacts = placed.filter((p) => p.symbol === 'eps_magnetic');
    expect(contacts).toHaveLength(2);
    // První okno je na spodní stěně (jde zprava doleva), druhé uprostřed pravé stěny.
    expect(contacts[0].y).toBeGreaterThan(0.47);
    expect(contacts[0].x).toBeCloseTo(0.34, 2);
    expect(contacts[1].x).toBeGreaterThan(0.38);
    expect(contacts[1].y).toBeCloseTo(0.35, 2);
    expect(placed.filter((p) => p.symbol === 'outlet_double')).toHaveLength(2);
  });

  it('returns nothing for a degenerate outline', () => {
    expect(placeRoomItems({ points: [{ x: 0, y: 0 }, { x: 1, y: 1 }] }, [{ symbol: 'x', place: 'walls', qty: 2 }], opts)).toEqual([]);
  });
});

describe('roomDetect', () => {
  /** Bílý list, do kterého se kreslí černé čáry. Měřítko 10 bodů na metr. */
  function sheet(width: number, height: number) {
    const data = new Uint8Array(width * height).fill(255);
    const img: GrayImage = { data, width, height };
    const hLine = (y: number, x1: number, x2: number, t = 3) => {
      for (let yy = y; yy < y + t; yy++) for (let x = x1; x <= x2; x++) data[yy * width + x] = 0;
    };
    const vLine = (x: number, y1: number, y2: number, t = 3) => {
      for (let xx = x; xx < x + t; xx++) for (let y = y1; y <= y2; y++) data[y * width + xx] = 0;
    };
    return { img, hLine, vLine };
  }
  const opts = { pxPerM: 10 };

  /** Dům 16 × 8 m se dvěma místnostmi, dveřmi v příčce, vchodem a oknem. */
  function house() {
    const { img, hLine, vLine } = sheet(200, 120);
    hLine(20, 20, 182);
    // Spodní stěna s vchodovými dveřmi 9 bodů.
    hLine(100, 20, 59); hLine(100, 69, 182);
    vLine(20, 20, 102);
    // Pravá stěna s oknem 20 bodů: v mezeře vede tenká čára.
    vLine(180, 20, 39); vLine(180, 60, 102); vLine(181, 40, 59, 1);
    // Příčka v x = 110 s otvorem 12 bodů.
    vLine(110, 20, 50);
    vLine(110, 63, 102);
    // Nábytek tenkou čarou: postel 30 × 20 bodů.
    hLine(30, 30, 60, 1); hLine(50, 30, 60, 1); vLine(30, 30, 50, 1); vLine(60, 30, 50, 1);
    return img;
  }

  const bbox = (points: { x: number; y: number }[]) => ({
    minX: Math.min(...points.map((p) => p.x)), maxX: Math.max(...points.map((p) => p.x)),
    minY: Math.min(...points.map((p) => p.y)), maxY: Math.max(...points.map((p) => p.y)),
  });

  it('converts RGBA to gray with transparency as white', () => {
    const gray = toGray(new Uint8ClampedArray([0, 0, 0, 255, 255, 255, 255, 255, 0, 0, 0, 0]), 3, 1);
    expect([...gray.data]).toEqual([0, 255, 255]);
  });

  it('finds the rooms of a house with thick walls and ignores thin furniture lines', () => {
    const result = detectRooms(house(), opts);
    expect(result.wallStyle).toBe('solid');
    expect(result.rooms).toHaveLength(2);
    const [left, right] = [...result.rooms].sort((a, b) => a.center.x - b.center.x);
    const lb = bbox(left.points);
    expect(lb.minX * 200).toBeCloseTo(23, 0);
    expect(lb.maxX * 200).toBeCloseTo(110, 0);
    expect(lb.minY * 120).toBeCloseTo(23, 0);
    expect(lb.maxY * 120).toBeCloseTo(100, 0);
    expect(left.points).toHaveLength(4);
    expect(right.points).toHaveLength(4);
    expect(left.areaPx).toBeGreaterThan(right.areaPx);
  });

  it('finds the inner door, the entrance and the window', () => {
    const result = detectRooms(house(), opts);
    const order = [...result.rooms].sort((a, b) => a.center.x - b.center.x);
    const leftIndex = result.rooms.indexOf(order[0]);
    const rightIndex = result.rooms.indexOf(order[1]);

    expect(result.doors).toHaveLength(2);
    const inner = result.doors.find((d) => d.b >= 0);
    expect(inner).toBeDefined();
    expect(inner!.x * 200).toBeCloseTo(111.5, 0);
    expect(inner!.y * 120).toBeCloseTo(57, 0);
    expect(inner!.widthPx).toBe(12);
    const entrance = result.doors.find((d) => d.b === -1);
    expect(entrance).toBeDefined();
    expect(entrance!.a).toBe(leftIndex);
    expect(entrance!.x * 200).toBeCloseTo(64.5, 0);
    expect(entrance!.widthPx).toBe(9);

    expect(result.windows).toHaveLength(1);
    expect(result.windows[0].room).toBe(rightIndex);
    expect(result.windows[0].widthPx).toBe(20);
    expect(result.windows[0].y * 120).toBeCloseTo(50, 0);
  });

  it('keeps rooms joined when the opening is wider than the door limit', () => {
    const { img, hLine, vLine } = sheet(200, 120);
    hLine(20, 20, 182); hLine(100, 20, 182); vLine(20, 20, 102); vLine(180, 20, 102);
    // Průchod 30 bodů (3 m) bez dveří.
    vLine(110, 20, 40); vLine(110, 71, 102);
    const result = detectRooms(img, opts);
    expect(result.rooms).toHaveLength(1);
    expect(result.doors).toHaveLength(0);
  });

  it('takes a wide blank opening in an outer wall as a window, so the room does not leak out', () => {
    // Stejný dům, ale okno 20 bodů nemá v mezeře žádnou čáru (tenké čáry se ztratily).
    const { img, hLine, vLine } = sheet(200, 120);
    hLine(20, 20, 182);
    hLine(100, 20, 59); hLine(100, 69, 182);
    vLine(20, 20, 102);
    vLine(180, 20, 39); vLine(180, 60, 102);
    vLine(110, 20, 50); vLine(110, 63, 102);
    const result = detectRooms(img, opts);
    expect(result.rooms).toHaveLength(2);
    expect(result.windows).toHaveLength(1);
    expect(result.windows[0].widthPx).toBe(20);
    expect(result.windows[0].x * 200).toBeCloseTo(181.5, 0);
  });

  it('keeps thin lines when the picture is shrunk', () => {
    const data = new Uint8Array(12 * 6).fill(255);
    for (let y = 0; y < 6; y++) data[y * 12 + 7] = 0;
    const small = shrinkKeepingInk({ data, width: 12, height: 6 }, 3);
    expect(small.width).toBe(4);
    expect(small.height).toBe(2);
    expect([...small.data]).toEqual([255, 255, 0, 255, 255, 255, 0, 255]);
    const same = { data, width: 12, height: 6 };
    expect(shrinkKeepingInk(same, 1)).toBe(same);
  });

  it('keeps a narrow room narrower than a door', () => {
    const { img, hLine, vLine } = sheet(200, 120);
    hLine(20, 20, 182); hLine(100, 20, 182); vLine(20, 20, 102); vLine(180, 20, 102);
    // Úzké WC vpravo, 9 bodů (0,9 m) široké, se dveřmi 7 bodů ve stěně.
    vLine(168, 20, 50); vLine(168, 58, 102);
    const result = detectRooms(img, opts);
    expect(result.rooms).toHaveLength(2);
    const narrow = [...result.rooms].sort((a, b) => b.center.x - a.center.x)[0];
    const b = bbox(narrow.points);
    expect(b.minX * 200).toBeCloseTo(171, 0);
    expect(b.maxX * 200).toBeCloseTo(180, 0);
    expect(result.doors).toHaveLength(1);
    expect(result.doors[0].widthPx).toBe(7);
  });

  it('does not let bold room labels cut into the room outline', () => {
    const { img, hLine, vLine } = sheet(200, 120);
    hLine(20, 20, 182); hLine(100, 20, 182); vLine(20, 20, 102); vLine(180, 20, 102);
    // "Popisek": čtyři písmena tučným tahem 3 body, 5 × 6 bodů, pár metrů od stěn.
    for (const x of [60, 68, 76, 84]) { vLine(x, 55, 60); hLine(55, x, x + 4); }
    const result = detectRooms(img, opts);
    expect(result.rooms).toHaveLength(1);
    expect(result.rooms[0].points).toHaveLength(4);
    expect(result.doors).toHaveLength(0);
  });

  it('keeps a short pier between two doors, so both doors are found', () => {
    const { img, hLine, vLine } = sheet(200, 120);
    hLine(20, 20, 182); hLine(100, 20, 182); vLine(20, 20, 102); vLine(180, 20, 102);
    // Chodba dole (y 70..100) a nad ní dvě místnosti oddělené příčkou v x = 100.
    vLine(100, 20, 72, 4);
    // Stěna chodby se dvěma dveřmi 8 bodů a pilířem 4 body mezi nimi.
    hLine(70, 20, 91, 4); hLine(70, 100, 103, 4); hLine(70, 112, 182, 4);
    const result = detectRooms(img, opts);
    expect(result.rooms).toHaveLength(3);
    expect(result.doors).toHaveLength(2);
    expect(result.doors.map((d) => d.widthPx).sort()).toEqual([8, 8]);
  });

  it('treats the area inside a drawing frame as outside', () => {
    const { img, hLine, vLine } = sheet(300, 200);
    // Rámeček výkresu.
    hLine(5, 5, 294); hLine(192, 5, 294); vLine(5, 5, 194); vLine(292, 5, 194);
    // Dům uprostřed.
    hLine(60, 80, 222); hLine(140, 80, 222); vLine(80, 60, 142); vLine(220, 60, 142);
    const result = detectRooms(img, opts);
    expect(result.rooms).toHaveLength(1);
    const b = bbox(result.rooms[0].points);
    expect(b.minX * 300).toBeCloseTo(83, 0);
    expect(b.maxX * 300).toBeCloseTo(220, 0);
  });

  it('reads a drawing made of thin lines and drops furniture enclosed in a room', () => {
    const { img, hLine, vLine } = sheet(200, 120);
    hLine(20, 20, 181, 1); hLine(100, 20, 181, 1); vLine(20, 20, 100, 1); vLine(181, 20, 100, 1);
    // Příčka s dveřmi 9 bodů.
    vLine(110, 20, 50, 1); vLine(110, 60, 100, 1);
    // Postel 3 × 2 m uprostřed levé místnosti.
    hLine(50, 40, 70, 1); hLine(70, 40, 70, 1); vLine(40, 50, 70, 1); vLine(70, 50, 70, 1);
    const result = detectRooms(img, opts);
    expect(result.wallStyle).toBe('lines');
    expect(result.rooms).toHaveLength(2);
    expect(result.doors).toHaveLength(1);
    expect(result.doors[0].widthPx).toBe(9);
    expect(result.windows).toHaveLength(0);
  });

  it('finds the room under a click', () => {
    const img = house();
    const right = detectRoomAt(img, { x: 150 / 200, y: 0.5 }, opts);
    expect(right).not.toBeNull();
    const b = bbox(right?.points ?? []);
    expect(b.minX * 200).toBeCloseTo(113, 0);
    expect(b.maxX * 200).toBeCloseTo(180, 0);
    // Klepnutí mimo dům nic nenajde.
    expect(detectRoomAt(img, { x: 0.02, y: 0.02 }, opts)).toBeNull();
  });

  it('simplifies a stair-stepped outline to a rectangle', () => {
    const outline = [
      { x: 0, y: 0 }, { x: 50, y: 0 }, { x: 50, y: 1 }, { x: 100, y: 1 }, { x: 100, y: 60 },
      { x: 60, y: 60 }, { x: 60, y: 61 }, { x: 0, y: 61 }, { x: 0, y: 30 }, { x: 1, y: 30 }, { x: 1, y: 10 }, { x: 0, y: 10 },
    ];
    expect(simplifyPolygon(outline, 3)).toHaveLength(4);
  });
});

describe('wizardGenerate', () => {
  const floor = (): Floor => ({
    id: 'f1',
    name: '1. NP',
    floorplanImg: null,
    imageWidth: 2000,
    imageHeight: 1000,
    // Celý výkres měří na šířku 20 m.
    scale: { p1: { x: 0, y: 0.5 }, p2: { x: 1, y: 0.5 }, realDistanceM: 20, aspectRatio: 2 },
    rooms: [
      {
        id: 'r1', name: 'Obývací pokoj', wizardKind: 'living',
        // 6 × 5 m = 30 m².
        points: [{ x: 0.1, y: 0.2 }, { x: 0.4, y: 0.2 }, { x: 0.4, y: 0.7 }, { x: 0.1, y: 0.7 }],
        doors: [{ id: 'd1', wallIndex: 0, position: 0.5, widthM: 0.8 }],
      },
      { id: 'r2', name: 'WC', wizardKind: 'wc', points: [{ x: 0.5, y: 0.2 }, { x: 0.55, y: 0.2 }, { x: 0.55, y: 0.4 }, { x: 0.5, y: 0.4 }] },
    ],
  });
  const types = new Map<string, string>();
  for (const kind of ROOM_KINDS) for (const def of ROOM_STANDARDS[kind.id]) types.set(def.symbol, `type-${def.symbol}`);

  it('computes the room area from the scale', () => {
    const f = floor();
    expect(roomAreaM2(f.rooms![0], f)).toBeCloseTo(30);
    expect(roomAreaM2(f.rooms![1], f)).toBeCloseTo(2);
    expect(roomAreaM2(f.rooms![0], { ...f, scale: undefined })).toBeNull();
  });

  it('creates one row per piece, inside its room, flagged as wizard-made', () => {
    const f = floor();
    const { rows, missing } = buildWizardElements([f], DEFAULT_BRIEF, types, 10);
    const expected = f.rooms!.reduce((sum, room) => sum + totalPieces(itemsForRoom(room, f, DEFAULT_BRIEF)), 0);
    expect(rows).toHaveLength(expected);
    expect(missing.size).toBe(0);
    expect(rows[0].sort_order).toBe(10);
    expect(rows.every((r) => r.params[WIZARD_PARAM] === true && r.floor_id === 'f1')).toBe(true);
    for (const row of rows.filter((r) => r.room_id === 'r1')) {
      expect(row.x).toBeGreaterThanOrEqual(0.1);
      expect(row.x).toBeLessThanOrEqual(0.4);
      expect(row.y).toBeGreaterThanOrEqual(0.2);
      expect(row.y).toBeLessThanOrEqual(0.7);
    }
  });

  it('uses the living-room area: 30 m² at Standard gives 6 double sockets', () => {
    const f = floor();
    const items = itemsForRoom(f.rooms![0], f, DEFAULT_BRIEF);
    expect(items.find((i) => i.symbol === 'outlet_double')?.qty).toBe(6);
  });

  it('reports symbols that have no element type and skips them', () => {
    const f = floor();
    const partial = new Map(types);
    partial.delete('outlet_double');
    const { rows, missing } = buildWizardElements([f], DEFAULT_BRIEF, partial);
    expect(missing.get('outlet_double')).toBe(6);
    expect(rows.some((r) => r.element_type_id === 'type-outlet_double')).toBe(false);
  });

  it('respects manual counts and the per-room level', () => {
    const f = floor();
    f.rooms![1].wizardCounts = { light_ceiling: 3 };
    f.rooms![0].wizardLevel = 'basic';
    const { rows } = buildWizardElements([f], DEFAULT_BRIEF, types);
    expect(rows.filter((r) => r.room_id === 'r2' && r.element_type_id === 'type-light_ceiling')).toHaveLength(3);
    expect(rows.filter((r) => r.room_id === 'r1' && r.element_type_id === 'type-light_ceiling')).toHaveLength(1);
  });
});
