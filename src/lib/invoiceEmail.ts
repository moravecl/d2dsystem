/**
 * Texty e-mailu s fakturou a upominek. Ciste funkce: predmet a text se
 * predvyplni do dialogu odeslani, kde je uzivatel pred odeslanim vidi a muze
 * je upravit.
 */

export type InvoiceEmailKind = 'invoice' | 'reminder';

export interface InvoiceEmailData {
  /** Nazev dokladu v 1. pade: "Faktura", "Zálohová faktura", "Dobropis"... */
  documentLabel: string;
  invoiceNumber: string;
  /** Castka dokladu celkem. */
  total: number;
  /** Kolik zbyva uhradit. */
  remaining: number;
  /** Splatnost YYYY-MM-DD (nebo prazdne). */
  dueDate: string | null;
  variableSymbol: string;
  bankAccount: string;
  iban: string;
  /** Platba prevodem: do textu se pridaji platebni udaje. */
  payByTransfer: boolean;
  issuerName: string;
  clientName: string;
}

export interface InvoiceEmailDraft {
  subject: string;
  text: string;
}

function kc(value: number): string {
  const rounded = Math.round(value * 100) / 100;
  const hasCents = Math.abs(rounded % 1) > 0.000001;
  return `${rounded.toLocaleString('cs-CZ', { minimumFractionDigits: hasCents ? 2 : 0, maximumFractionDigits: hasCents ? 2 : 0 })} Kč`;
}

export function formatEmailDate(iso: string | null | undefined): string {
  if (!iso) return '';
  const [y, m, d] = iso.slice(0, 10).split('-').map(Number);
  if (!y || !m || !d) return '';
  return `${d}. ${m}. ${y}`;
}

/** Kolik celych dni je doklad po splatnosti (0 = jeste neni). */
export function daysOverdue(dueDate: string | null | undefined, today: string): number {
  if (!dueDate) return 0;
  const due = Date.parse(`${dueDate.slice(0, 10)}T00:00:00Z`);
  const now = Date.parse(`${today.slice(0, 10)}T00:00:00Z`);
  if (!Number.isFinite(due) || !Number.isFinite(now)) return 0;
  return Math.max(0, Math.round((now - due) / 86_400_000));
}

function paymentLines(data: InvoiceEmailData): string[] {
  if (!data.payByTransfer) return [];
  const lines: string[] = [];
  if (data.bankAccount) lines.push(`Číslo účtu: ${data.bankAccount}`);
  else if (data.iban) lines.push(`IBAN: ${data.iban}`);
  if (data.variableSymbol) lines.push(`Variabilní symbol: ${data.variableSymbol}`);
  lines.push(`Částka: ${kc(data.remaining > 0 ? data.remaining : data.total)}`);
  return lines;
}

function lowerFirst(text: string): string {
  return text ? text[0].toLowerCase() + text.slice(1) : text;
}

/** E-mail s nove vystavenym dokladem. */
export function invoiceEmailDraft(data: InvoiceEmailData): InvoiceEmailDraft {
  const label = data.documentLabel || 'Faktura';
  const lines = [
    'Dobrý den,',
    '',
    `v příloze posíláme doklad ${data.invoiceNumber} (${lowerFirst(label)}) na částku ${kc(data.total)}${data.dueDate ? ` se splatností ${formatEmailDate(data.dueDate)}` : ''}.`,
  ];
  const pay = paymentLines(data);
  if (pay.length > 0 && data.remaining > 0) lines.push('', 'Platební údaje:', ...pay);
  lines.push('', 'Děkujeme.', '', 'S pozdravem', data.issuerName || '');
  return {
    subject: `${label} ${data.invoiceNumber}${data.issuerName ? ` – ${data.issuerName}` : ''}`,
    text: lines.join('\n').trimEnd(),
  };
}

/**
 * Upominka. `level` je poradi upominky (1 = prvni). Prvni je zdvorile
 * pripomenuti, dalsi jsou durazinejsi; text ale zustava vecny.
 */
