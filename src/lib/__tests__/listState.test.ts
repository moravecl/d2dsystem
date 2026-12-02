import { describe, expect, it } from 'vitest';
import {
  clearFilters,
  countActiveFilters,
  formatSort,
  pageInfo,
  pageWindow,
  paginate,
  parseSort,
  readFilters,
  readPage,
  toggleInList,
  writeFilters,
  writePage,
  type FilterSchema,
} from '../listState';
import { fetchAllRows } from '../fetchAll';

const SCHEMA = {
  q: { type: 'string' },
  stav: { type: 'list' },
  neaktivni: { type: 'boolean' },
  zobrazeni: { type: 'string', default: 'kanban' },
  razeni: { type: 'string' },
} satisfies FilterSchema;

describe('filtry v adrese', () => {
  it('čistá adresa dává výchozí hodnoty', () => {
    expect(readFilters(SCHEMA, new URLSearchParams(''))).toEqual({ q: '', stav: [], neaktivni: false, zobrazeni: 'kanban', razeni: '' });
  });

  it('přečte text, seznam i přepínač', () => {
    const values = readFilters(SCHEMA, new URLSearchParams('q=nov%C3%A1k&stav=lead,quote&neaktivni=1&zobrazeni=list'));
    expect(values).toEqual({ q: 'novák', stav: ['lead', 'quote'], neaktivni: true, zobrazeni: 'list', razeni: '' });
  });

  it('prázdné části seznamu zahodí', () => {
    expect(readFilters(SCHEMA, new URLSearchParams('stav=,lead,,')).stav).toEqual(['lead']);
  });

  it('výchozí hodnoty do adresy nezapisuje', () => {
    const next = writeFilters(SCHEMA, new URLSearchParams('q=a&stav=lead&neaktivni=1&zobrazeni=list'), { q: '', stav: [], neaktivni: false, zobrazeni: 'kanban' });
    expect(next.toString()).toBe('');
  });

  it('zapíše změnu a cizí parametry nechá být', () => {
    const next = writeFilters(SCHEMA, new URLSearchParams('email=42'), { q: 'vila', stav: ['lead', 'quote'], neaktivni: true });
    expect(next.get('email')).toBe('42');
    expect(next.get('q')).toBe('vila');
    expect(next.get('stav')).toBe('lead,quote');
    expect(next.get('neaktivni')).toBe('1');
  });

  it('změna filtru vrací na první stranu, pokud není řečeno jinak', () => {
    const start = new URLSearchParams('strana=3&q=a');
    expect(writeFilters(SCHEMA, start, { q: 'b' }).has('strana')).toBe(false);
    expect(writeFilters(SCHEMA, start, { q: 'b' }, true).get('strana')).toBe('3');
  });

  it('původní parametry nemění', () => {
    const start = new URLSearchParams('q=a');
    writeFilters(SCHEMA, start, { q: 'b' });
    expect(start.get('q')).toBe('a');
  });

  it('zrušení filtrů smaže filtry i stranu, řazení může zůstat', () => {
    const next = clearFilters(SCHEMA, new URLSearchParams('q=a&stav=lead&razeni=-deadline&strana=2&email=42'), ['razeni']);
    expect(next.toString()).toBe('razeni=-deadline&email=42');
  });

  it('spočítá zapnuté filtry bez řazení a výchozích hodnot', () => {
    const values = readFilters(SCHEMA, new URLSearchParams('q=a&stav=lead,quote&razeni=name&zobrazeni=kanban'));
    expect(countActiveFilters(SCHEMA, values, ['razeni'])).toBe(2);
    expect(countActiveFilters(SCHEMA, readFilters(SCHEMA, new URLSearchParams('')), ['razeni'])).toBe(0);
    expect(countActiveFilters(SCHEMA, readFilters(SCHEMA, new URLSearchParams('neaktivni=1&zobrazeni=list')))).toBe(2);
  });

  it('přepíná hodnotu ve vícenásobném filtru', () => {
    expect(toggleInList(['a'], 'b')).toEqual(['a', 'b']);
    expect(toggleInList(['a', 'b'], 'a')).toEqual(['b']);
  });
});

