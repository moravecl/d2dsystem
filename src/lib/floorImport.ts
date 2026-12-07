/**
 * Import podkladu půdorysu z obrázku nebo z PDF.
 *
 * PDF se rastruje přímo v prohlížeči knihovnou pdf.js. Ta se načítá až při
 * prvním otevření PDF (dynamický import), v hlavním balíku zůstávají jen adresy
 * workeru a dekodérů.
 */
import type { PDFDocumentProxy } from 'pdfjs-dist';
// Worker se balí přes `?worker&url`, aby vznikl soubor s příponou .js. Původní
// .mjs by starší Apache poslal bez javascriptového MIME typu a modulový worker
// by se nespustil.
import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?worker&url';
// Dekodéry obrázků uvnitř PDF. Bez jbig2.wasm se nevykreslí černobílé skeny
// (CCITT G4, JBIG2), což je u naskenovaných výkresů nejčastější komprese.
import jbig2WasmUrl from 'pdfjs-dist/wasm/jbig2.wasm?url';
import openjpegWasmUrl from 'pdfjs-dist/wasm/openjpeg.wasm?url';
import { plural } from './money';
import { MM_PER_PDF_POINT, findRatiosInText } from './designWizard/drawingScale';
import { findRoomLabels, pageTextItems, type PdfTextLike, type RoomLabel } from './designWizard/roomLabels';
import { pdfTextLines } from './pdfTextLines';

export type FloorRotation = 0 | 90 | 180 | 270;

export interface ImportedFloorPage {
  /** Název patra zvolený uživatelem, např. „1. NP". */
  name: string;
  /** Výsledný rastr, už otočený. JPEG s bílým pozadím, nebo původní PNG/WebP beze změny. */
  blob: Blob;
  /** Rozměry výsledného rastru v pixelech. */
  width: number;
  height: number;
  /** Původní název souboru. */
  sourceName: string;
  /** Číslo strany v PDF (od 1), u obrázků null. */
  sourcePage: number | null;
  /** Skutečná šířka listu PDF v mm po otočení. U obrázků chybí. */
  pageWidthMm?: number;
  /** Měřítka nalezená v textu strany (50 = 1 : 50), od nejčastějšího. */
  drawingRatios?: number[];
  /** Popisky místností vyčtené z textu strany, už otočené jako rastr. */
  roomLabels?: RoomLabel[];
}

export const ACCEPTED_FLOOR_FILE_TYPES = 'image/png,image/jpeg,image/webp,application/pdf';
/** Delší strana ukládaného rastru. */
export const MAX_FLOOR_IMAGE_DIM = 4096;
/** Na kolik pixelů delší strany se vykresluje strana PDF. */
export const PDF_TARGET_LONG_SIDE = 3200;
/** Největší plocha plátna, kterou zvládne Safari (4096 × 4096). */
export const MAX_CANVAS_AREA = 16_777_216;

const IMAGE_MIME_TYPES = ['image/png', 'image/jpeg', 'image/webp'];
const IMAGE_EXTENSION = /\.(png|jpe?g|webp)$/i;
const PDF_EXTENSION = /\.pdf$/i;

const MSG_CANVAS_TOO_LARGE =
  'Obrázek je příliš velký a prohlížeč ho nedokáže zpracovat. Zkuste soubor v menším rozlišení.';

// ---------------------------------------------------------------------------
// Čisté pomocné funkce
// ---------------------------------------------------------------------------

/** PDF podle MIME typu nebo přípony .pdf. */
export function isPdfFile(file: File): boolean {
  return file.type === 'application/pdf' || PDF_EXTENSION.test(file.name);
}

export function isSupportedFloorFile(file: File): boolean {
  if (isPdfFile(file)) return true;
  if (IMAGE_MIME_TYPES.includes(file.type)) return true;
  // Některé systémy typ nevyplní, pak rozhoduje přípona.
  const typeUnknown = file.type === '' || file.type === 'application/octet-stream';
  return typeUnknown && IMAGE_EXTENSION.test(file.name);
}

