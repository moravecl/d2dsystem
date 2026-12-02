import { describe, it, expect } from 'vitest';
import { isInvoiceOverdue, countsInTotals, todayIsoDate } from '../invoiceStatus';
import { formatMoney, formatKc, formatKcRounded, plural } from '../money';
import { moduleForPath, defaultBreadcrumbs } from '../routeMeta';
import { MODULE_KEYS, MODULE_LABELS } from '../permissions';
import { ALL_SIDEBAR_ITEMS } from '../sidebarConfig';
import { foldText, sameName } from '../textFold';

// Nezlomitelná mezera, kterou cs-CZ odděluje tisíce.
const nbsp = (s: string) => s.replace(/ /g, ' ');

describe('splatnost faktur', () => {
  const today = '2026-12-02';

  it('odeslaná faktura po datu splatnosti je po splatnosti', () => {
    expect(isInvoiceOverdue({ status: 'sent', due_date: '2026-12-01' }, today)).toBe(true);
  });

  it('faktura splatná dnes ještě po splatnosti není', () => {
    expect(isInvoiceOverdue({ status: 'sent', due_date: '2026-12-02' }, today)).toBe(false);
  });

  it('částečně uhrazená faktura po termínu je po splatnosti', () => {
    expect(isInvoiceOverdue({ status: 'partial', due_date: '2026-11-15' }, today)).toBe(true);
  });

  it('zaplacená, stornovaná ani koncept po splatnosti nejsou', () => {
    for (const status of ['paid', 'cancelled', 'draft']) {
      expect(isInvoiceOverdue({ status, due_date: '2026-01-01' }, today)).toBe(false);
    }
  });

  it('datum s časem se porovnává jen podle dne', () => {
    expect(isInvoiceOverdue({ status: 'sent', due_date: '2026-12-02T00:00:00+00:00' }, today)).toBe(false);
  });

  it('do součtů se nepočítají koncepty a storna', () => {
    expect(countsInTotals({ status: 'draft' })).toBe(false);
    expect(countsInTotals({ status: 'cancelled' })).toBe(false);
    expect(countsInTotals({ status: 'sent' })).toBe(true);
    expect(countsInTotals({ status: 'paid' })).toBe(true);
  });

  it('dnešní datum je v místním čase', () => {
    expect(todayIsoDate(new Date(2026, 0, 5, 23, 59))).toBe('2026-01-05');
  });
});

describe('zápis částek', () => {
  it('celé koruny bez desetin, haléře na dvě místa', () => {
    expect(formatMoney(1234)).toBe(nbsp('1 234'));
    expect(formatMoney(1234.5)).toBe(nbsp('1 234,50'));
    expect(formatMoney(1234.567)).toBe(nbsp('1 234,57'));
    expect(formatKc(99)).toBe('99 Kč');
    expect(formatKc(1234.5)).toBe(`${nbsp('1 234,50')} Kč`);
  });

  it('nikdy nevypíše mínus nula', () => {
    expect(formatKcRounded(-0.4)).toBe('0 Kč');
    expect(formatKcRounded(-0)).toBe('0 Kč');
    expect(formatKcRounded(-1234.4)).toBe(`-${nbsp('1 234')} Kč`);
    expect(formatMoney(-0.001)).toBe('0');
  });

  it('neplatná hodnota je nula', () => {
    expect(formatMoney(null)).toBe('0');
    expect(formatMoney('abc')).toBe('0');
  });
});

describe('skloňování podle počtu', () => {
  it('1 / 2–4 / 5 a více', () => {
    expect(plural(1, 'kamera', 'kamery', 'kamer')).toBe('1 kamera');
    expect(plural(4, 'kamera', 'kamery', 'kamer')).toBe('4 kamery');
    expect(plural(5, 'kamera', 'kamery', 'kamer')).toBe('5 kamer');
    expect(plural(0, 'vrstva', 'vrstvy', 'vrstev')).toBe('0 vrstev');
    expect(plural(1, 'vrstva', 'vrstvy', 'vrstev')).toBe('1 vrstva');
  });
});

describe('oprávnění k adresám', () => {
  it('každá položka menu má klíč oprávnění (jinak ji vidí jen admin)', () => {
    const known = new Set<string>(MODULE_KEYS);
    const missing = ALL_SIDEBAR_ITEMS.filter((i) => !known.has(i.key)).map((i) => i.key);
    expect(missing).toEqual([]);
  });

  it('každý klíč oprávnění má český název', () => {
    for (const key of MODULE_KEYS) expect(MODULE_LABELS[key]).toBeTruthy();
  });

  it('adresa i její podstránky patří stejnému modulu', () => {
    expect(moduleForPath('/subdodavatele')).toBe('subdodavatele');
    expect(moduleForPath('/rychle-zakazky')).toBe('rychle-zakazky');
    expect(moduleForPath('/porady/123')).toBe('porady');
    expect(moduleForPath('/projekty/abc/navrh')).toBe('projekty');
    expect(moduleForPath('/finance/banka')).toBe('finance');
    expect(moduleForPath('/warehouse/print-qr')).toBe('sklad');
    expect(moduleForPath('/majetek/naradi')).toBe('majetek');
  });

  it('podobně začínající adresa se nesplete', () => {
    // /crm nesmí pokrýt neexistující /crm-neco, /cas nesmí pokrýt /casopis
    expect(moduleForPath('/casopis')).toBe(null);
    expect(moduleForPath('/neznama')).toBe(null);
  });
});

describe('výchozí název stránky', () => {
  it('stránka bez vlastního záhlaví dostane název z menu', () => {
    expect(defaultBreadcrumbs('/posta')).toEqual([{ label: 'Pošta' }]);
    expect(defaultBreadcrumbs('/dochazka')).toEqual([{ label: 'Docházka' }]);
    expect(defaultBreadcrumbs('/dokumenty')).toEqual([{ label: 'Dokumenty' }]);
  });

  it('podstránky projektu mají drobečky', () => {
    expect(defaultBreadcrumbs('/projekty/abc/kamerovy-system')).toEqual([
      { label: 'Projekty', href: '/projekty' },
      { label: 'Kamerový systém' },
    ]);
  });
});

describe('porovnávání názvů bez diakritiky', () => {
  it('starší název bez diakritiky odpovídá novému s diakritikou', () => {
    expect(sameName('Ramecek 2R - ABB Levit', 'Rámeček 2R - ABB Levit')).toBe(true);
    expect(foldText('  Vícerámečky a MODULY ')).toBe('viceramecky a moduly');
  });

  it('různé položky zůstávají různé', () => {
    expect(sameName('Rámeček 2R - ABB Levit', 'Rámeček 3R - ABB Levit')).toBe(false);
    expect(sameName('Zásuvka', 'Zásuvka dvojitá')).toBe(false);
  });
});
