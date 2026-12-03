/**
 * Stěny kreslené dvěma tenkými čarami (výkres elektroinstalace) a výběr
 * způsobu čtení, který dá celé místnosti.
 */
import { describe, expect, it } from 'vitest';
import { type GrayImage } from '../roomDetect';
import { labelRooms, type RoomLabel } from '../roomLabels';
import { prepareDetectImages, readRooms } from '../roomRead';
import { doubleLineWalls } from '../wallBodies';

/** Bílý list, do kterého se kreslí černé čáry. */
function sheet(width: number, height: number) {
  const data = new Uint8Array(width * height).fill(255);
  const img: GrayImage = { data, width, height };
  const hLine = (y: number, x1: number, x2: number, t = 2) => {
    for (let yy = y; yy < y + t; yy++) for (let x = x1; x <= x2; x++) data[yy * width + x] = 0;
  };
  const vLine = (x: number, y1: number, y2: number, t = 2) => {
    for (let xx = x; xx < x + t; xx++) for (let y = y1; y <= y2; y++) data[y * width + xx] = 0;
  };
  return { img, hLine, vLine };
}

/**
 * Dům 12 × 7,5 m v měřítku 80 bodů na metr. Stěny jsou dvě tenké čáry 14 bodů
 * od sebe, příčka má dveře s ostěním, křídlem a obloukem. V ose příčky vede
 * tlustý kabel i přes dveře a v levé místnosti je schodiště.
 */
function electricalPlan() {
  const { img, hLine, vLine } = sheet(1200, 800);
  // Obvodová stěna: vnější a vnitřní čára.
  hLine(100, 100, 1061); hLine(700, 100, 1061); vLine(100, 100, 701); vLine(1060, 100, 701);
  hLine(114, 114, 1047); hLine(686, 114, 1047); vLine(114, 114, 687); vLine(1046, 114, 687);
  // Příčka s dveřmi 1 m (y 300–380) a ostěním.
  vLine(580, 116, 300); vLine(594, 116, 300); vLine(580, 380, 685); vLine(594, 380, 685);
  hLine(300, 580, 595); hLine(380, 580, 595);
  // Křídlo dveří a oblouk do levé místnosti.
  hLine(380, 500, 580, 1);
  for (let a = 0; a <= 90; a += 0.5) {
    const x = Math.round(580 - 80 * Math.cos((a * Math.PI) / 180));
    const y = Math.round(380 - 80 * Math.sin((a * Math.PI) / 180));
    img.data[y * 1200 + x] = 0;
  }
  // Kabel v ose příčky, vede i přes dveře.
  vLine(586, 116, 685, 5);
  // Schodiště u spodní stěny: schodnice a stupně po 22 bodech.
  hLine(600, 200, 442);
  for (let x = 200; x <= 442; x += 22) vLine(x, 600, 685);
  return img;
}

const dark = (img: GrayImage, x: number, y: number) => img.data[y * img.width + x] < 128;

describe('doubleLineWalls', () => {
  it('marks the strip between two wall lines and nothing else', () => {
    const walls = doubleLineWalls(electricalPlan(), 80);
    expect(walls).not.toBeNull();
    if (!walls) return;
    // Tělo obvodové stěny a příčky.
    expect(dark(walls, 107, 400)).toBe(true);
    expect(dark(walls, 600, 693)).toBe(true);
    expect(dark(walls, 583, 200)).toBe(true);
    expect(dark(walls, 583, 500)).toBe(true);
    // Dveře zůstanou otevřené, i když jimi vede kabel.
    expect(dark(walls, 583, 340)).toBe(false);
    // Stupně schodiště, oblouk dveří ani vnitřek místnosti stěna nejsou.
    expect(dark(walls, 211, 640)).toBe(false);
    expect(dark(walls, 321, 601)).toBe(false);
    expect(dark(walls, 500, 379)).toBe(false);
    expect(dark(walls, 800, 400)).toBe(false);
  });

  it('gives up on a drawing whose walls are single lines', () => {
    const { img, hLine, vLine } = sheet(600, 400);
    hLine(50, 50, 550); hLine(350, 50, 550); vLine(50, 50, 350); vLine(550, 50, 351);
    vLine(300, 50, 350);
    expect(doubleLineWalls(img, 40)).toBeNull();
  });
});

