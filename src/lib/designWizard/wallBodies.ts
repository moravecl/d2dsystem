/**
 * Stěny kreslené dvěma tenkými čarami.
 *
 * Výkres elektroinstalace nebo zjednodušený půdorys kreslí stěnu jako dvě
 * rovnoběžné tenké čáry a stejně tenkou čarou i všechno ostatní: schody,
 * oblouky dveří, nábytek, značky. Kdyby se za stěnu brala každá čára, místnost
 * se rozpadne na kousky. Stěnu ale jde poznat podle tvaru: je to dlouhý úzký
 * pruh papíru sevřený mezi dvěma čarami. Stupeň schodiště je také úzký pruh,
 * ale krátký; mezera mezi písmeny je úzká i krátká.
 *
 * Výsledek je obrázek, kde jsou tmavé jen stěny (pruh i čáry, které ho svírají).
 * Dál se s ním pracuje stejně jako s výkresem, který má stěny vybarvené.
 */
import { inkThreshold, type GrayImage } from './roomDetect';

/** Nejširší pruh, který se ještě bere jako tělo stěny (m). */
const MAX_WALL_M = 0.5;
/** Kratší pruh není stěna (m). */
const MIN_LENGTH_M = 0.5;
/** Do této šířky stačí, že je pruh dlouhý; širší musí být aspoň pětkrát delší než široký (m). */
const SLIM_M = 0.16;
/** Krátký široký kus stěny (mezi oknem a dveřmi) se uzná, když do této dálky pokračuje stejná stěna (m). */
const SAME_WALL_M = 3;
/** Kratší díra ve stěně nejsou dveře, ale místo, kde stěnu překrývá značka nebo jiná kresba (m). */
const MAX_HOLE_M = 0.42;
/** Kolik stěn musí výkres mít, aby se dal takhle číst (m). */
const MIN_TOTAL_M = 15;

/**
 * Projde obrázek po řádcích ve směru v a hledá úzké bílé úseky mezi dvěma
 * čarami. Úseky nad sebou se stejnými konci tvoří pruh. `index(u, v)` převádí
 * souřadnice na pozici v poli; pro vodorovné stěny se volá s prohozenými osami.
 * Vrací celkovou délku nalezených stěn v bodech a funkci, která dodatečně
 * přidá krátké kusy stěn u dveří (viz níže).
 */
