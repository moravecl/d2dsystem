/**
 * Hromadný příkaz k úhradě (tuzemské platby v CZK) pro import do
 * internetového bankovnictví.
 *
 * ABO (KPC): berou ho Fio, KB, ČSOB i Česká spořitelna. Banky se liší
 * v kódu banky v hlavičce účetního souboru, v čísle klienta a v zápisu zprávy
 * pro příjemce; variantu určuje banka účtu, ze kterého se platí.
 *   Fio  https://www.fio.cz/docs/cz/struktura-abo.pdf
 *   KB   https://mojebanka.kb.cz/file/cs/format_km.pdf
 *   ČSOB https://www.csob.cz/portal/documents/10710/1927786/ceb-tuzemske-platby-format-abo-cz.pdf
 *   ČS   https://www.csas.cz/banka/content/inet/internet/cs/ABO_format.pdf
 *
 * XML pain.001.001.03 (český standard ČBA „CZD“): pro tuzemské platby jen
 * KB a ČSOB (Fio jen EUR, ČS jen SEPA).
 *
 * Soubor ABO je čisté ASCII (bez diakritiky), takže je zároveň platný
 * windows-1250, který banky čekají. Řádky končí CRLF.
 */
import type { CzAccount } from './czAccount';

export type BatchFormat = 'abo' | 'pain001';

export const BATCH_FORMATS: { id: BatchFormat; label: string; hint: string; domesticOnly: boolean }[] = [
  {
    id: 'abo',
    label: 'ABO / KPC (Fio, KB, ČSOB, Česká spořitelna)',
    hint: 'Soubor .kpc. Variantu pro banku určí účet, ze kterého platíte.',
    domesticOnly: true,
  },
  {
    id: 'pain001',
    label: 'XML pain.001 (KB, ČSOB)',
    hint: 'Soubor .xml podle standardu ČBA. Fio a Česká spořitelna ho pro platby v korunách neberou.',
    domesticOnly: true,
  },
];

export interface BatchDebtor {
  /** Název plátce (firma), do hlavičky souboru. */
  name: string;
  iban: string;
  cz: CzAccount | null;
  currency: string;
}

export interface BatchPayment {
  id: string;
  amount: number;
  currency: string;
  payeeName: string;
  payeeIban: string;
  payeeCz: CzAccount | null;
  payeeBic: string;
  variableSymbol: string;
  constantSymbol: string;
  specificSymbol: string;
  message: string;
  /** Požadované datum splatnosti příkazu YYYY-MM-DD. */
  executionDate: string;
}

export interface BatchFile {
  content: string;
  fileName: string;
  mime: string;
}

export class PaymentBatchError extends Error {}

// ---------------------------------------------------------------------------
// Pracovní dny (KB odmítne splatnost o víkendu a ve svátek)
// ---------------------------------------------------------------------------

function easterSunday(year: number): Date {
  // Anonymní gregoriánský algoritmus (Meeus/Jones/Butcher).
  const a = year % 19;
  const b = Math.floor(year / 100);
  const c = year % 100;
  const d = Math.floor(b / 4);
  const e = b % 4;
  const f = Math.floor((b + 8) / 25);
  const g = Math.floor((b - f + 1) / 3);
  const h = (19 * a + b - d - g + 15) % 30;
  const i = Math.floor(c / 4);
  const k = c % 4;
  const l = (32 + 2 * e + 2 * i - h - k) % 7;
  const m = Math.floor((a + 11 * h + 22 * l) / 451);
  const month = Math.floor((h + l - 7 * m + 114) / 31);
  const day = ((h + l - 7 * m + 114) % 31) + 1;
  return new Date(Date.UTC(year, month - 1, day));
}

const FIXED_HOLIDAYS = ['01-01', '05-01', '05-08', '07-05', '07-06', '09-28', '10-28', '11-17', '12-24', '12-25', '12-26'];

/** Český státní svátek nebo den pracovního klidu (YYYY-MM-DD). */
export function isCzechHoliday(iso: string): boolean {
  if (FIXED_HOLIDAYS.includes(iso.slice(5))) return true;
  const year = Number(iso.slice(0, 4));
  const easter = easterSunday(year).getTime();
  const day = Date.parse(`${iso}T00:00:00Z`);
  const DAY = 86_400_000;
  return day === easter - 2 * DAY || day === easter + DAY; // Velký pátek, Velikonoční pondělí
}

/** Nejbližší pracovní den v daný den nebo po něm. */
export function nextBusinessDay(iso: string): string {
  const d = new Date(`${iso}T00:00:00Z`);
  for (let i = 0; i < 14; i++) {
    const s = d.toISOString().slice(0, 10);
    const wd = d.getUTCDay();
    if (wd !== 0 && wd !== 6 && !isCzechHoliday(s)) return s;
    d.setUTCDate(d.getUTCDate() + 1);
  }
  return iso;
}

