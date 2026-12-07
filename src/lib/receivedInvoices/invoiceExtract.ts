/**
 * Vytěžení přijaté faktury: soubor (PDF nebo fotka) se pošle funkci
 * `ai-assistant` (akce `read_invoice`), odpověď se převede na údaje formuláře
 * a zkontroluje (součty, účet, odběratel), aby uživatel věděl, co ověřit.
 */
import { supabase } from '../supabase';
import { isValidCzAccount, isValidIban, normalizeIban, parseCzAccount, resolvePayeeAccount } from '../payments/czAccount';
import { cleanSymbol } from '../payments/paymentQr';

export const INVOICE_FILE_ACCEPT = '.pdf,.png,.jpg,.jpeg,.webp,application/pdf,image/png,image/jpeg,image/webp';
/** Největší soubor, který jde poslat AI (base64 se vejde do limitu funkce). */
export const INVOICE_MAX_BYTES = 10 * 1024 * 1024;
/** Delší strana fotky; větší snímek API stejně zmenší. */
const PHOTO_MAX_SIDE = 2400;

export type InvoiceDocumentType = 'invoice' | 'advance_invoice' | 'credit_note' | 'receipt' | 'proforma' | 'other';
export type InvoicePaymentMethod = 'bank_transfer' | 'cash' | 'card' | 'cash_on_delivery' | 'already_paid' | 'other';

export interface ExtractedItem {
  description: string;
  code: string;
  quantity: number;
  unit: string;
  unitPrice: number;
  vatRate: number;
  total: number;
}

export interface ExtractedInvoice {
  documentType: InvoiceDocumentType;
  supplier: { name: string; ico: string; dic: string; address: string };
  customer: { name: string; ico: string };
  invoiceNumber: string;
  variableSymbol: string;
  constantSymbol: string;
  specificSymbol: string;
  issueDate: string;
  taxableDate: string;
  dueDate: string;
  currency: string;
  paymentMethod: InvoicePaymentMethod;
  bankAccount: string;
  iban: string;
  swift: string;
  totalWithoutVat: number | null;
  vatAmount: number | null;
  totalAmount: number | null;
  advanceDeducted: number | null;
  amountToPay: number | null;
  items: ExtractedItem[];
  /** Strany dlouhé faktury, jejichž položky se nepodařilo přečíst. */
  missingPages: number[];
  note: string;
}

export interface ExtractionCheck {
  level: 'warning' | 'info';
  text: string;
}

const DOC_TYPES: InvoiceDocumentType[] = ['invoice', 'advance_invoice', 'credit_note', 'receipt', 'proforma', 'other'];
const PAY_METHODS: InvoicePaymentMethod[] = ['bank_transfer', 'cash', 'card', 'cash_on_delivery', 'already_paid', 'other'];

function str(v: unknown, max = 300): string {
  return typeof v === 'string' ? v.trim().slice(0, max) : '';
}

function num(v: unknown): number | null {
  if (typeof v === 'number' && Number.isFinite(v)) return v;
  if (typeof v === 'string') {
    const n = Number(v.replace(/\s/g, '').replace(',', '.'));
    return Number.isFinite(n) && v.trim() !== '' ? n : null;
  }
  return null;
}

