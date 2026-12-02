import { describe, it, expect, vi } from 'vitest';

vi.mock('../supabase', () => ({ supabase: {} }));

import type { DesignElementType } from '../../types/designElements';
import type { Floor } from '../../hooks/useProjectState';
import {
  PALETTE_DISCIPLINES,
  countByDiscipline,
  disciplineName,
  disciplineOf,
  inkColor,
  legendCodeOf,
  paletteTypes,
  symbolForType,
} from '../designDisciplines';
import {
  DESIGN_FORMAT_VERSION,
  createFloor,
  detectDesignFormat,
  isNewFormatVersion,
  legacyDesignHasContent,
  newFormatVersionMarker,
  onActiveFloors,
  onFloors,
  parseLegacyFloors,
  parseStoredFloors,
  snapshotElements,
  toStoredFloors,
} from '../projectFloors';
import { buildLegend, buildPrintHtml } from '../floorplanPrint';
import { getWallFacingRotation } from '../../components/catalog/floorplan/geometry';

let seq = 0;
function makeType(overrides: Partial<DesignElementType> & { slug: string }): DesignElementType {
  seq += 1;
  return {
    id: `type-${seq}`,
    org_id: null,
    name: overrides.slug,
    category: 'elektro',
    subcategory: null,
    icon: null,
    default_params: {},
    sort_order: seq,
    created_at: '',
    updated_at: '',
    ...overrides,
  } as DesignElementType;
}

describe('obory palety', () => {
  it('typ z knihovny značek má obor a kód podle knihovny', () => {
    const outlet = makeType({ slug: 'outlet_double', name: 'Zásuvka dvojitá', subcategory: 'sockets' });
    expect(symbolForType(outlet)?.key).toBe('outlet_double');
    expect(disciplineOf(outlet)).toBe('sockets');
    expect(legendCodeOf(outlet)).toBe('Z2');
  });

  it('hlásič EPS patří do požární signalizace, i když je v kategorii zabezpečení', () => {
    const smoke = makeType({ slug: 'fire_smoke', category: 'eps', subcategory: 'fire' });
    expect(disciplineOf(smoke)).toBe('fire');
  });

  it('prvky Loxone mají vlastní obor hned za spínači a kódy L', () => {
    const touch = makeType({ slug: 'loxone_touch', name: 'Loxone Touch', category: 'smart', subcategory: 'loxone' });
    const detector = makeType({ slug: 'loxone_smoke_presence', category: 'smart', subcategory: 'loxone' });
    expect(disciplineOf(touch)).toBe('loxone');
    expect(legendCodeOf(touch)).toBe('L1');
    expect(disciplineOf(detector)).toBe('loxone');
    expect(legendCodeOf(detector)).toBe('L11');
    expect(disciplineName('loxone')).toBe('Loxone');
    const order = PALETTE_DISCIPLINES.map((d) => d.id);
    expect(order.indexOf('loxone')).toBe(order.indexOf('switches') + 1);
  });

  it('starší slug kreslí značku přes alias (TV zásuvka = anténní zásuvka)', () => {
    const tv = makeType({ slug: 'tv_outlet', category: 'data', subcategory: 'av' });
    expect(symbolForType(tv)?.key).toBe('outlet_antenna');
  });

  it('nastavení z databáze má přednost před knihovnou', () => {
    const custom = makeType({ slug: 'outlet_single', discipline: 'data', legend_code: ' X9 ', symbol_key: 'data_rj45' });
    expect(disciplineOf(custom)).toBe('data');
    expect(legendCodeOf(custom)).toBe('X9');
    expect(symbolForType(custom)?.key).toBe('data_rj45');
  });

  it('neznámý obor z databáze se ignoruje', () => {
    const odd = makeType({ slug: 'outlet_single', discipline: 'neexistuje' });
    expect(disciplineOf(odd)).toBe('sockets');
  });

  it('typ bez značky se zařadí podle kategorie a dostane zkratku názvu', () => {
    const radiator = makeType({ slug: 'radiator', name: 'Radiátor deskový', category: 'hvac', subcategory: 'heating' });
    expect(symbolForType(radiator)).toBeUndefined();
    expect(disciplineOf(radiator)).toBe('hvac_water');
    expect(legendCodeOf(radiator).length).toBeGreaterThan(0);

    const elektroBezPodkategorie = makeType({ slug: 'vlastni_prvek', name: 'Vlastní prvek' });
    expect(disciplineOf(elektroBezPodkategorie)).toBe('other');
    const smart = makeType({ slug: 'smart_hub', category: 'smart' });
    expect(disciplineOf(smart)).toBe('other');
  });

  it('každý obor má český název', () => {
    for (const d of PALETTE_DISCIPLINES) expect(disciplineName(d.id)).toBe(d.name);
  });
});

