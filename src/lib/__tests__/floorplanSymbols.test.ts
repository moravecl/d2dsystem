import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, it, expect } from 'vitest';
import SymbolGlyph from '../../components/editor/SymbolGlyph';
import {
  FLOORPLAN_SYMBOLS,
  SYMBOL_DISCIPLINES,
  abbreviate,
  genericSymbolSvg,
  getSymbol,
  getSymbolsByDiscipline,
  symbolSvgString,
  type SymbolDiscipline,
} from '../floorplanSymbols';

/**
 * Knihovna schematických značek půdorysu.
 *
 * Řetězce `svg` se vkládají do stránky bez dalšího čištění (dangerouslySetInnerHTML, export do HTML/PDF),
 * proto test hlídá, že neobsahují nic spustitelného, žádnou pevnou barvu a že kresba nevybíhá z boxu 0..48.
 */

/** Klíče = slugy typů prvků v databázi; změna klíče by rozbila vazbu na uložené návrhy. */
const EXPECTED_KEYS = [
  // zásuvky a vývody
  'outlet_single', 'outlet_double', 'outlet_triple', 'outlet_outdoor', 'outlet_400v', 'outlet_usb', 'outlet_floor',
  'outlet_furniture', 'outlet_appliance', 'outlet_cooker', 'outlet_water_heater', 'outlet_fan', 'outlet_motor',
  // spínače
  'switch_single', 'switch_double', 'switch_series', 'switch_toggle', 'switch_double_toggle', 'switch_cross',
  'switch_indicator', 'push_button', 'push_button_indicator', 'dimmer', 'switch_blinds', 'switch_motion', 'thermostat',
  'switch_staircase', 'switch_touch', 'switch_key', 'switch_pull',
  // Loxone
  'loxone_touch', 'loxone_touch_pure', 'loxone_touch_pure_display', 'loxone_touch_pure_flex', 'loxone_touch_surface',
  'loxone_touch_nightlight', 'loxone_nfc_code_touch', 'loxone_wall_display', 'loxone_presence', 'loxone_motion',
  'loxone_smoke_presence',
  // světla
  'light_ceiling', 'light_wall', 'light_linear', 'light_emergency', 'light_spot', 'light_recessed', 'light_pendant',
  'light_outdoor', 'light_strip', 'light_track', 'light_under_cabinet', 'light_dimmable',
  // rozvody
  'distribution_board', 'meter_board', 'junction_box', 'branch_box', 'main_earthing_bar',
  // data a slaboproud
  'data_rj45', 'data_rj45_dual', 'outlet_antenna', 'outlet_phone', 'wifi_ap', 'patch_panel', 'network_switch',
  'intercom_indoor', 'intercom_outdoor', 'doorbell_button', 'doorbell', 'electric_lock',
  // zabezpečení
  'eps_control_panel', 'eps_keypad', 'eps_motion', 'eps_motion_ceiling', 'eps_magnetic', 'eps_glass_break', 'eps_siren',
  'eps_siren_outdoor', 'emergency_button', 'eps_smoke', 'eps_co',
  // požární signalizace
  'fire_panel', 'fire_smoke', 'fire_heat', 'fire_call_point', 'fire_siren',
  // kamery
  'camera_indoor', 'camera_outdoor', 'camera_dome', 'camera_ptz', 'nvr', 'cctv_monitor',
];

const DISCIPLINE_NAMES: Record<SymbolDiscipline, string> = {
  sockets: 'Zásuvky a vývody',
  switches: 'Spínače',
  loxone: 'Loxone',
  lights: 'Světla',
  distribution: 'Rozvody',
  data: 'Data a slaboproud',
  security: 'Zabezpečení',
  fire: 'Požární signalizace',
  cameras: 'Kamery',
};

