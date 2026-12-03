/**
 * Čtení místností ze skutečných výkresů: popisky z textu PDF, stěny podle
 * tloušťky čar, dohledání místností podle popisků.
 */
import { describe, expect, it } from 'vitest';
import {
  boldLines, detectRooms, detectRoomsAt, squeezeRoomsAt, type GrayImage,
} from '../roomDetect';
import {
  findRoomLabels, labelRooms, pageTextItems, rotateRoomLabels, tidyRoomName,
  type PageTextItem, type RoomLabel,
} from '../roomLabels';
import { detectSizes, labelInside, prepareDetectImages, readRooms, uniqueRoomNames } from '../roomRead';
import { guessRoomKind } from '../roomStandards';

/** Bílý list, do kterého se kreslí černé čáry. */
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

const bbox = (points: { x: number; y: number }[]) => ({
  minX: Math.min(...points.map((p) => p.x)), maxX: Math.max(...points.map((p) => p.x)),
  minY: Math.min(...points.map((p) => p.y)), maxY: Math.max(...points.map((p) => p.y)),
});

const text = (str: string, x: number, y: number, h = 0.01): PageTextItem => ({ str, x, y, h });

describe('guessRoomKind (strict)', () => {
  it('needs a word of the name to start with the keyword', () => {
    expect(guessRoomKind('Technická místnost', true)).toBe('utility');
    expect(guessRoomKind('Obývací pokoj', true)).toBe('living');
    expect(guessRoomKind('KOUPELNA', true)).toBe('bathroom');
    // Poznámky ve výkresu, které nejsou místnosti.
    expect(guessRoomKind('Elektrotechnická zařízení', true)).toBeNull();
    expect(guessRoomKind('Skladba podlahy', true)).toBeNull();
  });
});