describe('inkColor', () => {
  it('ztmaví barvu kategorie pro bílý výkres a poradí si s krátkým zápisem', () => {
    expect(inkColor('#ffffff', 0.5)).toBe('#808080');
    expect(inkColor('#3b82f6')).toBe('#2858a7');
    expect(inkColor('fff', 0.5)).toBe('#808080');
  });

  it('neplatná nebo chybějící barva dá výchozí tmavou', () => {
    expect(inkColor(undefined)).toBe('#0f172a');
    expect(inkColor('')).toBe('#0f172a');
    expect(inkColor('red; background: url(x)')).toBe('#0f172a');
  });
});

describe('paletteTypes', () => {
  it('ze dvou typů se stejnou značkou nechá ten, jehož slug je klíčem značky', () => {
    const antenna = makeType({ slug: 'outlet_antenna' });
    const tv = makeType({ slug: 'tv_outlet', category: 'data' });
    const result = paletteTypes([tv, antenna]);
    expect(result.map((t) => t.slug)).toEqual(['outlet_antenna']);
  });

  it('typ firmy má přednost před společným', () => {
    const shared = makeType({ slug: 'outlet_single' });
    const own = makeType({ slug: 'outlet_single', org_id: 'org-1', name: 'Naše zásuvka' });
    expect(paletteTypes([shared, own]).map((t) => t.name)).toEqual(['Naše zásuvka']);
  });

  it('vypnutý typ se nenabízí, ale použitý v projektu zůstává', () => {
    const off = makeType({ slug: 'outlet_usb', is_active: false });
    const on = makeType({ slug: 'outlet_triple' });
    expect(paletteTypes([off, on]).map((t) => t.slug)).toEqual(['outlet_triple']);
    expect(paletteTypes([off, on], new Set([off.id])).map((t) => t.slug)).toEqual(['outlet_usb', 'outlet_triple']);
  });

  it('typy bez kreslené značky se nikdy neslučují', () => {
    const a = makeType({ slug: 'radiator', category: 'hvac' });
    const b = makeType({ slug: 'radiator_towel', category: 'hvac' });
    expect(paletteTypes([a, b])).toHaveLength(2);
  });

  it('duplicitní typ použitý v projektu zůstane vedle hlavního', () => {
    const antenna = makeType({ slug: 'outlet_antenna' });
    const tv = makeType({ slug: 'tv_outlet', category: 'data' });
    expect(paletteTypes([tv, antenna], new Set([tv.id]))).toHaveLength(2);
  });
});

describe('countByDiscipline', () => {
  it('sčítá kusy po oborech v pořadí palety a vynechá nuly i neznámé typy', () => {
    const light = makeType({ slug: 'light_ceiling', subcategory: 'lighting' });
    const outlet = makeType({ slug: 'outlet_single', subcategory: 'sockets' });
    const byId = new Map([[light.id, light], [outlet.id, outlet]]);
    const result = countByDiscipline(
      [
        { element_type_id: light.id, quantity: 2 },
        { element_type_id: outlet.id, quantity: 1 },
        { element_type_id: outlet.id, quantity: 0 },
        { element_type_id: 'smazany-typ', quantity: 5 },
      ],
      (id) => byId.get(id),
    );
    expect(result).toEqual([
      { id: 'sockets', name: disciplineName('sockets'), count: 2 },
      { id: 'lights', name: disciplineName('lights'), count: 2 },
    ]);
  });
});

