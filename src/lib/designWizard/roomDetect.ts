/**
 * Čtení místností, dveří a oken z obrázku půdorysu, bez AI.
 *
 * Postup:
 * 1. Tmavé body obrázku jsou čáry výkresu. Pokud jsou stěny kreslené silně
 *    (plnou čarou nebo výplní), berou se jako stěny jen silné čáry; nábytek,
 *    kóty, popisky a oblouky dveří tím vypadnou. U výkresu, kde jsou stěny jen
 *    dvě tenké čáry, se jako překážka bere všechno.
 * 2. Dveře a okna jsou mezery ve stěně: krátký úsek volného místa, který má
 *    na obou koncích stěnu a je jen tak vysoký, jak je stěna silná. Mezera,
 *    přes kterou vedou tenké čáry, je okno; prázdná je dveře.
 * 3. Mezery se zazdí a uzavřené plochy jsou místnosti. Jejich obrys se
 *    zjednoduší na mnohoúhelník.
 *
 * Je to odhad. Čistý výkres z CAD vychází dobře, sken s nábytkem hůř, šikmé
 * stěny se neumí. Proto jde vše v průvodci opravit a doplnit ručně.
 *
 * Soubor nesahá na DOM, pracuje jen s poli čísel, aby šel testovat.
 */

export interface Pt { x: number; y: number }

/** Obrázek ve stupních šedi, 0 = černá, 255 = bílá. */
export interface GrayImage { data: Uint8Array | Uint8ClampedArray; width: number; height: number }

export interface DetectOptions {
  /** Kolik bodů obrázku je jeden metr. Bez měřítka odhad. */
  pxPerM: number;
  /** Nejširší otvor ve stěně, který se ještě bere jako dveře (m). */
  maxDoorM?: number;
  /** Menší plochy se za místnost nepovažují (m²). */
  minAreaM2?: number;
  /** Práh tmavosti čáry; bez hodnoty se určí z obrázku. */
  threshold?: number;
  /**
   * Jen tlusté čáry výkresu (viz boldLines), ve stejné velikosti jako obrázek.
   * Když jsou k dispozici, berou se za stěny ony a tenké čáry (kóty, šrafy,
   * nábytek) místnosti nedělí.
   */
  bold?: GrayImage | null;
  /**
   * Číst výkres jako tenké čáry, i když v něm tlusté čáry jsou. U výkresu
   * elektroinstalace bývají tlusté kabely a značky, ne stěny.
   */
  forceLines?: boolean;
  /**
   * `bold` jsou stěny složené z dvojic tenkých čar (viz wallBodies). Jejich
   * konce u dveří nejsou rovné, takže se mezera hledá s větší tolerancí.
   */
  doubleLine?: boolean;
  /**
   * Stěny, které uživatel nakreslil ručně (viz drawnWalls), ve stejné velikosti
   * jako obrázek. Přidají se ke stěnám z výkresu při každém způsobu čtení.
   */
  drawn?: GrayImage | null;
}

export interface DetectedRoom {
  /** Obrys v normalizovaných souřadnicích 0..1. */
  points: Pt[];
  areaPx: number;
  /** Střed plochy, normalizovaně. */
  center: Pt;
}

export interface DetectedDoor {
  /** Indexy do pole rooms; -1 = venkovní prostor. */
  a: number;
  b: number;
  /** Střed otvoru, normalizovaně. */
  x: number;
  y: number;
  /** Šířka otvoru v bodech obrázku. */
  widthPx: number;
}

export interface DetectedWindow {
  /** Index do pole rooms. */
  room: number;
  x: number;
  y: number;
  widthPx: number;
}

/** Mezera ve stěně s nakresleným křídlem dveří. */
export interface DetectedGap {
  x: number;
  y: number;
  widthPx: number;
}

export interface DetectResult {
  rooms: DetectedRoom[];
  doors: DetectedDoor[];
  windows: DetectedWindow[];
  /** Mezery s křídlem dveří, i ty, které žádné dvě místnosti neoddělily (jen u silných stěn). */
  gaps: DetectedGap[];
  /** 'solid' = stěny kreslené silně, okna jdou poznat; 'lines' = tenké čáry. */
  wallStyle: 'solid' | 'lines';
  width: number;
  height: number;
}

/** RGBA → stupně šedi. Průhledné body se berou jako bílé. */
export function toGray(rgba: Uint8ClampedArray | Uint8Array, width: number, height: number): GrayImage {
  const data = new Uint8Array(width * height);
  for (let i = 0, j = 0; i < data.length; i++, j += 4) {
    const alpha = rgba[j + 3] / 255;
    const lum = 0.299 * rgba[j] + 0.587 * rgba[j + 1] + 0.114 * rgba[j + 2];
    data[i] = Math.round(lum * alpha + 255 * (1 - alpha));
  }
  return { data, width, height };
}

/**
 * Zmenší obrázek celým násobkem tak, že z každého čtverce bodů zůstane ten
 * nejtmavší. Běžné zmenšení tenké čáry (okna, příčky v CAD výkresu) rozmaže
 * do šeda a ty pak zmizí pod prahem; takhle zůstanou jako čára silná jeden bod.
 */
export function shrinkKeepingInk(img: GrayImage, factor: number): GrayImage {
  const k = Math.floor(factor);
  if (k <= 1) return img;
  const width = Math.max(1, Math.floor(img.width / k));
  const height = Math.max(1, Math.floor(img.height / k));
  const data = new Uint8Array(width * height);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      let darkest = 255;
      for (let dy = 0; dy < k; dy++) {
        const row = (y * k + dy) * img.width + x * k;
        for (let dx = 0; dx < k; dx++) {
          const v = img.data[row + dx];
          if (v < darkest) darkest = v;
        }
      }
      data[y * width + x] = darkest;
    }
  }
  return { data, width, height };
}

/** Práh mezi čárou a papírem (Otsu), držený v rozumných mezích. */
export function inkThreshold(img: GrayImage): number {
  const hist = new Float64Array(256);
  for (let i = 0; i < img.data.length; i++) hist[img.data[i]] += 1;
  const total = img.data.length;
  let sumAll = 0;
  for (let v = 0; v < 256; v++) sumAll += v * hist[v];
  let sumBg = 0;
  let countBg = 0;
  let best = 128;
  let bestVar = -1;
  for (let v = 0; v < 256; v++) {
    countBg += hist[v];
    if (countBg === 0) continue;
    const countFg = total - countBg;
    if (countFg === 0) break;
    sumBg += v * hist[v];
    const meanBg = sumBg / countBg;
    const meanFg = (sumAll - sumBg) / countFg;
    const between = countBg * countFg * (meanBg - meanFg) ** 2;
    if (between > bestVar) { bestVar = between; best = v; }
  }
  return Math.min(200, Math.max(90, best));
}

