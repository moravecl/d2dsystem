import { describe, it, expect } from 'vitest';

import type { DesignElementType } from '../../types/designElements';
import { getSymbol } from '../floorplanSymbols';
import {
  DESIGN_MARK_WIDTH,
  buildMarkLegend,
  markDrawingOf,
  markInkColor,
  overlayMarkSvg,
  standaloneMarkSvg,
} from '../designMarks';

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
    layer: null,
    default_params: {},
    sort_order: seq,
    created_at: '',
    updated_at: '',
    ...overrides,
  };
}

const LIGHTBULB_PATH = 'M9 18h6M10 22h4M12 2a7 7 0 0 0-4 12.7V16h8v-1.3A7 7 0 0 0 12 2z';

describe('kresba značky pro export', () => {
  it('typ se značkou v knihovně kreslí značku z knihovny, ne původní ikonu', () => {
    const light = makeType({ slug: 'light_ceiling', name: 'Světlo stropní', icon: 'lightbulb' });
    const drawing = markDrawingOf(light, LIGHTBULB_PATH);
    expect(drawing.box).toBe(48);
    expect(drawing.inner).toBe(getSymbol('light_ceiling')?.svg);
    expect(drawing.inner).not.toContain(LIGHTBULB_PATH);
  });

  it('značka se najde i přes symbol_key', () => {
    const custom = makeType({ slug: 'moje-zasuvka', symbol_key: 'outlet_single', name: 'Zásuvka' });
    expect(markDrawingOf(custom).inner).toBe(getSymbol('outlet_single')?.svg);
  });

  it('typ bez značky použije původní ikonu, bez ikony obdélník se zkratkou', () => {
    const radiator = makeType({ slug: 'radiator', name: 'Radiátor', category: 'hvac', icon: 'heater' });
    const withIcon = markDrawingOf(radiator, 'M4 4h16v16H4z');
    expect(withIcon.box).toBe(24);
    expect(withIcon.inner).toBe('<path d="M4 4h16v16H4z"/>');

    const generic = markDrawingOf(radiator, null);
    expect(generic.box).toBe(48);
    expect(generic.inner).toContain('RAD');
  });

  it('podezřelá cesta ikony se nepoužije', () => {
    const radiator = makeType({ slug: 'radiator', name: 'Radiátor', category: 'hvac' });
    const drawing = markDrawingOf(radiator, 'M0 0"/><script>alert(1)</script>');
    expect(drawing.box).toBe(48);
    expect(drawing.inner).not.toContain('script');
  });
});

describe('značka v překryvu půdorysu', () => {
  const drawing = markDrawingOf(makeType({ slug: 'outlet_single', name: 'Zásuvka' }));

  it('na obrázku vyjde čtvercová: výška se násobí poměrem stran', () => {
    const svg = overlayMarkSvg({ drawing, x: 0.5, y: 0.5, width: 0.03, aspect: 1.5, color: '#92400e' });
    expect(svg).toContain('width="0.03"');
    expect(svg).toContain('height="0.045"');
    expect(svg).toContain('x="0.485"');
    expect(svg).toContain('y="0.4775"');
    expect(svg).toContain('preserveAspectRatio="none"');
    expect(svg).toContain('viewBox="0 0 48 48"');
  });

  it('barva se propíše místo currentColor a značka má bílý podklad', () => {
    const usb = markDrawingOf(makeType({ slug: 'outlet_usb', name: 'Zásuvka s USB' }));
    const svg = overlayMarkSvg({ drawing: usb, x: 0.2, y: 0.2, width: 0.03, aspect: 1, color: '#92400e' });
    expect(svg).not.toContain('currentColor');
    expect(svg).toContain('stroke="#92400e"');
    expect(svg).toContain('fill="#92400e"');
    expect(svg).toContain('stroke="#ffffff"');
  });

  it('otočení a počet kusů', () => {
    const plain = overlayMarkSvg({ drawing, x: 0.5, y: 0.5, width: 0.03, aspect: 1, color: '#000000' });
    expect(plain).not.toContain('rotate(');
    expect(plain).not.toContain('<text');

    const turned = overlayMarkSvg({ drawing, x: 0.5, y: 0.5, width: 0.03, aspect: 1, color: '#000000', rotation: 90, quantity: 3 });
    expect(turned).toContain('transform="rotate(90 24 24)"');
    expect(turned).toContain('>3&#xD7;</text>');
  });

  it('neplatná barva a neplatné rozměry dostanou bezpečné výchozí hodnoty', () => {
    const svg = overlayMarkSvg({ drawing, x: 0.5, y: 0.5, width: Number.NaN, aspect: 0, color: 'red" onload="x' });
    expect(svg).not.toContain('onload');
    expect(svg).toContain('stroke="#0f172a"');
    expect(svg).toContain(`width="${DESIGN_MARK_WIDTH}"`);
    expect(svg).toContain(`height="${DESIGN_MARK_WIDTH}"`);
  });

  it('samostatná značka do legendy je úplné SVG bez currentColor', () => {
    const svg = standaloneMarkSvg(drawing, '#1e3a8a');
    expect(svg.startsWith('<svg xmlns="http://www.w3.org/2000/svg"')).toBe(true);
    expect(svg).toContain('width="96"');
    expect(svg).not.toContain('currentColor');
    expect(svg).not.toContain('#ffffff');
  });

  it('barva na papír je ztmavená barva kategorie', () => {
    expect(markInkColor('#f59e0b')).not.toBe('#f59e0b');
    expect(markInkColor('#f59e0b')).toMatch(/^#[0-9a-f]{6}$/);
    expect(markInkColor(undefined)).toBe('#0f172a');
  });
});

describe('legenda značek patra', () => {
  const outlet = makeType({ slug: 'outlet_double', name: 'Zásuvka dvojitá', subcategory: 'sockets' });
  const light = makeType({ slug: 'light_ceiling', name: 'Světlo stropní', subcategory: 'lighting' });
  const radiator = makeType({ slug: 'radiator', name: 'Radiátor', category: 'hvac' });
  const types = new Map([outlet, light, radiator].map((t) => [t.id, t]));
  const elements = [
    { element_type_id: light.id, quantity: 1 },
    { element_type_id: outlet.id, quantity: 2 },
    { element_type_id: outlet.id, quantity: 1 },
    { element_type_id: radiator.id, quantity: 0 },
    { element_type_id: 'smazany-typ', quantity: 5 },
  ];

  it('jeden řádek na typ, počty kusů, pořadí podle oboru', () => {
    const legend = buildMarkLegend(elements, (id) => types.get(id), () => '#334155');
    expect(legend.map((r) => r.name)).toEqual(['Zásuvka dvojitá', 'Světlo stropní', 'Radiátor']);
    expect(legend.map((r) => r.count)).toEqual([3, 1, 1]);
    expect(legend[0].code).toBe('Z2');
    expect(legend[0].disciplineName).toBe('Zásuvky a vývody');
    expect(legend[0].drawing.inner).toBe(getSymbol('outlet_double')?.svg);
    expect(legend[2].discipline).toBe('hvac_water');
  });

  it('nebezpečná barva se nahradí výchozí', () => {
    const legend = buildMarkLegend(elements, (id) => types.get(id), () => 'red;background:url(x)');
    expect(legend.every((r) => r.color === '#0f172a')).toBe(true);
  });

  it('bez značek je legenda prázdná', () => {
    expect(buildMarkLegend([], (id) => types.get(id), () => '#000000')).toEqual([]);
  });
});