function markBodies(
  ink: Uint8Array, out: Uint8Array, lenU: number, lenV: number, index: (u: number, v: number) => number, pxPerM: number,
): { total: number; nibs: () => number } {
  const maxT = Math.max(3, Math.round(MAX_WALL_M * pxPerM));
  const minLen = Math.max(8, Math.round(MIN_LENGTH_M * pxPerM));
  const slim = SLIM_M * pxPerM;
  const sameWall = SAME_WALL_M * pxPerM;
  const maxLine = Math.max(3, Math.round(0.08 * pxPerM));
  const TOL = 2;

  const runV: number[] = [];
  const runU1: number[] = [];
  const runU2: number[] = [];
  const runChain: number[] = [];
  // Pruh: první a poslední řádek, počet a součet délek úseků, konce v prvním a posledním řádku.
  const first: number[] = [];
  const last: number[] = [];
  const rows: number[] = [];
  const sum: number[] = [];
  const startU1: number[] = [];
  const startU2: number[] = [];
  const endU1: number[] = [];
  const endU2: number[] = [];
  /** Pruh začíná, resp. končí u čáry, která ho kříží. */
  const crossedStart: number[] = [];
  const crossedEnd: number[] = [];
  /**
   * Dvojice pruhů, které na sebe navazují přes křížící čáry: přívod ke značce,
   * kabel, nebo celá příčná stěna, která se na tuto napojuje.
   */
  const links: [number, number][] = [];
  /** Pruhy ukončené křížící čarou, které ještě mohou pokračovat; klíč je levý konec. */
  const pending = new Map<number, number[]>();
  const takePending = (start: number, end: number): number => {
    for (let d = -TOL; d <= TOL; d++) {
      const list = pending.get(start + d);
      if (!list) continue;
      const k = list.findIndex((c) => Math.abs(endU2[c] - end) <= TOL);
      if (k < 0) continue;
      const c = list[k];
      list.splice(k, 1);
      if (list.length === 0) pending.delete(start + d);
      return c;
    }
    return -1;
  };

  /** Je řádek v mezi sloupci u1..u2 převážně čára? */
  const crossing = (u1: number, u2: number, v: number): boolean => {
    if (v < 0 || v >= lenV) return false;
    let n = 0;
    for (let x = u1; x < u2; x++) n += ink[index(x, v)];
    return n >= (u2 - u1) * 0.6;
  };

  let prev: number[] = [];
  for (let v = 0; v < lenV; v++) {
    const cur: number[] = [];
    let p = 0;
    let u = 0;
    while (u < lenU) {
      if (ink[index(u, v)]) { u += 1; continue; }
      const start = u;
      while (u < lenU && !ink[index(u, v)]) u += 1;
      // Úsek musí mít čáru na obou koncích.
      if (start === 0 || u === lenU) continue;
      const len = u - start;
      // I mezera široká jediný bod: tenká příčka s kabelem uprostřed víc místa nemá.
      if (len > maxT) continue;
      let chain = -1;
      while (p < prev.length && runU2[prev[p]] < start - TOL) p += 1;
      for (let q = p; q < prev.length && runU1[prev[q]] <= start + TOL; q++) {
        const r = prev[q];
        if (Math.abs(runU1[r] - start) <= TOL && Math.abs(runU2[r] - u) <= TOL && last[runChain[r]] === v - 1) {
          chain = runChain[r];
          break;
        }
      }
      if (chain < 0) {
        chain = first.length;
        first.push(v); last.push(v); rows.push(0); sum.push(0);
        startU1.push(start); startU2.push(u); endU1.push(start); endU2.push(u);
        crossedStart.push(crossing(start, u, v - 1) ? 1 : 0); crossedEnd.push(0);
        // Navazuje za křížící čarou na pruh, který před ní skončil?
        const before = takePending(start, u);
        if (before >= 0) links.push([before, chain]);
      }
      last[chain] = v;
      rows[chain] += 1;
      sum[chain] += len;
      endU1[chain] = start;
      endU2[chain] = u;
      cur.push(runV.length);
      runV.push(v); runU1.push(start); runU2.push(u); runChain.push(chain);
    }
    // Pruh, který v tomto řádku nepokračuje: přeťala ho čára, nebo skončil?
    for (const r of prev) {
      const c = runChain[r];
      if (last[c] !== v - 1) continue;
      if (!crossing(endU1[c], endU2[c], v)) continue;
      crossedEnd[c] = 1;
      if (last[c] - first[c] < 3) continue;
      const list = pending.get(endU1[c]);
      if (list) list.push(c); else pending.set(endU1[c], [c]);
    }
    if (v % 16 === 0) {
      for (const [key, list] of pending) {
        const kept = list.filter((c) => last[c] >= v - maxT);
        if (kept.length === 0) pending.delete(key); else if (kept.length !== list.length) pending.set(key, kept);
      }
    }
    prev = cur;
  }

  const count = first.length;
  const accepted = new Uint8Array(count);
  const length = (c: number) => last[c] - first[c] + 1;
  const thick = (c: number) => sum[c] / Math.max(1, rows[c]);
  for (let c = 0; c < count; c++) {
    if (length(c) < minLen) continue;
    if (thick(c) > slim && length(c) < thick(c) * 5) continue;
    accepted[c] = 1;
  }
  // Úzký pruh, který jednou nebo dvakrát přetíná tenká čára (odkazová čára,
  // přívod ke značce), se měří celý: dva krátké kusy za sebou jsou jedna stěna.
  // Pruh přeťatý mnohokrát je zábradlí nebo schodnice se stupni, ne stěna.
  const group = new Int32Array(count);
  for (let c = 0; c < count; c++) group[c] = c;
  const root = (c: number): number => { while (group[c] !== c) c = group[c]; return c; };
  for (const [a, b] of links) {
    if (first[b] - last[a] - 1 > maxLine || thick(a) > slim || thick(b) > slim) continue;
    group[root(b)] = root(a);
  }
  const groupFirst = new Map<number, number>();
  const groupLast = new Map<number, number>();
  const groupSize = new Map<number, number>();
  for (let c = 0; c < count; c++) {
    const g = root(c);
    groupFirst.set(g, Math.min(groupFirst.get(g) ?? first[c], first[c]));
    groupLast.set(g, Math.max(groupLast.get(g) ?? last[c], last[c]));
    groupSize.set(g, (groupSize.get(g) ?? 0) + 1);
  }
  for (let c = 0; c < count; c++) {
    if (accepted[c] || thick(c) > slim) continue;
    const g = root(c);
    if ((groupSize.get(g) ?? 1) > 3) continue;
    if ((groupLast.get(g) ?? 0) - (groupFirst.get(g) ?? 0) + 1 >= minLen) accepted[c] = 1;
  }
  // Krátký široký kus obvodové stěny mezi oknem a dveřmi: sám by vypadal jako
  // stupeň schodiště, ale ve stejné stopě o kus dál pokračuje uznaná stěna.
  const bySpan = new Map<number, number[]>();
  const remember = (c: number) => {
    const list = bySpan.get(startU1[c]);
    if (list) list.push(c); else bySpan.set(startU1[c], [c]);
  };
  for (let c = 0; c < count; c++) if (accepted[c]) remember(c);
  const sameWallNear = (c: number): boolean => {
    for (let d = -3; d <= 3; d++) {
      for (const o of bySpan.get(startU1[c] + d) ?? []) {
        if (Math.abs(startU2[o] - startU2[c]) > 3) continue;
        const gap = Math.max(first[o] - last[c], first[c] - last[o]);
        if (gap <= sameWall) return true;
      }
    }
    return false;
  };
  for (let round = 0; round < 4; round++) {
    let changed = false;
    for (let c = 0; c < count; c++) {
      if (accepted[c] || thick(c) <= slim) continue;
      if (length(c) < 0.3 * pxPerM || length(c) < thick(c)) continue;
      if (!sameWallNear(c)) continue;
      accepted[c] = 1;
      remember(c);
      changed = true;
    }
    if (!changed) break;
  }
  // Krátký kus stěny mezi dvěma křížícími čarami (dva přívody blízko sebe, kus
  // mezi napojením příčky a ostěním dveří) ke stěně patří, když na ni navazuje.
  // Stupeň schodiště je širší než dlouhý a čárka čerchované čáry nekončí u
  // křížící čáry, takže se nepřidají.
  for (let changed = true; changed;) {
    changed = false;
    for (const [a, b] of links) {
      if (accepted[a] === accepted[b]) continue;
      const other = accepted[a] ? b : a;
      if (!crossedStart[other] || !crossedEnd[other]) continue;
      if (thick(other) > slim && length(other) < thick(other)) continue;
      accepted[other] = 1;
      changed = true;
    }
  }

  const markRow = (u1: number, u2: number, v: number) => {
    for (let x = u1; x < u2; x++) out[index(x, v)] = 1;
    // Čáry, které pruh svírají, ke stěně patří.
    for (let k = 1; k <= maxLine; k++) {
      const x = u1 - k;
      if (x < 0 || !ink[index(x, v)]) break;
      out[index(x, v)] = 1;
    }
    for (let k = 0; k < maxLine; k++) {
      const x = u2 + k;
      if (x >= lenU || !ink[index(x, v)]) break;
      out[index(x, v)] = 1;
    }
  };
  let total = 0;
  for (let c = 0; c < count; c++) if (accepted[c]) total += length(c);
  for (let r = 0; r < runV.length; r++) if (accepted[runChain[r]]) markRow(runU1[r], runU2[r], runV[r]);
  // Místo, kde stěnu něco kříží, je pořád stěna, i když kus za ním uznaný není.
  for (const [a, b] of links) {
    if (!accepted[a] && !accepted[b]) continue;
    for (let v = last[a] + 1; v < first[b]; v++) markRow(Math.min(endU1[a], startU1[b]), Math.max(endU2[a], startU2[b]), v);
  }
  // Roh a napojení stěn: pruh končí tam, kde jedna z čar uhne do příčné stěny,
  // a kousek stěny za ním (šířka příčné stěny, zbytek k ostění dveří) by chyběl.
  // Pruh se proto protáhne k nejbližší čáře, která jeho šířku kříží; když
  // žádná do půl metru není (volný konec stěny, otvor), neprotahuje se.
  const extend = (u1: number, u2: number, from: number, dir: number) => {
    for (let k = 0; k <= maxT; k++) {
      const v = from + dir * k;
      if (v < 0 || v >= lenV) return;
      if (!crossing(u1, u2, v)) continue;
      for (let j = 0; j <= k; j++) markRow(u1, u2, from + dir * j);
      return;
    }
  };
  for (let c = 0; c < count; c++) {
    if (!accepted[c]) continue;
    if (!crossedStart[c]) extend(startU1[c], startU2[c], first[c] - 1, -1);
    if (!crossedEnd[c]) extend(endU1[c], endU2[c], last[c] + 1, 1);
  }
  // Krátký kus stěny mezi ostěním dveří a příčnou stěnou: dveře bývají hned u
  // rohu. Takový kus je úzký, jedním koncem
  // míří na už uznanou stěnu (nejdál přes tloušťku příčné stěny) a na druhém
  // má za otvorem dveří pokračování: stejně položený kus téže stěny. Čárka
  // čerchované čáry v otvoru dveří končí do prázdna, stupeň schodiště je
  // široký a kus zařizovacího předmětu u stěny za sebou žádné pokračování
  // nemá, takže se nepřidají. Volá se až po obou směrech, protože kus svislé
  // stěny se opírá o vodorovnou a naopak.
  const reach = Math.round(0.25 * pxPerM);
  const doorMin = 0.45 * pxPerM;
  const doorMax = 1.4 * pxPerM;
  /** Vzdálenost k uznané stěně za koncem pruhu, nebo -1. */
  const wallBeyond = (u1: number, u2: number, from: number, dir: number): number => {
    for (let k = 0; k < reach; k++) {
      const v = from + dir * k;
      if (v < 0 || v >= lenV) return -1;
      for (let x = u1; x < u2; x++) if (out[index(x, v)]) return k;
    }
    return -1;
  };
  const candidate = (c: number) =>
    !accepted[c] && (crossedStart[c] === 1 || crossedEnd[c] === 1) && thick(c) <= slim && length(c) >= 0.08 * pxPerM;
  // Pruhy podle levého konce, aby šlo rychle najít pokračování ve stejné stopě.
  const lane = new Map<number, number[]>();
  for (let c = 0; c < count; c++) {
    if (!accepted[c] && !candidate(c)) continue;
    const list = lane.get(startU1[c]);
    if (list) list.push(c); else lane.set(startU1[c], [c]);
  }
  /** Pokračuje stěna ve stejné stopě za otvorem dveří? dir = -1 před začátkem, 1 za koncem. */
  const continues = (c: number, dir: number): boolean => {
    for (let d = -3; d <= 3; d++) {
      for (const o of lane.get(startU1[c] + d) ?? []) {
        if (o === c || Math.abs(startU2[o] - startU2[c]) > 3) continue;
        const gap = dir > 0 ? first[o] - last[c] : first[c] - last[o];
        if (gap >= doorMin && gap <= doorMax) return true;
      }
    }
    return false;
  };
  const nibs = (): number => {
    let added = 0;
    for (let c = 0; c < count; c++) {
      if (!candidate(c)) continue;
      const before = wallBeyond(startU1[c], startU2[c], first[c] - 1, -1);
      const after = wallBeyond(endU1[c], endU2[c], last[c] + 1, 1);
      // Konec u ostění dveří musí uzavírat čára; konec u stěny může být volný
      // (pruh se tam rozšíří do příčné stěny).
      const fits = (before >= 0 && (after >= 0 || (crossedEnd[c] === 1 && continues(c, 1))))
        || (after >= 0 && crossedStart[c] === 1 && continues(c, -1));
      if (!fits) continue;
      accepted[c] = 1;
      added += 1;
      for (let r = 0; r < runV.length; r++) if (runChain[r] === c) markRow(runU1[r], runU2[r], runV[r]);
      // Čáry, které kus uzavírají, a místo mezi ním a stěnou k němu patří taky.
      for (let k = 0; k <= Math.max(0, before); k++) markRow(startU1[c], startU2[c], first[c] - 1 - k);
      for (let k = 0; k <= Math.max(0, after); k++) markRow(endU1[c], endU2[c], last[c] + 1 + k);
    }
    return added;
  };
  return { total, nibs };
}