/**
 * Stavební výkres kreslí stěny v řezu tlustou čarou a všechno ostatní (kóty,
 * šrafy, nábytek) tenkou. Když jsou ve výkresu obě tloušťky zřetelně oddělené,
 * vrátí obrázek jen s tlustými čarami; jinak null (výkres má jednu tloušťku
 * čar, nebo plynulou škálu). Počítá se na velkém obrázku, před zmenšením, kde
 * je rozdíl tlouštěk ještě vidět.
 */
export function boldLines(img: GrayImage, threshold = inkThreshold(img)): GrayImage | null {
  const { width, height, data } = img;
  const size = width * height;
  const CAP = 12;
  // Tloušťka čáry v bodě = kratší z vodorovného a svislého běhu tmavých bodů.
  const thickness = new Uint8Array(size);
  for (let y = 0; y < height; y++) {
    let start = -1;
    for (let x = 0; x <= width; x++) {
      const on = x < width && data[y * width + x] < threshold;
      if (on && start < 0) start = x;
      if (!on && start >= 0) {
        const run = Math.min(CAP, x - start);
        for (let k = start; k < x; k++) thickness[y * width + k] = run;
        start = -1;
      }
    }
  }
  for (let x = 0; x < width; x++) {
    let start = -1;
    for (let y = 0; y <= height; y++) {
      const on = y < height && data[y * width + x] < threshold;
      if (on && start < 0) start = y;
      if (!on && start >= 0) {
        const run = Math.min(CAP, y - start);
        for (let k = start; k < y; k++) {
          const i = k * width + x;
          if (run < thickness[i]) thickness[i] = run;
        }
        start = -1;
      }
    }
  }
  const hist = new Float64Array(CAP + 1);
  let total = 0;
  for (let i = 0; i < size; i++) if (thickness[i]) { hist[thickness[i]] += 1; total += 1; }
  if (total === 0) return null;
  // Hledá se "údolí": tloušťka, která se skoro nevyskytuje, s výraznou
  // skupinou tenčích čar pod ní a tlustších nad ní.
  let cut = 0;
  let cutShare = Infinity;
  for (let w = 2; w <= 6; w++) {
    let below = 0; let above = 0; let peakBelow = 0; let peakAbove = 0;
    for (let v = 1; v < w; v++) { below += hist[v]; peakBelow = Math.max(peakBelow, hist[v]); }
    for (let v = w + 1; v <= CAP; v++) { above += hist[v]; peakAbove = Math.max(peakAbove, hist[v]); }
    if (below < total * 0.3 || above < total * 0.15) continue;
    // Prohlížeč čáry vyhlazuje, takže údolí nebývá hluboké: stačí polovina menšího vrcholu.
    if (hist[w] > Math.min(peakBelow, peakAbove) * 0.5) continue;
    if (hist[w] < cutShare) { cutShare = hist[w]; cut = w; }
  }
  if (cut === 0) return null;
  const out = new Uint8Array(size).fill(255);
  for (let i = 0; i < size; i++) if (thickness[i] >= cut) out[i] = 0;
  return { data: out, width, height };
}

/** Vzdálenost (šachovnicová) každého bodu k nejbližšímu bodu masky. */
function chessDistance(mask: Uint8Array, width: number, height: number, carry?: Int32Array): Uint16Array {
  const INF = 65535;
  const dist = new Uint16Array(width * height);
  for (let i = 0; i < dist.length; i++) dist[i] = mask[i] ? 0 : INF;
  const relax = (i: number, j: number) => {
    const d = dist[j] + 1;
    if (d < dist[i]) {
      dist[i] = d;
      if (carry) carry[i] = carry[j];
    }
  };
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = y * width + x;
      if (dist[i] === 0) continue;
      if (x > 0) relax(i, i - 1);
      if (y > 0) {
        relax(i, i - width);
        if (x > 0) relax(i, i - width - 1);
        if (x < width - 1) relax(i, i - width + 1);
      }
    }
  }
  for (let y = height - 1; y >= 0; y--) {
    for (let x = width - 1; x >= 0; x--) {
      const i = y * width + x;
      if (dist[i] === 0) continue;
      if (x < width - 1) relax(i, i + 1);
      if (y < height - 1) {
        relax(i, i + width);
        if (x < width - 1) relax(i, i + width + 1);
        if (x > 0) relax(i, i + width - 1);
      }
    }
  }
  return dist;
}

/** Označí souvislé oblasti masky (sousedství přes hranu). Vrací počet oblastí. */
function labelComponents(mask: Uint8Array, width: number, height: number, labels: Int32Array): number {
  const stack = new Int32Array(width * height);
  let count = 0;
  for (let start = 0; start < mask.length; start++) {
    if (!mask[start] || labels[start] !== 0) continue;
    count += 1;
    let top = 0;
    stack[top++] = start;
    labels[start] = count;
    while (top > 0) {
      const i = stack[--top];
      const x = i % width;
      if (x > 0 && mask[i - 1] && labels[i - 1] === 0) { labels[i - 1] = count; stack[top++] = i - 1; }
      if (x < width - 1 && mask[i + 1] && labels[i + 1] === 0) { labels[i + 1] = count; stack[top++] = i + 1; }
      if (i >= width && mask[i - width] && labels[i - width] === 0) { labels[i - width] = count; stack[top++] = i - width; }
      if (i < mask.length - width && mask[i + width] && labels[i + width] === 0) { labels[i + width] = count; stack[top++] = i + width; }
    }
  }
  return count;
}

/** Obrys oblasti po hranách bodů. Vrací rohy v bodech obrázku. */
function traceOutline(labels: Int32Array, width: number, height: number, label: number, start: number): Pt[] {
  const has = (x: number, y: number) => x >= 0 && y >= 0 && x < width && y < height && labels[y * width + x] === label;
  const sx = start % width;
  const sy = Math.floor(start / width);
  // Směry: 0 východ, 1 jih, 2 západ, 3 sever. Oblast je po pravé ruce.
  const DX = [1, 0, -1, 0];
  const DY = [0, 1, 0, -1];
  let x = sx;
  let y = sy;
  let dir = 0;
  const points: Pt[] = [];
  const limit = 4 * (width + 1) * (height + 1);
  for (let step = 0; step < limit; step++) {
    let aheadRight: boolean;
    let aheadLeft: boolean;
    if (dir === 0) { aheadRight = has(x, y); aheadLeft = has(x, y - 1); }
    else if (dir === 1) { aheadRight = has(x - 1, y); aheadLeft = has(x, y); }
    else if (dir === 2) { aheadRight = has(x - 1, y - 1); aheadLeft = has(x - 1, y); }
    else { aheadRight = has(x, y - 1); aheadLeft = has(x - 1, y - 1); }
    let next = dir;
    if (!aheadRight) next = (dir + 1) % 4;
    else if (aheadLeft) next = (dir + 3) % 4;
    if (step > 0 && x === sx && y === sy && next === 0) break;
    if (next !== dir || step === 0) points.push({ x, y });
    dir = next;
    x += DX[dir];
    y += DY[dir];
  }
  return points;
}