describe('patra nového návrhu', () => {
  it('nové patro má jedinečné id a žádný obrázek', () => {
    const a = createFloor('1. NP');
    const b = createFloor('2. NP');
    expect(a.id).not.toBe(b.id);
    expect(a.floorplanImg).toBeNull();
    expect(a.name).toBe('1. NP');
  });

  it('do databáze se obrázek neukládá, cesta k němu ano', () => {
    const floor: Floor = { ...createFloor('1. NP'), floorplanImg: 'data:image/png;base64,AAAA', imagePath: 'floorplans/p/a.png' };
    const stored = toStoredFloors([floor]);
    expect(stored[0]).not.toHaveProperty('floorplanImg');
    expect(stored[0].imagePath).toBe('floorplans/p/a.png');
    expect(JSON.stringify(stored)).not.toContain('base64');
  });

  it('parseStoredFloors rozliší „návrh neexistuje" od prázdného návrhu', () => {
    expect(parseStoredFloors(null)).toBeNull();
    expect(parseStoredFloors(undefined)).toBeNull();
    expect(parseStoredFloors('[]')).toBeNull();
    expect(parseStoredFloors([])).toEqual([]);
  });

  it('parseStoredFloors zahodí poškozené položky a doplní název', () => {
    const floors = parseStoredFloors([
      { id: 'a', name: '1. NP', imagePath: 'x.jpg', floorplanImg: 'data:zbytek' },
      { id: 'b', name: '   ' },
      { name: 'bez id' },
      null,
      'text',
    ]);
    expect(floors?.map((f) => f.id)).toEqual(['a', 'b']);
    expect(floors?.[0].floorplanImg).toBeNull();
    expect(floors?.[0].imagePath).toBe('x.jpg');
    expect(floors?.[1].name).toBe('Patro');
  });

  it('původní návrh: pole pater, jediný obrázek, nebo nic', () => {
    expect(parseLegacyFloors('')).toBeNull();
    expect(parseLegacyFloors(null)).toBeNull();
    expect(parseLegacyFloors('data:image/png;base64,AAAA')).toBe('data:image/png;base64,AAAA');
    expect(parseLegacyFloors(JSON.stringify([{ id: 'floor-1', name: 'Přízemí' }]))).toEqual([{ id: 'floor-1', name: 'Přízemí' }]);
  });

  it('původní návrh „má obsah", jen když v něm něco je', () => {
    const emptyFloors = JSON.stringify([{ id: 'floor-1', name: '1. NP', floorplanImg: null, rooms: [] }]);
    expect(legacyDesignHasContent(emptyFloors, {})).toBe(false);
    expect(legacyDesignHasContent(null, null)).toBe(false);
    expect(legacyDesignHasContent(emptyFloors, { p1: { placements: [] } })).toBe(false);
    expect(legacyDesignHasContent(emptyFloors, { p1: { placements: [{ id: 'x' }] } })).toBe(true);
    expect(legacyDesignHasContent(JSON.stringify([{ id: 'f', name: 'A', floorplanImg: 'data:x' }]), {})).toBe(true);
    expect(legacyDesignHasContent(JSON.stringify([{ id: 'f', name: 'A', rooms: [{ id: 'r' }] }]), {})).toBe(true);
    expect(legacyDesignHasContent('data:image/png;base64,AAAA', null)).toBe(true);
  });

  it('formát návrhu: nový má přednost, prázdný projekt začíná v novém', () => {
    const legacyUrl = JSON.stringify([{ id: 'f', name: 'A', floorplanImg: 'data:x' }]);
    expect(detectDesignFormat({ design_floors: [], floorplan_url: legacyUrl })).toBe('new');
    expect(detectDesignFormat({ design_floors: null, floorplan_url: legacyUrl })).toBe('legacy');
    expect(detectDesignFormat({ design_floors: null, floorplan_url: '', selection_data: {} })).toBe('new');
    expect(detectDesignFormat({})).toBe('new');
  });

  it('značky se dělí podle pater', () => {
    const items = [
      { id: 1, floor_id: 'new-1' },
      { id: 2, floor_id: 'floor-1' },
      { id: 3, floor_id: null },
    ];
    expect(onFloors(items, [{ id: 'new-1' }]).map((i) => i.id)).toEqual([1]);
    expect(onActiveFloors(items, null).map((i) => i.id)).toEqual([1, 2, 3]);
    expect(onActiveFloors(items, new Set(['new-1'])).map((i) => i.id)).toEqual([1]);
    expect(onActiveFloors(items, new Set())).toEqual([]);
  });
});

