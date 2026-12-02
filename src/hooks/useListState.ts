import { useCallback, useEffect, useMemo, useRef } from 'react';
import { useSearchParams } from 'react-router-dom';
import {
  clearFilters,
  countActiveFilters,
  readFilters,
  readPage,
  writeFilters,
  writePage,
  PAGE_PARAM,
  type FilterSchema,
  type FilterValues,
} from '../lib/listState';

interface Options<S extends FilterSchema> {
  /**
   * Název seznamu. Je-li zadán, poslední filtr se pamatuje po dobu otevření
   * karty prohlížeče a obnoví se při příchodu na stránku bez filtru v adrese
   * (např. kliknutím v hlavní nabídce).
   */
  remember?: string;
  /** Klíče, které se nepočítají mezi zapnuté filtry (typicky řazení). */
  notFilters?: (keyof S)[];
}

const storageKey = (name: string) => `d2d.seznam.${name}`;

/**
 * Filtry, řazení a strana seznamu uložené v adrese stránky.
 * Schéma musí být stálý objekt (konstanta mimo komponentu).
 */
export function useListState<S extends FilterSchema>(schema: S, options: Options<S> = {}) {
  const [params, setParams] = useSearchParams();
  const { remember, notFilters } = options;
  const restored = useRef(false);

  // Příchod bez filtru v adrese: obnovit naposledy použitý.
  useEffect(() => {
    if (restored.current || !remember) return;
    restored.current = true;
    const hasOwn = Object.keys(schema).some((key) => params.has(key)) || params.has(PAGE_PARAM);
    if (hasOwn) return;
    let saved: string | null = null;
    try { saved = sessionStorage.getItem(storageKey(remember)); } catch { /* úložiště nedostupné */ }
    if (!saved) return;
    const savedParams = new URLSearchParams(saved);
    setParams((prev) => {
      const next = new URLSearchParams(prev);
      for (const key of Object.keys(schema)) {
        const value = savedParams.get(key);
        if (value !== null) next.set(key, value);
      }
      return next;
    }, { replace: true });
  }, [remember, schema, params, setParams]);

  // Zapamatovat aktuální filtr (jen klíče tohoto seznamu; strana se nepamatuje,
  // nový příchod má začít na začátku seznamu).
  useEffect(() => {
    if (!remember || !restored.current) return;
    const own = new URLSearchParams();
    for (const key of Object.keys(schema)) {
      const value = params.get(key);
      if (value !== null) own.set(key, value);
    }
    try {
      const text = own.toString();
      if (text) sessionStorage.setItem(storageKey(remember), text);
      else sessionStorage.removeItem(storageKey(remember));
    } catch { /* úložiště nedostupné */ }
  }, [remember, schema, params]);

  const values = useMemo(() => readFilters(schema, params), [schema, params]);
  const page = useMemo(() => readPage(params), [params]);

  // Směrovač vrací při každé změně adresy novou funkci. Držíme si tu poslední,
  // aby set / setPage / reset zůstaly stálé a šly dát do závislostí efektů.
  const latestSetParams = useRef(setParams);
  useEffect(() => { latestSetParams.current = setParams; }, [setParams]);

  /** Změní filtry; seznam se vrátí na první stranu. */
  const set = useCallback((patch: Partial<FilterValues<S>>) => {
    latestSetParams.current((prev) => writeFilters(schema, prev, patch), { replace: true });
  }, [schema]);

  const setPage = useCallback((next: number) => {
    latestSetParams.current((prev) => writePage(prev, next), { replace: true });
  }, []);

  /** Zruší všechny filtry; řazení (notFilters) zůstává. */
  const reset = useCallback(() => {
    latestSetParams.current((prev) => clearFilters(schema, prev, notFilters), { replace: true });
  }, [schema, notFilters]);

  const activeCount = useMemo(() => countActiveFilters(schema, values, notFilters), [schema, values, notFilters]);

  return { values, set, reset, page, setPage, activeCount };
}