function perpendicularDistance(p: Pt, a: Pt, b: Pt): number {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const len = Math.hypot(dx, dy);
  if (len === 0) return Math.hypot(p.x - a.x, p.y - a.y);
  return Math.abs(dy * p.x - dx * p.y + b.x * a.y - b.y * a.x) / len;
}

function simplifyOpen(points: Pt[], eps: number): Pt[] {
  if (points.length < 3) return points;
  const keep = new Uint8Array(points.length);
  keep[0] = 1;
  keep[points.length - 1] = 1;
  const stack: [number, number][] = [[0, points.length - 1]];
  while (stack.length > 0) {
    const [from, to] = stack.pop() as [number, number];
    let worst = -1;
    let worstDist = eps;
    for (let i = from + 1; i < to; i++) {
      const d = perpendicularDistance(points[i], points[from], points[to]);
      if (d > worstDist) { worstDist = d; worst = i; }
    }
    if (worst >= 0) {
      keep[worst] = 1;
      stack.push([from, worst], [worst, to]);
    }
  }
  return points.filter((_, i) => keep[i] === 1);
}

/** Zjednoduší uzavřený mnohoúhelník (Douglas–Peucker) a srovná téměř vodorovné a svislé hrany. */
export function simplifyPolygon(points: Pt[], eps: number): Pt[] {
  if (points.length <= 4) return points;
  // Uzavřený obrys se rozdělí ve dvou nejvzdálenějších bodech.
  let far = 0;
  let farDist = -1;
  for (let i = 1; i < points.length; i++) {
    const d = Math.hypot(points[i].x - points[0].x, points[i].y - points[0].y);
    if (d > farDist) { farDist = d; far = i; }
  }
  const first = simplifyOpen(points.slice(0, far + 1), eps);
  const second = simplifyOpen([...points.slice(far), points[0]], eps);
  let poly = [...first.slice(0, -1), ...second.slice(0, -1)].map((p) => ({ ...p }));

  for (let pass = 0; pass < 2; pass++) {
    for (let i = 0; i < poly.length; i++) {
      const a = poly[i];
      const b = poly[(i + 1) % poly.length];
      const dx = Math.abs(b.x - a.x);
      const dy = Math.abs(b.y - a.y);
      if (dx === 0 && dy === 0) continue;
      // Do 6 stupňů od osy se hrana bere jako vodorovná nebo svislá.
      if (dy <= dx * 0.105) { const y = (a.y + b.y) / 2; a.y = y; b.y = y; }
      else if (dx <= dy * 0.105) { const x = (a.x + b.x) / 2; a.x = x; b.x = x; }
    }
  }

  // Po srovnání mohou vzniknout body na přímce nebo dvojice na stejném místě.
  const cleaned: Pt[] = [];
  for (let i = 0; i < poly.length; i++) {
    const prev = poly[(i + poly.length - 1) % poly.length];
    const cur = poly[i];
    const next = poly[(i + 1) % poly.length];
    if (Math.hypot(cur.x - prev.x, cur.y - prev.y) < 0.5) continue;
    if (perpendicularDistance(cur, prev, next) < Math.min(0.75, eps / 2)) continue;
    cleaned.push(cur);
  }
  poly = cleaned.length >= 3 ? cleaned : poly;
  return poly;
}

interface Band {
  x1: number; y1: number; x2: number; y2: number;
  /** Mezera ve vodorovné stěně (běží podél osy x). */
  horizontal: boolean;
  /** opening = široký otvor bez kresby; oknem se stane, jen když vede ven. */
  kind: 'door' | 'window' | 'opening';
  /** U mezery je nakreslené křídlo dveří. */
  leaf?: boolean;
}

interface Regions {
  labels: Int32Array;
  count: number;
  area: Int32Array;
  outside: Uint8Array;
  first: Int32Array;
  sumX: Float64Array;
  sumY: Float64Array;
  box: { minX: Int32Array; maxX: Int32Array; minY: Int32Array; maxY: Int32Array };
}

interface Analysis extends Regions {
  bands: Band[];
  solid: boolean;
  radius: number;
  minAreaPx: number;
  maxDoorPx: number;
  /** O kolik bodů se obrys místnosti zacelí (výklenky od nábytku, značek a popisků). */
  closePx: number;
  /** Užší pás není místnost, ale stěna, kótovací řetězec nebo řádek tabulky. */
  minWidthPx: number;
  /** Mezery s nakresleným křídlem dveří, i ty, které žádné dvě plochy neoddělily. */
  doorGaps: Band[];
  /** Stěny bez zazděných otvorů. */
  walls: Uint8Array;
  pxPerM: number;
}

/** Silné čáry: co zbude, když se z čar odstraní vše tenčí než 2 × r + 1 bodů. */
function thickInk(ink: Uint8Array, width: number, height: number, r: number): { thick: Uint8Array; toFree: Uint16Array } {
  const free = new Uint8Array(ink.length);
  for (let i = 0; i < ink.length; i++) free[i] = ink[i] ? 0 : 1;
  const toFree = chessDistance(free, width, height);
  const core = new Uint8Array(ink.length);
  for (let i = 0; i < ink.length; i++) core[i] = ink[i] && toFree[i] > r ? 1 : 0;
  const toCore = chessDistance(core, width, height);
  const thick = new Uint8Array(ink.length);
  for (let i = 0; i < ink.length; i++) thick[i] = ink[i] && toCore[i] <= r ? 1 : 0;
  return { thick, toFree };
}

/**
 * Odstraní ze stěn drobné samostatné kousky: písmena popisků, značky, tečky.
 * Stěny tvoří dlouhé souvislé celky, písmeno je malý ostrůvek. S `strokeLimit`
 * se odstraní jen kousky s tenkým tahem, takže krátký silný pilíř mezi dvěma
 * dveřmi zůstane.
 */
function dropSmallPieces(
  walls: Uint8Array, width: number, height: number, maxDim: number, toFree: Uint16Array, strokeLimit: number | null,
): void {
  const labels = new Int32Array(walls.length);
  const count = labelComponents(walls, width, height, labels);
  const minX = new Int32Array(count + 1).fill(width);
  const maxX = new Int32Array(count + 1).fill(-1);
  const minY = new Int32Array(count + 1).fill(height);
  const maxY = new Int32Array(count + 1).fill(-1);
  const stroke = new Uint16Array(count + 1);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = y * width + x;
      const l = labels[i];
      if (l === 0) continue;
      if (x < minX[l]) minX[l] = x;
      if (x > maxX[l]) maxX[l] = x;
      if (y < minY[l]) minY[l] = y;
      if (y > maxY[l]) maxY[l] = y;
      if (toFree[i] > stroke[l]) stroke[l] = toFree[i];
    }
  }
  const drop = new Uint8Array(count + 1);
  for (let l = 1; l <= count; l++) {
    const small = Math.max(maxX[l] - minX[l], maxY[l] - minY[l]) + 1 < maxDim;
    drop[l] = small && (strokeLimit === null || stroke[l] <= strokeLimit) ? 1 : 0;
  }
  for (let i = 0; i < walls.length; i++) if (drop[labels[i]]) walls[i] = 0;
}

