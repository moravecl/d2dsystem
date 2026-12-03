/**
 * Odeslani faktury a upominky e-mailem pres funkci send-email (SMTP ucet
 * firmy) a evidence toho, co a kdy odeslo (tabulka invoice_dispatches).
 */
import { supabase } from './supabase';
import type { InvoiceEmailKind } from './invoiceEmail';

export interface SenderAccount {
  id: string;
  name: string;
  from_email: string;
  from_name: string | null;
  is_default?: boolean | null;
}

export interface InvoiceDispatch {
  id: string;
  invoice_id: string;
  kind: InvoiceEmailKind;
  reminder_level: number;
  to_emails: string[];
  subject: string;
  sent_at: string;
}

const FUNCTION_URL = `${import.meta.env.VITE_SUPABASE_URL}/functions/v1/send-email`;

async function authHeaders(): Promise<Record<string, string> | null> {
  const { data: { session } } = await supabase.auth.getSession();
  if (!session) return null;
  return { 'Content-Type': 'application/json', Authorization: `Bearer ${session.access_token}` };
}

/** Ucty, ze kterych firma odesila e-maily (vychozi prvni). */
export async function loadSenderAccounts(): Promise<SenderAccount[]> {
  const { data } = await supabase
    .from('smtp_accounts')
    .select('id, name, from_email, from_name, is_default')
    .eq('is_active', true)
    .order('is_default', { ascending: false })
    .order('created_at');
  return (data || []) as SenderAccount[];
}

let attachmentsSupported: boolean | null = null;

/**
 * Umi nasazena funkce send-email prilohy? Starsi verzi parametr s prilohou
 * nevadi a e-mail by odesla bez ni, proto se pred odeslanim ptame.
 */
export async function checkAttachmentSupport(): Promise<boolean> {
  if (attachmentsSupported === true) return true;
  const headers = await authHeaders();
  if (!headers) return false;
  try {
    const response = await fetch(FUNCTION_URL, { method: 'POST', headers, body: JSON.stringify({ capabilities: true }) });
    const body = await response.json().catch(() => null);
    attachmentsSupported = response.ok && body?.capabilities?.attachments === true;
  } catch {
    attachmentsSupported = false;
  }
  return attachmentsSupported === true;
}

export interface SendInvoiceEmailInput {
  smtpAccountId: string;
  to: string[];
  cc: string[];
  subject: string;
  html: string;
  text: string;
  projectId: string | null;
  attachment: { filename: string; base64: string };
}

/** Vraci text chyby, nebo null po uspesnem odeslani. */
export async function sendInvoiceEmail(input: SendInvoiceEmailInput): Promise<string | null> {
  const headers = await authHeaders();
  if (!headers) return 'Přihlášení vypršelo. Přihlaste se znovu.';
  let response: Response;
  try {
    response = await fetch(FUNCTION_URL, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        smtp_account_id: input.smtpAccountId,
        to_emails: input.to,
        cc_emails: input.cc,
        subject: input.subject,
        body_html: input.html,
        body_text: input.text,
        project_id: input.projectId || undefined,
        attachments: [{ filename: input.attachment.filename, content_base64: input.attachment.base64, content_type: 'application/pdf' }],
      }),
    });
  } catch {
    return 'E-mail se nepodařilo odeslat: server neodpovídá.';
  }
  const body = await response.json().catch(() => null);
  if (!response.ok) {
    const detail = typeof body?.detail === 'string' ? body.detail : typeof body?.error === 'string' ? body.error : '';
    return detail ? `E-mail se nepodařilo odeslat: ${detail}` : 'E-mail se nepodařilo odeslat.';
  }
  if (body?.attachments_sent !== 1) {
    return 'E-mail odešel bez přílohy: funkce pro odesílání na serveru není aktuální.';
  }
  return null;
}

export async function loadDispatches(invoiceId: string): Promise<InvoiceDispatch[]> {
  const { data, error } = await supabase
    .from('invoice_dispatches')
    .select('id, invoice_id, kind, reminder_level, to_emails, subject, sent_at')
    .eq('invoice_id', invoiceId)
    .order('sent_at', { ascending: false });
  if (error) return [];
  return (data || []) as InvoiceDispatch[];
}

/** Zapise, ze doklad nebo upominka odesly. Vraci false, kdyz se zapis nepovedl. */
export async function recordDispatch(input: {
  invoiceId: string;
  kind: InvoiceEmailKind;
  reminderLevel: number;
  to: string[];
  subject: string;
}): Promise<boolean> {
  const { error } = await supabase.from('invoice_dispatches').insert({
    invoice_id: input.invoiceId,
    kind: input.kind,
    reminder_level: input.reminderLevel,
    to_emails: input.to,
    subject: input.subject,
  });
  return !error;
}

/** Poradi dalsi upominky podle toho, kolik jich uz odeslo. */
export function nextReminderLevel(dispatches: Pick<InvoiceDispatch, 'kind'>[]): number {
  return dispatches.filter((d) => d.kind === 'reminder').length + 1;
}
