/**
 * Vyrobi PDF faktury v prohlizeci. @react-pdf/renderer se nacita az pri
 * pouziti (velky balik mimo hlavni bundle).
 */
import robotoRegular from '../../../assets/fonts/Roboto-Regular.ttf';
import robotoMedium from '../../../assets/fonts/Roboto-Medium.ttf';
import robotoBold from '../../../assets/fonts/Roboto-Bold.ttf';
import type { InvoicePdfData } from './InvoicePdfDocument';

let fontsRegistered = false;

function registerFonts(Font: typeof import('@react-pdf/renderer').Font) {
  if (fontsRegistered) return;
  Font.register({
    family: 'Roboto',
    fonts: [
      { src: robotoRegular, fontWeight: 400 },
      { src: robotoMedium, fontWeight: 500 },
      { src: robotoBold, fontWeight: 700 },
    ],
  });
  // cestina se nema delit na slabiky podle anglickych pravidel
  Font.registerHyphenationCallback(word => [word]);
  fontsRegistered = true;
}

export async function generateInvoicePdf(data: InvoicePdfData): Promise<Blob> {
  const [renderer, docModule] = await Promise.all([
    import('@react-pdf/renderer'),
    import('./InvoicePdfDocument'),
  ]);
  registerFonts(renderer.Font);
  const InvoicePdfDocument = docModule.default;
  return renderer.pdf(<InvoicePdfDocument data={data} />).toBlob();
}

/** Obsah souboru jako base64 (bez hlavicky data:). */
export function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(reader.error ?? new Error('Soubor se nepodařilo přečíst'));
    reader.onload = () => {
      const result = String(reader.result || '');
      resolve(result.slice(result.indexOf(',') + 1));
    };
    reader.readAsDataURL(blob);
  });
}