/** Zmenší tak, aby delší strana byla nejvýše maxDim. Nikdy nezvětšuje. */
export function fitWithin(
  width: number,
  height: number,
  maxDim: number,
): { width: number; height: number; scale: number } {
  const longer = Math.max(width, height);
  if (!(longer > 0) || !(maxDim > 0) || longer <= maxDim) {
    return { width, height, scale: 1 };
  }
  const scale = maxDim / longer;
  return {
    width: Math.max(1, Math.round(width * scale)),
    height: Math.max(1, Math.round(height * scale)),
    scale,
  };
}

/** U otočení o 90° a 270° prohodí šířku s výškou. */
export function rotatedSize(
  width: number,
  height: number,
  rotation: FloorRotation,
): { width: number; height: number } {
  return rotation === 90 || rotation === 270 ? { width: height, height: width } : { width, height };
}

/** Výchozí název n-tého patra (index od nuly mezi všemi patry včetně stávajících). */
export function defaultFloorName(index: number): string {
  const n = Number.isFinite(index) ? Math.max(0, Math.floor(index)) : 0;
  return `${n + 1}. NP`;
}

/**
 * Výchozí název index-té vybrané strany (od nuly).
 *
 * Bez firstPageName se čísluje za stávající patra. S firstPageName první strana
 * nové patro nezakládá, jen doplní podklad stávajícímu patru a převezme jeho
 * název, takže další strany se číslují o jedno níž.
 */
export function importedFloorName(
  index: number,
  existingFloorCount: number,
  firstPageName?: string | null,
): string {
  if (firstPageName == null) return defaultFloorName(existingFloorCount + index);
  if (index <= 0) return firstPageName.trim() || defaultFloorName(existingFloorCount - 1);
  return defaultFloorName(existingFloorCount + index - 1);
}

/** „1 patro", „3 patra", „5 pater". */
export function pluralFloors(count: number): string {
  return plural(count, 'patro', 'patra', 'pater');
}

/** Popisek potvrzovacího tlačítka: „Přidat patro", „Přidat 3 patra", „Přidat 5 pater". */
export function floorImportConfirmLabel(count: number): string {
  return count > 1 ? `Přidat ${pluralFloors(count)}` : 'Přidat patro';
}

/**
 * Měřítko, ve kterém se strana PDF vykreslí: delší strana má mít longSide
 * pixelů, plocha plátna ale nesmí překročit MAX_CANVAS_AREA.
 */
export function pdfRenderScale(pageWidth: number, pageHeight: number, longSide: number): number {
  const longer = Math.max(pageWidth, pageHeight);
  if (!(longer > 0) || !(Math.min(pageWidth, pageHeight) > 0) || !(longSide > 0)) return 1;
  const scale = longSide / longer;
  const area = pageWidth * pageHeight * scale * scale;
  return area > MAX_CANVAS_AREA ? Math.sqrt(MAX_CANVAS_AREA / (pageWidth * pageHeight)) : scale;
}

/**
 * Původní soubor lze uložit beze změny jen u PNG a WebP, které se neotáčejí
 * a vejdou se do limitu. JPEG se vždy překóduje, aby se do pixelů propsala
 * orientace z EXIF.
 */
export function canKeepOriginalImage(
  mimeType: string,
  width: number,
  height: number,
  rotation: FloorRotation,
): boolean {
  if (mimeType !== 'image/png' && mimeType !== 'image/webp') return false;
  if (rotation !== 0) return false;
  return width > 0 && height > 0 && Math.max(width, height) <= MAX_FLOOR_IMAGE_DIM;
}