describe('snímky verzí', () => {
  it('pozná verzi nového návrhu podle značky formátu', () => {
    expect(newFormatVersionMarker()).toEqual({ __designFormat: DESIGN_FORMAT_VERSION });
    expect(isNewFormatVersion({ ...newFormatVersionMarker(), elements: [] })).toBe(true);
    expect(isNewFormatVersion({ 'product-1': { placements: [] } })).toBe(false);
    expect(isNewFormatVersion(null)).toBe(false);
    expect(isNewFormatVersion({ __designFormat: 1 })).toBe(false);
  });

  it('ze snímku vrátí jen platné značky', () => {
    const snapshot = { ...newFormatVersionMarker(), elements: [{ id: 'a', x: 0.1 }, { x: 0.2 }, null, 'text', { id: 7 }] };
    expect(snapshotElements(snapshot)).toEqual([{ id: 'a', x: 0.1 }]);
    expect(snapshotElements({ elements: [{ id: 'a' }] })).toEqual([]);
    expect(snapshotElements({ ...newFormatVersionMarker() })).toEqual([]);
  });
});

describe('getWallFacingRotation', () => {
  const room = { id: 'r', points: [{ x: 0.2, y: 0.2 }, { x: 0.8, y: 0.2 }, { x: 0.8, y: 0.8 }, { x: 0.2, y: 0.8 }] };

  it('značka u stěny se otočí zády ke stěně', () => {
    expect(getWallFacingRotation({ x: 0.5, y: 0.22 }, [room])).toBe(0);
    expect(getWallFacingRotation({ x: 0.78, y: 0.5 }, [room])).toBe(90);
    expect(getWallFacingRotation({ x: 0.5, y: 0.78 }, [room])).toBe(180);
    expect(getWallFacingRotation({ x: 0.22, y: 0.5 }, [room])).toBe(270);
  });

  it('značka přesně na stěně se řídí středem místnosti', () => {
    expect(getWallFacingRotation({ x: 0.5, y: 0.2 }, [room])).toBe(0);
    expect(getWallFacingRotation({ x: 0.8, y: 0.5 }, [room])).toBe(90);
  });

  it('daleko od stěn nebo bez místností vrací null', () => {
    expect(getWallFacingRotation({ x: 0.5, y: 0.5 }, [room])).toBeNull();
    expect(getWallFacingRotation({ x: 0.5, y: 0.22 }, [])).toBeNull();
    expect(getWallFacingRotation({ x: 0.5, y: 0.22 }, [{ id: 'x', points: [{ x: 0.1, y: 0.1 }] }])).toBeNull();
  });

  it('šikmá stěna respektuje poměr stran obrázku', () => {
    const diagonal = { id: 'd', points: [{ x: 0.2, y: 0.2 }, { x: 0.6, y: 0.6 }, { x: 0.2, y: 0.6 }] };
    // Bod uvnitř místnosti těsně pod šikmou stěnou: stěna je vpravo nahoře.
    const square = getWallFacingRotation({ x: 0.39, y: 0.41 }, [diagonal], 1);
    const wide = getWallFacingRotation({ x: 0.39, y: 0.41 }, [diagonal], 2);
    expect(square).toBe(45);
    // Z druhé strany téže stěny míří značka opačně.
    expect(getWallFacingRotation({ x: 0.41, y: 0.39 }, [diagonal], 1)).toBe(225);
    expect(wide).not.toBe(square);
    expect(wide).toBeGreaterThan(0);
    expect(wide).toBeLessThan(45);
  });
});

