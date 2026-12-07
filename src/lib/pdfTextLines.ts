/**
 * Text strany PDF po řádcích, jak ho čte člověk: shora dolů, v řádku zleva
 * doprava. pdf.js vrací kousky textu v pořadí, v jakém jsou v souboru, a to
 * u tabulek faktur často neodpovídá řádkům.
 */
import type { PdfTextLike } from './designWizard/roomLabels';

/** Kousky textu, jejichž účaří se liší nejvýš o tolik bodů, leží na jednom řádku. */
const SAME_LINE_PT = 2.5;

export function pdfTextLines(items: PdfTextLike[]): string {
  const parts = items
    .filter((it) => typeof it.str === 'string' && it.str.trim() !== '' && Array.isArray(it.transform))
    .map((it) => ({ text: it.str!.trim(), x: it.transform![4], y: it.transform![5], w: it.width ?? 0 }));
  // Shora dolů (v PDF roste y nahoru), potom zleva doprava.
  parts.sort((a, b) => (Math.abs(a.y - b.y) > SAME_LINE_PT ? b.y - a.y : a.x - b.x));
  const lines: { y: number; cells: typeof parts }[] = [];
  for (const p of parts) {
    const line = lines[lines.length - 1];
    if (line && Math.abs(line.y - p.y) <= SAME_LINE_PT) line.cells.push(p);
    else lines.push({ y: p.y, cells: [p] });
  }
  return lines
    .map((line) => line.cells.sort((a, b) => a.x - b.x).map((c) => c.text).join(' '))
    .join('\n');
}
