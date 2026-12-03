/**
 * Měřítko výkresu pro průvodce návrhem.
 *
 * Měřítko patra je v celém návrháři uložené jako dva body a skutečná vzdálenost
 * mezi nimi (FloorScale). Průvodce k tomu přidává druhou cestu: u PDF známe
 * skutečný rozměr listu, takže stačí poměr "1 : 50" a měřítko je hotové bez
 * klikání do výkresu.
 */
import type { FloorScale } from '../../hooks/useProjectState';

/** Bod PDF je 1/72 palce. */
export const MM_PER_PDF_POINT = 25.4 / 72;

/** Poměry, které se na stavebních výkresech běžně používají. */
export const COMMON_RATIOS = [20, 25, 50, 75, 100, 125, 150, 200, 250, 500];

/** "1:50", "1 : 100", "M 1:50", "50" → 50. Nesmysl vrací null. */
export function parseRatio(text: string | null | undefined): number | null {
  const raw = (text ?? '').replace(/\s+/g, '').replace(',', '.');
  if (!raw) return null;
  const withOne = /(?:^|[^0-9])1[:/](\d{1,5}(?:\.\d+)?)$/.exec(raw);
  const plain = /^(\d{1,5}(?:\.\d+)?)$/.exec(raw);
  const value = Number((withOne ?? plain)?.[1]);
  return Number.isFinite(value) && value >= 1 && value <= 10000 ? value : null;
}

/**
 * Najde v textu výkresu zápisy měřítka. Vrací poměry od nejčastějšího; běžné
 * stavební poměry mají přednost před náhodnými shodami (např. "1:3" ve spádu).
 */
export function findRatiosInText(text: string): number[] {
  const counts = new Map<number, number>();
  const re = /(?:^|[^0-9.,])1\s?[:/]\s?(\d{2,4})(?![0-9.,]*\d)/g;
  let match: RegExpExecArray | null;
  while ((match = re.exec(text)) !== null) {
    const value = Number(match[1]);
    if (!COMMON_RATIOS.includes(value)) continue;
    counts.set(value, (counts.get(value) ?? 0) + 1);
  }
  return [...counts.entries()].sort((a, b) => b[1] - a[1] || a[0] - b[0]).map(([value]) => value);
}

/**
 * Měřítko z poměru a šířky listu. Kalibrační úsečka vede vodorovně přes celý
 * obrázek, takže ji zbytek návrháře čte stejně jako ručně zaměřenou.
 */
export function scaleFromRatio(ratio: number, pageWidthMm: number, aspectRatio: number): FloorScale | null {
  if (!(ratio > 0) || !(pageWidthMm > 0)) return null;
  return {
    p1: { x: 0, y: 0.5 },
    p2: { x: 1, y: 0.5 },
    realDistanceM: (pageWidthMm * ratio) / 1000,
    aspectRatio: aspectRatio > 0 ? aspectRatio : 1,
  };
}

/** Kolik metrů je celá šířka obrázku. Bez měřítka null. */
export function drawingWidthM(scale: FloorScale | null | undefined): number | null {
  if (!scale) return null;
  const ar = scale.aspectRatio && scale.aspectRatio > 0 ? scale.aspectRatio : 1;
  const dx = scale.p2.x - scale.p1.x;
  const dy = (scale.p2.y - scale.p1.y) / ar;
  const dist = Math.hypot(dx, dy);
  if (!(dist > 0) || !(scale.realDistanceM > 0)) return null;
  return scale.realDistanceM / dist;
}

/** Poměr výkresu zpětně z měřítka a šířky listu, zaokrouhlený na běžnou hodnotu. */
export function ratioFromScale(scale: FloorScale | null | undefined, pageWidthMm: number | null | undefined): number | null {
  const widthM = drawingWidthM(scale);
  if (widthM === null || !pageWidthMm || !(pageWidthMm > 0)) return null;
  const exact = (widthM * 1000) / pageWidthMm;
  const near = COMMON_RATIOS.find((r) => Math.abs(r - exact) / r < 0.03);
  return near ?? Math.round(exact);
}

/**
 * Hrubá kontrola, jestli měřítko dává smysl: půdorys domu nebo bytu mívá na
 * šířku jednotky až desítky metrů. Vrací text varování, nebo null.
 */
export function scaleWarning(scale: FloorScale | null | undefined): string | null {
  const widthM = drawingWidthM(scale);
  if (widthM === null) return null;
  if (widthM < 3) return 'Celý výkres by byl užší než 3 m. Zkontrolujte zadanou vzdálenost nebo poměr.';
  if (widthM > 300) return 'Celý výkres by byl širší než 300 m. Zkontrolujte zadanou vzdálenost nebo poměr.';
  return null;
}