describe('readRooms on a drawing with double-line walls', () => {
  const labels: RoomLabel[] = [
    { x: 350 / 1200, y: 250 / 800, name: 'Pokoj', kind: 'bedroom' },
    { x: 800 / 1200, y: 400 / 800, name: 'Kuchyně', kind: 'kitchen' },
  ];

  it('reads whole rooms: stairs and the door swing do not cut pieces off', () => {
    const images = prepareDetectImages(electricalPlan(), 2);
    const result = readRooms(images, { pxPerM: 40, maxDoorM: 1.25, labels });
    expect(result.walls).not.toBeNull();
    expect(result.walls).not.toBe(images.bold);
    expect(result.forceLines).toBe(false);
    expect(result.rooms.map((r) => r.name).sort()).toEqual(['Kuchyně', 'Pokoj']);
    const m2 = (name: string) => (result.rooms.find((r) => r.name === name)?.areaPx ?? 0) / (40 * 40);
    // Vnitřní rozměry: pokoj 5,8 × 7,1 m, kuchyně 5,6 × 7,1 m.
    expect(m2('Pokoj')).toBeGreaterThan(38);
    expect(m2('Pokoj')).toBeLessThan(42.5);
    expect(m2('Kuchyně')).toBeGreaterThan(37);
    expect(m2('Kuchyně')).toBeLessThan(41);
  });

  it('reads them without labels too', () => {
    const images = prepareDetectImages(electricalPlan(), 2);
    const result = readRooms({ ...images, bold: null }, { pxPerM: 40, maxDoorM: 1.25 });
    expect(result.walls).not.toBeNull();
    expect(result.rooms).toHaveLength(2);
  });
});

describe('readRooms and a staircase with two flights', () => {
  it('does not make a room of the second flight', () => {
    const { img, hLine, vLine } = sheet(300, 200);
    // Dům 16 × 8 m: pokoj vlevo, vpravo kuchyně a v rohu schodiště.
    hLine(20, 20, 182, 3); hLine(100, 20, 182, 3); vLine(20, 20, 102, 3); vLine(180, 20, 102, 3);
    vLine(110, 20, 50, 3); vLine(110, 63, 102, 3);
    // Schodiště 2,5 × 3 m, středová zeď a podesta u pravé stěny.
    hLine(68, 152, 182, 3); vLine(152, 68, 75, 3); vLine(152, 88, 102, 3);
    hLine(84, 152, 163, 3); hLine(84, 174, 182, 3);
    const labels: RoomLabel[] = [
      { x: 60 / 300, y: 60 / 200, name: 'Pokoj', kind: 'bedroom' },
      { x: 130 / 300, y: 45 / 200, name: 'Kuchyně', kind: 'kitchen' },
      { x: 166 / 300, y: 94 / 200, name: 'Schodiště', kind: 'stairs' },
    ];
    const result = readRooms({ gray: img, bold: null }, { pxPerM: 10, maxDoorM: 1.25, labels });
    expect(result.rooms.map((r) => r.name).sort()).toEqual(['Kuchyně', 'Pokoj', 'Schodiště']);
    // Bez popisků se nic nevyřazuje.
    expect(readRooms({ gray: img, bold: null }, { pxPerM: 10, maxDoorM: 1.25 }).rooms).toHaveLength(4);
  });
});

describe('labelRooms with two labels in one room', () => {
  it('names the room after the more important one: a hall with a pantry is a hall', () => {
    const room = { points: [{ x: 0.1, y: 0.1 }, { x: 0.5, y: 0.1 }, { x: 0.5, y: 0.5 }, { x: 0.1, y: 0.5 }], center: { x: 0.3, y: 0.3 } };
    const labels: RoomLabel[] = [
      { x: 0.4, y: 0.4, name: 'Komora', kind: 'pantry' },
      { x: 0.2, y: 0.2, name: 'Hala', kind: 'hall' },
    ];
    const { rooms } = labelRooms([room], labels, { aspectRatio: 1, meter: 0.05 });
    expect(rooms).toHaveLength(1);
    expect(rooms[0]).toMatchObject({ name: 'Hala + Komora', kind: 'hall', labels: 2 });
  });
});