/**
 * Z výkresu vybere stěny kreslené dvěma čarami. `pxPerM` je měřítko předaného
 * obrázku. Vrací null, když takových stěn ve výkresu skoro není (stěny jsou
 * vybarvené, nebo to není půdorys).
 */
export function doubleLineWalls(img: GrayImage, pxPerM: number, threshold = inkThreshold(img)): GrayImage | null {
  const { width, height, data } = img;
  if (!(pxPerM > 0)) return null;
  const size = width * height;
  const ink = new Uint8Array(size);
  for (let i = 0; i < size; i++) ink[i] = data[i] < threshold ? 1 : 0;
  const walls = new Uint8Array(size);
  const upright = markBodies(ink, walls, width, height, (u, v) => v * width + u, pxPerM);
  const level = markBodies(ink, walls, height, width, (u, v) => u * width + v, pxPerM);
  if (upright.total + level.total < MIN_TOTAL_M * pxPerM) return null;
  for (let round = 0; round < 4; round++) if (upright.nibs() + level.nibs() === 0) break;
  // Krátká díra v ose stěny (zásuvky a vypínače nakreslené přes stěnu, napojení
  // příčky) se zacelí. Dveře jsou širší, takže zůstanou otevřené.
  const hole = Math.round(MAX_HOLE_M * pxPerM);
  const fill = new Uint8Array(size);
  const seal = (lenU: number, lenV: number, index: (u: number, v: number) => number) => {
    for (let v = 0; v < lenV; v++) {
      let lastWall = -1;
      for (let u = 0; u < lenU; u++) {
        if (!walls[index(u, v)]) continue;
        if (lastWall >= 0 && u - lastWall > 1 && u - lastWall - 1 <= hole) {
          for (let k = lastWall + 1; k < u; k++) fill[index(k, v)] = 1;
        }
        lastWall = u;
      }
    }
  };
  seal(width, height, (u, v) => v * width + u);
  seal(height, width, (u, v) => u * width + v);
  const out = new Uint8Array(size);
  for (let i = 0; i < size; i++) out[i] = walls[i] || fill[i] ? 0 : 255;
  return { data: out, width, height };
}