/** Česká hláška k chybě, se kterou pdf.js odmítl dokument otevřít. */
export function pdfOpenErrorMessage(error: unknown, fileName: string): string {
  const name =
    typeof error === 'object' && error !== null && 'name' in error
      ? String((error as { name: unknown }).name)
      : '';
  if (name === 'PasswordException') {
    return `Soubor „${fileName}“ je chráněný heslem. Uložte ho bez hesla a nahrajte znovu.`;
  }
  if (name === 'InvalidPDFException') {
    return `Soubor „${fileName}“ je poškozený nebo to není platné PDF.`;
  }
  return `Soubor „${fileName}“ se nepodařilo otevřít.`;
}

// ---------------------------------------------------------------------------
// Plátna
// ---------------------------------------------------------------------------

/** Uvolní paměť plátna (Safari ji jinak drží až do úklidu). */
export function releaseCanvas(canvas: HTMLCanvasElement | null | undefined): void {
  if (!canvas) return;
  canvas.width = 0;
  canvas.height = 0;
}

function createCanvas(
  width: number,
  height: number,
): { canvas: HTMLCanvasElement; ctx: CanvasRenderingContext2D } {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx || canvas.width !== width || canvas.height !== height) {
    releaseCanvas(canvas);
    throw new Error(MSG_CANVAS_TOO_LARGE);
  }
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  return { canvas, ctx };
}

function encodeCanvas(canvas: HTMLCanvasElement, type: string, quality: number): Promise<Blob> {
  return new Promise((resolve, reject) => {
    try {
      canvas.toBlob(
        (blob) => (blob ? resolve(blob) : reject(new Error(MSG_CANVAS_TOO_LARGE))),
        type,
        quality,
      );
    } catch {
      reject(new Error(MSG_CANVAS_TOO_LARGE));
    }
  });
}

/** Má plátno průhledná místa? Stačí zmenšený vzorek, jde o průhledné pozadí. */
function canvasHasTransparency(source: HTMLCanvasElement): boolean {
  const size = fitWithin(source.width, source.height, 256);
  const { canvas, ctx } = createCanvas(size.width, size.height);
  try {
    ctx.drawImage(source, 0, 0, size.width, size.height);
    const { data } = ctx.getImageData(0, 0, size.width, size.height);
    for (let i = 3; i < data.length; i += 4) {
      if (data[i] < 250) return true;
    }
    return false;
  } finally {
    releaseCanvas(canvas);
  }
}

/** Otočí o násobek 90°, vejde se do maxDim, podloží bílou a zakóduje. */
export async function canvasToBlob(
  source: HTMLCanvasElement,
  opts: {
    rotation: FloorRotation;
    maxDim: number;
    type?: 'image/jpeg' | 'image/png';
    quality?: number;
  },
): Promise<{ blob: Blob; width: number; height: number }> {
  const { rotation, maxDim } = opts;
  const type = opts.type ?? 'image/jpeg';
  const quality = opts.quality ?? 0.9;
  if (source.width < 1 || source.height < 1) {
    throw new Error('Obrázek je prázdný, není co uložit.');
  }

  const rotated = rotatedSize(source.width, source.height, rotation);
  let target = fitWithin(rotated.width, rotated.height, maxDim);
  if (target.width * target.height > MAX_CANVAS_AREA) {
    const k = Math.sqrt(MAX_CANVAS_AREA / (target.width * target.height));
    target = {
      width: Math.max(1, Math.floor(target.width * k)),
      height: Math.max(1, Math.floor(target.height * k)),
      scale: target.scale * k,
    };
  }

  // Velké zmenšení v jednom kroku rozbije tenké čáry výkresu, proto se nejdřív
  // půlí, dokud nezbývá méně než dvojnásobek.
  let stage = source;
  let temp: HTMLCanvasElement | null = null;
  try {
    let remaining = target.scale;
    while (remaining < 0.5) {
      const half = createCanvas(
        Math.max(1, Math.round(stage.width / 2)),
        Math.max(1, Math.round(stage.height / 2)),
      );
      half.ctx.drawImage(stage, 0, 0, half.canvas.width, half.canvas.height);
      releaseCanvas(temp);
      temp = half.canvas;
      stage = half.canvas;
      remaining *= 2;
    }

    const out = createCanvas(target.width, target.height);
    try {
      const { ctx } = out;
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, target.width, target.height);
      // Kreslí se neotočený obrázek do otočené soustavy, proto má opačné rozměry.
      const drawn = rotatedSize(target.width, target.height, rotation);
      ctx.translate(target.width / 2, target.height / 2);
      ctx.rotate((rotation * Math.PI) / 180);
      ctx.drawImage(stage, -drawn.width / 2, -drawn.height / 2, drawn.width, drawn.height);
      const blob = await encodeCanvas(out.canvas, type, quality);
      return { blob, width: target.width, height: target.height };
    } finally {
      releaseCanvas(out.canvas);
    }
  } finally {
    releaseCanvas(temp);
  }
}

