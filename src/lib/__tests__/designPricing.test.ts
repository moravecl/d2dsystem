import { describe, it, expect, vi } from 'vitest';

vi.mock('../supabase', () => ({ supabase: {} }));

import type { Material, Product } from '../../types/database';
import type { DesignElementType, ProductAssignment } from '../../types/designElements';
import type { Floor } from '../../hooks/useProjectState';
import {
  BOQ_SECTIONS,
  DEFAULT_ORG_PRICING,
  DEFAULT_RULE_TEMPLATES,
  EMPTY_PROJECT_PRICING,
  boqToQuoteSections,
  boqUnassignedItems,
  computeBoq,
  coverRoleKey,
  describeQuantity,
  describeTrigger,
  emptyRuleDraft,
  frameRoleKey,
  missingTemplates,
  parseOrgPricing,
  parseProjectPricing,
  parsePricingRule,
  parseRuleCondition,
  resolvePricing,
  roundQuantity,
  ruleByWall,
  ruleHasPrice,
  rulesForType,
} from '../designPricing';
import type { BoqElement, BoqGroup, BoqInput, BoqSeriesLink, EffectivePricing, PricingRule } from '../designPricing';
import { PALETTE_DISCIPLINES } from '../designDisciplines';

// ----- Pomocne tovarny -------------------------------------------------------

function type(slug: string, name: string, extra: Partial<DesignElementType> = {}): DesignElementType {
  return {
    id: `t-${slug}`, org_id: null, slug, name, category: 'elektro', subcategory: null, icon: null, layer: null,
    default_params: {}, sort_order: 0, created_at: '', updated_at: '', ...extra,
  };
}

function product(id: string, name: string, price: number, cost: number | null, extra: Partial<Product> = {}): Product {
  return {
    id, name, code: id.toUpperCase(), brand: 'ABB', kind: 'product', price, purchase_price: cost as number,
    frame_prices: null, ...extra,
  } as unknown as Product;
}

function material(id: string, name: string, price: number, cost: number): Material {
  return { id, name, unit: 'm', price_per_unit: price, purchase_price: cost, trade: 'electric' } as unknown as Material;
}

function rule(id: string, extra: Partial<PricingRule>): PricingRule {
  return { ...emptyRuleDraft(), id, name: id, ...extra };
}

function elements(typeId: string, count: number, prefix: string, extra: Partial<BoqElement> = {}): BoqElement[] {
  return Array.from({ length: count }, (_, i) => ({
    id: `${prefix}${i + 1}`, element_type_id: typeId, floor_id: 'f1', room_id: null, quantity: 1, ...extra,
  }));
}

function assignment(extra: Partial<ProductAssignment>): ProductAssignment {
  return {
    id: `a-${Math.random()}`, project_id: 'p', org_id: null, scope: 'project', scope_ref_id: null, element_type_id: null,
    product_id: null, assignment_type: 'manual', quantity_override: null, notes: null, offer_variant_id: null,
    created_at: '', updated_at: '', ...extra,
  };
}

function pricing(extra: Partial<EffectivePricing> = {}): EffectivePricing {
  return { ...resolvePricing(EMPTY_PROJECT_PRICING, DEFAULT_ORG_PRICING), ...extra };
}

const SOCKET = type('outlet_single', 'Zásuvka');
const SWITCH6 = type('switch_toggle', 'Střídavý přepínač, řazení 6');
const LIGHT = type('light_ceiling', 'Světelný vývod');
const BOX = type('junction_box', 'Krabice');
const TYPES = [SOCKET, SWITCH6, LIGHT, BOX];

const SERIES = product('series', 'Zoni', 0, null, { kind: 'design_series', frame_prices: { '3': 300 } } as Partial<Product>);
const P_SOCKET = product('p-socket', 'Zásuvka Zoni', 150, 100);
const P_SWITCH = product('p-switch', 'Přepínač č. 6 Zoni', 200, 130);
const P_COVER = product('p-cover', 'Kryt přepínače Zoni', 60, 40);
const P_FRAME1 = product('p-frame1', 'Rámeček 1R Zoni', 50, 30);
const P_FRAME2 = product('p-frame2', 'Rámeček 2R Zoni', 90, 55);
const P_OTHER = product('p-other', 'Zásuvka jiná', 300, null);
const PRODUCTS = [SERIES, P_SOCKET, P_SWITCH, P_COVER, P_FRAME1, P_FRAME2, P_OTHER];

const link = (role: string, productId: string, extra: Partial<BoqSeriesLink> = {}): BoqSeriesLink => ({
  design_series_id: 'series', product_id: productId, role_key: role, is_default: true, priority: 0, ...extra,
});
const LINKS = [
  link('outlet_single', 'p-socket'),
  link('switch_toggle', 'p-switch'),
  link(coverRoleKey('switch_toggle'), 'p-cover'),
  link('frame_1', 'p-frame1'),
  link('frame_2_horizontal', 'p-frame2'),
];

const CABLE25 = material('m-25', 'CYKY-J 3×2,5', 30, 20);
const CABLE15 = material('m-15', 'CYKY-J 3×1,5', 20, 14);

function input(extra: Partial<BoqInput> = {}): BoqInput {
  return {
    elements: [],
    types: TYPES,
    assignments: [],
    products: PRODUCTS,
    materials: [CABLE25, CABLE15],
    groups: [],
    seriesLinks: LINKS,
    defaultProductIds: () => [],
    rules: [],
    pricing: pricing(),
    floors: [{ id: 'f1', name: '1. NP', floorplanImg: null }],
    ...extra,
  };
}

const line = (boq: ReturnType<typeof computeBoq>, key: string) => boq.lines.find((l) => l.key === key);

// ----- Priklad z navrhu -------------------------------------------------------

