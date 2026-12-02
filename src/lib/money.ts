/**
 * Jednotný zápis částky v korunách.
 *
 * `toLocaleString('cs-CZ')` bez nastavení vypisuje až tři desetinná místa
 * (cena 1 234,567 Kč v Katalogu). Tady platí: celé koruny bez desetin,
 * částka s haléři vždy na dvě místa.
 */
export function formatMoney(value: number | string | null | undefined): string {
  const n = Number(value);
  if (!Number.isFinite(n)) return '0';
  const rounded = Math.round(n * 100) / 100;
  const hasCents = Math.abs(rounded % 1) > 0.000001;
  // Záporná nula se nevypisuje jako „-0".
  const safe = Object.is(rounded, -0) ? 0 : rounded;
  return safe.toLocaleString('cs-CZ', {
    minimumFractionDigits: hasCents ? 2 : 0,
    maximumFractionDigits: hasCents ? 2 : 0,
  });
}

/** Částka i s měnou: „1 234 Kč", „1 234,50 Kč". */
export function formatKc(value: number | string | null | undefined): string {
  return `${formatMoney(value)} Kč`;
}

/** Částka zaokrouhlená na celé koruny (přehledy, součty). Nikdy nevrátí „-0". */
export function formatKcRounded(value: number | string | null | undefined): string {
  const n = Number(value);
  const rounded = Number.isFinite(n) ? Math.round(n) : 0;
  const safe = Object.is(rounded, -0) ? 0 : rounded;
  return `${safe.toLocaleString('cs-CZ', { maximumFractionDigits: 0 })} Kč`;
}

/**
 * Skloňování podle počtu: plural(1, 'kamera', 'kamery', 'kamer') → „1 kamera",
 * 2–4 → „kamery", jinak „kamer".
 */
export function plural(count: number, one: string, few: string, many: string): string {
  const n = Math.abs(count);
  const word = n === 1 ? one : n >= 2 && n <= 4 ? few : many;
  return `${count} ${word}`;
}