/** Datum YYYY-MM-DD, které opravdu existuje; jinak prázdné. */
function isoDate(v: unknown): string {
  const s = str(v, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return '';
  const d = new Date(`${s}T12:00:00Z`);
  return Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== s ? '' : s;
}

function digits(v: unknown, max: number): string {
  return str(v).replace(/\D/g, '').slice(0, max);
}

const round2 = (n: number) => Math.round(n * 100) / 100;

/** Odpověď AI na údaje faktury; chybějící nebo nesmyslné hodnoty jsou prázdné. */
export function parseExtractedInvoice(raw: unknown): ExtractedInvoice {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const sup = (r.supplier && typeof r.supplier === 'object' ? r.supplier : {}) as Record<string, unknown>;
  const cus = (r.customer && typeof r.customer === 'object' ? r.customer : {}) as Record<string, unknown>;
  const docType = str(r.document_type) as InvoiceDocumentType;
  const payMethod = str(r.payment_method) as InvoicePaymentMethod;
  const currency = str(r.currency, 3).toUpperCase();

  const items: ExtractedItem[] = (Array.isArray(r.items) ? r.items : []).slice(0, 500).flatMap((it) => {
    const o = (it && typeof it === 'object' ? it : {}) as Record<string, unknown>;
    const description = str(o.description, 500);
    const quantity = num(o.quantity) ?? 1;
    const unitPrice = num(o.unit_price_without_vat);
    const total = num(o.total_without_vat);
    if (!description && unitPrice === null && total === null) return [];
    const vat = num(o.vat_rate);
    const price = unitPrice ?? (total !== null && quantity ? total / quantity : 0);
    return [{
      description,
      code: str(o.code, 60),
      quantity,
      unit: str(o.unit, 10) || 'ks',
      unitPrice: round2(price),
      vatRate: vat !== null && vat >= 0 && vat <= 30 ? vat : 21,
      total: round2(total ?? quantity * price),
    }];
  });

  return {
    documentType: DOC_TYPES.includes(docType) ? docType : 'invoice',
    supplier: {
      name: str(sup.name, 200),
      ico: digits(sup.ico, 8),
      dic: str(sup.dic, 14).replace(/\s/g, '').toUpperCase(),
      address: str(sup.address, 300),
    },
    customer: { name: str(cus.name, 200), ico: digits(cus.ico, 8) },
    invoiceNumber: str(r.invoice_number, 40),
    variableSymbol: cleanSymbol(str(r.variable_symbol)),
    constantSymbol: cleanSymbol(str(r.constant_symbol)),
    specificSymbol: cleanSymbol(str(r.specific_symbol)),
    issueDate: isoDate(r.issue_date),
    taxableDate: isoDate(r.taxable_date),
    dueDate: isoDate(r.due_date),
    currency: /^[A-Z]{3}$/.test(currency) ? currency : 'CZK',
    paymentMethod: PAY_METHODS.includes(payMethod) ? payMethod : 'bank_transfer',
    bankAccount: str(r.bank_account, 30).replace(/\s/g, ''),
    iban: normalizeIban(str(r.iban, 40)),
    swift: str(r.swift, 11).replace(/\s/g, '').toUpperCase(),
    totalWithoutVat: num(r.total_without_vat),
    vatAmount: num(r.vat_amount),
    totalAmount: num(r.total_amount),
    advanceDeducted: num(r.advance_deducted),
    amountToPay: num(r.amount_to_pay),
    items,
    missingPages: (Array.isArray(r.missing_pages) ? r.missing_pages : [])
      .map(Number).filter((n) => Number.isInteger(n) && n > 0).slice(0, 50),
    note: str(r.note, 1500),
  };
}

const fmtMoney = (n: number, currency: string) =>
  `${n.toLocaleString('cs-CZ', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ${currency === 'CZK' ? 'Kč' : currency}`;

/**
 * Kontroly vytěžených údajů: na co se má uživatel podívat, než fakturu uloží.
 * `ourIco` je IČO vlastní firmy (odběratel by měl sedět).
 */
export function checkExtractedInvoice(inv: ExtractedInvoice, ourIco: string): ExtractionCheck[] {
  const checks: ExtractionCheck[] = [];
  const warn = (text: string) => checks.push({ level: 'warning', text });
  const info = (text: string) => checks.push({ level: 'info', text });

  if (inv.documentType === 'proforma') warn('Doklad je proforma faktura, ne daňový doklad.');
  if (inv.documentType === 'advance_invoice') info('Doklad je zálohová faktura.');
  if (inv.documentType === 'credit_note') info('Doklad je dobropis (opravný daňový doklad).');
  if (inv.documentType === 'receipt') info('Doklad je účtenka.');
  if (inv.documentType === 'other') warn('Doklad nevypadá jako faktura. Zkontrolujte, co jste nahráli.');

  const our = (ourIco || '').replace(/\D/g, '');
  if (our && inv.customer.ico && inv.customer.ico !== our) {
    warn(`Odběratel na faktuře má IČO ${inv.customer.ico}, vaše firma ${our}. Faktura možná není na vás.`);
  }
  if (our && inv.supplier.ico === our) {
    warn('IČO dodavatele je IČO vaší firmy. Nejde o vydanou fakturu?');
  }

  if (inv.missingPages.length > 0) {
    const pages = inv.missingPages.join(', ');
    warn(`Položky ze ${inv.missingPages.length === 1 ? 'strany' : 'stran'} ${pages} se nepodařilo přečíst. Doplňte je ručně nebo zkuste vytěžení znovu.`);
  }
  if (!inv.invoiceNumber) warn('Chybí číslo faktury.');
  if (!inv.dueDate) warn('Chybí datum splatnosti.');
  if (inv.issueDate && inv.dueDate && inv.dueDate < inv.issueDate) warn('Splatnost je dřív než datum vystavení.');

  const payable = inv.paymentMethod === 'bank_transfer' && inv.documentType !== 'credit_note';
  if (payable) {
    if (!inv.bankAccount && !inv.iban) {
      warn('Na faktuře se nenašel účet dodavatele, QR platba ani příkaz nepůjdou vytvořit.');
    } else {
      const acc = resolvePayeeAccount(inv.bankAccount, inv.iban);
      if (acc.problem) warn(acc.problem);
    }
    if (!inv.variableSymbol) info('Faktura nemá variabilní symbol; v platbě bude jen zpráva s číslem faktury.');
  }
  if (inv.paymentMethod === 'already_paid') info('Faktura je podle dokladu už uhrazená.');
  if (inv.paymentMethod === 'cash' || inv.paymentMethod === 'card') info('Faktura se podle dokladu platí hotově nebo kartou.');

  const cur = inv.currency;
  const tol = 1.01;
  if (inv.totalWithoutVat !== null && inv.vatAmount !== null && inv.totalAmount !== null) {
    const diff = Math.abs(inv.totalWithoutVat + inv.vatAmount - inv.totalAmount);
    if (diff > tol) {
      warn(`Základ ${fmtMoney(inv.totalWithoutVat, cur)} + DPH ${fmtMoney(inv.vatAmount, cur)} nedává celkovou částku ${fmtMoney(inv.totalAmount, cur)}.`);
    }
  }
  if (inv.items.length > 0 && inv.totalWithoutVat !== null) {
    const sum = inv.items.reduce((s, it) => s + it.total, 0);
    if (Math.abs(sum - inv.totalWithoutVat) > Math.max(tol, inv.items.length * 0.01)) {
      warn(`Součet položek ${fmtMoney(sum, cur)} nesedí se základem ${fmtMoney(inv.totalWithoutVat, cur)}. Některá položka možná chybí nebo je přečtená špatně.`);
    }
  }
  const badLines = inv.items.filter((it) => Math.abs(it.quantity * it.unitPrice - it.total) > Math.max(0.05, Math.abs(it.total) * 0.005));
  if (badLines.length > 0) {
    info(`U ${badLines.length === 1 ? 'jedné položky' : `${badLines.length} položek`} nesedí množství × cena na řádek (může jít o slevu nebo zaokrouhlení).`);
  }
  if (inv.amountToPay !== null && inv.totalAmount !== null && inv.advanceDeducted === null
    && Math.abs(inv.amountToPay - inv.totalAmount) > tol) {
    info(`K úhradě ${fmtMoney(inv.amountToPay, cur)} je jiná částka než celkem ${fmtMoney(inv.totalAmount, cur)}.`);
  }
  if (inv.totalAmount === null && inv.amountToPay === null) warn('Nepodařilo se přečíst celkovou částku.');
  if (inv.note) info(`Poznámka AI: ${inv.note}`);
  return checks;
}

/** Částka, která se má zaplatit: k úhradě, jinak celkem. */
export function payableAmount(inv: ExtractedInvoice): number {
  return inv.amountToPay ?? inv.totalAmount ?? 0;
}

/** Účet je použitelný (pro uložení k dodavateli). */
export function hasValidAccount(bankAccount: string, iban: string): boolean {
  const cz = parseCzAccount(bankAccount);
  if (cz) return isValidCzAccount(cz);
  return iban ? isValidIban(iban) : false;
}

// ---------------------------------------------------------------------------
// Volání AI
// ---------------------------------------------------------------------------

export class InvoiceExtractError extends Error {}

function readAsBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const url = String(reader.result || '');
      resolve(url.slice(url.indexOf(',') + 1));
    };
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });
}