// ---------------------------------------------------------------------------
// Obrázky
// ---------------------------------------------------------------------------

interface DecodedImage {
  image: CanvasImageSource;
  width: number;
  height: number;
  release: () => void;
}

async function decodeImage(file: File): Promise<DecodedImage> {
  if (typeof createImageBitmap === 'function') {
    try {
      const bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' });
      return {
        image: bitmap,
        width: bitmap.width,
        height: bitmap.height,
        release: () => bitmap.close(),
      };
    } catch {
      // Starší prohlížeč nebo příliš velký obrázek: zkusí se ještě <img>.
    }
  }
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.decoding = 'async';
    await new Promise<void>((resolve, reject) => {
      img.onload = () => resolve();
      img.onerror = () => reject(new Error('decode'));
      img.src = url;
    });
    if (!img.naturalWidth || !img.naturalHeight) throw new Error('empty');
    return {
      image: img,
      width: img.naturalWidth,
      height: img.naturalHeight,
      release: () => URL.revokeObjectURL(url),
    };
  } catch {
    URL.revokeObjectURL(url);
    throw new Error(
      `Obrázek „${file.name}“ se nepodařilo načíst. Soubor je poškozený nebo má nepodporovaný formát.`,
    );
  }
}

/**
 * Načte obrázek do plátna. Orientaci z EXIF řeší createImageBitmap, kde je
 * k dispozici. Obrázek nad MAX_CANVAS_AREA se rovnou zmenší.
 */
export async function imageFileToCanvas(file: File): Promise<HTMLCanvasElement> {
  const decoded = await decodeImage(file);
  try {
    let { width, height } = decoded;
    if (width * height > MAX_CANVAS_AREA) {
      const k = Math.sqrt(MAX_CANVAS_AREA / (width * height));
      width = Math.max(1, Math.floor(width * k));
      height = Math.max(1, Math.floor(height * k));
    }
    const { canvas, ctx } = createCanvas(width, height);
    ctx.drawImage(decoded.image, 0, 0, width, height);
    return canvas;
  } finally {
    decoded.release();
  }
}

/** Obrázek jako hotový podklad patra: původní soubor, nebo JPEG na bílém pozadí. */
export async function imageFileToFloorRaster(
  file: File,
  rotation: FloorRotation,
): Promise<{ blob: Blob; width: number; height: number }> {
  const canvas = await imageFileToCanvas(file);
  try {
    if (
      canKeepOriginalImage(file.type, canvas.width, canvas.height, rotation) &&
      !canvasHasTransparency(canvas)
    ) {
      return { blob: file, width: canvas.width, height: canvas.height };
    }
    return await canvasToBlob(canvas, { rotation, maxDim: MAX_FLOOR_IMAGE_DIM });
  } finally {
    releaseCanvas(canvas);
  }
}

// ---------------------------------------------------------------------------
// PDF
// ---------------------------------------------------------------------------