// ---------------------------------------------------------------------------
// Pomocné
// ---------------------------------------------------------------------------

/** Text bez diakritiky, jen tisknutelné ASCII. */
export function asciiText(text: string): string {
  return (text || '')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^\x20-\x7E]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

const toHalere = (amount: number) => Math.round(amount * 100);

function ddmmyy(iso: string): string {
  return `${iso.slice(8, 10)}${iso.slice(5, 7)}${iso.slice(2, 4)}`;
}

function localIso(d: Date): string {
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

function aboAccount(acc: CzAccount): string {
  return acc.prefix ? `${acc.prefix}-${acc.number}` : acc.number;
}

function digitsOr(value: string, fallback: string, max = 10): string {
  const d = (value || '').replace(/\D/g, '').slice(0, max);
  return d || fallback;
}

function validate(debtor: BatchDebtor, payments: BatchPayment[]) {
  if (!debtor.cz) throw new PaymentBatchError('Účet plátce musí být český účet (předčíslí-číslo/kód banky).');
  if (payments.length === 0) throw new PaymentBatchError('V příkazu není žádná platba.');
  for (const p of payments) {
    if (!p.payeeCz) throw new PaymentBatchError(`Platba ${p.payeeName}: účet příjemce není český.`);
    if ((p.currency || 'CZK') !== 'CZK') throw new PaymentBatchError(`Platba ${p.payeeName}: hromadný příkaz umí jen platby v korunách.`);
    if (!(toHalere(p.amount) > 0)) throw new PaymentBatchError(`Platba ${p.payeeName}: částka musí být kladná.`);
  }
}

/** Platby seskupené podle data splatnosti (posunutého na pracovní den). */
function groupByDate(payments: BatchPayment[], today: string): [string, BatchPayment[]][] {
  const groups = new Map<string, BatchPayment[]>();
  for (const p of payments) {
    const date = nextBusinessDay(p.executionDate > today ? p.executionDate : today);
    const list = groups.get(date) ?? [];
    list.push(p);
    groups.set(date, list);
  }
  return [...groups.entries()].sort(([a], [b]) => a.localeCompare(b));
}

// ---------------------------------------------------------------------------
// ABO
// ---------------------------------------------------------------------------

type AboBank = 'fio' | 'kb' | 'csob' | 'cs' | 'other';

export function aboBankOf(bankCode: string): AboBank {
  switch (bankCode) {
    case '2010': return 'fio';
    case '0100': return 'kb';
    case '0300': return 'csob';
    case '0800': return 'cs';
    default: return 'other';
  }
}

/** Zpráva pro příjemce v zápisu, který banka plátce čte. Nejvýš 35 znaků. */
function aboMessage(bank: AboBank, message: string): string {
  if (bank === 'cs') {
    // ČS: bez předpony AV:, dvojtečku a většinu interpunkce banka nebere.
    const text = asciiText(message).replace(/[^A-Za-z0-9 .,/-]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 35);
    return text;
  }
  const text = asciiText(message).replace(/\|/g, '/').slice(0, 35).trim();
  return text ? `AV:${text}` : '';
}

export function buildAbo(debtor: BatchDebtor, payments: BatchPayment[], now: Date): BatchFile {
  validate(debtor, payments);
  const acc = debtor.cz!;
  const bank = aboBankOf(acc.bankCode);
  const today = localIso(now);
  // Číslo souboru: KB odmítne stejné číslo dvakrát za den, proto podle času.
  const fileNo = String(((now.getHours() * 60 + now.getMinutes()) % 999) + 1).padStart(3, '0');
  const name = asciiText(debtor.name).toUpperCase().slice(0, 20).padEnd(20, ' ');
  const clientNo = bank === 'cs' ? acc.number.padStart(10, '0') : '0000000000';

  const lines: string[] = [];
  lines.push(`UHL1${ddmmyy(today)}${name}${clientNo}001999`);
  lines.push(`1 1501 ${fileNo}000 ${acc.bankCode}`);
  for (const [date, group] of groupByDate(payments, today)) {
    const sum = group.reduce((s, p) => s + toHalere(p.amount), 0);
    lines.push(`2 ${aboAccount(acc)} ${sum} ${ddmmyy(date)}`);
    for (const p of group) {
      const cz = p.payeeCz!;
      const ks = digitsOr(p.constantSymbol, '0', 4).padStart(4, '0');
      const parts = [
        aboAccount(cz),
        String(toHalere(p.amount)),
        digitsOr(p.variableSymbol, '0'),
        `${cz.bankCode}${ks}`,
        digitsOr(p.specificSymbol, '0'),
      ];
      const msg = aboMessage(bank, p.message);
      if (msg) parts.push(msg);
      lines.push(parts.join(' '));
    }
    lines.push('3 +');
  }
  lines.push('5 +');
  return {
    content: `${lines.join('\r\n')}\r\n`,
    fileName: `prikaz_${today.replace(/-/g, '')}_${fileNo}.kpc`,
    mime: 'application/octet-stream',
  };
}

// ---------------------------------------------------------------------------
// XML pain.001.001.03 (ČBA, tuzemské platby)
// ---------------------------------------------------------------------------

function xmlText(text: string, max: number): string {
  return asciiText(text).slice(0, max)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&apos;');
}

function domesticId(acc: CzAccount): string {
  return acc.prefix ? `${acc.prefix.padStart(6, '0')}${acc.number.padStart(10, '0')}` : acc.number;
}

const amountText = (halere: number) => (halere / 100).toFixed(2);

export function buildPain001(debtor: BatchDebtor, payments: BatchPayment[], now: Date): BatchFile {
  validate(debtor, payments);
  const acc = debtor.cz!;
  const today = localIso(now);
  const stamp = `${today.replace(/-/g, '')}${String(now.getHours()).padStart(2, '0')}${String(now.getMinutes()).padStart(2, '0')}${String(now.getSeconds()).padStart(2, '0')}`;
  const msgId = `D2D-${stamp}`;
  const name = xmlText(debtor.name, 70) || 'NOTPROVIDED';
  const total = payments.reduce((s, p) => s + toHalere(p.amount), 0);
  const groups = groupByDate(payments, today);
  const creDtTm = `${today}T${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}:${String(now.getSeconds()).padStart(2, '0')}`;

  const out: string[] = [];
  out.push('<?xml version="1.0" encoding="UTF-8"?>');
  out.push('<Document xmlns="urn:iso:std:iso:20022:tech:xsd:pain.001.001.03"><CstmrCdtTrfInitn>');
  out.push(`<GrpHdr><MsgId>${msgId}</MsgId><CreDtTm>${creDtTm}</CreDtTm><NbOfTxs>${payments.length}</NbOfTxs><CtrlSum>${amountText(total)}</CtrlSum><InitgPty><Nm>${name}</Nm></InitgPty></GrpHdr>`);
  groups.forEach(([date, group], gi) => {
    const sum = group.reduce((s, p) => s + toHalere(p.amount), 0);
    out.push(`<PmtInf><PmtInfId>${msgId}-${gi + 1}</PmtInfId><PmtMtd>TRF</PmtMtd><NbOfTxs>${group.length}</NbOfTxs><CtrlSum>${amountText(sum)}</CtrlSum>`);
    out.push(`<PmtTpInf><InstrPrty>NORM</InstrPrty></PmtTpInf><ReqdExctnDt>${date}</ReqdExctnDt>`);
    out.push(`<Dbtr><Nm>${name}</Nm></Dbtr><DbtrAcct><Id><Othr><Id>${domesticId(acc)}</Id></Othr></Id></DbtrAcct>`);
    out.push(`<DbtrAgt><FinInstnId><Othr><Id>${acc.bankCode}</Id></Othr></FinInstnId></DbtrAgt>`);
    for (const p of group) {
      const cz = p.payeeCz!;
      const vs = digitsOr(p.variableSymbol, '');
      const ks = digitsOr(p.constantSymbol, '', 4);
      const ss = digitsOr(p.specificSymbol, '');
      const refs = [vs && `VS:${vs}`, ks && `KS:${ks.padStart(4, '0')}`, ss && `SS:${ss}`].filter(Boolean) as string[];
      const message = xmlText(p.message, 140);
      out.push(`<CdtTrfTxInf><PmtId><EndToEndId>${vs || 'NOTPROVIDED'}</EndToEndId></PmtId><Amt><InstdAmt Ccy="CZK">${amountText(toHalere(p.amount))}</InstdAmt></Amt>`);
      out.push(`<CdtrAgt><FinInstnId><Othr><Id>${cz.bankCode}</Id></Othr></FinInstnId></CdtrAgt><Cdtr><Nm>${xmlText(p.payeeName, 70) || 'NOTPROVIDED'}</Nm></Cdtr>`);
      out.push(`<CdtrAcct><Id><Othr><Id>${domesticId(cz)}</Id></Othr></Id></CdtrAcct>`);
      if (message || refs.length) {
        out.push(`<RmtInf>${message ? `<Ustrd>${message}</Ustrd>` : ''}${refs.map((r) => `<Strd><CdtrRefInf><Ref>${r}</Ref></CdtrRefInf></Strd>`).join('')}</RmtInf>`);
      }
      out.push('</CdtTrfTxInf>');
    }
    out.push('</PmtInf>');
  });
  out.push('</CstmrCdtTrfInitn></Document>');
  return {
    content: `${out.join('\n')}\n`,
    fileName: `prikaz_${today.replace(/-/g, '')}.xml`,
    mime: 'application/xml',
  };
}

export function buildPaymentBatch(format: BatchFormat, debtor: BatchDebtor, payments: BatchPayment[], now: Date): BatchFile {
  return format === 'pain001' ? buildPain001(debtor, payments, now) : buildAbo(debtor, payments, now);
}