describe('computeBoq – příklad z návrhu (12 zásuvek, 6 přepínačů)', () => {
  const sockets = elements(SOCKET.id, 12, 's');
  const switches = elements(SWITCH6.id, 6, 'v');
  const groups: BoqGroup[] = [
    { id: 'g1', frame_size: 2, orientation: 'horizontal', design_series_id: null, color_name: null, slots: [{ element_id: 's1' }, { element_id: 's2' }] },
    { id: 'g2', frame_size: 2, orientation: 'horizontal', design_series_id: null, color_name: null, slots: [{ element_id: 's3' }, { element_id: 's4' }] },
  ];
  const rules = [
    rule('box', { name: 'Přístrojová krabice', trigger_kind: 'discipline', trigger_refs: ['sockets', 'switches'], unit_price: 12, unit_cost: 7 }),
    rule('c25', { name: 'Kabel 3×2,5', section: 'cables', trigger_kind: 'discipline', trigger_refs: ['sockets'], material_id: 'm-25', quantity: 8, unit: 'm' }),
    rule('c15', { name: 'Kabel 3×1,5', section: 'cables', trigger_kind: 'discipline', trigger_refs: ['switches'], material_id: 'm-15', quantity: 6, unit: 'm' }),
    rule('work', { name: 'Montáž přístroje', section: 'labor', trigger_kind: 'discipline', trigger_refs: ['sockets', 'switches'], unit_price: 180, time_hours: 0.25 }),
  ];
  const boq = computeBoq(input({
    elements: [...sockets, ...switches],
    groups,
    rules,
    pricing: pricing({ seriesId: 'series', laborMode: 'hourly', hourlyRate: 600, hourlyCost: 350 }),
  }));

  it('přístroje vezme z designové řady', () => {
    expect(line(boq, `device@${SOCKET.id}@p-socket`)).toMatchObject({ quantity: 12, unitPrice: 150, unitCost: 100, reason: 'designová řada' });
    expect(line(boq, `device@${SWITCH6.id}@p-switch`)).toMatchObject({ quantity: 6, section: 'devices' });
    expect(boq.stats).toEqual({ totalPieces: 18, unassignedPieces: 0, typesWithoutProduct: 0 });
  });

  it('spočítá jednorámečky, dvojrámečky a kryty', () => {
    expect(line(boq, 'frame@series@frame_1@')).toMatchObject({ quantity: 14, productId: 'p-frame1', section: 'frames' });
    expect(line(boq, 'frame@series@frame_2_horizontal@')).toMatchObject({ quantity: 2, productId: 'p-frame2' });
    expect(line(boq, `cover@${SWITCH6.id}@p-cover`)).toMatchObject({ quantity: 6, parentTypeId: SWITCH6.id });
  });

  it('doplní krabice, kabely a práci podle pravidel', () => {
    const boxes = boq.lines.filter((l) => l.ruleId === 'box');
    expect(boxes.map((l) => l.quantity).reduce((a, b) => a + b, 0)).toBe(18);
    expect(line(boq, `c25@${SOCKET.id}`)).toMatchObject({ quantity: 96, unit: 'm', unitPrice: 30, materialId: 'm-25' });
    expect(line(boq, `c15@${SWITCH6.id}`)).toMatchObject({ quantity: 36, unit: 'm' });
    const hours = boq.lines.filter((l) => l.ruleId === 'work');
    expect(hours.every((l) => l.unit === 'h' && l.unitPrice === 600 && l.unitCost === 350)).toBe(true);
    expect(hours.reduce((sum, l) => sum + l.quantity, 0)).toBe(4.5);
  });

  it('sečte sekce a celek', () => {
    const t = boq.totals;
    expect(t.bySection.devices.selling).toBe(12 * 150 + 6 * 200);
    expect(t.bySection.frames.selling).toBe(14 * 50 + 2 * 90 + 6 * 60);
    expect(t.bySection.mounting.selling).toBe(18 * 12);
    expect(t.bySection.cables.selling).toBe(96 * 30 + 36 * 20);
    expect(t.bySection.labor.selling).toBe(4.5 * 600);
    expect(t.selling).toBe(t.materialSelling + t.bySection.labor.selling);
    expect(t.cost).toBe(12 * 100 + 6 * 130 + 14 * 30 + 2 * 55 + 6 * 40 + 18 * 7 + 96 * 20 + 36 * 14 + 4.5 * 350);
  });

  it('do nabídky dá pět sekcí ve správném pořadí a stejné položky sloučí', () => {
    let n = 0;
    const sections = boqToQuoteSections(boq, () => `id${++n}`);
    expect(sections.map((s) => s.name)).toEqual(['Přístroje', 'Rámečky a kryty', 'Montážní materiál', 'Kabely', 'Práce']);
    const mounting = sections[2];
    expect(mounting.items).toHaveLength(1);
    expect(mounting.items[0]).toMatchObject({ name: 'Přístrojová krabice', quantity: 18, sellingPrice: 12, costPrice: 7, isAutoMaterial: true });
    const labor = sections[4];
    expect(labor.items).toEqual([expect.objectContaining({ name: 'Montáž přístroje', unit: 'h', quantity: 4.5, sellingPrice: 600 })]);
    expect(sections[0].items[0]).toMatchObject({ productId: 'p-socket', quantity: 12 });
    expect(sections[0].items[0].isAutoMaterial).toBeUndefined();
  });
});

// ----- Produkt ke znacce ------------------------------------------------------