describe('roomLabels', () => {
  it('tidies names written in capitals', () => {
    expect(tidyRoomName('OBÝVACÍ  POKOJ')).toBe('Obývací pokoj');
    expect(tidyRoomName('wc')).toBe('WC');
    expect(tidyRoomName('Kuch. kout')).toBe('Kuch. kout');
  });

  it('reads the room legend and puts the names on the codes in the plan', () => {
    const items = [
      // Legenda vpravo: kód, název, plocha.
      text('N1.01', 0.80, 0.50), text('CHODBA', 0.84, 0.50), text('6,37', 0.90, 0.50),
      text('N1.02', 0.80, 0.52), text('KUCHYNĚ', 0.84, 0.52), text('9,55', 0.90, 0.52),
      text('N1.03', 0.80, 0.54), text('LOŽNICE', 0.84, 0.54), text('15,69', 0.90, 0.54),
      // Kódy v půdorysu.
      text('N1.01', 0.30, 0.60), text('N1.02', 0.50, 0.55), text('N1.03', 0.55, 0.40),
      // Kóty a poznámky.
      text('4 050', 0.40, 0.20), text('SOUSEDNÍ RODINNÝ DŮM', 0.5, 0.25),
    ];
    const labels = findRoomLabels(items);
    expect(labels.map((l) => l.name).sort()).toEqual(['Chodba', 'Kuchyně', 'Ložnice']);
    const kitchen = labels.find((l) => l.name === 'Kuchyně');
    expect(kitchen).toMatchObject({ x: 0.5, y: 0.55, kind: 'kitchen', code: 'N1.02', areaM2: 9.55 });
    // Řádky legendy samy popiskem nejsou.
    expect(labels.every((l) => l.x < 0.7)).toBe(true);
  });

  it('reads names written straight into the plan, with the area below', () => {
    const labels = findRoomLabels([
      text('Koupelna', 0.40, 0.40), text('8,61 m²', 0.40, 0.42),
      text('Obývací pokoj s kuchyní', 0.60, 0.50), text('48,84 m2', 0.60, 0.52),
      text('Skladba podlahy', 0.20, 0.80), text('Rozvaděč RH', 0.30, 0.30),
    ]);
    expect(labels).toHaveLength(2);
    expect(labels[0]).toMatchObject({ name: 'Koupelna', kind: 'bathroom', areaM2: 8.61 });
    expect(labels[1].areaM2).toBe(48.84);
  });

  it('takes an unknown name under a room number when other labels are rooms', () => {
    const items = [text('101', 0.3, 0.3), text('zádveří', 0.3, 0.32), text('102', 0.5, 0.3), text('hobby', 0.5, 0.32)];
    const labels = findRoomLabels(items);
    expect(labels.map((l) => l.name)).toEqual(['Zádveří', 'Hobby']);
    expect(labels[1]).toMatchObject({ kind: null, code: '102' });
    // Bez jediné skutečné místnosti jde o čísla a poznámky.
    expect(findRoomLabels([text('102', 0.5, 0.3), text('hobby', 0.5, 0.32)])).toEqual([]);
  });

  it('turns labels with the page', () => {
    const label: RoomLabel = { x: 0.2, y: 0.1, name: 'Kuchyně', kind: 'kitchen' };
    // Otočení o 90° doprava: levý horní roh se přesune vpravo nahoru.
    expect(rotateRoomLabels([label], 90)[0]).toMatchObject({ x: 0.9, y: 0.2 });
    expect(rotateRoomLabels([label], 180)[0].x).toBeCloseTo(0.8);
    expect(rotateRoomLabels([label], 180)[0].y).toBeCloseTo(0.9);
    expect(rotateRoomLabels([label], 0)[0]).toMatchObject({ x: 0.2, y: 0.1 });
  });

  it('places PDF text by its centre', () => {
    // List 200 × 100 bodů, počátek PDF vlevo dole; text 40 bodů dlouhý, písmo 10 bodů.
    const toViewport = (x: number, y: number) => [x, 100 - y];
    const items = pageTextItems(
      [{ str: ' Kuchyně ', transform: [10, 0, 0, 10, 80, 45], width: 40 }, { str: '  ', transform: [10, 0, 0, 10, 0, 0], width: 5 }],
      toViewport, 200, 100,
    );
    expect(items).toHaveLength(1);
    expect(items[0].str).toBe('Kuchyně');
    expect(items[0].x).toBeCloseTo(0.5);
    expect(items[0].y).toBeCloseTo(0.5);
    expect(items[0].h).toBeCloseTo(0.1);
  });

  it('keeps labelled rooms and their neighbours, drops areas elsewhere on the sheet', () => {
    const rect = (x1: number, y1: number, x2: number, y2: number) => ({
      points: [{ x: x1, y: y1 }, { x: x2, y: y1 }, { x: x2, y: y2 }, { x: x1, y: y2 }],
      center: { x: (x1 + x2) / 2, y: (y1 + y2) / 2 },
    });
    const kitchen = rect(0.2, 0.2, 0.4, 0.5);
    const unnamedNext = rect(0.41, 0.2, 0.5, 0.5);
    const titleBlock = rect(0.8, 0.8, 0.95, 0.95);
    const labels: RoomLabel[] = [
      { x: 0.3, y: 0.3, name: 'Kuchyně', kind: 'kitchen', areaM2: 9.5 },
      { x: 0.3, y: 0.7, name: 'Chodba', kind: 'hall' },
    ];
    const out = labelRooms([kitchen, unnamedNext, titleBlock], labels, { aspectRatio: 1.4, meter: 0.02 });
    expect(out.rooms.map((r) => r.room)).toEqual([kitchen, unnamedNext]);
    expect(out.rooms[0]).toMatchObject({ name: 'Kuchyně', kind: 'kitchen', areaM2: 9.5 });
    expect(out.rooms[1].name).toBeNull();
    expect(out.missing.map((l) => l.name)).toEqual(['Chodba']);
    // Bez popisků se nic nevyřazuje.
    expect(labelRooms([kitchen, titleBlock], [], { aspectRatio: 1.4, meter: 0.02 }).rooms).toHaveLength(2);
  });
});

