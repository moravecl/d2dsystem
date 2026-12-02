/**
 * Porovnavani nazvu bez ohledu na diakritiku a velikost pismen.
 *
 * Nazvy polozek (napr. "Rámeček 2R - ...") se generuji v kodu a zaroven se podle
 * nich paruje nabidka, spotreba materialu a sklad. Starsi zaznamy v databazi maji
 * tytez nazvy bez diakritiky ("Ramecek 2R - ..."), proto se pri parovani
 * porovnava "slozeny" tvar, ne presny retezec.
 */
export function foldText(text: string): string {
  return text
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .trim();
}

export function sameName(a: string, b: string): boolean {
  return a === b || foldText(a) === foldText(b);
}
