import { describe, it, expect } from 'vitest';
import indexHtml from '../../../index.html?raw';

/**
 * Ikony aplikací na ploše (hlavní systém, klientský portál, Úkoly).
 *
 * Server na neexistující soubor odpoví stránkou index.html (SPA fallback), takže chybějící ikona
 * se neprojeví chybou 404 — prohlížeč jen potichu odmítne aplikaci nainstalovat. Stejně dopadne
 * ikona, jejíž skutečný rozměr neodpovídá manifestu. Proto to hlídá test.
 */
const PUBLIC = '../../../public';
// Soubory z public/ načítá Vite: manifesty a service workery jako text, obrázky jako data URL.
const manifests = import.meta.glob<string>('../../../public/*manifest.json', { query: '?raw', import: 'default', eager: true });
const workers = import.meta.glob<string>('../../../public/*sw.js', { query: '?raw', import: 'default', eager: true });
const images = import.meta.glob<string>('../../../public/*.png', { query: '?inline', import: 'default', eager: true });

const PNG_REF = /\/[\w-]+\.png/g;

/** Rozměr obrázku z hlavičky PNG (šířka a výška jsou na bajtech 16–23), null = soubor chybí. */
function pngSize(path: string): string | null {
  const dataUrl = images[PUBLIC + path];
  if (!dataUrl) return null;
  const head = atob(dataUrl.slice(dataUrl.indexOf(',') + 1, dataUrl.indexOf(',') + 33));
  const int = (at: number) => ((head.charCodeAt(at) << 24) | (head.charCodeAt(at + 1) << 16) | (head.charCodeAt(at + 2) << 8) | head.charCodeAt(at + 3)) >>> 0;
  return `${int(16)}x${int(20)}`;
}

interface ManifestIcon { src: string; sizes: string; purpose?: string }

describe('ikony aplikací na ploše', () => {
  it('testuje všechny tři manifesty', () => {
    expect(Object.keys(manifests).sort()).toEqual(['manifest.json', 'nastenky-manifest.json', 'portal-manifest.json'].map((f) => `${PUBLIC}/${f}`));
  });

  it.each(Object.keys(manifests))('%s: ikony existují a mají deklarovaný rozměr', (file) => {
    const { icons } = JSON.parse(manifests[file]) as { icons: ManifestIcon[] };
    for (const icon of icons) expect([icon.src, pngSize(icon.src)]).toEqual([icon.src, icon.sizes]);
    // Chrome aplikaci nabídne k instalaci jen s ikonami 192 a 512 px pro účel „any"
    const any = icons.filter((i) => i.purpose === 'any').map((i) => i.sizes);
    expect(any).toEqual(expect.arrayContaining(['192x192', '512x512']));
    expect(icons.some((i) => i.purpose === 'maskable')).toBe(true);
  });

  it('index.html odkazuje jen na existující obrázky a ikony na plochu iPhonu mají 180 px', () => {
    const refs = [...new Set(indexHtml.match(PNG_REF))];
    expect(refs.length).toBeGreaterThan(0);
    for (const ref of refs) expect([ref, pngSize(ref) !== null]).toEqual([ref, true]);
    const touchLine = indexHtml.split('\n').find((line) => line.includes("rel: 'apple-touch-icon'")) ?? '';
    const touch = [...new Set(touchLine.match(PNG_REF))];
    expect(touch.length).toBe(3); // Úkoly, portál, hlavní systém
    for (const ref of touch) expect([ref, pngSize(ref)]).toEqual([ref, '180x180']);
  });

  it.each(Object.keys(workers))('%s: obrázky v seznamu pro mezipaměť existují', (file) => {
    for (const ref of workers[file].match(PNG_REF) ?? []) expect([ref, pngSize(ref) !== null]).toEqual([ref, true]);
  });
});