/** Fotka zmenšená na rozumnou velikost a převedená na JPEG. */
async function shrinkPhoto(file: File): Promise<{ data: string; mediaType: string }> {
  const bitmap = await createImageBitmap(file);
  const scale = Math.min(1, PHOTO_MAX_SIDE / Math.max(bitmap.width, bitmap.height));
  if (scale === 1 && file.size < 4 * 1024 * 1024 && (file.type === 'image/jpeg' || file.type === 'image/png')) {
    bitmap.close();
    return { data: await readAsBase64(file), mediaType: file.type };
  }
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(bitmap.width * scale);
  canvas.height = Math.round(bitmap.height * scale);
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new InvoiceExtractError('Fotku se nepodařilo zpracovat.');
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();
  const blob = await new Promise<Blob | null>((res) => canvas.toBlob(res, 'image/jpeg', 0.88));
  if (!blob) throw new InvoiceExtractError('Fotku se nepodařilo zpracovat.');
  return { data: await readAsBase64(blob), mediaType: 'image/jpeg' };
}

export function isInvoiceFile(file: File): boolean {
  return file.type === 'application/pdf' || /^image\/(jpeg|png|webp)$/.test(file.type)
    || /\.(pdf|jpe?g|png|webp)$/i.test(file.name);
}

export interface ExtractionResult {
  invoice: ExtractedInvoice;
  costUsd: number;
}