describe('computeBoq – výběr produktu', () => {
  it('výběr k typu má přednost před řadou a výjimka u značky před výběrem k typu', () => {
    const els = elements(SOCKET.id, 3, 's');
    const boq = computeBoq(input({
      elements: els,
      pricing: pricing({ seriesId: 'series' }),
      assignments: [
        assignment({ scope: 'project', element_type_id: SOCKET.id, product_id: 'p-other' }),
        assignment({ scope: 'element', scope_ref_id: 's3', product_id: 'p-socket' }),
      ],
    }));
    expect(line(boq, `device@${SOCKET.id}@p-other`)).toMatchObject({ quantity: 2, reason: 'výběr produktu ke značce' });
    expect(line(boq, `device@${SOCKET.id}@p-socket`)).toMatchObject({ quantity: 1, reason: 'výjimka u značky' });
    const row = boq.rows[0];
    expect(row.typeProductId).toBe('p-other');
    expect(row.typeSource).toBe('type');
    expect(row.elements.find((e) => e.id === 's3')).toMatchObject({ productId: 'p-socket', source: 'exception' });
    // Produkt mimo radu nedostane ramecek; vyjimka primo na produkt take ne.
    expect(boq.lines.filter((l) => l.origin === 'frame')).toHaveLength(0);
  });

  it('bez výběru použije výchozí produkt značky a označí chybějící nákupní cenu', () => {
    const boq = computeBoq(input({
      elements: elements(SOCKET.id, 2, 's'),
      defaultProductIds: (typeId) => (typeId === SOCKET.id ? ['p-other'] : []),
    }));
    expect(line(boq, `device@${SOCKET.id}@p-other`)).toMatchObject({ quantity: 2, reason: 'výchozí produkt značky', missingCost: true });
    expect(boq.warnings.some((w) => w.kind === 'no_cost')).toBe(true);
    expect(boq.rows[0].typeSource).toBe('default');
  });

  it('značku bez produktu ohlásí a vypíše pod čarou', () => {
    const boq = computeBoq(input({ elements: elements(LIGHT.id, 3, 'l', { room_id: 'r1' }), floors: [{ id: 'f1', name: '1. NP', floorplanImg: null, rooms: [{ id: 'r1', name: 'Kuchyň', points: [] }] }] }));
    expect(boq.stats).toEqual({ totalPieces: 3, unassignedPieces: 3, typesWithoutProduct: 1 });
    expect(boq.warnings.find((w) => w.kind === 'no_product')).toMatchObject({ typeId: LIGHT.id });
    expect(boq.lines).toHaveLength(0);
    expect(boqUnassignedItems(boq)).toEqual([
      { elementId: 'l1', elementTypeName: 'Světelný vývod', quantity: 1, roomName: 'Kuchyň' },
      { elementId: 'l2', elementTypeName: 'Světelný vývod', quantity: 1, roomName: 'Kuchyň' },
      { elementId: 'l3', elementTypeName: 'Světelný vývod', quantity: 1, roomName: 'Kuchyň' },
    ]);
  });

  it('řada přiřazená jako produkt se rozpadne na přístroj a řada bez přístroje se ohlásí', () => {
    const boq = computeBoq(input({
      elements: [...elements(SOCKET.id, 1, 's'), ...elements(LIGHT.id, 1, 'l')],
      assignments: [
        assignment({ scope: 'project', element_type_id: SOCKET.id, product_id: 'series' }),
        assignment({ scope: 'project', element_type_id: LIGHT.id, product_id: 'series' }),
      ],
    }));
    expect(line(boq, `device@${SOCKET.id}@p-socket`)).toMatchObject({ quantity: 1 });
    expect(line(boq, 'frame@series@frame_1@')).toMatchObject({ quantity: 1 });
    expect(boq.warnings.some((w) => w.kind === 'series_no_device' && w.typeId === LIGHT.id)).toBe(true);
    expect(boq.stats.unassignedPieces).toBe(1);
  });

  it('smazaný produkt nezpůsobí pád a značka spadne na řadu', () => {
    const boq = computeBoq(input({
      elements: elements(SOCKET.id, 1, 's'),
      pricing: pricing({ seriesId: 'series' }),
      assignments: [assignment({ scope: 'project', element_type_id: SOCKET.id, product_id: 'gone' })],
    }));
    expect(boq.warnings.some((w) => w.kind === 'missing_product')).toBe(true);
    expect(line(boq, `device@${SOCKET.id}@p-socket`)).toBeDefined();
  });

  it('množství u značky se násobí a barva projektu se propíše do rámečku', () => {
    const boq = computeBoq(input({
      elements: [{ id: 's1', element_type_id: SOCKET.id, floor_id: 'f1', room_id: null, quantity: 4 }],
      pricing: pricing({ seriesId: 'series', colorName: 'bílá' }),
    }));
    expect(line(boq, `device@${SOCKET.id}@p-socket`)?.quantity).toBe(4);
    expect(line(boq, 'frame@series@frame_1@bílá')).toMatchObject({ quantity: 4, name: 'Rámeček 1R Zoni – bílá' });
  });

  it('rámeček bez mapování vezme cenu z řady a ohlásí to; skupina bez řady se nepočítá', () => {
    const els = elements(SOCKET.id, 3, 's');
    const boq = computeBoq(input({
      elements: els,
      pricing: pricing({ seriesId: 'series' }),
      groups: [{ id: 'g', frame_size: 3, orientation: 'vertical', design_series_id: null, color_name: null, slots: els.map((e) => ({ element_id: e.id })) }],
    }));
    expect(line(boq, 'frame@series@frame_3_vertical@')).toMatchObject({ quantity: 1, unitPrice: 300, productId: null });
    expect(boq.warnings.some((w) => w.kind === 'series_no_frame')).toBe(true);

    const noSeries = computeBoq(input({
      elements: elements(LIGHT.id, 2, 'l'),
      groups: [{ id: 'g', frame_size: 2, orientation: 'horizontal', design_series_id: null, color_name: null, label: 'Chodba', slots: [{ element_id: 'l1' }, { element_id: 'l2' }] }],
    }));
    expect(noSeries.warnings.some((w) => w.kind === 'group_no_series')).toBe(true);
    expect(noSeries.lines.filter((l) => l.origin === 'frame')).toHaveLength(0);
  });
});

// ----- Prace ------------------------------------------------------------------

describe('computeBoq – tři způsoby počítání práce', () => {
  const base = {
    elements: elements(SOCKET.id, 10, 's'),
    defaultProductIds: () => ['p-socket'],
    rules: [
      rule('work', { name: 'Montáž zásuvky', section: 'labor', trigger_kind: 'discipline', trigger_refs: ['sockets'], unit_price: 150, unit_cost: 90, time_hours: 0.25 }),
      rule('rev', { name: 'Revize', section: 'labor', trigger_kind: 'project', quantity_mode: 'fixed', unit: 'kpl', unit_price: 3500 }),
    ] as PricingRule[],
  };

  it('cena za kus', () => {
    const boq = computeBoq(input({ ...base, pricing: pricing({ laborMode: 'per_piece' }) }));
    expect(line(boq, `work@${SOCKET.id}`)).toMatchObject({ quantity: 10, unit: 'ks', unitPrice: 150, unitCost: 90, origin: 'labor' });
    expect(line(boq, 'rev@project')).toMatchObject({ quantity: 1, unitPrice: 3500 });
    expect(boq.totals.bySection.labor.selling).toBe(1500 + 3500);
  });

  it('čas krát sazba; pravidlo bez času zůstane cenou za kus', () => {
    const boq = computeBoq(input({ ...base, pricing: pricing({ laborMode: 'hourly', hourlyRate: 650 }) }));
    expect(line(boq, `work@${SOCKET.id}@h`)).toMatchObject({ quantity: 2.5, unit: 'h', unitPrice: 650 });
    expect(line(boq, `work@${SOCKET.id}`)).toBeUndefined();
    expect(line(boq, 'rev@project')).toMatchObject({ quantity: 1, unit: 'kpl', unitPrice: 3500 });
    expect(boq.totals.bySection.labor.selling).toBe(2.5 * 650 + 3500);
  });

  it('čas krát sazba bez sazby ohlásí chybu', () => {
    const boq = computeBoq(input({ ...base, pricing: pricing({ laborMode: 'hourly', hourlyRate: 0 }) }));
    expect(boq.warnings.some((w) => w.kind === 'no_hourly_rate')).toBe(true);
    expect(line(boq, `work@${SOCKET.id}@h`)?.missingPrice).toBe(true);
  });

  it('paušál pevnou částkou nahradí montáž po kusech, služby za projekt zůstanou', () => {
    const boq = computeBoq(input({ ...base, pricing: pricing({ laborMode: 'lump_sum', lumpSumKind: 'fixed', lumpSumValue: 12000 }) }));
    expect(boq.lines.some((l) => l.ruleId === 'work')).toBe(false);
    expect(line(boq, 'labor@lump')).toMatchObject({ quantity: 1, unitPrice: 12000, reason: 'paušál za projekt', canDisable: false });
    expect(line(boq, 'rev@project')).toBeDefined();
    expect(boq.totals.bySection.labor.selling).toBe(15500);
  });

  it('paušál procentem z materiálu', () => {
    const boq = computeBoq(input({ ...base, pricing: pricing({ laborMode: 'lump_sum', lumpSumKind: 'percent', lumpSumValue: 30 }) }));
    expect(line(boq, 'labor@lump')).toMatchObject({ unitPrice: 450, reason: '30 % z ceny materiálu' });
    const missing = computeBoq(input({ ...base, pricing: pricing({ laborMode: 'lump_sum', lumpSumValue: 0 }) }));
    expect(missing.warnings.some((w) => w.kind === 'no_lump_sum')).toBe(true);
  });
});

