/**
 * Poznámky na stavbě: špendlík v plánu patra s textem a fotkami.
 *
 * Ukládají se v patře návrhu (projects.design_floors[].siteNotes), takže jsou
 * i ve verzích návrhu. Fotky leží v soukromém úložišti `documents` ve složce
 * site-notes/<projekt>/<poznámka>/ a otevírají se dočasným odkazem. Při smazání
 * poznámky fotky zůstávají, protože na ně můžou odkazovat uložené verze.
 */
import { supabase } from '../supabase';

export interface SiteNote {
  id: string;
  /** Poloha v plánu, 0..1 šířky a výšky podkladu. */
  x: number;
  y: number;
  text: string;
  /** Cesty k fotkám v úložišti `documents`. */
  photos: string[];
  createdAt: string;
  createdBy?: string;
  /** Vyřešeno: špendlík zešedne. */
  resolved?: boolean;
}

export const SITE_NOTES_BUCKET = 'documents';
const PHOTO_MAX_SIDE = 1600;

export function newSiteNote(x: number, y: number, createdBy?: string): SiteNote {
  return {
    id: `note-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`,
    x: Math.max(0, Math.min(1, x)),
    y: Math.max(0, Math.min(1, y)),
    text: '',
    photos: [],
    createdAt: new Date().toISOString(),
    ...(createdBy ? { createdBy } : {}),
  };
}

/** Poznámky patra z uložených dat (vadné záznamy se zahodí). */
export function parseSiteNotes(value: unknown): SiteNote[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((raw) => {
    if (!raw || typeof raw !== 'object') return [];
    const n = raw as Partial<SiteNote>;
    if (typeof n.id !== 'string' || typeof n.x !== 'number' || typeof n.y !== 'number') return [];
    return [{
      id: n.id,
      x: n.x,
      y: n.y,
      text: typeof n.text === 'string' ? n.text : '',
      photos: Array.isArray(n.photos) ? n.photos.filter((p): p is string => typeof p === 'string') : [],
      createdAt: typeof n.createdAt === 'string' ? n.createdAt : new Date(0).toISOString(),
      ...(typeof n.createdBy === 'string' ? { createdBy: n.createdBy } : {}),
      ...(n.resolved ? { resolved: true } : {}),
    }];
  });
}

async function shrinkPhoto(file: File): Promise<Blob> {
  try {
    const bitmap = await createImageBitmap(file);
    const scale = Math.min(1, PHOTO_MAX_SIDE / Math.max(bitmap.width, bitmap.height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(bitmap.width * scale);
    canvas.height = Math.round(bitmap.height * scale);
    const ctx = canvas.getContext('2d');
    if (!ctx) { bitmap.close(); return file; }
    ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    bitmap.close();
    const blob = await new Promise<Blob | null>((res) => canvas.toBlob(res, 'image/jpeg', 0.85));
    return blob ?? file;
  } catch {
    // Formát, který prohlížeč neumí vykreslit (např. HEIC), se nahraje tak, jak je.
    return file;
  }
}

/** Nahraje fotku k poznámce a vrátí její cestu v úložišti. */
export async function uploadSiteNotePhoto(projectId: string, noteId: string, file: File): Promise<string> {
  const blob = await shrinkPhoto(file);
  const isJpeg = blob.type === 'image/jpeg';
  const ext = isJpeg ? 'jpg' : (file.name.split('.').pop() || 'bin').toLowerCase().replace(/[^a-z0-9]/g, '');
  const path = `site-notes/${projectId}/${noteId}/${Date.now()}.${ext}`;
  const { error } = await supabase.storage.from(SITE_NOTES_BUCKET).upload(path, blob, { contentType: blob.type || file.type || undefined });
  if (error) throw new Error(`Fotku se nepodařilo nahrát: ${error.message}`);
  return path;
}

export async function siteNotePhotoUrl(path: string): Promise<string> {
  const { data, error } = await supabase.storage.from(SITE_NOTES_BUCKET).createSignedUrl(path, 600);
  if (error || !data?.signedUrl) throw new Error('Fotku se nepodařilo otevřít.');
  return data.signedUrl;
}