/** Průběh čtení dlouhé faktury pro uživatele. */
export type ExtractProgress = (text: string) => void;

interface AiReply { result: unknown; costUsd: number }

async function callInvoiceAi(body: Record<string, unknown>): Promise<AiReply> {
  const { data: { session } } = await supabase.auth.getSession();
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 150_000);
  try {
    const res = await fetch(`${import.meta.env.VITE_SUPABASE_URL}/functions/v1/ai-assistant`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${session?.access_token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'read_invoice', ...body }),
      signal: controller.signal,
    });
    const json = await res.json().catch(() => null) as { ok?: boolean; error?: string; result?: unknown; cost_usd?: number } | null;
    if (!res.ok || !json?.ok) {
      const message = json?.error ?? '';
      if (res.status === 404 || /Neznámá akce/.test(message)) {
        throw new InvoiceExtractError('Vytěžení faktur ještě není na serveru zapnuté. Je potřeba nasadit novou verzi funkce ai-assistant.');
      }
      if (/ANTHROPIC_API_KEY/.test(message)) {
        throw new InvoiceExtractError('AI není nastavená: ve funkci ai-assistant chybí klíč ANTHROPIC_API_KEY.');
      }
      if (/Chybí soubor faktury|Neznámý|part/.test(message) && body.part === 'items') {
        throw new InvoiceExtractError('Čtení dlouhých faktur po stranách není na serveru zapnuté. Je potřeba nasadit novou verzi funkce ai-assistant.');
      }
      throw new InvoiceExtractError(message ? `Fakturu se nepodařilo vytěžit: ${message}` : 'Fakturu se nepodařilo vytěžit. Zkuste to znovu.');
    }
    return { result: json.result, costUsd: typeof json.cost_usd === 'number' ? json.cost_usd : 0 };
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') {
      throw new InvoiceExtractError('AI neodpověděla včas. Zkuste to znovu.');
    }
    if (err instanceof InvoiceExtractError) throw err;
    throw new InvoiceExtractError('Spojení s AI se nepodařilo. Zkontrolujte připojení a zkuste to znovu.');
  } finally {
    clearTimeout(timeout);
  }
}

/** Nejvýš tolik dotazů na AI najednou. */
const PARALLEL_CALLS = 6;
/** Nejvíc stran, které se čtou po jedné. */
const MAX_PAGES = 30;
/** Text strany kratší než tohle je sken nebo prázdná strana: posílá se obrázek. */
const MIN_PAGE_TEXT = 60;
/** Delší strana obrázku strany pro AI. */
const PAGE_IMAGE_SIDE = 1800;

async function runLimited<T>(tasks: (() => Promise<T>)[], limit: number): Promise<T[]> {
  const results: T[] = new Array(tasks.length);
  let next = 0;
  const worker = async () => {
    while (next < tasks.length) {
      const i = next++;
      results[i] = await tasks[i]();
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, tasks.length) }, worker));
  return results;
}

async function canvasToJpegBase64(canvas: HTMLCanvasElement): Promise<string> {
  const blob = await new Promise<Blob | null>((res) => canvas.toBlob(res, 'image/jpeg', 0.85));
  if (!blob) throw new InvoiceExtractError('Stranu faktury se nepodařilo převést na obrázek.');
  return readAsBase64(blob);
}

/**
 * Pošle soubor AI a vrátí vytěžené údaje. Chyby jsou česky pro uživatele.
 *
 * Fotka a jednostránkové PDF se čtou jedním dotazem. Delší PDF po částech:
 * hlavička a součty z celého dokumentu, položky každé strany zvlášť (z textu
 * strany, u skenu z jejího obrázku), souběžně. Jeden dotaz by se u faktury se
 * stovkou položek nestihl.
 */