// ----- Kabely -----------------------------------------------------------------

describe('computeBoq – kabely odhadem a z tras', () => {
  const scale = { p1: { x: 0, y: 0 }, p2: { x: 0.5, y: 0 }, realDistanceM: 5 };
  const floorWithRoutes: Floor = {
    id: 'f1', name: '1. NP', floorplanImg: null, scale,
    circuits: [{ id: 'c1', name: 'Zásuvky', color: '#f00', type: 'electric' }, { id: 'c2', name: 'Voda', color: '#00f', type: 'water' }],
    cables: [
      { id: 'k1', circuitId: 'c1', materialName: 'CYKY-J 3×2,5', points: [{ x: 0, y: 0 }, { x: 0.2, y: 0 }, { x: 0.2, y: 0.1 }] },
      { id: 'k2', circuitId: 'c1', materialName: 'CYKY-J 3×2,5', points: [{ x: 0, y: 0 }, { x: 0.1, y: 0 }] },
      { id: 'k3', circuitId: 'c2', materialName: 'PPR 20', points: [{ x: 0, y: 0 }, { x: 0.3, y: 0 }] },
      { id: 'k4', circuitId: 'c1', points: [{ x: 0, y: 0 }, { x: 0.3, y: 0 }] },
    ],
  };
  const rules = [
    rule('c25', { name: 'Kabel 3×2,5', section: 'cables', trigger_kind: 'discipline', trigger_refs: ['sockets'], material_id: 'm-25', quantity: 8, unit: 'm' }),
    rule('tube', { name: 'Ohebná trubka', trigger_kind: 'project', quantity_mode: 'per_meter', quantity: 0.5, unit: 'm', unit_price: 9, unit_cost: 5 }),
    rule('clip', { name: 'Příchytky', trigger_kind: 'project', quantity_mode: 'per_meter', quantity: 2, unit: 'ks', unit_price: 1.5, unit_cost: 1 }),
  ];
  const els = elements(SOCKET.id, 5, 's');

  it('odhad: metry podle pravidla a doplňky na metr', () => {
    const boq = computeBoq(input({ elements: els, rules, floors: [floorWithRoutes], defaultProductIds: () => ['p-socket'] }));
    expect(line(boq, `c25@${SOCKET.id}`)).toMatchObject({ quantity: 40, unit: 'm' });
    // Nakreslene kabely se v odhadu nepocitaji, potrubi ano (odhad pro nej neni).
    expect(line(boq, 'route@CYKY-J 3×2,5')).toBeUndefined();
    expect(line(boq, 'route@PPR 20')).toMatchObject({ quantity: 3, section: 'mounting' });
    expect(boq.warnings.some((w) => w.kind === 'routes_empty')).toBe(false);
    expect(line(boq, 'tube@project')).toMatchObject({ quantity: 20, unit: 'm' });
    expect(line(boq, 'clip@project')).toMatchObject({ quantity: 80, unit: 'ks' });
  });

  it('trasy: metry z nakreslených tras, odhad se vynechá, potrubí jde do montážního materiálu', () => {
    const boq = computeBoq(input({
      elements: els, rules, floors: [floorWithRoutes], defaultProductIds: () => ['p-socket'], pricing: pricing({ cableMode: 'routes' }),
    }));
    expect(boq.lines.some((l) => l.ruleId === 'c25')).toBe(false);
    // 0,2 + 0,1 + 0,1 = 0,4 normalizovane delky; 0,5 odpovida 5 m, tedy 4 m.
    expect(line(boq, 'route@CYKY-J 3×2,5')).toMatchObject({ quantity: 4, section: 'cables', unitPrice: 30, unitCost: 20, reason: 'z nakreslených tras' });
    expect(line(boq, 'route@PPR 20')).toMatchObject({ quantity: 3, section: 'mounting', missingPrice: true });
    expect(line(boq, 'tube@project')?.quantity).toBe(2);
    expect(line(boq, 'clip@project')?.quantity).toBe(8);
  });

  it('trasy bez měřítka a bez tras ohlásí důvod', () => {
    const noScale = computeBoq(input({
      elements: els, rules, pricing: pricing({ cableMode: 'routes' }), defaultProductIds: () => ['p-socket'],
      floors: [{ ...floorWithRoutes, scale: undefined }],
    }));
    expect(noScale.warnings.some((w) => w.kind === 'routes_no_scale')).toBe(true);
    expect(noScale.lines.some((l) => l.origin === 'route')).toBe(false);

    const empty = computeBoq(input({ elements: els, rules, pricing: pricing({ cableMode: 'routes' }), defaultProductIds: () => ['p-socket'] }));
    expect(empty.warnings.some((w) => w.kind === 'routes_empty')).toBe(true);
  });
});

// ----- Mnozstvi a prepsani ----------------------------------------------------

