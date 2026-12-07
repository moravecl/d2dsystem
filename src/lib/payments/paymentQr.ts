/**
 * QR Platba (formát SPAYD 1.0 podle standardu České bankovní asociace).
 *
 * Řetězec „SPD*1.0*ACC:…*AM:…“ zakóduje banka do QR kódu; mobilní
 * bankovnictví z něj vyplní příkaz k úhradě.
 */

export interface QrPaymentInput {
  /** IBAN příjemce (u českého účtu dopočtený z předčíslí-číslo/kód). */
  iban: string;
  swift?: string;
  amount: number;
  currency?: string;
  variableSymbol?: string;
  constantSymbol?: string;
  specificSymbol?: string;
  /** Zpráva pro příjemce, nejvýš 60 znaků. */
  message?: string;
  /** Jméno příjemce, nejvýš 35 znaků. */
  recipientName?: string;
  /** Splatnost YYYY-MM-DD. */
  dueDate?: string;
}

/**
 * Text pro QR platbu: bez diakritiky (starší bankovní aplikace ji neumí),
 * hvězdička je oddělovač polí, proto se kóduje jako %2A.
 */
function spaydText(value: string, max: number): string {
  const plain = value
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, max);
  return plain.replace(/\*/g, '%2A');
}

/** Symbol: jen číslice, nejvýš 10 znaků, úvodní nuly pryč; jinak prázdný. */
export function cleanSymbol(value: string | null | undefined): string {
  const digits = (value || '').replace(/\s/g, '');
  if (!/^\d{1,10}$/.test(digits)) return '';
  return digits.replace(/^0+(?=\d)/, '');
}

export function buildSpayd(input: QrPaymentInput): string {
  const iban = (input.iban || '').replace(/\s/g, '').toUpperCase();
  if (!iban || !(input.amount > 0)) return '';
  const swift = (input.swift || '').replace(/\s/g, '').toUpperCase();
  const parts = [
    'SPD*1.0',
    `ACC:${iban}${swift && /^[A-Z0-9]{8}([A-Z0-9]{3})?$/.test(swift) ? `+${swift}` : ''}`,
    `AM:${input.amount.toFixed(2)}`,
    `CC:${(input.currency || 'CZK').toUpperCase()}`,
  ];
  if (input.dueDate && /^\d{4}-\d{2}-\d{2}$/.test(input.dueDate)) {
    parts.push(`DT:${input.dueDate.replace(/-/g, '')}`);
  }
  const recipient = input.recipientName ? spaydText(input.recipientName, 35) : '';
  if (recipient) parts.push(`RN:${recipient}`);
  const message = input.message ? spaydText(input.message, 60) : '';
  if (message) parts.push(`MSG:${message}`);
  const vs = cleanSymbol(input.variableSymbol);
  if (vs) parts.push(`X-VS:${vs}`);
  const ss = cleanSymbol(input.specificSymbol);
  if (ss) parts.push(`X-SS:${ss}`);
  const ks = cleanSymbol(input.constantSymbol);
  if (ks) parts.push(`X-KS:${ks}`);
  return parts.join('*');
}

/** Zpráva pro příjemce: číslo faktury, podle kterého si dodavatel platbu dohledá. */
export function paymentMessage(invoiceNumber: string): string {
  const number = (invoiceNumber || '').trim();
  return number ? `Faktura ${number}` : 'Uhrada faktury';
}
