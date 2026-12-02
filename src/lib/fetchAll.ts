/**
 * Načte všechny řádky dotazu po částech.
 *
 * Rozhraní databáze vrací na jeden dotaz nejvýš 1000 řádků a zbytek mlčky
 * uřízne. Seznam, který se filtruje a sčítá v prohlížeči, tak od tisícího
 * řádku ukazuje špatná čísla. Tahle funkce si o další části řekne sama.
 *
 *   const { data, error } = await fetchAllRows<Client>((from, to) =>
 *     supabase.from('clients').select('*').order('created_at').order('id').range(from, to));
 *
 * Dotaz musí mít jednoznačné řazení (na konci např. podle id), jinak se
 * řádky mezi částmi mohou zopakovat nebo vynechat.
 */
export interface PageResult<T> {
  data: T[] | null;
  error: unknown;
}

export async function fetchAllRows<T>(
  page: (from: number, to: number) => PromiseLike<PageResult<T>>,
  options: { pageSize?: number; maxRows?: number } = {},
): Promise<{ data: T[]; error: unknown; truncated: boolean }> {
  const pageSize = options.pageSize ?? 1000;
  const maxRows = options.maxRows ?? 20000;
  const rows: T[] = [];
  for (let from = 0; from < maxRows; from += pageSize) {
    const { data, error } = await page(from, Math.min(from + pageSize, maxRows) - 1);
    if (error) return { data: rows, error, truncated: false };
    const part = data ?? [];
    rows.push(...part);
    if (part.length < pageSize) return { data: rows, error: null, truncated: false };
  }
  // Pojistka proti nekonečnému načítání; seznam je delší než maxRows.
  return { data: rows, error: null, truncated: true };
}