describe('computeBoq – způsoby množství a přepsání v projektu', () => {
  const els = [...elements(SOCKET.id, 17, 's'), ...elements(BOX.id, 2, 'b')];
  const rules = [
    rule('brk', { name: 'Jistič B16', trigger_kind: 'discipline', trigger_refs: ['sockets'], quantity_mode: 'per_n_pieces', per_n: 8, unit_price: 120, unit_cost: 80 }),
    rule('lid', { name: 'Víčko', trigger_kind: 'element_type', trigger_refs: ['junction_box'], unit_price: 5, unit_cost: 3 }),
    rule('small', { name: 'Drobný materiál', trigger_kind: 'project', quantity_mode: 'percent_of_material', quantity: 10, unit: 'kpl' }),
    rule('ship', { name: 'Doprava', section: 'labor', trigger_kind: 'project', quantity_mode: 'fixed', unit: 'kpl', unit_price: 800 }),
    rule('off', { name: 'Vypnuté', trigger_kind: 'project', quantity_mode: 'fixed', unit_price: 1, is_active: false }),
    rule('byproduct', { name: 'Průchodka', trigger_kind: 'product', trigger_refs: ['p-socket'], quantity: 2, unit_price: 3, unit_cost: 2 }),
    rule('circuit', { name: 'Jistič okruhu', trigger_kind: 'circuit', trigger_refs: ['electric'], unit_price: 100, unit_cost: 60 }),
  ];
  const floors: Floor[] = [{ id: 'f1', name: '1. NP', floorplanImg: null, circuits: [
    { id: 'c1', name: 'A', color: '', type: 'electric' }, { id: 'c2', name: 'B', color: '', type: 'electric' }, { id: 'c3', name: 'V', color: '', type: 'water' },
  ] }];
  const common = { elements: els, rules, floors, defaultProductIds: (id: string) => (id === SOCKET.id ? ['p-socket'] : []) };

  it('na každých N kusů, na typ značky, procento, pevně, podle produktu a okruhu', () => {
    const boq = computeBoq(input(common));
    expect(line(boq, 'brk@project')).toMatchObject({ quantity: 3, parentTypeId: null });
    expect(line(boq, `lid@${BOX.id}`)).toMatchObject({ quantity: 2, parentTypeId: BOX.id });
    expect(line(boq, 'byproduct@project')).toMatchObject({ quantity: 34 });
    expect(line(boq, 'circuit@project')).toMatchObject({ quantity: 2 });
    expect(line(boq, 'ship@project')).toMatchObject({ quantity: 1, section: 'labor' });
    expect(boq.lines.some((l) => l.ruleId === 'off')).toBe(false);
    const material = 17 * 150 + 3 * 120 + 2 * 5 + 34 * 3 + 2 * 100;
    expect(line(boq, 'small@project')).toMatchObject({ quantity: 1, unitPrice: material / 10, canOverrideQuantity: false });
    expect(boq.totals.materialSelling).toBe(material + material / 10);
    // Krabice (znacka) nema produkt, ale doplnek k ni se pocita.
    expect(boq.stats.typesWithoutProduct).toBe(1);
  });

  it('vypnutí a přepsání množství platí jen přes klíč řádku', () => {
    const boq = computeBoq(input({
      ...common,
      pricing: pricing({ overrides: { 'brk@project': { quantity: 5 }, [`lid@${BOX.id}`]: { disabled: true }, 'small@project': { quantity: 7 }, [`device@${SOCKET.id}@p-socket`]: { disabled: true, quantity: 1 } } }),
    }));
    expect(line(boq, 'brk@project')).toMatchObject({ quantity: 5, autoQuantity: 3, overridden: true });
    expect(line(boq, `lid@${BOX.id}`)).toMatchObject({ disabled: true, quantity: 2 });
    expect(line(boq, 'small@project')).toMatchObject({ quantity: 1, overridden: false });
    expect(line(boq, `device@${SOCKET.id}@p-socket`)).toMatchObject({ quantity: 17, disabled: false, overridden: false });
    const material = 17 * 150 + 5 * 120 + 34 * 3 + 2 * 100;
    expect(boq.totals.bySection.mounting.selling).toBe(5 * 120 + 34 * 3 + 2 * 100 + material / 10);
    const sections = boqToQuoteSections(boq, () => 'x');
    expect(sections.flatMap((s) => s.items).some((i) => i.name === 'Víčko')).toBe(false);
  });

  it('přepsání na stejnou hodnotu se nepočítá jako přepsané a pravidlo bez ceny se ohlásí', () => {
    const boq = computeBoq(input({
      ...common,
      rules: [rule('free', { name: 'Bez ceny', trigger_kind: 'discipline', trigger_refs: ['sockets'] })],
      pricing: pricing({ overrides: { [`free@${SOCKET.id}`]: { quantity: 17 } } }),
    }));
    expect(line(boq, `free@${SOCKET.id}`)).toMatchObject({ overridden: false, missingPrice: true });
    expect(boq.warnings.find((w) => w.kind === 'no_price')).toMatchObject({ ruleId: 'free' });
  });

  it('prázdný návrh nedá žádné řádky ani pevné položky', () => {
    const boq = computeBoq(input({ rules }));
    expect(boq.lines).toHaveLength(0);
    expect(boq.totals.selling).toBe(0);
    expect(boqToQuoteSections(boq)).toEqual([]);
  });

  it('řádky typů řadí podle oborů palety', () => {
    const boq = computeBoq(input({ elements: [...elements(LIGHT.id, 1, 'l'), ...elements(BOX.id, 1, 'b'), ...elements(SOCKET.id, 1, 's'), ...elements(SWITCH6.id, 1, 'v')] }));
    expect(boq.rows.map((r) => r.discipline)).toEqual(['sockets', 'switches', 'lights', 'distribution']);
    expect(boq.rows.map((r) => r.code)).toEqual(['Z1', 'V6', 'S1', 'R3']);
  });
});

// ----- Nastaveni a sablony ----------------------------------------------------