describe('roomDetect on real-drawing features', () => {
  it('separates bold wall strokes from thin ones', () => {
    const { img, hLine, vLine } = sheet(300, 200);
    // Stěny tahem 6 bodů, nábytek a kóty tahem 1 bod.
    hLine(20, 20, 280, 6); hLine(170, 20, 280, 6); vLine(20, 20, 175, 6); vLine(275, 20, 175, 6);
    for (let y = 40; y < 160; y += 6) hLine(y, 40, 250, 1);
    const bold = boldLines(img);
    expect(bold).not.toBeNull();
    expect(bold!.data[22 * 300 + 100]).toBe(0);
    expect(bold!.data[40 * 300 + 100]).toBe(255);
    // Výkres kreslený jednou tloušťkou tlusté čáry nemá.
    const plain = sheet(300, 200);
    for (let y = 20; y < 180; y += 8) plain.hLine(y, 20, 280, 1);
    expect(boldLines(plain.img)).toBeNull();
  });

  it('reads walls from the bold mask and ignores dense thin drawing inside', () => {
    const { img, hLine, vLine } = sheet(200, 120);
    hLine(20, 20, 182); hLine(100, 20, 182); vLine(20, 20, 102); vLine(180, 20, 102);
    vLine(110, 20, 50); vLine(110, 63, 102);
    const bold: GrayImage = { data: new Uint8Array(img.data), width: 200, height: 120 };
    // Tenká kresba přes celý dům (kóty, šrafy), která by jinak místnosti rozsekala.
    for (let y = 30; y < 100; y += 10) hLine(y, 10, 190, 1);
    const result = detectRooms(img, { pxPerM: 10, bold });
    expect(result.wallStyle).toBe('solid');
    expect(result.rooms).toHaveLength(2);
    expect(result.doors).toHaveLength(1);
    expect(result.doors[0].widthPx).toBe(12);
  });

  it('keeps a wardrobe drawn against the wall inside the room', () => {
    const { img, hLine, vLine } = sheet(200, 120);
    hLine(20, 20, 181, 1); hLine(100, 20, 181, 1); vLine(20, 20, 100, 1); vLine(181, 20, 100, 1);
    // Skříň 3 × 1,5 m u horní stěny.
    hLine(35, 60, 90, 1); vLine(60, 20, 35, 1); vLine(90, 20, 35, 1);
    const result = detectRooms(img, { pxPerM: 10 });
    expect(result.wallStyle).toBe('lines');
    expect(result.rooms).toHaveLength(1);
    expect(result.rooms[0].points).toHaveLength(4);
    // Plocha celé místnosti 16 × 8 m včetně skříně.
    expect(result.rooms[0].areaPx / 100).toBeGreaterThan(120);
  });

  it('does not take a dimension strip for a room', () => {
    const { img, hLine, vLine } = sheet(200, 120);
    hLine(30, 20, 181, 1); hLine(100, 20, 181, 1); vLine(20, 30, 100, 1); vLine(181, 30, 100, 1);
    // Kótovací řetězec nad domem: pás 0,5 m vysoký, dělený značkami.
    hLine(10, 20, 181, 1); hLine(15, 20, 181, 1);
    for (const x of [20, 70, 120, 181]) vLine(x, 10, 15, 1);
    const result = detectRooms(img, { pxPerM: 10 });
    expect(result.rooms).toHaveLength(1);
    expect(bbox(result.rooms[0].points).minY * 120).toBeGreaterThan(25);
  });

  it('does not split a narrow room where two piers face a thin drawing', () => {
    const { img, hLine, vLine } = sheet(200, 70);
    // Koupelna 15,7 × 1,7 m mezi dvěma stěnami.
    hLine(20, 20, 182); hLine(40, 20, 182); vLine(20, 20, 42); vLine(180, 20, 42);
    // Dva výstupky stěny 0,6 m od sebe a mezi nimi tenká kresba (umyvadlo):
    // sloupce mezi nimi vypadají jako otvor ve stěně s oknem.
    vLine(90, 23, 27); vLine(99, 23, 27); vLine(95, 26, 36, 1);
    // Nejširší dveře 0,9 m: hloubka místnosti 1,7 m ani 1,2 m pod výstupky dveřmi nejsou.
    const result = detectRooms(img, { pxPerM: 10, maxDoorM: 0.9 });
    expect(result.rooms).toHaveLength(1);
    expect(bbox(result.rooms[0].points).minX * 200).toBeCloseTo(23, 0);
    expect(bbox(result.rooms[0].points).maxX * 200).toBeCloseTo(180, 0);
    // Do šířky dveří by to mohly být dveře s prahem a místnost se rozdělí.
    expect(detectRooms(img, { pxPerM: 10, maxDoorM: 2 }).rooms.length).toBeGreaterThan(1);
  });

  it('tells a door with a threshold from a window by the door leaf', () => {
    const plan = (leaf: boolean) => {
      const { img, hLine, vLine } = sheet(200, 120);
      hLine(20, 20, 182); vLine(20, 20, 102); vLine(180, 20, 102);
      // Spodní stěna s otvorem 9 bodů, ve kterém je nakreslený práh.
      hLine(100, 20, 59); hLine(100, 69, 182); hLine(101, 60, 68, 1);
      // Křídlo dveří: tenká čára od zárubně kolmo do místnosti.
      if (leaf) vLine(60, 91, 99, 1);
      return img;
    };
    const asWindow = detectRooms(plan(false), { pxPerM: 10 });
    expect(asWindow.doors).toHaveLength(0);
    expect(asWindow.windows).toHaveLength(1);
    const asDoor = detectRooms(plan(true), { pxPerM: 10 });
    expect(asDoor.windows).toHaveLength(0);
    expect(asDoor.doors).toHaveLength(1);
    expect(asDoor.doors[0]).toMatchObject({ b: -1, widthPx: 9 });
    expect(asDoor.gaps).toHaveLength(1);
  });

  it('takes a blank opening in a thick outer wall for a window', () => {
    const { img, hLine, vLine } = sheet(200, 120);
    // Obvodová stěna 0,5 m, otvor 0,9 m bez kresby.
    hLine(20, 20, 184, 5); vLine(20, 20, 104, 5); vLine(180, 20, 104, 5);
    hLine(100, 20, 59, 5); hLine(100, 69, 184, 5);
    const result = detectRooms(img, { pxPerM: 10 });
    expect(result.rooms).toHaveLength(1);
    expect(result.doors).toHaveLength(0);
    expect(result.windows).toHaveLength(1);
    expect(result.windows[0].widthPx).toBe(9);
  });

  it('finds rooms around several points in one go', () => {
    const { img, hLine, vLine } = sheet(200, 120);
    hLine(20, 20, 182); hLine(100, 20, 182); vLine(20, 20, 102); vLine(180, 20, 102);
    vLine(110, 20, 50); vLine(110, 63, 102);
    const found = detectRoomsAt(img, [
      { x: 60 / 200, y: 0.5 }, { x: 150 / 200, y: 0.5 }, { x: 70 / 200, y: 0.6 }, { x: 0.02, y: 0.02 },
    ], { pxPerM: 10 });
    expect(found[0]).not.toBeNull();
    expect(found[1]).not.toBeNull();
    expect(bbox(found[1]!.points).minX * 200).toBeCloseTo(113, 0);
    // Třetí bod leží ve stejné místnosti jako první, čtvrtý mimo dům.
    expect(found[2]).toBeNull();
    expect(found[3]).toBeNull();
  });

  /** Dům se dvěma místnostmi spojenými průchodem 1,1 m, širším než nejširší dveře 0,9 m. */
  function openPlan() {
    const { img, hLine, vLine } = sheet(200, 120);
    hLine(20, 20, 182); hLine(100, 20, 182); vLine(20, 20, 102); vLine(180, 20, 102);
    vLine(80, 20, 50); vLine(80, 62, 102);
    return img;
  }

  it('cuts a room off at an opening too wide for a door when a label says it is there', () => {
    const img = openPlan();
    const opts = { pxPerM: 10, maxDoorM: 0.9 };
    expect(detectRooms(img, opts).rooms).toHaveLength(1);
    // Levá místnost má 5,7 × 7,7 m.
    const [left] = squeezeRoomsAt(img, [{ x: 50 / 200, y: 0.5 }], opts, [43.9]);
    expect(left).not.toBeNull();
    const b = bbox(left!.points);
    expect(b.minX * 200).toBeCloseTo(23, 0);
    expect(b.maxX * 200).toBeCloseTo(80, 0);
    // Plocha z popisku, která nesedí na nic, co jde vyříznout.
    expect(squeezeRoomsAt(img, [{ x: 50 / 200, y: 0.5 }], opts, [12])[0]).toBeNull();
    // Bez plochy se nesmí vzít celek, ve kterém leží už nalezená místnost.
    const [again] = squeezeRoomsAt(img, [{ x: 50 / 200, y: 0.5 }], opts, [], [{ x: 130 / 200, y: 0.5 }]);
    expect(again).not.toBeNull();
    expect(bbox(again!.points).maxX * 200).toBeCloseTo(80, 0);
  });
});