/**
 * Mezery ve stěnách v jednom směru. `at(u, v)` čte stěnu v souřadnicích, kde
 * u běží podél stěny; pro svislé stěny se volá s prohozenými osami.
 */
function findGaps(
  lenU: number,
  lenV: number,
  at: (u: number, v: number) => number,
  minLen: number,
  maxLen: number,
  minThick: number,
  maxThick: number,
  tol = 1,
): { u1: number; u2: number; v1: number; v2: number }[] {
  const done: { u1: number; u2: number; v1: number; v2: number }[] = [];
  let open: { u1: number; u2: number; v1: number; v2: number }[] = [];
  for (let v = 0; v <= lenV; v++) {
    const next: typeof open = [];
    if (v < lenV) {
      let u = 0;
      while (u < lenU) {
        if (at(u, v)) { u += 1; continue; }
        const start = u;
        while (u < lenU && !at(u, v)) u += 1;
        // Úsek musí mít stěnu na obou koncích; okraj obrázku se nepočítá.
        if (start === 0 || u === lenU) continue;
        const len = u - start;
        if (len < minLen || len > maxLen) continue;
        const same = open.find((g) => Math.abs(g.u1 - start) <= tol && Math.abs(g.u2 - u) <= tol && g.v2 === v);
        if (same) { same.v2 = v + 1; same.u1 = Math.min(same.u1, start); same.u2 = Math.max(same.u2, u); next.push(same); }
        else next.push({ u1: start, u2: u, v1: v, v2: v + 1 });
      }
    }
    for (const g of open) {
      if (next.includes(g)) continue;
      const thick = g.v2 - g.v1;
      if (thick >= minThick && thick <= maxThick) done.push(g);
    }
    open = next;
  }
  return done;
}

/** Uzavřené plochy mezi překážkami. Malé zúžení odstraní štěrbiny a spáry v kresbě. */
function segment(barrier: Uint8Array, width: number, height: number, radius: number): Regions {
  const size = width * height;
  const toBarrier = chessDistance(barrier, width, height);
  const core = new Uint8Array(size);
  for (let i = 0; i < size; i++) core[i] = toBarrier[i] > radius ? 1 : 0;
  const labels = new Int32Array(size);
  const count = labelComponents(core, width, height, labels);
  // Jádra se vrátí do původní velikosti; popisek se nese s nejbližším jádrem.
  const toCore = chessDistance(core, width, height, labels);
  for (let i = 0; i < size; i++) if (!core[i] && (toCore[i] > radius || barrier[i])) labels[i] = 0;

  return measure(labels, count, width, height);
}

/** Plocha, obrys a těžiště každé plochy; plochy u okraje listu jsou venek. */
function measure(labels: Int32Array, count: number, width: number, height: number): Regions {
  const area = new Int32Array(count + 1);
  const outside = new Uint8Array(count + 1);
  const first = new Int32Array(count + 1).fill(-1);
  const sumX = new Float64Array(count + 1);
  const sumY = new Float64Array(count + 1);
  const minX = new Int32Array(count + 1).fill(width);
  const maxX = new Int32Array(count + 1).fill(-1);
  const minY = new Int32Array(count + 1).fill(height);
  const maxY = new Int32Array(count + 1).fill(-1);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const l = labels[y * width + x];
      if (l === 0) continue;
      area[l] += 1;
      sumX[l] += x;
      sumY[l] += y;
      if (first[l] < 0) first[l] = y * width + x;
      if (x < minX[l]) minX[l] = x;
      if (x > maxX[l]) maxX[l] = x;
      if (y < minY[l]) minY[l] = y;
      if (y > maxY[l]) maxY[l] = y;
      if (x === 0 || y === 0 || x === width - 1 || y === height - 1) outside[l] = 1;
    }
  }
  for (let l = 1; l <= count; l++) {
    const bw = maxX[l] - minX[l] + 1;
    const bh = maxY[l] - minY[l] + 1;
    // Plocha kolem domu uvnitř rámečku výkresu: zabírá skoro celý list, ale je řídká.
    if (bw > width * 0.8 && bh > height * 0.8) outside[l] = 1;
    if (area[l] < bw * bh * 0.2) outside[l] = 1;
  }
  return { labels, count, area, outside, first, sumX, sumY, box: { minX, maxX, minY, maxY } };
}

/**
 * Plochy, které jsou od místnosti oddělené jen tenkou čarou a z větší části
 * ji mají kolem sebe, do ní patří: výseč otevíraných dveří, postel u stěny,
 * stůl. Kus stěny kreslené dvěma čarami sousedí s místností nejvýš z poloviny
 * obvodu, takže zůstane stranou.
 */
function mergeAttached(r: Regions, width: number, height: number): Regions {
  const n = r.count;
  const { labels } = r;
  const reach = 3;
  const perimeter = new Float64Array(n + 1);
  const shared = new Map<number, number>();
  const steps = [1, -1, width, -width];
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = y * width + x;
      const a = labels[i];
      if (a === 0) continue;
      for (let d = 0; d < 4; d++) {
        // Kolik kroků zbývá k okraji obrázku v daném směru.
        const room = d === 0 ? width - 1 - x : d === 1 ? x : d === 2 ? height - 1 - y : y;
        if (room === 0) { perimeter[a] += 1; continue; }
        if (labels[i + steps[d]] === a) continue;
        perimeter[a] += 1;
        for (let k = 1; k <= Math.min(reach, room); k++) {
          const b = labels[i + steps[d] * k];
          if (b === 0) continue;
          if (b !== a) shared.set(a * (n + 1) + b, (shared.get(a * (n + 1) + b) ?? 0) + 1);
          break;
        }
      }
    }
  }
  const best = new Int32Array(n + 1);
  const bestShare = new Float64Array(n + 1);
  for (const [key, value] of shared) {
    const a = Math.floor(key / (n + 1));
    const b = key % (n + 1);
    if (value > bestShare[a]) { bestShare[a] = value; best[a] = b; }
  }
  const target = new Int32Array(n + 1);
  for (let l = 1; l <= n; l++) target[l] = l;
  const find = (l: number): number => { while (target[l] !== l) l = target[l]; return l; };
  const order = Array.from({ length: n }, (_, k) => k + 1).sort((p, q) => r.area[p] - r.area[q]);
  let merged = 0;
  for (const l of order) {
    const b = best[l];
    if (b === 0 || r.outside[l] || r.outside[b]) continue;
    if (r.area[b] < r.area[l] * 2) continue;
    if (bestShare[l] < perimeter[l] * 0.55) continue;
    const root = find(b);
    if (root === l) continue;
    target[l] = root;
    merged += 1;
  }
  if (merged === 0) return r;
  for (let i = 0; i < labels.length; i++) if (labels[i] !== 0) labels[i] = find(labels[i]);
  return measure(labels, n, width, height);
}

