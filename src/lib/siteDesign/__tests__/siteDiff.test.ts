import { describe, expect, it, vi } from 'vitest';

vi.mock('../../supabase', () => ({ supabase: {} }));

import {
  committedFromItems, diffBoqLines, diffSiteElements, itemsAmount, siteVicepraceItems, LESS_WORK_PREFIX,
  type SiteElementLike, type SiteLineChange,
} from '../siteDiff';
import { parseSiteNotes, newSiteNote } from '../siteNotes';
import { pinchZoomValue } from '../../../hooks/usePinchZoom';
import type { BoqLine } from '../../designPricing';

const el = (id: string, patch: Partial<SiteElementLike> = {}): SiteElementLike => ({
  id, element_type_id: 'socket', floor_id: 'f1', x: 0.5, y: 0.5, quantity: 1, ...patch,
});

const line = (key: string, quantity: number, patch: Partial<BoqLine> = {}): BoqLine => ({
  key, section: 'devices' as BoqLine['section'], origin: 'device', name: `Řádek ${key}`, code: '', unit: 'ks',
  quantity, autoQuantity: quantity, unitPrice: 100, unitCost: 50, productId: null, materialId: null, ruleId: null,
  parentTypeId: null, reason: '', disabled: false, overridden: false, canDisable: true, canOverrideQuantity: true,
  canLinkProduct: false, overrideProductId: null, missingPrice: false, missingCost: false, ...patch,
});

describe('diffSiteElements', () => {
  it('pozná přidané, změněné, posunuté a odebrané značky', () => {
    const base = [el('a'), el('b'), el('c'), el('d')];
    const current = [
      el('a'),
      el('b', { quantity: 2 }),
      el('c', { x: 0.51 }),
      el('e'),
    ];
    const diff = diffSiteElements(base, current);
    expect(diff.changes.get('a')).toBeUndefined();
    expect(diff.changes.get('b')).toBe('changed');
    expect(diff.changes.get('c')).toBe('moved');
    expect(diff.changes.get('e')).toBe('added');
    expect(diff.removed.map((r) => r.id)).toEqual(['d']);
  });

  it('drobný posun se nepočítá', () => {
    expect(diffSiteElements([el('a')], [el('a', { x: 0.5005 })]).changes.size).toBe(0);
  });
});

describe('diffBoqLines', () => {
  it('rozdíl množství, nové i zmizelé řádky, vypnutý řádek = 0', () => {
    const changes = diffBoqLines(
      [line('zas', 10), line('kab', 50, { unit: 'm' }), line('rev', 1)],
      [line('zas', 12), line('kab', 50, { unit: 'm' }), line('usb', 2), line('rev', 1, { disabled: true })],
    );
    expect(changes.map((c) => [c.key, c.delta])).toEqual([['zas', 2], ['usb', 2], ['rev', -1]]);
  });
});

describe('průběžné vícepráce', () => {
  const changes: SiteLineChange[] = [
    { key: 'zas', name: 'Zásuvka', code: '', unit: 'ks', unitPrice: 150, productId: null, baseQuantity: 10, quantity: 13, delta: 3 },
    { key: 'vyp', name: 'Vypínač', code: '', unit: 'ks', unitPrice: 200, productId: null, baseQuantity: 4, quantity: 3, delta: -1 },
  ];

  it('vícepráce i méněpráce se zápornou cenou', () => {
    const items = siteVicepraceItems(changes, new Map(), true);
    expect(items).toEqual([
      { line_key: 'zas', name: 'Zásuvka', unit: 'ks', quantity: 3, unit_price: 150, sort_order: 0 },
      { line_key: 'vyp', name: `${LESS_WORK_PREFIX}Vypínač`, unit: 'ks', quantity: 1, unit_price: -200, sort_order: 1 },
    ]);
    expect(itemsAmount(items)).toBe(250);
    expect(siteVicepraceItems(changes, new Map(), false)).toHaveLength(1);
  });

  it('odečte, co už bylo odesláno ke schválení, a vrátí zrušenou změnu', () => {
    const committed = committedFromItems([
      { line_key: 'zas', name: 'Zásuvka', unit: 'ks', quantity: 2, unit_price: 150 },
      { line_key: 'svet', name: 'Světlo', unit: 'ks', quantity: 1, unit_price: 500 },
    ]);
    const items = siteVicepraceItems(changes, committed, true);
    expect(items.map((i) => [i.line_key, i.quantity, i.unit_price])).toEqual([
      ['zas', 1, 150],
      ['vyp', 1, -200],
      ['svet', 1, -500],
    ]);
    expect(items[2].name).toBe(`${LESS_WORK_PREFIX}Světlo`);
  });

  it('méněpráce v odeslaném návrhu se počítá záporně', () => {
    const committed = committedFromItems([{ line_key: 'vyp', name: `${LESS_WORK_PREFIX}Vypínač`, unit: 'ks', quantity: 1, unit_price: -200 }]);
    expect(committed.get('vyp')).toEqual({ quantity: -1, name: 'Vypínač', unit: 'ks', unitPrice: 200 });
    expect(siteVicepraceItems(changes, committed, true).map((i) => i.line_key)).toEqual(['zas']);
  });
});

describe('poznámky a zvětšení', () => {
  it('poznámky ze stavby z uložených dat', () => {
    const note = newSiteNote(1.2, -0.1, 'Technik');
    expect(note.x).toBe(1);
    expect(note.y).toBe(0);
    expect(parseSiteNotes([note, { id: 'x' }, null, { ...note, id: 'n2', photos: ['a.jpg', 3], resolved: true }]))
      .toEqual([note, { ...note, id: 'n2', photos: ['a.jpg'], resolved: true }]);
    expect(parseSiteNotes(undefined)).toEqual([]);
  });

  it('zvětšení dvěma prsty v mezích', () => {
    expect(pinchZoomValue(1, 100, 150)).toBe(1.5);
    expect(pinchZoomValue(3, 100, 300)).toBe(4);
    expect(pinchZoomValue(0.5, 100, 10)).toBe(0.25);
    expect(pinchZoomValue(1, 0, 50)).toBe(1);
  });
});