export function reminderEmailDraft(data: InvoiceEmailData, level: number, today: string): InvoiceEmailDraft {
  const label = data.documentLabel || 'Faktura';
  const overdue = daysOverdue(data.dueDate, today);
  const due = formatEmailDate(data.dueDate);
  const amount = kc(data.remaining > 0 ? data.remaining : data.total);
  const partly = data.remaining > 0 && data.remaining < data.total - 0.005;

  const opening = level <= 1
    ? `dovolujeme si připomenout, že doklad ${data.invoiceNumber}${due ? ` se splatností ${due}` : ''} dosud není uhrazen. Je možné, že platba unikla pozornosti.`
    : `ani po předchozí upomínce neevidujeme úhradu dokladu ${data.invoiceNumber}${due ? `, který byl splatný ${due}` : ''}${overdue > 0 ? ` (${overdue} ${overdue === 1 ? 'den' : overdue <= 4 ? 'dny' : 'dní'} po splatnosti)` : ''}.`;

  const lines = [
    'Dobrý den,',
    '',
    opening,
    '',
    `${partly ? 'Zbývá uhradit' : 'K úhradě'}: ${amount}${partly ? ` z celkových ${kc(data.total)}` : ''}`,
  ];
  const pay = paymentLines(data).filter((line) => !line.startsWith('Částka:'));
  if (pay.length > 0) lines.push(...pay);
  lines.push(
    '',
    level <= 1
      ? 'Doklad posíláme znovu v příloze. Pokud jste už platbu odeslali, považujte prosím tuto zprávu za bezpředmětnou.'
      : 'Prosíme o úhradu bez dalšího odkladu, případně o zprávu, kdy platbu můžeme očekávat. Doklad je znovu v příloze.',
    '',
    'Děkujeme.',
    '',
    'S pozdravem',
    data.issuerName || '',
  );
  const ordinal = level <= 1 ? 'Upomínka' : `${level}. upomínka`;
  return {
    subject: `${ordinal}: ${lowerFirst(label)} ${data.invoiceNumber} po splatnosti`,
    text: lines.join('\n').trimEnd(),
  };
}

const EMAIL_RE = /^[^\s@<>(),;:"]+@[^\s@<>(),;:"]+\.[^\s@<>(),;:"]{2,}$/;

export function isValidEmail(value: string): boolean {
  return EMAIL_RE.test(value.trim());
}

/** Adresy oddelene carkou, strednikem nebo mezerou; vraci platne a zvlast neplatne. */
export function parseEmailList(value: string): { valid: string[]; invalid: string[] } {
  const parts = value.split(/[\s,;]+/).map((part) => part.trim()).filter(Boolean);
  const valid: string[] = [];
  const invalid: string[] = [];
  for (const part of parts) {
    if (!isValidEmail(part)) invalid.push(part);
    else if (!valid.some((v) => v.toLowerCase() === part.toLowerCase())) valid.push(part);
  }
  return { valid, invalid };
}

function escapeHtml(text: string): string {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

/** Prosty text e-mailu jako jednoduche HTML (odstavce a zalomeni radku). */
export function textToEmailHtml(text: string): string {
  const paragraphs = text
    .replace(/\r\n/g, '\n')
    .split(/\n{2,}/)
    .map((block) => block.trim())
    .filter(Boolean)
    .map((block) => `<p style="margin:0 0 14px">${escapeHtml(block).replace(/\n/g, '<br>')}</p>`);
  return `<div style="font-family:-apple-system,'Segoe UI',Arial,sans-serif;font-size:14px;line-height:1.55;color:#1e293b;max-width:640px">${paragraphs.join('')}</div>`;
}

/** Nazev souboru prilohy: bez znaku, ktere by v ceste vadily. */
export function invoiceFileName(documentLabel: string, invoiceNumber: string): string {
  const clean = (value: string) => value
    .normalize('NFD').replace(/[̀-ͯ]/g, '')
    .replace(/[^A-Za-z0-9._-]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '');
  const label = clean(documentLabel) || 'Faktura';
  const number = clean(invoiceNumber) || 'doklad';
  return `${label}-${number}.pdf`;
}