export async function extractInvoice(file: File, onProgress?: ExtractProgress): Promise<ExtractionResult> {
  if (!isInvoiceFile(file)) throw new InvoiceExtractError('Vytěžit jde PDF nebo fotka (JPG, PNG).');
  if (file.size > INVOICE_MAX_BYTES) throw new InvoiceExtractError('Soubor je větší než 10 MB. Zmenšete ho nebo nahrajte jen fakturu.');
  const isPdf = file.type === 'application/pdf' || /\.pdf$/i.test(file.name);

  if (!isPdf) {
    onProgress?.('AI čte fakturu, obvykle to trvá 10 až 40 sekund…');
    const photo = await shrinkPhoto(file);
    const reply = await callInvoiceAi({ part: 'all', file_base64: photo.data, media_type: photo.mediaType, file_name: file.name });
    return { invoice: parseExtractedInvoice(reply.result), costUsd: reply.costUsd };
  }

  const data = await readAsBase64(file);
  const { openPdf } = await import('../floorImport');
  let pdf: Awaited<ReturnType<typeof openPdf>> | null = null;
  try {
    try {
      pdf = await openPdf(file);
    } catch (err) {
      throw new InvoiceExtractError(err instanceof Error ? err.message : 'PDF se nepodařilo otevřít.');
    }
    const pageCount = pdf.pageCount;
    if (pageCount <= 1) {
      onProgress?.('AI čte fakturu, obvykle to trvá 10 až 40 sekund…');
      const reply = await callInvoiceAi({ part: 'all', file_base64: data, media_type: 'application/pdf', file_name: file.name });
      return { invoice: parseExtractedInvoice(reply.result), costUsd: reply.costUsd };
    }
    if (pageCount > MAX_PAGES) {
      throw new InvoiceExtractError(`Faktura má ${pageCount} stran, vytěžit jde nejvýš ${MAX_PAGES}.`);
    }

    // Text stran předem: rozhoduje, jestli se strana pošle jako text, nebo obrázek.
    const texts: string[] = [];
    for (let p = 1; p <= pageCount; p++) texts.push(await pdf.pageText(p));

    let finished = 0;
    const total = pageCount + 1;
    const tick = () => onProgress?.(`AI čte fakturu po stranách: hotovo ${finished} z ${total} částí…`);
    tick();

    const doc = pdf;
    const withRetry = async (body: () => Promise<Record<string, unknown>>): Promise<AiReply | null> => {
      for (let attempt = 0; attempt < 2; attempt++) {
        try {
          return await callInvoiceAi(await body());
        } catch (err) {
          if (attempt === 1 || (err instanceof InvoiceExtractError && /nasadit|ANTHROPIC/.test(err.message))) throw err;
        }
      }
      return null;
    };

    const tasks: (() => Promise<AiReply | null>)[] = [
      async () => {
        const r = await withRetry(async () => ({ part: 'header', file_base64: data, media_type: 'application/pdf', file_name: file.name }));
        finished++; tick();
        return r;
      },
      ...texts.map((text, i) => async () => {
        const page = i + 1;
        let r: AiReply | null = null;
        try {
          r = await withRetry(async () => {
            if (text.replace(/\s/g, '').length >= MIN_PAGE_TEXT) {
              return { part: 'items', page, pages: pageCount, page_text: text.slice(0, 40_000), file_name: file.name };
            }
            const canvas = await doc.renderPage(page, PAGE_IMAGE_SIDE);
            const image = await canvasToJpegBase64(canvas);
            canvas.width = 0; canvas.height = 0;
            return { part: 'items', page, pages: pageCount, file_base64: image, media_type: 'image/jpeg', file_name: file.name };
          });
        } catch (err) {
          if (err instanceof InvoiceExtractError && /nasadit|ANTHROPIC/.test(err.message)) throw err;
          r = null;
        }
        finished++; tick();
        return r;
      }),
    ];
    const replies = await runLimited(tasks, PARALLEL_CALLS);
    const header = replies[0];
    if (!header) throw new InvoiceExtractError('Hlavičku faktury se nepodařilo přečíst. Zkuste to znovu.');

    const headerRaw = (header.result && typeof header.result === 'object' ? header.result : {}) as Record<string, unknown>;
    const items: unknown[] = [];
    const notes: string[] = [];
    if (typeof headerRaw.note === 'string' && headerRaw.note.trim()) notes.push(headerRaw.note.trim());
    const missing: number[] = [];
    replies.slice(1).forEach((r, i) => {
      if (!r) { missing.push(i + 1); return; }
      const raw = (r.result && typeof r.result === 'object' ? r.result : {}) as Record<string, unknown>;
      if (Array.isArray(raw.items)) items.push(...raw.items);
      if (typeof raw.note === 'string' && raw.note.trim()) notes.push(`Strana ${i + 1}: ${raw.note.trim()}`);
    });
    const costUsd = replies.reduce((sum, r) => sum + (r?.costUsd ?? 0), 0);
    return {
      invoice: parseExtractedInvoice({ ...headerRaw, items, missing_pages: missing, note: notes.join(' ') }),
      costUsd,
    };
  } finally {
    await pdf?.destroy();
  }
}
