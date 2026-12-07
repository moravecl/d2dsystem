import { describe, expect, it } from 'vitest';
import { pdfTextLines } from '../pdfTextLines';

const t = (str: string, x: number, y: number) => ({ str, transform: [1, 0, 0, 1, x, y] });

describe('pdfTextLines', () => {
  it('skládá řádky shora dolů a v řádku zleva doprava', () => {
    const text = pdfTextLines([
      t('204,93', 300, 700.5),
      t('22515 NOARK jistič', 40, 700),
      t('Celkem', 40, 600),
      t('1,00 ks', 200, 699),
      t(' ', 10, 500),
      t('Hlavička', 40, 780),
    ]);
    expect(text).toBe('Hlavička\n22515 NOARK jistič 1,00 ks 204,93\nCelkem');
  });

  it('prázdná strana', () => {
    expect(pdfTextLines([])).toBe('');
  });
});