/** Popisek plochy u bodu; když bod padne na čáru, zkusí se kousek dál stejným směrem. -1 = mimo obrázek. */
function labelNear(
  labels: Int32Array, width: number, height: number, x: number, y: number, dx: number, dy: number, step: number,
  blocked?: Uint8Array,
): number {
  for (let k = 1; k <= 4; k++) {
    const px = Math.round(x + dx * step * k);
    const py = Math.round(y + dy * step * k);
    if (px < 0 || py < 0 || px >= width || py >= height) return -1;
    const l = labels[py * width + px];
    if (l !== 0) return l;
    // Za stěnou už je jiná místnost; ta s mezerou nesousedí.
    if (blocked && blocked[py * width + px]) return 0;
  }
  return 0;
}

/** Plochy po obou stranách mezery: popisek, 0 = žádná, -1 = mimo obrázek. */
function bandSides(
  labels: Int32Array, width: number, height: number, b: Band, step: number, blocked?: Uint8Array,
): [number, number] {
  const cx = (b.x1 + b.x2 - 1) / 2;
  const cy = (b.y1 + b.y2 - 1) / 2;
  return b.horizontal
    ? [labelNear(labels, width, height, cx, b.y1, 0, -1, step, blocked), labelNear(labels, width, height, cx, b.y2 - 1, 0, 1, step, blocked)]
    : [labelNear(labels, width, height, b.x1, cy, -1, 0, step, blocked), labelNear(labels, width, height, b.x2 - 1, cy, 1, 0, step, blocked)];
}

/**
 * Vede od mezery ve stěně do místnosti křídlo dveří? Hledá se tenká čára kolmá
 * ke stěně, souvislá aspoň na polovinu šířky otvoru, na jedné nebo druhé
 * straně stěny. Parapet a čáry okna běží podél stěny, oblouk otevírání je
 * kolmý jen krátce a vynášecí čára kóty je mnohem delší než otvor.
 */
function hasDoorLeaf(
  ink: Uint8Array, walls: Uint8Array, width: number, height: number,
  x1: number, y1: number, x2: number, y2: number, horizontal: boolean,
): boolean {
  const len = horizontal ? x2 - x1 : y2 - y1;
  const need = Math.max(4, Math.round(len * 0.5));
  const most = Math.round(len * 1.3);
  const depth = Math.round(len * 1.7);
  const thinAt = (x: number, y: number) =>
    x >= 0 && y >= 0 && x < width && y < height && ink[y * width + x] === 1 && walls[y * width + x] === 0;
  // u běží podél stěny, v od stěny do místnosti.
  const from = (horizontal ? x1 : y1) - 2;
  const to = (horizontal ? x2 : y2) + 2;
  for (const dir of [-1, 1]) {
    const edge = dir < 0 ? (horizontal ? y1 : x1) - 1 : (horizontal ? y2 : x2);
    for (let u = from; u < to; u++) {
      let run = 0;
      let gap = 0;
      for (let k = 0; k <= depth; k++) {
        const v = edge + dir * k;
        // Čára může o bod uhnout do strany.
        const hit = k < depth && (horizontal
          ? thinAt(u, v) || thinAt(u + 1, v)
          : thinAt(v, u) || thinAt(v, u + 1));
        if (hit) { run += 1 + gap; gap = 0; continue; }
        if (run > 0 && gap < 1 && k < depth) { gap += 1; continue; }
        if (run >= need && run <= most) return true;
        run = 0;
        gap = 0;
      }
    }
  }
  return false;
}

/**
 * Rozbor výkresu je drahý a pro stejný obrázek a nastavení se ptá několikrát
 * za sebou (hledání místností, dohledání podle popisků, klepnutí uživatele),
 * proto se pár posledních výsledků pamatuje.
 */
const analysed: { img: GrayImage; bold: GrayImage | null; drawn: GrayImage | null; key: string; result: Analysis }[] = [];

function analyse(img: GrayImage, opts: DetectOptions): Analysis {
  const bold = opts.bold ?? null;
  const drawn = opts.drawn ?? null;
  const key = [opts.pxPerM, opts.maxDoorM, opts.minAreaM2, opts.threshold, !!opts.forceLines, !!opts.doubleLine].join('|');
  const hit = analysed.find((e) => e.img === img && e.bold === bold && e.drawn === drawn && e.key === key);
  if (hit) return hit.result;
  const result = analyseNow(img, opts);
  analysed.push({ img, bold, drawn, key, result });
  if (analysed.length > 3) analysed.shift();
  return result;
}

