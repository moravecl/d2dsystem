/**
 * Stav seznamu (hledání, filtry, řazení, strana) uložený v adrese stránky.
 *
 * Díky tomu filtr přežije odchod na detail a návrat tlačítkem Zpět, obnovení
 * stránky i poslání odkazu kolegovi. Výchozí hodnoty se do adresy nezapisují,
 * takže nefiltrovaný seznam má adresu čistou.
 *
 * Čisté funkce bez Reactu; hook useListState je nad nimi jen tenká vrstva.
 */

export type FilterSpec =
  | { type: 'string'; default?: string }
  | { type: 'list' }
  | { type: 'boolean' };

export type FilterSchema = Record<string, FilterSpec>;

export type FilterValues<S extends FilterSchema> = {
  [K in keyof S]: S[K] extends { type: 'list' } ? string[] : S[K] extends { type: 'boolean' } ? boolean : string;
};

/** Klíč čísla strany v adrese. */
export const PAGE_PARAM = 'strana';

function defaultOf(spec: FilterSpec): string | string[] | boolean {
  if (spec.type === 'list') return [];
  if (spec.type === 'boolean') return false;
  return spec.default ?? '';
}

/** Přečte hodnoty filtrů z adresy; chybějící klíče mají výchozí hodnotu. */
export function readFilters<S extends FilterSchema>(schema: S, params: URLSearchParams): FilterValues<S> {
  const values: Record<string, string | string[] | boolean> = {};
  for (const [key, spec] of Object.entries(schema)) {
    const raw = params.get(key);
    if (raw === null) {
      values[key] = defaultOf(spec);
    } else if (spec.type === 'list') {
      values[key] = raw.split(',').map((part) => part.trim()).filter(Boolean);
    } else if (spec.type === 'boolean') {
      values[key] = raw === '1';
    } else {
      values[key] = raw;
    }
  }
  return values as FilterValues<S>;
}

/**
 * Zapíše změnu filtrů do adresy. Ostatní parametry adresy zůstávají.
 * Změna filtru vrací seznam na první stranu, pokud není řečeno jinak.
 */
export function writeFilters<S extends FilterSchema>(
  schema: S,
  params: URLSearchParams,
  patch: Partial<FilterValues<S>>,
  keepPage = false,
): URLSearchParams {
  const next = new URLSearchParams(params);
  for (const [key, value] of Object.entries(patch)) {
    const spec = schema[key];
    if (!spec || value === undefined) continue;
    if (spec.type === 'list') {
      const list = (value as string[]).filter(Boolean);
      if (list.length === 0) next.delete(key);
      else next.set(key, list.join(','));
    } else if (spec.type === 'boolean') {
      if (value) next.set(key, '1');
      else next.delete(key);
    } else {
      const text = value as string;
      if (text === '' || text === (spec.default ?? '')) next.delete(key);
      else next.set(key, text);
    }
  }
  if (!keepPage) next.delete(PAGE_PARAM);
  return next;
}

/** Odstraní z adresy všechny filtry ze schématu i číslo strany. */
export function clearFilters<S extends FilterSchema>(schema: S, params: URLSearchParams, keep: (keyof S)[] = []): URLSearchParams {
  const next = new URLSearchParams(params);
  for (const key of Object.keys(schema)) {
    if (!keep.includes(key)) next.delete(key);
  }
  next.delete(PAGE_PARAM);
  return next;
}

/** Kolik filtrů je zapnutých (liší se od výchozí hodnoty). */
export function countActiveFilters<S extends FilterSchema>(schema: S, values: FilterValues<S>, ignore: (keyof S)[] = []): number {
  let count = 0;
  for (const [key, spec] of Object.entries(schema)) {
    if (ignore.includes(key)) continue;
    const value = values[key as keyof S] as string | string[] | boolean;
    if (spec.type === 'list') { if ((value as string[]).length > 0) count++; }
    else if (spec.type === 'boolean') { if (value) count++; }
    else if (value !== '' && value !== (spec.default ?? '')) count++;
  }
  return count;
}

/** Číslo strany z adresy; nesmysl se bere jako první strana. */
export function readPage(params: URLSearchParams): number {
  const page = Number.parseInt(params.get(PAGE_PARAM) ?? '1', 10);
  return Number.isFinite(page) && page >= 1 ? page : 1;
}

export function writePage(params: URLSearchParams, page: number): URLSearchParams {
  const next = new URLSearchParams(params);
  if (page <= 1) next.delete(PAGE_PARAM);
  else next.set(PAGE_PARAM, String(page));
  return next;
}

/** Přidá nebo odebere hodnotu ve vícenásobném filtru. */
export function toggleInList(list: string[], value: string): string[] {
  return list.includes(value) ? list.filter((item) => item !== value) : [...list, value];
}

export interface PageInfo {
  /** Zobrazená strana po oříznutí na platný rozsah. */
  page: number;
  pageCount: number;
  total: number;
  /** Pořadí první a poslední položky na straně, počítáno od 1; u prázdného seznamu 0. */
  from: number;
  to: number;
}

/** Spočítá údaje o straně; stranu mimo rozsah (po zúžení filtru) vrátí na poslední platnou. */
export function pageInfo(total: number, page: number, pageSize: number): PageInfo {
  const pageCount = Math.max(1, Math.ceil(total / pageSize));
  const safe = Math.min(Math.max(1, Math.floor(page) || 1), pageCount);
  const from = total === 0 ? 0 : (safe - 1) * pageSize + 1;
  const to = Math.min(total, safe * pageSize);
  return { page: safe, pageCount, total, from, to };
}

/** Vybere položky jedné strany z už načteného a vyfiltrovaného seznamu. */
export function paginate<T>(items: T[], page: number, pageSize: number): PageInfo & { items: T[] } {
  const info = pageInfo(items.length, page, pageSize);
  return { ...info, items: info.total === 0 ? [] : items.slice(info.from - 1, info.to) };
}

/**
 * Čísla stran pro ovládání: vždy první a poslední, okolí aktuální strany
 * a mezery tam, kde se strany vynechávají. Např. 1 … 4 5 6 … 20.
 */
export function pageWindow(page: number, pageCount: number, around = 1): (number | 'gap')[] {
  const wanted = new Set<number>([1, pageCount]);
  for (let p = page - around; p <= page + around; p++) {
    if (p >= 1 && p <= pageCount) wanted.add(p);
  }
  const sorted = [...wanted].sort((a, b) => a - b);
  const result: (number | 'gap')[] = [];
  let previous = 0;
  for (const p of sorted) {
    if (p - previous === 2) result.push(previous + 1);
    else if (p - previous > 2) result.push('gap');
    result.push(p);
    previous = p;
  }
  return result;
}

/** Řazení v adrese ve tvaru „klic“ (vzestupně) nebo „-klic“ (sestupně). */
export function parseSort(value: string, fallbackKey: string, fallbackDir: 'asc' | 'desc'): { key: string; dir: 'asc' | 'desc' } {
  if (!value) return { key: fallbackKey, dir: fallbackDir };
  return value.startsWith('-') ? { key: value.slice(1), dir: 'desc' } : { key: value, dir: 'asc' };
}

export function formatSort(key: string, dir: 'asc' | 'desc'): string {
  return dir === 'desc' ? `-${key}` : key;
}
