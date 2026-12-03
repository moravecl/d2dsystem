// Odkazy na telefon a e-mail. Na telefonu tak jde klientovi zavolat nebo
// napsat jedním klepnutím; na počítači se otevře výchozí aplikace.
//
// Pole v databázi jsou volný text ("600 111 222, po 16. hodině"), takže odkaz
// vznikne jen tehdy, když je z textu poznat právě jedno číslo nebo adresa.
// Jinak se hodnota vypíše jako obyčejný text.

/** Odkaz `tel:` nebo null, když text není jedno telefonní číslo. */
export function telHref(phone: string | null | undefined): string | null {
  const raw = (phone ?? '').trim();
  if (!raw) return null;
  // jen číslice, mezery a běžná interpunkce čísel; písmena znamenají poznámku
  if (!/^\+?[\d\s().\-/]+$/.test(raw)) return null;
  const digits = raw.replace(/\D/g, '');
  // 9 číslic je české číslo bez předvolby, 15 je nejdelší mezinárodní;
  // delší řetězec bývají dvě čísla za sebou
  if (digits.length < 9 || digits.length > 15) return null;
  if (raw.startsWith('+')) return `tel:+${digits}`;
  if (digits.startsWith('00')) return `tel:+${digits.slice(2)}`;
  return `tel:${digits}`;
}

/** Odkaz `mailto:` nebo null, když text není jedna e-mailová adresa. */
export function mailHref(email: string | null | undefined): string | null {
  const raw = (email ?? '').trim();
  if (!raw) return null;
  if (!/^[^\s@,;<>()]+@[^\s@,;<>()]+\.[^\s@,;<>()]{2,}$/.test(raw)) return null;
  return `mailto:${raw}`;
}