function analyseNow(img: GrayImage, opts: DetectOptions): Analysis {
  const { width, height } = img;
  const size = width * height;
  const ppm = opts.pxPerM > 0 ? opts.pxPerM : 50;
  const threshold = opts.threshold ?? inkThreshold(img);
  const ink = new Uint8Array(size);
  let inkCount = 0;
  for (let i = 0; i < size; i++) {
    if (img.data[i] < threshold) { ink[i] = 1; inkCount += 1; }
  }

  // Silné stěny, nebo jen tenké čáry?
  const thinR = ppm >= 90 ? 2 : 1;
  const { thick, toFree } = thickInk(ink, width, height, thinR);
  let thickCount = 0;
  for (let i = 0; i < size; i++) thickCount += thick[i];
  const bold = !opts.forceLines && opts.bold && opts.bold.width === width && opts.bold.height === height ? opts.bold : null;
  const solid = !opts.forceLines && (bold !== null || (inkCount > 0 && thickCount >= inkCount * 0.3 && thickCount >= size * 0.002));
  let walls: Uint8Array;
  if (bold) {
    // Stěny = tlusté čáry. Tučná písmena popisků jsou drobné kousky a zmizí.
    walls = new Uint8Array(size);
    for (let i = 0; i < size; i++) walls[i] = bold.data[i] < 128 ? 1 : 0;
    dropSmallPieces(walls, width, height, 0.3 * ppm, toFree, null);
  } else {
    walls = solid ? thick : new Uint8Array(ink);
    dropSmallPieces(walls, width, height, 0.6 * ppm, toFree, solid ? Math.max(2, Math.round(0.03 * ppm)) : null);
  }
  // Ručně nakreslené stěny platí vždy, ať se výkres čte jakkoli.
  const drawn = opts.drawn && opts.drawn.width === width && opts.drawn.height === height ? opts.drawn : null;
  if (drawn) {
    for (let i = 0; i < size; i++) if (drawn.data[i] < 128) { walls[i] = 1; ink[i] = 1; }
  }

  // Mezery ve stěnách: dveře a okna.
  const minDoor = Math.max(4, Math.round(0.5 * ppm));
  const maxDoor = Math.max(minDoor + 1, Math.round((opts.maxDoorM ?? 1.2) * ppm));
  const maxGap = solid ? Math.max(maxDoor, Math.round(4 * ppm)) : maxDoor;
  // Obvodová stěna se zateplením mívá přes 60 cm.
  const maxThick = Math.max(4, Math.round((solid ? 0.9 : 0.65) * ppm));
  // Stěna z jediné tenké čáry má mezeru vysokou jeden bod.
  const minThick = solid ? 2 : 1;
  const candidates: Band[] = [];
  const classify = (x1: number, y1: number, x2: number, y2: number, horizontal: boolean) => {
    const len = horizontal ? x2 - x1 : y2 - y1;
    let thin = 0;
    if (solid) {
      for (let y = y1; y < y2; y++) for (let x = x1; x < x2; x++) if (ink[y * width + x] && !walls[y * width + x]) thin += 1;
    }
    const share = thin / Math.max(1, (x2 - x1) * (y2 - y1));
    // Kresba v mezeře znamená okno, ale i dveře kreslené s prahem. Dveře mají
    // navíc křídlo: tenkou čáru kolmo ke stěně, dlouhou jako otvor. Hledá se
    // jen v příčkách; u silné obvodové stěny by ho napodobily vynášecí čáry kót.
    const wallThick = horizontal ? y2 - y1 : x2 - x1;
    const leaf = solid && share >= 0.08 && len <= maxDoor && wallThick <= 0.3 * ppm
      && hasDoorLeaf(ink, walls, width, height, x1, y1, x2, y2, horizontal);
    if (solid && share >= 0.08 && !leaf) candidates.push({ x1, y1, x2, y2, horizontal, kind: 'window' });
    else if (leaf) candidates.push({ x1, y1, x2, y2, horizontal, kind: 'door', leaf: true });
    else if (len <= maxDoor) candidates.push({ x1, y1, x2, y2, horizontal, kind: 'door' });
    else if (solid) candidates.push({ x1, y1, x2, y2, horizontal, kind: 'opening' });
  };
  const ragged = bold && opts.doubleLine ? Math.max(1, Math.round(0.08 * ppm)) : 1;
  for (const g of findGaps(width, height, (u, v) => walls[v * width + u], minDoor, maxGap, minThick, maxThick, ragged)) {
    classify(g.u1, g.v1, g.u2, g.v2, true);
  }
  for (const g of findGaps(height, width, (u, v) => walls[u * width + v], minDoor, maxGap, minThick, maxThick, ragged)) {
    classify(g.v1, g.u1, g.v2, g.u2, false);
  }

  const radius = Math.max(1, Math.round(0.07 * ppm));
  const build = (bands: Band[]): Regions => {
    const barrier = new Uint8Array(walls);
    for (const b of bands) {
      for (let y = b.y1; y < b.y2; y++) for (let x = b.x1; x < b.x2; x++) barrier[y * width + x] = 1;
    }
    return segment(barrier, width, height, radius);
  };

  // První průchod zazdí všechny mezery. Skutečné dveře a okna oddělují dvě
  // různé plochy; mezera se stejnou plochou z obou stran (např. mezi stěnou a
  // nábytkem) je planá a ve druhém průchodu se vynechá, aby v obrysu místnosti
  // nezůstal zářez.
  // Planá mezera může v prvním průchodu rozdělit místnost a tím "potvrdit"
  // jinou planou mezeru, proto se vyřazuje opakovaně, dokud se něco mění.
  let built = build(candidates);
  let bands: Band[] = candidates;
  const blocked = opts.doubleLine ? walls : undefined;
  for (let round = 0; round < 14; round++) {
    const isOutside = (l: number) => l === -1 || (l > 0 && built.outside[l] === 1);
    // Kde leží zazděné mezery: plocha za jinou mezerou zatím není vidět.
    const covered = new Uint8Array(size);
    for (const b of bands) {
      for (let y = b.y1; y < b.y2; y++) for (let x = b.x1; x < b.x2; x++) if (!walls[y * width + x]) covered[y * width + x] = 1;
    }
    const kept: Band[] = [];
    const unsure: Band[] = [];
    for (const b of bands) {
      const [one, two] = bandSides(built.labels, width, height, b, radius + 2, blocked);
      if (one === 0 || two === 0) {
        // Stranu zakrývá jiná (možná planá) mezera: rozhodne se, až ta zmizí.
        const [hidOne, hidTwo] = bandSides(covered as unknown as Int32Array, width, height, b, radius + 2, blocked);
        // Jen u stěn ze dvou čar: kusy kresby uvnitř místností (schodnice, vanička)
        // tam dávají hodně planých mezer, které se navzájem zakrývají.
        if (blocked && ((one === 0 && hidOne === 1) || (two === 0 && hidTwo === 1))) { kept.push(b); unsure.push(b); }
        continue;
      }
      if (one === two) continue;
      // Otvor širší než dveře (okno, prosklená stěna) se zazdí jen v obvodové
      // stěně. Mezi dvěma místnostmi je to volný průchod, nebo vůbec žádný otvor:
      // úzká místnost mezi dvěma protilehlými stěnami vypadá jako "mezera" s
      // kresbou uvnitř. Místnosti zůstanou spojené.
      const length = b.horizontal ? b.x2 - b.x1 : b.y2 - b.y1;
      if ((b.kind === 'opening' || length > maxDoor) && isOutside(one) === isOutside(two)) continue;
      kept.push(b);
    }
    if (kept.length === bands.length) {
      // Nic se nezměnilo: zbylé mezery se zakrývají navzájem. Planá mezera mezi
      // stěnou a kusem kresby bývá dlouhá, dveře krátké: nejdřív se vyřadí
      // všechny delší než dveře, a když žádná taková není, ta nejdelší.
      if (unsure.length === 0) break;
      const span = (b: Band) => (b.horizontal ? b.x2 - b.x1 : b.y2 - b.y1);
      const long = unsure.filter((b) => span(b) > maxDoor);
      const out = long.length > 0 ? long : [unsure.reduce((p, q) => (span(q) > span(p) ? q : p))];
      bands = kept.filter((b) => !out.includes(b));
    } else {
      bands = kept;
    }
    built = build(bands);
  }
  bands = bands.map((b) => (b.kind === 'opening' ? { ...b, kind: 'window' as const } : b));
  const regions = solid ? built : mergeAttached(built, width, height);

  const minAreaPx = (opts.minAreaM2 ?? 1.2) * ppm * ppm;
  const closePx = solid ? radius : Math.max(radius, Math.round(0.3 * ppm));
  const minWidthPx = 0.7 * ppm;
  const doorGaps = candidates.filter((b) => b.leaf);
  return { ...regions, bands, solid, radius, minAreaPx, maxDoorPx: maxDoor, closePx, minWidthPx, doorGaps, walls, pxPerM: ppm };
}