describe('nastavení výpočtu', () => {
  it('parseProjectPricing zahodí neplatné hodnoty', () => {
    expect(parseProjectPricing(null)).toEqual(EMPTY_PROJECT_PRICING);
    expect(parseProjectPricing('x')).toEqual(EMPTY_PROJECT_PRICING);
    const parsed = parseProjectPricing({
      seriesId: 's1', colorName: '  ', laborMode: 'weekly', hourlyRate: '650', lumpSumKind: 'percent', lumpSumValue: 'abc', cableMode: 'routes',
      overrides: { a: { disabled: true }, b: { quantity: '4' }, c: { quantity: -1 }, d: 'x', e: { disabled: false } },
    });
    expect(parsed).toEqual({
      seriesId: 's1', colorName: null, laborMode: null, hourlyRate: 650, lumpSumKind: 'percent', lumpSumValue: null, cableMode: 'routes',
      wallKind: null, heights: {},
      overrides: { a: { disabled: true }, b: { quantity: 4 } },
    });
  });

  it('parseProjectPricing čte materiál stěn, výšky a napojení na produkt', () => {
    const parsed = parseProjectPricing({
      wallKind: 'hollow', heights: { switches: '110', sockets: 30, lights: 250, data: -5, bogus: 10 },
      overrides: { a: { productId: 'p1' }, b: { productId: '' }, c: { productId: 7 } },
    });
    expect(parsed.wallKind).toBe('hollow');
    expect(parsed.heights).toEqual({ switches: 110, sockets: 30 });
    expect(parsed.overrides).toEqual({ a: { productId: 'p1' } });
    expect(parseProjectPricing({ wallKind: 'wood' }).wallKind).toBeNull();
    expect(resolvePricing(parsed, DEFAULT_ORG_PRICING).wallKind).toBe('hollow');
    expect(resolvePricing(EMPTY_PROJECT_PRICING, DEFAULT_ORG_PRICING).wallKind).toBe('masonry');
  });

  it('resolvePricing bere volbu projektu, jinak výchozí firmy', () => {
    const org = parseOrgPricing({ labor_mode: 'hourly', hourly_rate: '600', hourly_cost: 300, lump_sum_kind: 'percent', lump_sum_value: 25, cable_mode: 'routes' });
    expect(resolvePricing(EMPTY_PROJECT_PRICING, org)).toMatchObject({ laborMode: 'hourly', hourlyRate: 600, hourlyCost: 300, lumpSumKind: 'percent', lumpSumValue: 25, cableMode: 'routes' });
    expect(resolvePricing({ ...EMPTY_PROJECT_PRICING, laborMode: 'lump_sum', hourlyRate: 700, cableMode: 'estimate', lumpSumKind: 'fixed', lumpSumValue: 9000 }, org))
      .toMatchObject({ laborMode: 'lump_sum', hourlyRate: 700, cableMode: 'estimate', lumpSumKind: 'fixed', lumpSumValue: 9000 });
    expect(parseOrgPricing(undefined)).toEqual(DEFAULT_ORG_PRICING);
    expect(parseOrgPricing({ labor_mode: 'x', cable_mode: 'y' })).toMatchObject({ labor_mode: 'per_piece', cable_mode: 'estimate' });
  });

  it('roundQuantity zaokrouhluje podle jednotky', () => {
    expect(roundQuantity(2.01, 'ks')).toBe(3);
    expect(roundQuantity(3, 'ks')).toBe(3);
    expect(roundQuantity(12.34, 'm')).toBe(12.3);
    expect(roundQuantity(1.005, 'h')).toBe(1);
    expect(roundQuantity(1.256, 'h')).toBe(1.26);
    expect(roundQuantity(-1, 'ks')).toBe(0);
    expect(roundQuantity(Number.NaN, 'm')).toBe(0);
  });

  it('role rámečků a krytů', () => {
    expect(frameRoleKey(1, 'vertical')).toBe('frame_1');
    expect(frameRoleKey(2, null)).toBe('frame_2_horizontal');
    expect(frameRoleKey(3, 'vertical')).toBe('frame_3_vertical');
    expect(coverRoleKey('switch_toggle')).toBe('switch_toggle__cover');
  });
});

describe('výchozí sada pravidel', () => {
  it('má jedinečné klíče, platné sekce a platné obory', () => {
    const keys = DEFAULT_RULE_TEMPLATES.map((t) => t.template_key);
    expect(new Set(keys).size).toBe(keys.length);
    const sections = new Set(BOQ_SECTIONS.map((s) => s.id));
    const disciplines = new Set<string>(PALETTE_DISCIPLINES.map((d) => d.id));
    for (const t of DEFAULT_RULE_TEMPLATES) {
      expect(sections.has(t.section)).toBe(true);
      expect(t.section).not.toBe('devices');
      expect(t.name.length).toBeGreaterThan(2);
      expect(t.quantity).toBeGreaterThan(0);
      if (t.trigger_kind === 'discipline') for (const ref of t.trigger_refs) expect(disciplines.has(ref)).toBe(true);
      if (t.quantity_mode === 'per_n_pieces') expect(t.per_n).toBeGreaterThan(0);
      if (t.section === 'labor' && t.trigger_kind !== 'project') expect(t.time_hours).toBeGreaterThan(0);
    }
  });

  it('pokrývá všechny čtyři skupiny doplňků, kabely i práci', () => {
    const groups = new Set(DEFAULT_RULE_TEMPLATES.map((t) => t.group));
    expect([...groups]).toEqual(['Krabice a svorky', 'Trubky, lišty, úložný materiál', 'Rozvaděč a jištění', 'Kabely', 'Drobný materiál, doprava, revize', 'Práce']);
  });

  it('missingTemplates vrací jen nenačtené', () => {
    expect(missingTemplates([])).toHaveLength(DEFAULT_RULE_TEMPLATES.length);
    const rest = missingTemplates([{ template_key: 'box_device' }, { template_key: null }, { template_key: 'transport' }]);
    expect(rest).toHaveLength(DEFAULT_RULE_TEMPLATES.length - 2);
    expect(rest.some((t) => t.template_key === 'box_device')).toBe(false);
  });

  it('výchozí sada dá na zkušebním návrhu řádky ve všech sekcích kromě rámečků', () => {
    const rules = DEFAULT_RULE_TEMPLATES.map((t, i) => rule(`r${i}`, { ...t, sort_order: i, unit_price: 10, unit_cost: 5 }));
    const boq = computeBoq(input({
      elements: [...elements(SOCKET.id, 10, 's'), ...elements(SWITCH6.id, 4, 'v'), ...elements(LIGHT.id, 6, 'l')],
      rules,
      defaultProductIds: () => ['p-other'],
    }));
    expect(boq.totals.bySection.mounting.count).toBeGreaterThan(5);
    expect(boq.totals.bySection.cables.count).toBeGreaterThan(1);
    expect(boq.totals.bySection.labor.count).toBeGreaterThan(3);
    expect(boq.warnings.filter((w) => w.kind === 'no_price')).toHaveLength(0);
  });
});