describe('strana a řazení v adrese', () => {
  it('čte stranu a nesmysly bere jako první', () => {
    expect(readPage(new URLSearchParams('strana=4'))).toBe(4);
    expect(readPage(new URLSearchParams(''))).toBe(1);
    expect(readPage(new URLSearchParams('strana=abc'))).toBe(1);
    expect(readPage(new URLSearchParams('strana=-2'))).toBe(1);
  });

  it('první stranu do adresy nezapisuje', () => {
    expect(writePage(new URLSearchParams('strana=3&q=a'), 1).toString()).toBe('q=a');
    expect(writePage(new URLSearchParams('q=a'), 2).toString()).toBe('q=a&strana=2');
  });

  it('řazení zapisuje jako klíč s minusem pro sestupné', () => {
    expect(formatSort('deadline', 'desc')).toBe('-deadline');
    expect(formatSort('name', 'asc')).toBe('name');
    expect(parseSort('-deadline', 'updated_at', 'desc')).toEqual({ key: 'deadline', dir: 'desc' });
    expect(parseSort('name', 'updated_at', 'desc')).toEqual({ key: 'name', dir: 'asc' });
    expect(parseSort('', 'updated_at', 'desc')).toEqual({ key: 'updated_at', dir: 'desc' });
  });
});

describe('stránkování', () => {
  const items = Array.from({ length: 132 }, (_, index) => index + 1);

  it('vybere položky jedné strany', () => {
    const first = paginate(items, 1, 50);
    expect(first).toMatchObject({ page: 1, pageCount: 3, total: 132, from: 1, to: 50 });
    expect(first.items[0]).toBe(1);
    expect(first.items).toHaveLength(50);

    const last = paginate(items, 3, 50);
    expect(last).toMatchObject({ page: 3, from: 101, to: 132 });
    expect(last.items).toHaveLength(32);
  });

  it('stranu mimo rozsah vrátí na poslední platnou', () => {
    expect(paginate(items, 9, 50)).toMatchObject({ page: 3, from: 101, to: 132 });
    expect(paginate(items, 0, 50)).toMatchObject({ page: 1, from: 1, to: 50 });
  });

  it('prázdný seznam má jednu prázdnou stranu', () => {
    expect(paginate([], 1, 50)).toEqual({ page: 1, pageCount: 1, total: 0, from: 0, to: 0, items: [] });
  });

  it('přesný násobek nepřidá prázdnou stranu', () => {
    expect(pageInfo(100, 2, 50)).toEqual({ page: 2, pageCount: 2, total: 100, from: 51, to: 100 });
  });

  it('okno stran ukazuje okraje, okolí a mezery', () => {
    expect(pageWindow(1, 1)).toEqual([1]);
    expect(pageWindow(2, 3)).toEqual([1, 2, 3]);
    expect(pageWindow(1, 20)).toEqual([1, 2, 'gap', 20]);
    expect(pageWindow(5, 20)).toEqual([1, 'gap', 4, 5, 6, 'gap', 20]);
    expect(pageWindow(20, 20)).toEqual([1, 'gap', 19, 20]);
  });

  it('jednu vynechanou stranu ukáže místo mezery', () => {
    expect(pageWindow(3, 5)).toEqual([1, 2, 3, 4, 5]);
    expect(pageWindow(4, 7)).toEqual([1, 2, 3, 4, 5, 6, 7]);
  });
});

describe('fetchAllRows', () => {
  const source = Array.from({ length: 2350 }, (_, index) => ({ id: index }));
  const pageOf = (rows: { id: number }[]) => {
    const calls: [number, number][] = [];
    const page = async (from: number, to: number) => {
      calls.push([from, to]);
      return { data: rows.slice(from, to + 1), error: null };
    };
    return { calls, page };
  };

  it('načte všechny řádky po částech', async () => {
    const { calls, page } = pageOf(source);
    const result = await fetchAllRows(page);
    expect(result.data).toHaveLength(2350);
    expect(result.truncated).toBe(false);
    expect(calls).toEqual([[0, 999], [1000, 1999], [2000, 2999]]);
  });

  it('u krátkého seznamu stačí jeden dotaz', async () => {
    const { calls, page } = pageOf(source.slice(0, 12));
    const result = await fetchAllRows(page);
    expect(result.data).toHaveLength(12);
    expect(calls).toHaveLength(1);
  });

  it('přesný násobek části ověří ještě jedním prázdným dotazem', async () => {
    const { calls, page } = pageOf(source.slice(0, 2000));
    const result = await fetchAllRows(page);
    expect(result.data).toHaveLength(2000);
    expect(calls).toHaveLength(3);
  });

  it('chybu vrátí spolu s tím, co už načetl', async () => {
    let call = 0;
    const result = await fetchAllRows(async (from, to) => {
      call++;
      return call === 2 ? { data: null, error: { message: 'síť' } } : { data: source.slice(from, to + 1), error: null };
    });
    expect(result.error).toEqual({ message: 'síť' });
    expect(result.data).toHaveLength(1000);
  });

  it('zastaví se na pojistce a řekne, že seznam není celý', async () => {
    const { page } = pageOf(source);
    const result = await fetchAllRows(page, { pageSize: 500, maxRows: 1000 });
    expect(result.data).toHaveLength(1000);
    expect(result.truncated).toBe(true);
  });
});