function roomFromLabel(a: Analysis, label: number, width: number, height: number): DetectedRoom | null {
  // Výřez kolem místnosti s okrajem, aby se zacelení nedotklo hrany výřezu.
  const c = a.closePx;
  const pad = c + 2;
  const x0 = Math.max(0, a.box.minX[label] - pad);
  const y0 = Math.max(0, a.box.minY[label] - pad);
  const x1 = Math.min(width - 1, a.box.maxX[label] + pad);
  const y1 = Math.min(height - 1, a.box.maxY[label] + pad);
  const w = x1 - x0 + 1 + 2;
  const h = y1 - y0 + 1 + 2;
  const mask = new Uint8Array(w * h);
  for (let y = y0; y <= y1; y++) {
    for (let x = x0; x <= x1; x++) if (a.labels[y * width + x] === label) mask[(y - y0 + 1) * w + (x - x0 + 1)] = 1;
  }
  // Zacelení: plocha se o c bodů rozšíří a zase zúží. Úzké výklenky (skříň,
  // linka, značka na stěně, čára dveří) tím zmizí, rohy a stěny zůstanou.
  const toMask = chessDistance(mask, w, h);
  const open = new Uint8Array(w * h);
  for (let i = 0; i < open.length; i++) open[i] = toMask[i] > c ? 1 : 0;
  const toOpen = chessDistance(open, w, h);
  const closed = new Int32Array(w * h);
  let area = 0;
  let sumX = 0;
  let sumY = 0;
  let start = -1;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      // Hrana výřezu je vždy mimo místnost.
      if (x === 0 || y === 0 || x === w - 1 || y === h - 1) continue;
      if (!mask[i] && toOpen[i] <= c) continue;
      closed[i] = 1;
      area += 1;
      sumX += x;
      sumY += y;
      if (start < 0) start = i;
    }
  }
  if (start < 0) return null;
  const outline = traceOutline(closed, w, h, 1, start);
  const simple = simplifyPolygon(outline, Math.max(2, a.radius));
  if (simple.length < 3) return null;
  const ox = x0 - 1;
  const oy = y0 - 1;
  return {
    points: simple.map((p) => ({ x: (p.x + ox) / width, y: (p.y + oy) / height })),
    areaPx: area,
    center: { x: (sumX / area + ox + 0.5) / width, y: (sumY / area + oy + 0.5) / height },
  };
}

/**
 * Plocha uzavřená uvnitř jiné místnosti je nábytek (postel, vana, stůl), ne
 * místnost: ze tří stran ze čtyř ji hned za tenkou čarou obklopuje tatáž
 * místnost. Dosah je jen pár bodů, aby se nepřekročila skutečná stěna.
 * U výkresu se silnými stěnami se tenké čáry nábytku vůbec nečtou.
 */
function enclosingLabel(a: Analysis, width: number, height: number, l: number): number {
  if (a.solid) return 0;
  const cx = (a.box.minX[l] + a.box.maxX[l]) / 2;
  const cy = (a.box.minY[l] + a.box.maxY[l]) / 2;
  const around = [
    labelNear(a.labels, width, height, a.box.minX[l], cy, -1, 0, 1.5),
    labelNear(a.labels, width, height, a.box.maxX[l], cy, 1, 0, 1.5),
    labelNear(a.labels, width, height, cx, a.box.minY[l], 0, -1, 1.5),
    labelNear(a.labels, width, height, cx, a.box.maxY[l], 0, 1, 1.5),
  ];
  for (const candidate of around) {
    // Venek místnost neobklopuje: přístavek nebo garáž vyčnívající z domu není nábytek.
    if (candidate <= 0 || candidate === l || a.outside[candidate]) continue;
    if (around.filter((v) => v === candidate).length >= 3 && a.area[candidate] > a.area[l] * 2) return candidate;
  }
  return 0;
}

/** Najde v obrázku místnosti, dveře a okna. */
export function detectRooms(img: GrayImage, opts: DetectOptions): DetectResult {
  const { width, height } = img;
  const a = analyse(img, opts);

  // -2 = není místnost, -1 = venek, jinak index do rooms.
  const roomIndex = new Int32Array(a.count + 1).fill(-2);
  const rooms: DetectedRoom[] = [];
  for (let l = 1; l <= a.count; l++) {
    if (a.outside[l]) { roomIndex[l] = -1; continue; }
    if (a.area[l] < a.minAreaPx) continue;
    const longSide = Math.max(a.box.maxX[l] - a.box.minX[l], a.box.maxY[l] - a.box.minY[l]) + 1;
    if (a.area[l] / longSide < a.minWidthPx) continue;
    if (enclosingLabel(a, width, height, l) !== 0) continue;
    const room = roomFromLabel(a, l, width, height);
    if (!room) continue;
    roomIndex[l] = rooms.length;
    rooms.push(room);
  }

  const doors: DetectedDoor[] = [];
  const windows: DetectedWindow[] = [];
  // Mezera rozdělená na dva pruhy (např. v místě, kde se stýkají dvě stěny) je jedny dveře.
  const near = (p: { x: number; y: number }, q: { x: number; y: number }) =>
    Math.hypot((p.x - q.x) * width, (p.y - q.y) * height) < a.maxDoorPx * 0.6;
  for (const b of a.bands) {
    const [one, two] = bandSides(a.labels, width, height, b, a.radius + 2);
    // Okraj obrázku je venek; bod na čáře bez plochy se nepočítá.
    const sideA = one === -1 ? -1 : one === 0 ? -2 : roomIndex[one];
    const sideB = two === -1 ? -1 : two === 0 ? -2 : roomIndex[two];
    if (sideA === -2 || sideB === -2 || sideA === sideB) continue;
    const inside = Math.max(sideA, sideB);
    const other = Math.min(sideA, sideB);
    if (inside < 0) continue;
    const x = ((b.x1 + b.x2 - 1) / 2 + 0.5) / width;
    const y = ((b.y1 + b.y2 - 1) / 2 + 0.5) / height;
    const widthPx = b.horizontal ? b.x2 - b.x1 : b.y2 - b.y1;
    // Otvor bez křídla v silné obvodové stěně je spíš okno než vchod: oken je
    // v domě mnohem víc a bývají stejně široká jako dveře.
    const wallPx = b.horizontal ? b.y2 - b.y1 : b.x2 - b.x1;
    const thickWall = a.solid && !b.leaf && wallPx > 0.3 * a.pxPerM;
    if ((b.kind === 'window' || thickWall) && other === -1) {
      const same = windows.find((w) => w.room === inside && near(w, { x, y }));
      if (same) same.widthPx = Math.max(same.widthPx, widthPx);
      else windows.push({ room: inside, x, y, widthPx });
    } else if (b.kind === 'door' || widthPx <= a.maxDoorPx) {
      // Mezera s tenkými čarami mezi dvěma místnostmi jsou dveře s prahem, ne okno.
      const same = doors.find((d) => d.a === inside && d.b === other && near(d, { x, y }));
      if (same) same.widthPx = Math.max(same.widthPx, widthPx);
      else doors.push({ a: inside, b: other, x, y, widthPx });
    }
  }

  const gaps = a.doorGaps.map((b) => ({
    x: ((b.x1 + b.x2 - 1) / 2 + 0.5) / width,
    y: ((b.y1 + b.y2 - 1) / 2 + 0.5) / height,
    widthPx: b.horizontal ? b.x2 - b.x1 : b.y2 - b.y1,
  }));
  return { rooms, doors, windows, gaps, wallStyle: a.solid ? 'solid' : 'lines', width, height };
}

