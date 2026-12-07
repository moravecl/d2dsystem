/**
 * Čísla bankovních účtů: český tvar (předčíslí-číslo/kód banky) a IBAN.
 *
 * Kontroly odpovídají vyhlášce ČNB č. 169/2011 Sb. (vážený součet modulo 11
 * pro předčíslí i číslo účtu) a normě ISO 13616 pro IBAN (modulo 97).
 */

export interface CzAccount {
  /** Předčíslí bez úvodních nul, prázdné když chybí. */
  prefix: string;
  /** Číslo účtu bez úvodních nul. */
  number: string;
  /** Čtyřmístný kód banky. */
  bankCode: string;
}

const PREFIX_WEIGHTS = [10, 5, 8, 4, 2, 1];
const NUMBER_WEIGHTS = [6, 3, 7, 9, 10, 5, 8, 4, 2, 1];

function mod11Ok(digits: string, weights: number[]): boolean {
  const padded = digits.padStart(weights.length, '0');
  let sum = 0;
  for (let i = 0; i < weights.length; i++) sum += Number(padded[i]) * weights[i];
  return sum % 11 === 0;
}

/** Rozloží český tvar účtu. Mezery se ignorují; vrací null, když tvar nesedí. */
export function parseCzAccount(text: string): CzAccount | null {
  const clean = (text || '').replace(/\s/g, '');
  const m = clean.match(/^(?:(\d{1,6})-)?(\d{2,10})\/(\d{4})$/);
  if (!m) return null;
  const prefix = (m[1] || '').replace(/^0+/, '');
  const number = m[2].replace(/^0+/, '');
  if (!number) return null;
  return { prefix, number, bankCode: m[3] };
}

/** Projde kontrolou modulo 11 (předčíslí i číslo). */
export function isValidCzAccount(acc: CzAccount): boolean {
  return mod11Ok(acc.prefix || '0', PREFIX_WEIGHTS)
    && mod11Ok(acc.number, NUMBER_WEIGHTS)
    && /^\d{4}$/.test(acc.bankCode);
}

export function formatCzAccount(acc: CzAccount): string {
  return `${acc.prefix ? `${acc.prefix}-` : ''}${acc.number}/${acc.bankCode}`;
}

/** Zbytek po dělení 97 pro dlouhé číslo zapsané jako text. */
function mod97(numeric: string): number {
  let rest = 0;
  for (const ch of numeric) rest = (rest * 10 + Number(ch)) % 97;
  return rest;
}

/** Písmena IBANu převede na čísla (A=10 … Z=35). */
function ibanNumeric(text: string): string {
  return text.split('').map((c) => (/[A-Z]/.test(c) ? String(c.charCodeAt(0) - 55) : c)).join('');
}

export function normalizeIban(text: string): string {
  return (text || '').replace(/\s/g, '').toUpperCase();
}

/** Platný IBAN: tvar, délka pro CZ/SK a kontrolní číslice. */
export function isValidIban(text: string): boolean {
  const iban = normalizeIban(text);
  if (!/^[A-Z]{2}\d{2}[A-Z0-9]{10,30}$/.test(iban)) return false;
  if ((iban.startsWith('CZ') || iban.startsWith('SK')) && iban.length !== 24) return false;
  return mod97(ibanNumeric(iban.slice(4) + iban.slice(0, 4))) === 1;
}

export function czAccountToIban(acc: CzAccount): string {
  const bban = acc.bankCode + acc.prefix.padStart(6, '0') + acc.number.padStart(10, '0');
  const check = 98 - mod97(ibanNumeric(`${bban}CZ00`));
  return `CZ${String(check).padStart(2, '0')}${bban}`;
}

/** Český IBAN zpět na předčíslí-číslo/kód; u cizího IBANu null. */
export function ibanToCzAccount(text: string): CzAccount | null {
  const iban = normalizeIban(text);
  if (!/^CZ\d{22}$/.test(iban)) return null;
  const bankCode = iban.slice(4, 8);
  const prefix = iban.slice(8, 14).replace(/^0+/, '');
  const number = iban.slice(14).replace(/^0+/, '');
  if (!number) return null;
  return { prefix, number, bankCode };
}

/** IBAN po čtveřicích, jak se tiskne na fakturách. */
export function formatIban(text: string): string {
  return normalizeIban(text).replace(/(.{4})/g, '$1 ').trim();
}

export interface PayeeAccount {
  /** IBAN příjemce (u českého účtu dopočtený). */
  iban: string;
  /** Český tvar, když jde o český účet. */
  cz: CzAccount | null;
  /** Proč účet nejde použít; prázdné, když je v pořádku. */
  problem: string;
}

/**
 * Účet příjemce z údajů faktury: přednost má český tvar, IBAN se použije,
 * když český chybí. Když jsou oba a nesouhlasí, vrátí problém.
 */
export function resolvePayeeAccount(bankAccount: string, iban: string): PayeeAccount {
  const accText = (bankAccount || '').trim();
  const ibanText = normalizeIban(iban);
  const cz = accText ? parseCzAccount(accText) : null;
  if (accText && !cz) {
    return { iban: '', cz: null, problem: `Číslo účtu „${accText}“ nemá tvar předčíslí-číslo/kód banky.` };
  }
  if (cz && !isValidCzAccount(cz)) {
    return { iban: '', cz, problem: `Číslo účtu ${formatCzAccount(cz)} neprošlo kontrolou (modulo 11).` };
  }
  if (ibanText && !isValidIban(ibanText)) {
    return { iban: '', cz, problem: `IBAN ${formatIban(ibanText)} má chybné kontrolní číslice.` };
  }
  if (cz) {
    const fromCz = czAccountToIban(cz);
    if (ibanText && ibanText !== fromCz) {
      return { iban: '', cz, problem: `Číslo účtu ${formatCzAccount(cz)} a IBAN ${formatIban(ibanText)} jsou různé účty.` };
    }
    return { iban: fromCz, cz, problem: '' };
  }
  if (ibanText) return { iban: ibanText, cz: ibanToCzAccount(ibanText), problem: '' };
  return { iban: '', cz: null, problem: 'Faktura nemá účet dodavatele.' };
}
