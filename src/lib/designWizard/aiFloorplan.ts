/**
 * Čtení půdorysu pomocí AI: příprava obrázku v prohlížeči a volání edge
 * funkce `ai-assistant` (akce `read_floorplan`).
 *
 * Dva kroky: nejdřív se na zmenšeném listu najde půdorys, potom se jeho výřez
 * pošle ve velkém rozlišení a vyčtou se místnosti, dveře a okna. Legenda,
 * tabulky a razítko tak neubírají rozlišení samotnému půdorysu.
 */
import { supabase } from '../supabase';
import { cropAround, parseAiReading, WHOLE_SHEET, type AiReading, type SheetBox } from './aiRooms';

/** Delší strana obrázku pro hledání půdorysu na listu. */
const LOCATE_SIDE = 1400;
/** Delší strana výřezu pro čtení místností; větší obrázek by API zmenšilo. */
const READ_SIDE = 2400;
/** Čtení velkého výkresu trvá desítky sekund; po čtyřech minutách se vzdává. */
const TIMEOUT_MS = 240_000;

export interface AiFloorplanResult {
  reading: AiReading;
  /** Cena obou kroků v USD podle deníku AI. */
  costUsd: number;
  /** Co AI napsala k hledání půdorysu (například že na listu žádný není). */
  locateNote: string;
}

/** Chyba, kterou má uživatel vidět tak, jak je napsaná. */
export class AiFloorplanError extends Error {}

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new AiFloorplanError('Obrázek půdorysu se nepodařilo načíst.'));
    img.src = src;
  });
}

/** Výřez listu jako JPEG v base64 s delší stranou nejvýš `side`. */
function renderCrop(img: HTMLImageElement, crop: SheetBox, side: number): { data: string; width: number; height: number } {
  const sx = crop.x0 * img.naturalWidth;
  const sy = crop.y0 * img.naturalHeight;
  const sw = Math.max(1, (crop.x1 - crop.x0) * img.naturalWidth);
  const sh = Math.max(1, (crop.y1 - crop.y0) * img.naturalHeight);
  // Malý výřez se zvětší nejvýš dvakrát; víc by jen rozmazalo čáry.
  const ratio = Math.min(2, side / Math.max(sw, sh));
  const width = Math.max(1, Math.round(sw * ratio));
  const height = Math.max(1, Math.round(sh * ratio));
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new AiFloorplanError('Obrázek se nepodařilo zpracovat.');
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, width, height);
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(img, sx, sy, sw, sh, 0, 0, width, height);
  const url = canvas.toDataURL('image/jpeg', 0.88);
  canvas.width = 0;
  canvas.height = 0;
  return { data: url.slice(url.indexOf(',') + 1), width, height };
}

async function call(body: Record<string, unknown>): Promise<{ result: unknown; costUsd: number }> {
  const { data: { session } } = await supabase.auth.getSession();
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    const res = await fetch(`${import.meta.env.VITE_SUPABASE_URL}/functions/v1/ai-assistant`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${session?.access_token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'read_floorplan', ...body }),
      signal: controller.signal,
    });
    const json = await res.json().catch(() => null) as { ok?: boolean; error?: string; result?: unknown; cost_usd?: number } | null;
    if (!res.ok || !json?.ok) {
      const message = json?.error ?? '';
      if (res.status === 404 || /Neznámá akce/.test(message)) {
        throw new AiFloorplanError('Čtení výkresů pomocí AI ještě není na serveru zapnuté. Je potřeba nasadit novou verzi funkce ai-assistant.');
      }
      if (/ANTHROPIC_API_KEY/.test(message)) {
        throw new AiFloorplanError('AI není nastavená: ve funkci ai-assistant chybí klíč ANTHROPIC_API_KEY.');
      }
      throw new AiFloorplanError(message ? `AI výkres nepřečetla: ${message}` : 'AI výkres nepřečetla. Zkuste to znovu.');
    }
    return { result: json.result, costUsd: typeof json.cost_usd === 'number' ? json.cost_usd : 0 };
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') {
      throw new AiFloorplanError('AI neodpověděla včas. Zkuste to znovu.');
    }
    if (err instanceof AiFloorplanError) throw err;
    throw new AiFloorplanError('Spojení s AI se nepodařilo. Zkontrolujte připojení a zkuste to znovu.');
  } finally {
    clearTimeout(timeout);
  }
}

/**
 * Pošle výkres patra AI a vrátí vyčtené místnosti, dveře a okna
 * v souřadnicích listu. `onStep` hlásí, který krok právě běží.
 */
export async function readFloorplanWithAi(
  src: string, floorName: string, onStep?: (step: 'locate' | 'rooms') => void,
): Promise<AiFloorplanResult> {
  const img = await loadImage(src);
  const ar = img.naturalWidth / Math.max(1, img.naturalHeight);

  onStep?.('locate');
  const sheet = renderCrop(img, WHOLE_SHEET, LOCATE_SIDE);
  const located = await call({
    step: 'locate', image_base64: sheet.data, width: sheet.width, height: sheet.height, floor_name: floorName,
  });
  const box = (located.result ?? {}) as { found?: unknown; note?: unknown };
  const locateNote = typeof box.note === 'string' ? box.note.trim() : '';
  if (box.found === false) {
    throw new AiFloorplanError(`AI na listu nenašla půdorys.${locateNote ? ` ${locateNote}` : ''}`);
  }
  const crop = cropAround(located.result, sheet);

  onStep?.('rooms');
  const part = renderCrop(img, crop, READ_SIDE);
  const read = await call({
    step: 'rooms', image_base64: part.data, width: part.width, height: part.height, floor_name: floorName,
  });
  return {
    reading: parseAiReading(read.result, crop, part, ar),
    costUsd: Math.round((located.costUsd + read.costUsd) * 100) / 100,
    locateNote,
  };
}