describe('popisy pravidel', () => {
  it('describeTrigger', () => {
    expect(describeTrigger({ trigger_kind: 'discipline', trigger_refs: ['sockets', 'lights'] })).toBe('Obor: Zásuvky a vývody, Světla');
    expect(describeTrigger({ trigger_kind: 'discipline', trigger_refs: [] })).toBe('Každá značka');
    expect(describeTrigger({ trigger_kind: 'element_type', trigger_refs: ['junction_box', 'x'] }, { typeName: (s) => (s === 'junction_box' ? 'Krabice' : undefined) })).toBe('Značka: Krabice, x');
    expect(describeTrigger({ trigger_kind: 'product', trigger_refs: ['p1'] }, { productName: () => 'Kamera' })).toBe('Produkt: Kamera');
    expect(describeTrigger({ trigger_kind: 'project', trigger_refs: [] })).toBe('Celý projekt');
  });

  it('describeQuantity', () => {
    expect(describeQuantity({ quantity_mode: 'per_piece', quantity: 8, per_n: null, unit: 'm' })).toBe('8 m na kus');
    expect(describeQuantity({ quantity_mode: 'per_n_pieces', quantity: 1, per_n: 8, unit: 'ks' })).toBe('1 ks na každých 8 ks');
    expect(describeQuantity({ quantity_mode: 'per_meter', quantity: 0.3, per_n: null, unit: 'm' })).toBe('0,3 m na metr kabelu');
    expect(describeQuantity({ quantity_mode: 'percent_of_material', quantity: 3, per_n: null, unit: 'kpl' })).toBe('3 % z ceny materiálu');
    expect(describeQuantity({ quantity_mode: 'fixed', quantity: 1, per_n: null, unit: 'kpl' })).toBe('1 kpl pevně');
  });

  it('ruleHasPrice a rulesForType', () => {
    const lookup = { hasProduct: (id: string) => id === 'p1', hasMaterial: (id: string) => id === 'm1' };
    expect(ruleHasPrice(rule('a', {}), lookup)).toBe(false);
    expect(ruleHasPrice(rule('a', { unit_price: 5 }), lookup)).toBe(true);
    expect(ruleHasPrice(rule('a', { product_id: 'p1' }), lookup)).toBe(true);
    expect(ruleHasPrice(rule('a', { product_id: 'gone' }), lookup)).toBe(false);
    expect(ruleHasPrice(rule('a', { material_id: 'm1' }), lookup)).toBe(true);
    expect(ruleHasPrice(rule('a', { quantity_mode: 'percent_of_material' }), lookup)).toBe(true);
    expect(ruleHasPrice(rule('a', { section: 'labor', time_hours: 0.25 }), lookup)).toBe(true);

    const rules = [
      rule('d', { trigger_kind: 'discipline', trigger_refs: ['sockets'] }),
      rule('t', { trigger_kind: 'element_type', trigger_refs: ['outlet_single'] }),
      rule('o', { trigger_kind: 'element_type', trigger_refs: ['light_ceiling'] }),
      rule('p', { trigger_kind: 'project' }),
    ];
    expect(rulesForType(rules, SOCKET).map((r) => r.id)).toEqual(['d', 't']);
  });
});

// ----- Krabice podle steny a napojeni na produkt -----------------------------

describe('krabice podle stěny', () => {
  const P_BOX = product('p-box', 'Krabice KU 68', 12, 7);
  const P_HOLLOW1 = product('p-h1', 'Krabice do SDK 1×', 30, 20);
  const P_HOLLOW3 = product('p-h3', 'Krabice do SDK 3×', 80, 55);
  const P_FIRE = product('p-fire', 'Krabice protipožární', 250, 180);
  const products = [...PRODUCTS, P_BOX, P_HOLLOW1, P_HOLLOW3, P_FIRE];
  const boxRule = (extra: Partial<PricingRule> = {}) => rule('box', {
    name: 'Přístrojová krabice', trigger_kind: 'discipline', trigger_refs: ['sockets', 'switches'], product_id: 'p-box',
    condition: {
      by_wall: true,
      variants: [
        { wall: 'hollow', gang: 1, product_id: 'p-h1' },
        { wall: 'hollow', gang: 3, product_id: 'p-h3' },
        { wall: 'fire', gang: 1, product_id: 'p-fire' },
      ],
    },
    ...extra,
  });
  const group = (id: string, size: number, members: string[]): BoqGroup => ({
    id, frame_size: size, orientation: 'horizontal', design_series_id: null, color_name: null,
    slots: members.map((element_id) => ({ element_id })),
  });

  it('bez nakreslených stěn platí zděná stěna a řádek zůstává jako dřív', () => {
    const boq = computeBoq(input({ products, elements: elements(SOCKET.id, 4, 's'), rules: [boxRule()] }));
    const box = line(boq, `box@${SOCKET.id}`);
    expect(box).toMatchObject({ name: 'Krabice KU 68', quantity: 4, unitPrice: 12, productId: 'p-box' });
    expect(box?.reason).toContain('zděná stěna');
    expect(boq.lines.filter((l) => l.ruleId === 'box')).toHaveLength(1);
    expect(boq.warnings.some((w) => w.kind === 'box_no_variant')).toBe(false);
  });

  it('značky u nakreslené stěny dostanou krabici podle jejího materiálu', () => {
    const boq = computeBoq(input({
      products,
      elements: [
        ...elements(SOCKET.id, 3, 's'),
        ...elements(SOCKET.id, 2, 'h', { wallKind: 'hollow' }),
        ...elements(SWITCH6.id, 1, 'f', { wallKind: 'fire' }),
      ],
      rules: [boxRule()],
    }));
    expect(line(boq, `box@${SOCKET.id}`)).toMatchObject({ quantity: 3, productId: 'p-box' });
    expect(line(boq, `box@${SOCKET.id}@hollow`)).toMatchObject({ name: 'Krabice do SDK 1×', quantity: 2, unitPrice: 30, productId: 'p-h1' });
    expect(line(boq, `box@${SWITCH6.id}@fire`)).toMatchObject({ name: 'Krabice protipožární', quantity: 1, productId: 'p-fire' });
    // Řádky zůstávají pod svou značkou.
    expect(line(boq, `box@${SOCKET.id}@hollow`)?.parentTypeId).toBe(SOCKET.id);
  });

  it('výchozí materiál stěn projektu platí pro značky mimo nakreslené stěny', () => {
    const boq = computeBoq(input({
      products, pricing: pricing({ wallKind: 'hollow' }),
      elements: [...elements(SOCKET.id, 3, 's'), ...elements(SOCKET.id, 1, 'm', { wallKind: 'masonry' })],
      rules: [boxRule()],
    }));
    expect(line(boq, `box@${SOCKET.id}@hollow`)).toMatchObject({ quantity: 3, productId: 'p-h1' });
    expect(line(boq, `box@${SOCKET.id}`)).toMatchObject({ quantity: 1, productId: 'p-box' });
  });

  it('vícerámeček v duté stěně dostane jednu vícenásobnou krabici', () => {
    const boq = computeBoq(input({
      products, pricing: pricing({ wallKind: 'hollow' }),
      elements: [...elements(SOCKET.id, 5, 's'), ...elements(SWITCH6.id, 2, 'w')],
      groups: [group('g3', 3, ['s1', 's2', 'w1']), group('g2', 2, ['s3', 'w2'])],
      rules: [boxRule()],
    }));
    // Trojrámeček má trojnásobnou krabici; dvojnásobná v pravidle není, proto dvě jednoduché.
    expect(line(boq, 'box@gang3@hollow')).toMatchObject({ name: 'Krabice do SDK 3×', quantity: 1, unitPrice: 80, parentTypeId: null });
    expect(line(boq, `box@${SOCKET.id}@hollow`)).toMatchObject({ quantity: 3 });
    expect(line(boq, `box@${SWITCH6.id}@hollow`)).toMatchObject({ quantity: 1 });
    const boxes = boq.lines.filter((l) => l.ruleId === 'box');
    expect(boxes.reduce((sum, l) => sum + l.quantity, 0)).toBe(5);
  });

  it('vícerámeček ve zděné stěně počítá krabici na každý přístroj', () => {
    const boq = computeBoq(input({
      products,
      elements: elements(SOCKET.id, 3, 's'),
      groups: [group('g3', 3, ['s1', 's2', 's3'])],
      rules: [boxRule()],
    }));
    expect(line(boq, `box@${SOCKET.id}`)).toMatchObject({ quantity: 3, productId: 'p-box' });
    expect(line(boq, 'box@gang3@masonry')).toBeUndefined();
  });

  it('druh bez produktu se počítá výchozí položkou a výkaz na to upozorní', () => {
    const boq = computeBoq(input({
      products,
      elements: elements(SOCKET.id, 2, 'a', { wallKind: 'airtight' }),
      rules: [boxRule()],
    }));
    const box = line(boq, `box@${SOCKET.id}@airtight`);
    expect(box).toMatchObject({ name: 'Přístrojová krabice – těsná do zdi', quantity: 2, unitPrice: 12, productId: null });
    expect(boq.warnings.find((w) => w.kind === 'box_no_variant')).toMatchObject({ ruleId: 'box', severity: 'warning' });
  });

  it('pravidlo bez volby podle stěny se stěnami neřídí; krabice z výchozí sady ano', () => {
    const plain = rule('plain', { trigger_kind: 'discipline', trigger_refs: ['sockets'], unit_price: 5 });
    const boq = computeBoq(input({ products, elements: elements(SOCKET.id, 2, 'h', { wallKind: 'hollow' }), rules: [plain] }));
    expect(line(boq, `plain@${SOCKET.id}`)).toMatchObject({ quantity: 2 });
    expect(boq.lines.filter((l) => l.ruleId === 'plain')).toHaveLength(1);

    expect(ruleByWall(plain)).toBe(false);
    expect(ruleByWall(rule('t', { template_key: 'box_device', trigger_kind: 'discipline' }))).toBe(true);
    expect(ruleByWall(rule('t', { template_key: 'box_device', trigger_kind: 'discipline', condition: { by_wall: false } }))).toBe(false);
    expect(ruleByWall(rule('t', { condition: { by_wall: true }, section: 'labor' }))).toBe(false);
    expect(ruleByWall(rule('t', { condition: { by_wall: true }, quantity_mode: 'per_n_pieces' }))).toBe(false);
    expect(DEFAULT_RULE_TEMPLATES.find((t) => t.template_key === 'box_device')?.condition).toEqual({ by_wall: true });
  });

  it('parseRuleCondition zahodí neplatné a zdvojené varianty', () => {
    expect(parseRuleCondition(null)).toBeNull();
    expect(parseRuleCondition({})).toBeNull();
    expect(parseRuleCondition({ by_wall: false })).toEqual({ by_wall: false });
    expect(parseRuleCondition({
      by_wall: true,
      variants: [
        { wall: 'hollow', gang: 2, product_id: 'a' },
        { wall: 'hollow', gang: 2, product_id: 'b' },
        { wall: 'wood', gang: 1, product_id: 'c' },
        { wall: 'fire', gang: 6, product_id: 'd' },
        { wall: 'fire', gang: 1, product_id: '' },
        'x',
      ],
    })).toEqual({ by_wall: true, variants: [{ wall: 'hollow', gang: 2, product_id: 'a' }] });
    expect(parsePricingRule({ id: 'r', condition: { by_wall: true } }).condition).toEqual({ by_wall: true });
    expect(parsePricingRule({ id: 'r' }).condition).toBeNull();
  });
});

