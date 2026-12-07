/**
 * Originály přijatých faktur v soukromém úložišti `invoice-files`.
 *
 * Soubory leží ve složce <organization_id>/received/<invoice_id>/; číst je smí
 * jen člen firmy s oprávněním vidět faktury (migrace S42). Otevírají se
 * dočasným odkazem. Starší přílohy mají jen veřejné `file_url` v bucketu
 * `uploads` a otevírají se jako dřív.
 */
import { supabase } from '../supabase';

export const INVOICE_FILES_BUCKET = 'invoice-files';
/** Jak dlouho platí odkaz na otevření originálu (sekundy). */
const SIGNED_URL_SECONDS = 300;

export interface InvoiceAttachment {
  id: string;
  file_name: string;
  file_url: string;
  storage_path?: string | null;
  file_size?: number | null;
  mime_type?: string | null;
  uploaded_by?: string | null;
  created_at: string;
}

/** Název souboru bez diakritiky a znaků, které úložiště nemá rádo. */
export function safeFileName(name: string): string {
  const dot = name.lastIndexOf('.');
  const base = (dot > 0 ? name.slice(0, dot) : name)
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^A-Za-z0-9._-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 80) || 'faktura';
  const ext = dot > 0 ? name.slice(dot + 1).toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 8) : '';
  return ext ? `${base}.${ext}` : base;
}

export function invoiceFilePath(orgId: string, invoiceId: string, fileName: string, now = Date.now()): string {
  return `${orgId}/received/${invoiceId}/${now}-${safeFileName(fileName)}`;
}

/** Nahraje originál a zapíše ho jako přílohu faktury. */
export async function uploadInvoiceFile(opts: {
  orgId: string;
  invoiceId: string;
  file: File;
  userId: string | null | undefined;
}): Promise<void> {
  const path = invoiceFilePath(opts.orgId, opts.invoiceId, opts.file.name);
  const { error: uploadError } = await supabase.storage
    .from(INVOICE_FILES_BUCKET)
    .upload(path, opts.file, { contentType: opts.file.type || undefined, upsert: false });
  if (uploadError) throw uploadError;
  const { error: insertError } = await supabase.from('received_invoice_attachments').insert({
    received_invoice_id: opts.invoiceId,
    file_name: opts.file.name,
    file_url: '',
    storage_path: path,
    file_size: opts.file.size,
    mime_type: opts.file.type || null,
    uploaded_by: opts.userId ?? null,
  });
  if (insertError) {
    await supabase.storage.from(INVOICE_FILES_BUCKET).remove([path]);
    throw insertError;
  }
}

/** Odkaz na otevření přílohy: u soukromého souboru dočasný. */
export async function attachmentUrl(att: InvoiceAttachment): Promise<string> {
  if (att.storage_path) {
    const { data, error } = await supabase.storage
      .from(INVOICE_FILES_BUCKET)
      .createSignedUrl(att.storage_path, SIGNED_URL_SECONDS);
    if (error || !data?.signedUrl) throw error ?? new Error('Odkaz se nepodařilo vytvořit');
    return data.signedUrl;
  }
  return att.file_url;
}

/** Soubor přílohy jako Blob (pro náhled originálu vedle formuláře). */
export async function downloadAttachment(att: InvoiceAttachment): Promise<Blob> {
  if (att.storage_path) {
    const { data, error } = await supabase.storage.from(INVOICE_FILES_BUCKET).download(att.storage_path);
    if (error || !data) throw error ?? new Error('Soubor se nepodařilo načíst');
    return data;
  }
  const res = await fetch(att.file_url);
  if (!res.ok) throw new Error('Soubor se nepodařilo načíst');
  return res.blob();
}

/** Smaže přílohu i soubor v úložišti. */
export async function deleteAttachment(att: InvoiceAttachment): Promise<void> {
  if (att.storage_path) {
    await supabase.storage.from(INVOICE_FILES_BUCKET).remove([att.storage_path]);
  } else {
    const pathMatch = att.file_url.match(/uploads\/(.+)$/);
    if (pathMatch) await supabase.storage.from('uploads').remove([decodeURIComponent(pathMatch[1])]);
  }
  const { error } = await supabase.from('received_invoice_attachments').delete().eq('id', att.id);
  if (error) throw error;
}