/** Plocha v bodě; když bod leží na čáře nebo popisku, vezme se nejbližší plocha v okolí. */
function labelAround(labels: Int32Array, width: number, height: number, px: number, py: number, reach: number): number {
  for (let r = 0; r <= reach; r++) {
    for (let dy = -r; dy <= r; dy++) {
      for (let dx = -r; dx <= r; dx++) {
        if (Math.max(Math.abs(dx), Math.abs(dy)) !== r) continue;
        const x = px + dx;
        const y = py + dy;
        if (x < 0 || y < 0 || x >= width || y >= height) continue;
        const l = labels[y * width + x];
        if (l !== 0) return l;
      }
    }
  }
  return 0;
}

/**
 * Místnosti kolem zadaných bodů (popisky z výkresu, klepnutí uživatele). Když
 * se některá napoprvé nenajde, zkusí se s širšími dveřmi (místnost mohla
 * "vytéct" velkým otvorem). Výkres se rozebírá jen jednou pro každou šířku
 * dveří, ne pro každý bod zvlášť. Dva body ve stejné ploše vrátí jednu
 * místnost: druhý dostane null.
 */
export function detectRoomsAt(img: GrayImage, points: Pt[], opts: DetectOptions): (DetectedRoom | null)[] {
  const { width, height } = img;
  const found: (DetectedRoom | null)[] = points.map(() => null);
  let left = points.map((_, i) => i);
  const base = opts.maxDoorM ?? 1.2;
  for (const maxDoorM of [base, base * 1.6, base * 2.4]) {
    if (left.length === 0) break;
    const a = analyse(img, { ...opts, maxDoorM });
    const used = new Set<number>();
    const still: number[] = [];
    for (const i of left) {
      const px = Math.min(width - 1, Math.max(0, Math.floor(points[i].x * width)));
      const py = Math.min(height - 1, Math.max(0, Math.floor(points[i].y * height)));
      const label = labelAround(a.labels, width, height, px, py, Math.round(a.minWidthPx / 2));
      if (label === 0 || a.outside[label] || a.area[label] < a.minAreaPx / 4) { still.push(i); continue; }
      // Plocha už patří jinému bodu z téhož průchodu.
      if (used.has(label)) continue;
      const room = roomFromLabel(a, label, width, height);
      if (!room) { still.push(i); continue; }
      used.add(label);
      found[i] = room;
    }
    left = still;
  }
  return found;
}

/** Místnost kolem bodu, na který uživatel klepl. */
export function detectRoomAt(img: GrayImage, point: Pt, opts: DetectOptions): DetectedRoom | null {
  return detectRoomsAt(img, [point], opts)[0];
}

/**
 * Poslední pokus o místnost, která má ve výkresu popisek, ale "vytéká"
 * otvorem, který se nepodařilo zazdít (dveře přes celou šířku chodby, široký
 * průchod). Volný prostor se zúží tak, aby se otvory do dané šířky samy
 * zavřely, a kolem bodu se vezme, co zbylo. Zkouší se několik šířek; když je
 * u popisku plocha, vyhraje ta, která jí vyjde nejblíž, a výsledek mimo
 * rozumnou odchylku se zahodí. Plocha, která by spolkla některý z bodů
 * `avoid` (středy už nalezených místností), se nebere. Jen pro výkresy se
 * silnými stěnami: u tenkých čar by zúžení zastavil i nábytek.
 */
export function squeezeRoomsAt(
  img: GrayImage, points: Pt[], opts: DetectOptions,
  expectM2: (number | null | undefined)[] = [], avoid: Pt[] = [],
): (DetectedRoom | null)[] {
  const { width, height } = img;
  const found: (DetectedRoom | null)[] = points.map(() => null);
  if (points.length === 0) return found;
  const a = analyse(img, opts);
  if (!a.solid) return found;
  const size = width * height;
  const barrier = new Uint8Array(a.walls);
  for (const b of a.bands) {
    for (let y = b.y1; y < b.y2; y++) for (let x = b.x1; x < b.x2; x++) barrier[y * width + x] = 1;
  }
  const toWall = chessDistance(barrier, width, height);
  const ppm = a.pxPerM;
  const maxAreaPx = 80 * ppm * ppm;
  const queue = new Int32Array(size);
  const pixelOf = (p: Pt) =>
    Math.min(height - 1, Math.max(0, Math.floor(p.y * height))) * width + Math.min(width - 1, Math.max(0, Math.floor(p.x * width)));

  points.forEach((point, index) => {
    const px = pixelOf(point) % width;
    const py = (pixelOf(point) - px) / width;
    const expect = expectM2[index] ?? null;
    let best: DetectedRoom | null = null;
    let bestError = Infinity;
    for (const meters of [0.3, 0.4, 0.5, 0.6]) {
      const r = Math.max(2, Math.round(meters * ppm));
      // Nejbližší bod, který zúžení přežil.
      let start = -1;
      const reach = r + Math.round(0.3 * ppm);
      for (let d = 0; d <= reach && start < 0; d++) {
        for (let dy = -d; dy <= d && start < 0; dy++) {
          for (let dx = -d; dx <= d; dx++) {
            if (Math.max(Math.abs(dx), Math.abs(dy)) !== d) continue;
            const x = px + dx;
            const y = py + dy;
            if (x < 0 || y < 0 || x >= width || y >= height) continue;
            if (toWall[y * width + x] > r) { start = y * width + x; break; }
          }
        }
      }
      if (start < 0) continue;
      const core = new Uint8Array(size);
      let head = 0;
      let tail = 0;
      queue[tail++] = start;
      core[start] = 1;
      let leak = false;
      while (head < tail) {
        const i = queue[head++];
        const x = i % width;
        const y = (i - x) / width;
        if (x === 0 || y === 0 || x === width - 1 || y === height - 1 || tail > maxAreaPx) { leak = true; break; }
        for (const j of [i - 1, i + 1, i - width, i + width]) {
          if (core[j] || toWall[j] <= r) continue;
          core[j] = 1;
          queue[tail++] = j;
        }
      }
      if (leak) continue;
      // Zúžená plocha se vrátí ke stěnám.
      const toCore = chessDistance(core, width, height);
      const labels = new Int32Array(size);
      for (let i = 0; i < size; i++) if (!barrier[i] && toCore[i] <= r) labels[i] = 1;
      if (avoid.some((p) => labels[pixelOf(p)] === 1)) continue;
      const regions = measure(labels, 1, width, height);
      if (regions.area[1] < ppm * ppm) continue;
      const room = roomFromLabel({ ...a, ...regions }, 1, width, height);
      if (!room) continue;
      const m2 = room.areaPx / ppm / ppm;
      if (expect && expect > 0) {
        const error = Math.abs(m2 / expect - 1);
        if (error < bestError && error <= 0.3) { best = room; bestError = error; }
      } else if (!best) {
        best = room;
        break;
      }
    }
    found[index] = best;
  });
  return found;
}