const EXECUTABLE = /<script|<style|foreignObject|\son\w+=|href=|url\(|javascript:/i;
const HARD_COLOR = /#[0-9a-f]{3,8}\b|rgba?\(|hsla?\(/i;
const ALLOWED_TAGS = ['path', 'circle', 'rect', 'line', 'text'];
const BOX = 48;

const duplicates = (values: string[]) => values.filter((v, i) => values.indexOf(v) !== i);

/** Hodnoty číselného atributu (např. všechna cx="…"); `\s` před názvem vyloučí font-size, stroke-width apod. */
function attrValues(svg: string, name: string): number[] {
  return [...svg.matchAll(new RegExp(`\\s${name}="([^"]*)"`, 'g'))].map((m) => Number(m[1]));
}

/** Atributy jednoho elementu jako slovník. */
function attrsOf(tag: string): Record<string, string> {
  return Object.fromEntries([...tag.matchAll(/\s([\w-]+)="([^"]*)"/g)].map((m) => [m[1], m[2]]));
}

const PATH_ARITY: Record<string, number> = { m: 2, l: 2, h: 1, v: 1, c: 6, s: 4, q: 4, t: 2, a: 7, z: 0 };

/**
 * Body, kterými prochází cesta (koncové i řídicí), v absolutních souřadnicích.
 * Stačí na kontrolu, že kresba zůstává v boxu: křivka leží uvnitř obalu svých řídicích bodů.
 */
function pathPoints(d: string): [number, number][] {
  const tokens = d.match(/[a-zA-Z]|-?(?:\d+\.?\d*|\.\d+)/g) ?? [];
  const points: [number, number][] = [];
  let i = 0;
  let cmd = '';
  let x = 0;
  let y = 0;
  let startX = 0;
  let startY = 0;
  while (i < tokens.length) {
    if (/[a-zA-Z]/.test(tokens[i])) cmd = tokens[i++];
    const lower = cmd.toLowerCase();
    const arity = PATH_ARITY[lower];
    if (arity === undefined) throw new Error(`Neznámý příkaz cesty "${cmd}" v "${d}"`);
    if (lower === 'z') {
      if (i < tokens.length && !/[a-zA-Z]/.test(tokens[i])) throw new Error(`Čísla za příkazem Z v "${d}"`);
      x = startX;
      y = startY;
      continue;
    }
    const args = tokens.slice(i, i + arity).map(Number);
    i += arity;
    if (args.length < arity || args.some(Number.isNaN)) throw new Error(`Neúplný příkaz "${cmd}" v "${d}"`);
    const baseX = cmd === lower ? x : 0;
    const baseY = cmd === lower ? y : 0;
    if (lower === 'h') x = baseX + args[0];
    else if (lower === 'v') y = baseY + args[0];
    else if (lower === 'a') {
      x = baseX + args[5];
      y = baseY + args[6];
    } else {
      for (let k = 0; k < arity - 2; k += 2) points.push([baseX + args[k], baseY + args[k + 1]]);
      x = baseX + args[arity - 2];
      y = baseY + args[arity - 1];
    }
    points.push([x, y]);
    if (lower === 'm') {
      startX = x;
      startY = y;
      cmd = cmd === 'm' ? 'l' : 'L';
    }
  }
  return points;
}

describe('pathPoints (pomocná funkce testu)', () => {
  it('převádí relativní i absolutní příkazy na absolutní body', () => {
    expect(pathPoints('M10 10h5v5l-5 5z')).toEqual([[10, 10], [15, 10], [15, 15], [10, 20]]);
    expect(pathPoints('M24 0V20M12 20H36M10 34A14 14 0 0 1 38 34')).toEqual([
      [24, 0], [24, 20], [12, 20], [36, 20], [10, 34], [38, 34],
    ]);
    expect(pathPoints('M1 2q3-4 6 0t6 0')).toEqual([[1, 2], [4, -2], [7, 2], [13, 2]]);
  });
});

describe('sada značek', () => {
  it('obsahuje všechny dohodnuté klíče (slugy typů prvků)', () => {
    const keys = FLOORPLAN_SYMBOLS.map((s) => s.key);
    expect(EXPECTED_KEYS.filter((k) => !keys.includes(k))).toEqual([]);
  });

  it('má jedinečné klíče a kódy', () => {
    expect(duplicates(FLOORPLAN_SYMBOLS.map((s) => s.key))).toEqual([]);
    expect(duplicates(FLOORPLAN_SYMBOLS.map((s) => s.code))).toEqual([]);
  });

  it('aliasy nekolidují s klíči ani mezi sebou', () => {
    const keys = new Set(FLOORPLAN_SYMBOLS.map((s) => s.key));
    const aliases = FLOORPLAN_SYMBOLS.flatMap((s) => s.aliases ?? []);
    expect(aliases.filter((a) => keys.has(a))).toEqual([]);
    expect(duplicates(aliases)).toEqual([]);
  });

  it('každá značka má název, kód a obor ze seznamu oborů', () => {
    const disciplineIds = SYMBOL_DISCIPLINES.map((d) => d.id);
    for (const s of FLOORPLAN_SYMBOLS) {
      expect(s.name.trim(), s.key).not.toBe('');
      expect(s.code, s.key).toMatch(/^[A-Z][A-Z0-9+]{0,5}$/);
      expect(disciplineIds, s.key).toContain(s.discipline);
    }
  });

  it('obory mají dohodnuté české názvy a každý aspoň 4 značky', () => {
    expect(Object.fromEntries(SYMBOL_DISCIPLINES.map((d) => [d.id, d.name]))).toEqual(DISCIPLINE_NAMES);
    for (const d of SYMBOL_DISCIPLINES) {
      const list = getSymbolsByDiscipline(d.id);
      expect(list.length, d.id).toBeGreaterThanOrEqual(4);
      expect(list.every((s) => s.discipline === d.id), d.id).toBe(true);
    }
    const total = SYMBOL_DISCIPLINES.reduce((sum, d) => sum + getSymbolsByDiscipline(d.id).length, 0);
    expect(total).toBe(FLOORPLAN_SYMBOLS.length);
  });

  it('značky požární signalizace nesou poznámku o ověření normy', () => {
    for (const s of getSymbolsByDiscipline('fire')) {
      expect(s.source, s.key).toBe('vlastní');
      expect(s.note, s.key).toBe('pracovní značka do ověření ČSN 34 2710, příloha H');
    }
  });
});

describe.each(FLOORPLAN_SYMBOLS.map((s): [string, string] => [s.key, s.svg]))('kresba značky %s', (_key, svg) => {
  it('není prázdná a neobsahuje nic spustitelného ani odkazy ven', () => {
    expect(svg.trim()).not.toBe('');
    expect(svg).not.toMatch(EXECUTABLE);
    // čisté ASCII: řetězec přežije btoa() i jakékoli kódování při exportu
    expect(svg).toMatch(/^[\x20-\x7e]+$/);
  });

  it('používá jen povolené elementy a je správně uzavřená', () => {
    const tags = [...svg.matchAll(/<([a-zA-Z][\w-]*)/g)].map((m) => m[1]);
    expect(tags.length).toBeGreaterThan(0);
    expect(tags.filter((t) => !ALLOWED_TAGS.includes(t))).toEqual([]);
    // po odebrání samouzavíracích elementů a textů s čistě textovým obsahem nesmí nic zbýt
    const rest = svg.replace(/<(?:path|circle|rect|line)(?:\s[\w-]+="[^"<>]*")*\/>/g, '').replace(/<text(?:\s[\w-]+="[^"<>]*")*>[^<>]+<\/text>/g, '');
    expect(rest).toBe('');
  });

  it('nemá pevnou barvu, jen currentColor a none', () => {
    expect(svg).not.toMatch(HARD_COLOR);
    const paints = [...svg.matchAll(/\s(?:fill|stroke|color|stop-color)="([^"]*)"/g)].map((m) => m[1]);
    expect(paints.filter((p) => p !== 'currentColor' && p !== 'none')).toEqual([]);
    expect(svg).not.toMatch(/\sstyle=/);
  });

  it('písmena jsou součástí značky v dohodnutém písmu', () => {
    for (const [tag] of svg.matchAll(/<text[^>]*>/g)) {
      expect(attrsOf(tag)).toMatchObject({
        'font-family': 'Arial, Helvetica, sans-serif',
        'font-weight': '600',
        'text-anchor': 'middle',
        fill: 'currentColor',
        stroke: 'none',
      });
    }
  });

  it('kresba leží v boxu 0..48', () => {
    for (const name of ['x', 'y', 'cx', 'cy', 'x1', 'y1', 'x2', 'y2']) {
      for (const v of attrValues(svg, name)) {
        expect(Number.isFinite(v), `${name}=${v}`).toBe(true);
        expect(v, name).toBeGreaterThanOrEqual(0);
        expect(v, name).toBeLessThanOrEqual(BOX);
      }
    }
    for (const [tag] of svg.matchAll(/<circle[^>]*>/g)) {
      const a = attrsOf(tag);
      const [cx, cy, r] = [Number(a.cx), Number(a.cy), Number(a.r)];
      expect(r, tag).toBeGreaterThan(0);
      expect(Math.min(cx - r, cy - r), tag).toBeGreaterThanOrEqual(0);
      expect(Math.max(cx + r, cy + r), tag).toBeLessThanOrEqual(BOX);
    }
    for (const [tag] of svg.matchAll(/<rect[^>]*>/g)) {
      const a = attrsOf(tag);
      expect(Number(a.width), tag).toBeGreaterThan(0);
      expect(Number(a.height), tag).toBeGreaterThan(0);
      expect(Number(a.x) + Number(a.width), tag).toBeLessThanOrEqual(BOX);
      expect(Number(a.y) + Number(a.height), tag).toBeLessThanOrEqual(BOX);
    }
    for (const [, d] of svg.matchAll(/\sd="([^"]*)"/g)) {
      const points = pathPoints(d);
      expect(points.length, d).toBeGreaterThan(1);
      for (const [px, py] of points) {
        expect(Math.min(px, py), d).toBeGreaterThanOrEqual(0);
        expect(Math.max(px, py), d).toBeLessThanOrEqual(BOX);
      }
    }
  });
});

describe('getSymbol', () => {
  it('najde značku podle klíče', () => {
    expect(getSymbol('outlet_single')?.name).toBe('Zásuvka');
    expect(getSymbol('eps_motion')?.code).toBe('E3');
    for (const s of FLOORPLAN_SYMBOLS) expect(getSymbol(s.key)).toBe(s);
  });

  it('najde značku podle aliasu (starší slugy v databázi)', () => {
    expect(getSymbol('tv_outlet')?.key).toBe('outlet_antenna');
    expect(getSymbol('poe_switch')?.key).toBe('network_switch');
    expect(getSymbol('emergency_button')?.name).toBe('Tísňové tlačítko');
    for (const s of FLOORPLAN_SYMBOLS) for (const alias of s.aliases ?? []) expect(getSymbol(alias)).toBe(s);
  });

  it('neznámý nebo prázdný klíč vrací undefined', () => {
    expect(getSymbol('recuperation_unit')).toBeUndefined();
    expect(getSymbol('')).toBeUndefined();
    expect(getSymbol(null)).toBeUndefined();
    expect(getSymbol(undefined)).toBeUndefined();
    // názvy vlastností objektu nejsou značky
    expect(getSymbol('constructor')).toBeUndefined();
    expect(getSymbol('toString')).toBeUndefined();
  });
});

describe('abbreviate', () => {
  it('z více slov bere počáteční písmena, z jednoho slova první tři', () => {
    expect(abbreviate('Rekuperační jednotka')).toBe('RJ');
    expect(abbreviate('Vodoměr')).toBe('VOD');
    expect(abbreviate('Senzor kvality vzduchu')).toBe('SKV');
    expect(abbreviate('Připojení plynového kotle a sporáku')).toBe('PPK');
  });

  it('zachovává diakritiku a píše velkými písmeny', () => {
    expect(abbreviate('Čistící dvířka')).toBe('ČD');
    expect(abbreviate('Tepelné čerpadlo')).toBe('TČ');
    expect(abbreviate('žaluzie')).toBe('ŽAL');
  });

  it('přeskakuje předložky a oddělovače', () => {
    expect(abbreviate('Vývod pro spotřebič')).toBe('VS');
    expect(abbreviate('Zvonek / gong')).toBe('ZG');
    expect(abbreviate('Odpad umyvadla/dřezu')).toBe('OUD');
    expect(abbreviate('Domácí telefon - vnitřní')).toBe('DTV');
  });

  it('krátké a prázdné názvy', () => {
    expect(abbreviate('TV')).toBe('TV');
    expect(abbreviate('Na')).toBe('NA');
    expect(abbreviate('')).toBe('');
    expect(abbreviate('  –  ')).toBe('');
  });
});

describe('genericSymbolSvg', () => {
  it('kreslí obdélník s nejvýš třemi písmeny', () => {
    const svg = genericSymbolSvg('RJ');
    expect(svg).toMatch(/^<rect /);
    expect(svg).toMatch(/<text[^>]*>RJ<\/text>$/);
    expect(genericSymbolSvg('ABCDE')).toMatch(/>ABC<\/text>$/);
  });

  it('bez písmen zůstane jen obdélník', () => {
    expect(genericSymbolSvg('')).toMatch(/^<rect [^>]*\/>$/);
    expect(genericSymbolSvg('   ')).not.toContain('<text');
  });

  it('diakritiku zapisuje číselnou entitou a nepropustí značky', () => {
    expect(genericSymbolSvg('ČD')).toContain('>&#x10C;D</text>');
    const hostile = genericSymbolSvg('<a"');
    expect(hostile).toContain('>&#x3C;a&#x22;</text>');
    expect(hostile).not.toMatch(EXECUTABLE);
    expect(hostile).toMatch(/^[\x20-\x7e]+$/);
    // šestnáctková entita se nesmí plést s barvou (#268)
    expect(genericSymbolSvg('ČŘŽ')).not.toMatch(HARD_COLOR);
  });

  it('drží stejná pravidla jako ostatní značky', () => {
    const svg = genericSymbolSvg(abbreviate('Rekuperační jednotka'));
    expect(svg).not.toMatch(HARD_COLOR);
    const a = attrsOf(svg.match(/<rect[^>]*>/)?.[0] ?? '');
    expect(Number(a.x) + Number(a.width)).toBeLessThanOrEqual(BOX);
    expect(Number(a.y) + Number(a.height)).toBeLessThanOrEqual(BOX);
  });
});

describe('symbolSvgString', () => {
  const inner = getSymbol('outlet_double')?.svg ?? '';

  it('vrací samostatné SVG s viewBoxem 0 0 48 48', () => {
    const svg = symbolSvgString(inner);
    expect(svg.startsWith('<svg')).toBe(true);
    expect(svg.endsWith('</svg>')).toBe(true);
    expect(svg).toContain('viewBox="0 0 48 48"');
    expect(svg).toContain('xmlns="http://www.w3.org/2000/svg"');
    expect(svg).toContain('width="24" height="24"');
    expect(svg).toContain('fill="none" stroke="currentColor" stroke-width="1.8"');
    expect(svg).toContain('stroke-linecap="round" stroke-linejoin="round"');
    expect(svg).toContain(inner);
    expect(svg).not.toContain('transform=');
  });

  it('propisuje velikost, tloušťku čáry a rotaci kolem středu', () => {
    const svg = symbolSvgString(inner, { size: 64, strokeWidth: 2.4, rotation: 90 });
    expect(svg).toContain('width="64" height="64"');
    expect(svg).toContain('stroke-width="2.4"');
    expect(svg).toContain(`<g transform="rotate(90 24 24)">${inner}</g>`);
    expect(symbolSvgString(inner, { rotation: 360 })).not.toContain('transform=');
  });

  it('konkrétní barvu dosadí místo currentColor', () => {
    const svg = symbolSvgString(inner, { color: '#2563eb' });
    expect(svg).toContain('stroke="#2563eb"');
    expect(svg).toContain('fill="#2563eb"');
    expect(svg).not.toContain('currentColor');
  });

  it('nebezpečnou barvu a nesmyslné rozměry ignoruje', () => {
    const svg = symbolSvgString(inner, { color: '"><script>alert(1)</script>', size: Number.NaN, strokeWidth: -1 });
    expect(svg).not.toMatch(EXECUTABLE);
    expect(svg).toContain('stroke="currentColor"');
    expect(svg).toContain('width="24" height="24"');
    expect(svg).toContain('stroke-width="1.8"');
  });
});

describe('SymbolGlyph', () => {
  const render = (props: Parameters<typeof SymbolGlyph>[0]) => renderToStaticMarkup(createElement(SymbolGlyph, props));

  it('kreslí značku podle klíče i aliasu', () => {
    const html = render({ symbolKey: 'outlet_single' });
    expect(html).toContain('viewBox="0 0 48 48"');
    expect(html).toContain('width="24" height="24"');
    expect(html).toContain('stroke="currentColor"');
    expect(html).toContain('stroke-width="1.8"');
    expect(html).toContain(getSymbol('outlet_single')?.svg);
    expect(render({ symbolKey: 'tv_outlet' })).toContain(getSymbol('outlet_antenna')?.svg);
  });

  it('pro neznámý typ kreslí obdélník se zkratkou názvu', () => {
    const html = render({ symbolKey: 'recuperation_unit', fallbackLabel: 'Rekuperační jednotka' });
    expect(html).toContain(genericSymbolSvg('RJ'));
    expect(render({ symbolKey: null })).toContain(genericSymbolSvg('?'));
  });

  it('propisuje velikost, barvu, rotaci, tloušťku čáry a titulek', () => {
    const html = render({ symbolKey: 'eps_motion', size: 40, color: '#dc2626', rotation: 180, strokeWidth: 2.2, title: 'Detektor pohybu', className: 'shrink-0' });
    expect(html).toContain('width="40" height="40"');
    expect(html).toContain('color:#dc2626');
    expect(html).toContain('transform="rotate(180 24 24)"');
    expect(html).toContain('stroke-width="2.2"');
    expect(html).toContain('<title>Detektor pohybu</title>');
    expect(html).toContain('class="shrink-0"');
    expect(render({ symbolKey: 'eps_motion' })).not.toContain('transform=');
  });
});
