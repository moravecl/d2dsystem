/** Řazení karet a sloupců zlomkovou pozicí — přesun mění jediný řádek. */

export const GAP = 1024;
const MIN_GAP = 1e-6;

/** Pozice mezi dvěma sousedy; chybějící soused = okraj seznamu. */
export function positionBetween(before: number | null | undefined, after: number | null | undefined): number {
  const hasBefore = typeof before === 'number';
  const hasAfter = typeof after === 'number';
  if (hasBefore && hasAfter) return (before + after) / 2;
  if (hasBefore) return before + GAP;
  if (hasAfter) return after - GAP;
  return GAP;
}

export function positionAtEnd(items: { position: number }[]): number {
  if (items.length === 0) return GAP;
  return Math.max(...items.map(i => i.position)) + GAP;
}

export function positionAtStart(items: { position: number }[]): number {
  if (items.length === 0) return GAP;
  return Math.min(...items.map(i => i.position)) - GAP;
}

/** Sousedé jsou tak blízko, že další půlení už nedává smysl — seznam je třeba přečíslovat. */
export function needsRebalance(a: number, b: number): boolean {
  return Math.abs(a - b) < MIN_GAP;
}

/** Rovnoměrné pozice pro přečíslování celého seznamu. */
export function rebalanced(count: number): number[] {
  return Array.from({ length: count }, (_, i) => (i + 1) * GAP);
}

/**
 * Pozice karty vložené do seznamu za danou kartu.
 * `ordered` = všechny karty cílového seznamu seřazené podle pozice BEZ přesouvané karty;
 * `afterId` = karta, za kterou se vkládá (null = na začátek).
 * Počítá se nad úplným seznamem, takže funguje i při zapnutém filtru.
 */
export function positionAfter(ordered: { id: string; position: number }[], afterId: string | null): number {
  if (afterId === null) {
    return positionBetween(null, ordered.length ? ordered[0].position : null);
  }
  const idx = ordered.findIndex(c => c.id === afterId);
  if (idx < 0) return positionAtEnd(ordered);
  const next = ordered[idx + 1];
  return positionBetween(ordered[idx].position, next ? next.position : null);
}