describe('roomRead', () => {
  it('sizes the picture for detection', () => {
    expect(detectSizes(3200, 2263)).toEqual({ width: 3200, height: 2264, factor: 2 });
    expect(detectSizes(1000, 700)).toEqual({ width: 1000, height: 700, factor: 1 });
    expect(detectSizes(5000, 2500)).toEqual({ width: 4800, height: 2400, factor: 3 });
  });

  it('prepares the detection picture and has no bold mask for a one-weight drawing', () => {
    const { img, hLine } = sheet(40, 20);
    hLine(10, 4, 35, 1);
    const images = prepareDetectImages(img, 2);
    expect(images.gray.width).toBe(20);
    expect(images.gray.height).toBe(10);
    expect(images.bold).toBeNull();
  });

  it('names rooms from labels, drops areas outside the house and remaps doors', () => {
    const { img, hLine, vLine } = sheet(300, 200);
    // Dům 16 × 8 m vlevo nahoře, dvě místnosti a dveře v příčce.
    hLine(20, 20, 182); hLine(100, 20, 182); vLine(20, 20, 102); vLine(180, 20, 102);
    vLine(110, 20, 50); vLine(110, 63, 102);
    // Rohové razítko vpravo dole: uzavřená buňka daleko od domu.
    hLine(150, 230, 290); hLine(185, 230, 290); vLine(230, 150, 187); vLine(288, 150, 187);
    const labels: RoomLabel[] = [
      { x: 60 / 300, y: 60 / 200, name: 'Ložnice', kind: 'bedroom', areaM2: 67 },
      { x: 150 / 300, y: 60 / 200, name: 'Hobby', kind: null },
    ];
    const plain = readRooms({ gray: img, bold: null }, { pxPerM: 10, maxDoorM: 1.25 });
    expect(plain.rooms).toHaveLength(3);
    expect(plain.named).toBe(0);

    const result = readRooms({ gray: img, bold: null }, { pxPerM: 10, maxDoorM: 1.25, labels });
    expect(result.rooms.map((r) => r.name).sort()).toEqual(['Hobby', 'Ložnice']);
    expect(result.named).toBe(2);
    expect(result.missing).toEqual([]);
    const bedroom = result.rooms.find((r) => r.name === 'Ložnice');
    expect(bedroom).toMatchObject({ kind: 'bedroom', labelAreaM2: 67, seeded: false });
    expect(result.doors).toHaveLength(1);
    expect([...result.doors[0].rooms].sort()).toEqual([0, 1]);
  });

  it('finds a labelled room that leaked through a wide opening', () => {
    const { img, hLine, vLine } = sheet(200, 120);
    hLine(20, 20, 182); hLine(100, 20, 182); vLine(20, 20, 102); vLine(180, 20, 102);
    vLine(80, 20, 50); vLine(80, 62, 102);
    const labels: RoomLabel[] = [
      { x: 50 / 200, y: 0.5, name: 'Kuchyně', kind: 'kitchen', areaM2: 43.9 },
      { x: 130 / 200, y: 0.5, name: 'Obývací pokoj', kind: 'living', areaM2: 74.7 },
    ];
    const result = readRooms({ gray: img, bold: null }, { pxPerM: 10, maxDoorM: 0.9, labels });
    // První průchod najde jednu spojenou plochu se dvěma popisky; víc z ní bez
    // zásahu uživatele dělat nejde, ale nic se neztratí.
    expect(result.rooms).toHaveLength(1);
    expect(result.rooms[0].name).toBe('Obývací pokoj + Kuchyně');
    expect(result.rooms[0].kind).toBe('living');
  });

  it('reads the drawing as thin lines when bold strokes are cables, not walls', () => {
    const { img, hLine, vLine } = sheet(200, 120);
    // Stěny tenkou čarou, dvě místnosti s dveřmi v příčce.
    hLine(20, 20, 181, 1); hLine(100, 20, 181, 1); vLine(20, 20, 100, 1); vLine(181, 20, 100, 1);
    vLine(110, 20, 50, 1); vLine(110, 60, 100, 1);
    // Kabel tlustou čarou podél horní stěny přes obě místnosti a odbočka dolů.
    const bold = sheet(200, 120);
    for (const draw of [img, bold.img]) {
      for (let x = 22; x <= 179; x++) for (let t = 0; t < 3; t++) draw.data[(22 + t) * 200 + x] = 0;
      for (let y = 22; y <= 40; y++) for (let t = 0; t < 3; t++) draw.data[y * 200 + 70 + t] = 0;
    }
    const labels: RoomLabel[] = [
      { x: 50 / 200, y: 80 / 120, name: 'Pokoj', kind: 'bedroom' },
      { x: 150 / 200, y: 80 / 120, name: 'Kuchyně', kind: 'kitchen' },
    ];
    const result = readRooms({ gray: img, bold: bold.img }, { pxPerM: 10, maxDoorM: 1.25, labels });
    expect(result.forceLines).toBe(true);
    expect(result.wallStyle).toBe('lines');
    expect(result.rooms.map((r) => r.name).sort()).toEqual(['Kuchyně', 'Pokoj']);
    expect(result.doors).toHaveLength(1);
    // Bez popisků není podle čeho vybírat a zůstane první čtení.
    expect(readRooms({ gray: img, bold: bold.img }, { pxPerM: 10, maxDoorM: 1.25 }).forceLines).toBe(false);
  });

  it('names a room added by a click and keeps names unique', () => {
    const square = [{ x: 0.1, y: 0.1 }, { x: 0.4, y: 0.1 }, { x: 0.4, y: 0.4 }, { x: 0.1, y: 0.4 }];
    const labels: RoomLabel[] = [{ x: 0.7, y: 0.7, name: 'Garáž', kind: 'garage' }, { x: 0.2, y: 0.2, name: 'Pokoj', kind: 'bedroom' }];
    expect(labelInside(square, labels)?.name).toBe('Pokoj');
    expect(labelInside(square, [])).toBeNull();
    expect(labelInside(square, undefined)).toBeNull();
    expect(uniqueRoomNames(['Pokoj', null, 'Pokoj', 'Místnost 1', null, 'Pokoj']))
      .toEqual(['Pokoj', 'Místnost 1', 'Pokoj 2', 'Místnost 1 2', 'Místnost 2', 'Pokoj 3']);
  });
});