export interface PdfHandle {
  pageCount: number;
  renderPage(pageNumber: number, longSide: number): Promise<HTMLCanvasElement>;
  /** Rozměr listu v mm (bez otočení zvoleného při importu) a měřítka z textu strany. */
  pageInfo(pageNumber: number): Promise<PdfPageInfo>;
  /** Text strany po řádcích (shora dolů, zleva doprava); u skenu prázdný. */
  pageText(pageNumber: number): Promise<string>;
  destroy(): Promise<void>;
}

export interface PdfPageInfo {
  widthMm: number;
  heightMm: number;
  ratios: number[];
  /** Popisky místností z textu strany, v poměru k neotočenému listu. */
  roomLabels: RoomLabel[];
}

type PdfJs = typeof import('pdfjs-dist');

let pdfJsPromise: Promise<PdfJs> | null = null;

function loadPdfJs(): Promise<PdfJs> {
  if (!pdfJsPromise) {
    const loading = import('pdfjs-dist').then((lib) => {
      lib.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;
      return lib;
    });
    // Po neúspěchu (výpadek sítě) se má další pokus zkusit znovu.
    loading.catch(() => {
      if (pdfJsPromise === loading) pdfJsPromise = null;
    });
    pdfJsPromise = loading;
  }
  return pdfJsPromise;
}

const PDF_WASM_URLS: Record<string, string> = {
  'jbig2.wasm': jbig2WasmUrl,
  'openjpeg.wasm': openjpegWasmUrl,
};

/**
 * pdf.js si doplňkové soubory skládá jako „základní adresa + název". Vite ale
 * dává souborům do názvu hash, proto se název překládá na adresu tady.
 */
class FloorBinaryDataFactory {
  async fetch({ kind, filename }: { kind: string; filename: string }): Promise<Uint8Array> {
    const url = kind === 'wasmUrl' ? PDF_WASM_URLS[filename] : undefined;
    if (!url) throw new Error(`Doplňkový soubor „${filename}“ není součástí aplikace.`);
    const response = await fetch(url);
    if (!response.ok) throw new Error(`Doplňkový soubor „${filename}“ se nepodařilo stáhnout.`);
    return new Uint8Array(await response.arrayBuffer());
  }
}

/**
 * Načte pdf.js (dynamický import) a otevře dokument. U zaheslovaného nebo
 * poškozeného souboru vyhodí Error s českou hláškou.
 */