describe('napojení doplňku na produkt v projektu', () => {
  const P_CABLE = product('p-cable', 'CYKY-J 3×2,5 buben', 28, 19);
  const products = [...PRODUCTS, P_CABLE];
  const cableRule = rule('cable', { name: 'Kabel CYKY-J 3×2,5', section: 'cables', trigger_kind: 'discipline', trigger_refs: ['sockets'], quantity: 8, unit: 'm' });
  const laborRule = rule('labor', { name: 'Montáž', section: 'labor', trigger_kind: 'discipline', trigger_refs: ['sockets'], unit_price: 100 });
  const key = `cable@${SOCKET.id}`;

  it('řádek bez ceny jde napojit a vezme si název a ceny z katalogu', () => {
    const before = computeBoq(input({ products, elements: elements(SOCKET.id, 2, 's'), rules: [cableRule, laborRule] }));
    expect(line(before, key)).toMatchObject({ canLinkProduct: true, overrideProductId: null, missingPrice: true, quantity: 16 });
    expect(line(before, `labor@${SOCKET.id}`)?.canLinkProduct).toBe(false);
    expect(before.lines.find((l) => l.origin === 'device')?.canLinkProduct ?? false).toBe(false);

    const after = computeBoq(input({
      products, elements: elements(SOCKET.id, 2, 's'), rules: [cableRule],
      pricing: pricing({ overrides: { [key]: { productId: 'p-cable', quantity: 20 } } }),
    }));
    expect(line(after, key)).toMatchObject({
      name: 'CYKY-J 3×2,5 buben', unit: 'm', unitPrice: 28, unitCost: 19, productId: 'p-cable', overrideProductId: 'p-cable',
      quantity: 20, overridden: true, missingPrice: false,
    });
    expect(after.warnings.some((w) => w.kind === 'no_price')).toBe(false);
    const quoteItem = boqToQuoteSections(after, () => 'id').find((s) => s.name === 'Kabely')?.items[0];
    expect(quoteItem).toMatchObject({ name: 'CYKY-J 3×2,5 buben', productId: 'p-cable', quantity: 20, sellingPrice: 28 });
  });

  it('napojení na produkt, který už v katalogu není, se nepoužije', () => {
    const boq = computeBoq(input({
      products, elements: elements(SOCKET.id, 1, 's'), rules: [cableRule],
      pricing: pricing({ overrides: { [key]: { productId: 'gone' } } }),
    }));
    expect(line(boq, key)).toMatchObject({ name: 'Kabel CYKY-J 3×2,5', overrideProductId: null, productId: null });
  });
});