describe('legenda a tisk půdorysu', () => {
  const outlet = makeType({ slug: 'outlet_double', name: 'Zásuvka dvojitá', subcategory: 'sockets' });
  const light = makeType({ slug: 'light_ceiling', name: 'Svítidlo stropní', subcategory: 'lighting' });
  const radiator = makeType({ slug: 'radiator', name: 'Radiátor <script>', category: 'hvac' });
  const types = new Map([outlet, light, radiator].map((t) => [t.id, t]));
  const el = (id: string, type: DesignElementType, floor: string | null, quantity = 1, x = 0.5, y = 0.5) => ({
    id, element_type_id: type.id, floor_id: floor, x, y, rotation: 0, quantity, note: null, mounting_height: null,
  });
  const elements = [
    el('1', light, 'f1'),
    el('2', outlet, 'f1', 2),
    el('3', outlet, 'f2'),
    el('4', radiator, 'f2'),
    el('5', outlet, 'jine-patro', 9),
    el('6', outlet, null, 9),
    { ...el('7', outlet, 'f1'), element_type_id: 'smazany-typ' },
  ];
  const getType = (e: { element_type_id: string }) => types.get(e.element_type_id);
  const floors = [
    { id: 'f1', name: '1. NP', floorplanImg: 'data:image/png;base64,AAAA' },
    { id: 'f2', name: '2. NP <b>', floorplanImg: 'data:image/png;base64,BBBB' },
  ];

  it('legenda má řádek na typ, počty po patrech a pořadí podle oboru', () => {
    const legend = buildLegend(floors, elements, getType);
    expect(legend.map((r) => r.name)).toEqual(['Zásuvka dvojitá', 'Svítidlo stropní', 'Radiátor <script>']);
    const outletRow = legend[0];
    expect(outletRow.code).toBe('Z2');
    expect(outletRow.perFloor).toEqual({ f1: 2, f2: 1 });
    expect(outletRow.total).toBe(3);
    expect(legend[2].discipline).toBe('hvac_water');
    expect(legend[2].svg.length).toBeGreaterThan(0);
  });

  it('nebezpečná barva se nahradí výchozí', () => {
    const legend = buildLegend(floors, elements, getType, (type) => (type.id === outlet.id ? 'red;background:url(x)' : '#3b82f6'));
    expect(legend[0].color).toBe('#0f172a');
    expect(legend[1].color).toBe('#3b82f6');
  });

  it('tiskový dokument obsahuje patra, značky, legendu a ošetří HTML', () => {
    const html = buildPrintHtml({
      title: 'Rodinný dům <Novákovi>',
      client: 'Jan & Jana',
      floors,
      elements,
      getType,
      date: new Date(2026, 11, 2),
    });
    expect(html).toContain('<!DOCTYPE html>');
    expect(html).toContain('Rodinný dům &lt;Novákovi&gt;');
    expect(html).toContain('Jan &amp; Jana');
    expect(html).toContain('2. NP &lt;b&gt;');
    expect(html).not.toContain('Radiátor <script>');
    expect(html).toContain('Radiátor &lt;script&gt;');
    expect(html).toContain('data:image/png;base64,AAAA');
    expect(html).toContain('Zásuvka dvojitá');
    expect(html).toContain('Z2');
    expect(html.match(/class="page/g)?.length).toBeGreaterThanOrEqual(2);
  });

  it('patro bez podkladu nemá vlastní stranu', () => {
    const html = buildPrintHtml({
      title: 'Projekt',
      floors: [floors[0], { id: 'f2', name: 'Bez podkladu', floorplanImg: null }],
      elements,
      getType,
    });
    expect(html).toContain('data:image/png;base64,AAAA');
    expect(html).not.toContain('data:image/png;base64,BBBB');
  });
});