export async function openPdf(file: File): Promise<PdfHandle> {
  let pdfjs: PdfJs;
  try {
    pdfjs = await loadPdfJs();
  } catch (err) {
    console.warn('[floorImport] pdf.js se nepodařilo načíst', err);
    throw new Error(
      'Nepodařilo se načíst modul pro čtení PDF. Zkontrolujte připojení a zkuste to znovu.',
    );
  }

  let data: Uint8Array;
  try {
    data = new Uint8Array(await file.arrayBuffer());
  } catch {
    throw new Error(`Soubor „${file.name}“ se nepodařilo přečíst.`);
  }

  const task = pdfjs.getDocument({
    data,
    BinaryDataFactory: FloorBinaryDataFactory,
    // Kreslí se do plátna v hlavním vlákně, vykreslovací worker se nepoužívá.
    disableWorkerRendering: true,
  });

  let doc: PDFDocumentProxy;
  try {
    doc = await task.promise;
  } catch (err) {
    console.warn('[floorImport] PDF se nepodařilo otevřít', err);
    try {
      await task.destroy();
    } catch {
      // Úklid po neúspěšném otevření nesmí překrýt původní chybu.
    }
    throw new Error(pdfOpenErrorMessage(err, file.name));
  }

  let destroyed = false;
  // Strany se vykreslují jedna po druhé, souběžné kreslení jen zabírá paměť.
  let queue: Promise<unknown> = Promise.resolve();

  const renderNow = async (pageNumber: number, longSide: number): Promise<HTMLCanvasElement> => {
    if (destroyed) throw new Error('Dokument je už zavřený.');
    if (!Number.isInteger(pageNumber) || pageNumber < 1 || pageNumber > doc.numPages) {
      throw new Error(`Strana ${pageNumber} v dokumentu není.`);
    }
    let canvas: HTMLCanvasElement | null = null;
    try {
      const page = await doc.getPage(pageNumber);
      const base = page.getViewport({ scale: 1 });
      const viewport = page.getViewport({
        scale: pdfRenderScale(base.width, base.height, longSide),
      });
      canvas = createCanvas(
        Math.max(1, Math.round(viewport.width)),
        Math.max(1, Math.round(viewport.height)),
      ).canvas;
      await page.render({ canvas, viewport, background: '#ffffff' }).promise;
      page.cleanup();
      return canvas;
    } catch (err) {
      releaseCanvas(canvas);
      if (!destroyed) console.warn(`[floorImport] strana ${pageNumber} se nevykreslila`, err);
      throw new Error(`Stranu ${pageNumber} se nepodařilo vykreslit.`);
    }
  };

  const infoNow = async (pageNumber: number): Promise<PdfPageInfo> => {
    if (destroyed) throw new Error('Dokument je už zavřený.');
    const page = await doc.getPage(pageNumber);
    const base = page.getViewport({ scale: 1 });
    let ratios: number[] = [];
    let roomLabels: RoomLabel[] = [];
    try {
      const content = await page.getTextContent();
      const text = content.items.map((item) => ('str' in item ? item.str : '')).join(' ');
      ratios = findRatiosInText(text);
      roomLabels = findRoomLabels(pageTextItems(
        content.items as PdfTextLike[],
        (x, y) => base.convertToViewportPoint(x, y),
        base.width,
        base.height,
      ));
    } catch (err) {
      // Výkres bez textové vrstvy (sken) měřítko v textu nemá; není to chyba.
      console.warn(`[floorImport] text strany ${pageNumber} se nepodařilo přečíst`, err);
    }
    return { widthMm: base.width * MM_PER_PDF_POINT, heightMm: base.height * MM_PER_PDF_POINT, ratios, roomLabels };
  };

  const textNow = async (pageNumber: number): Promise<string> => {
    if (destroyed) throw new Error('Dokument je už zavřený.');
    const page = await doc.getPage(pageNumber);
    try {
      const content = await page.getTextContent();
      return pdfTextLines(content.items as PdfTextLike[]);
    } catch (err) {
      console.warn(`[floorImport] text strany ${pageNumber} se nepodařilo přečíst`, err);
      return '';
    }
  };

  return {
    pageCount: doc.numPages,
    pageText(pageNumber) {
      const result = queue.then(() => textNow(pageNumber));
      queue = result.catch(() => undefined);
      return result;
    },
    renderPage(pageNumber, longSide) {
      const result = queue.then(() => renderNow(pageNumber, longSide));
      queue = result.catch(() => undefined);
      return result;
    },
    pageInfo(pageNumber) {
      const result = queue.then(() => infoNow(pageNumber));
      queue = result.catch(() => undefined);
      return result;
    },
    async destroy() {
      if (destroyed) return;
      destroyed = true;
      try {
        await task.destroy();
      } catch {
        // Zavírání nemá kam chybu hlásit.
      }
    },
  };
}

/** Strana PDF jako hotový podklad patra (JPEG na bílém pozadí). */
export async function pdfPageToFloorRaster(
  pdf: PdfHandle,
  pageNumber: number,
  rotation: FloorRotation,
): Promise<{ blob: Blob; width: number; height: number }> {
  const canvas = await pdf.renderPage(pageNumber, PDF_TARGET_LONG_SIDE);
  try {
    return await canvasToBlob(canvas, { rotation, maxDim: MAX_FLOOR_IMAGE_DIM });
  } finally {
    releaseCanvas(canvas);
  }
}
