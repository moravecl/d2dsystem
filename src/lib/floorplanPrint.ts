/**
 * Tisk pudorysu se znackami a legendou (uzivatel z tiskoveho dialogu ulozi PDF).
 *
 * Kazde patro s podkladem ma vlastni stranu: obrazek, na nem znacky a pod nim
 * legenda znacek pouzitych na tomto patre. Legenda se sklada sama z umistenych
 * znacek. U vice pater pribude souhrnna tabulka poctu po patrech.
 */
import type { Floor } from '../hooks/useProjectState';
import type { DesignElementType, ProjectDesignElement } from '../types/designElements';
import { abbreviate, genericSymbolSvg, symbolSvgString } from './floorplanSymbols';
import { PALETTE_DISCIPLINES, disciplineOf, legendCodeOf, symbolForType } from './designDisciplines';
import type { PaletteDiscipline } from './designDisciplines';
import { HEIGHT_DISCIPLINES, mountingHeightOf } from './designWalls';
import type { StandardHeights } from './designWalls';

type PrintElement = Pick<ProjectDesignElement,
  'id' | 'element_type_id' | 'floor_id' | 'x' | 'y' | 'rotation' | 'quantity' | 'note' | 'mounting_height'> & {
  element_type?: DesignElementType;
};

export interface FloorplanPrintOptions {
  title: string;
  client?: string;
  floors: Pick<Floor, 'id' | 'name' | 'floorplanImg'>[];
  elements: PrintElement[];
  getType: (element: PrintElement) => DesignElementType | undefined;
  /** Barva znacky; vychozi je tmava. */
  colorOf?: (type: DesignElementType) => string;
  /** Datum do zahlavi; vychozi je dnesek. */
  date?: Date;
  /** Standardni vysky osazeni projektu; u znacky se pak tiskne jen odlisna vyska. */
  standardHeights?: StandardHeights;
}

export interface LegendRow {
  typeId: string;
  name: string;
  code: string;
  discipline: PaletteDiscipline;
  /** Vnitrni SVG znacky pro viewBox 0 0 48 48. */
  svg: string;
  color: string;
  /** Pocet kusu na jednotlivych patrech (klic = id patra). */
  perFloor: Record<string, number>;
  total: number;
}

const DEFAULT_COLOR = '#0f172a';
const SAFE_COLOR = /^#[0-9a-fA-F]{3,8}$/;

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function symbolInner(type: Pick<DesignElementType, 'slug' | 'symbol_key' | 'name'>): string {
  return symbolForType(type)?.svg ?? genericSymbolSvg(abbreviate(type.name) || '?');
}

function colorFor(type: DesignElementType, colorOf?: (type: DesignElementType) => string): string {
  const color = colorOf?.(type)?.trim();
  return color && SAFE_COLOR.test(color) ? color : DEFAULT_COLOR;
}

/**
 * Legenda pouzitych znacek: jeden radek na typ, serazeno podle oboru a kodu.
 * Znacky na patrech, ktera v seznamu nejsou, se nepocitaji.
 */
export function buildLegend(
  floors: { id: string }[],
  elements: PrintElement[],
  getType: (element: PrintElement) => DesignElementType | undefined,
  colorOf?: (type: DesignElementType) => string,
): LegendRow[] {
  const floorIds = new Set(floors.map((f) => f.id));
  const rows = new Map<string, LegendRow>();
  for (const el of elements) {
    if (!el.floor_id || !floorIds.has(el.floor_id)) continue;
    const type = getType(el);
    if (!type) continue;
    let row = rows.get(type.id);
    if (!row) {
      row = {
        typeId: type.id,
        name: type.name,
        code: legendCodeOf(type),
        discipline: disciplineOf(type),
        svg: symbolInner(type),
        color: colorFor(type, colorOf),
        perFloor: {},
        total: 0,
      };
      rows.set(type.id, row);
    }
    const qty = el.quantity > 0 ? el.quantity : 1;
    row.perFloor[el.floor_id] = (row.perFloor[el.floor_id] ?? 0) + qty;
    row.total += qty;
  }
  const order = new Map(PALETTE_DISCIPLINES.map((d, index) => [d.id, index]));
  return Array.from(rows.values()).sort((a, b) =>
    (order.get(a.discipline) ?? 99) - (order.get(b.discipline) ?? 99)
    || a.code.localeCompare(b.code, 'cs', { numeric: true })
    || a.name.localeCompare(b.name, 'cs'));
}

function legendSymbol(row: LegendRow): string {
  return `<span class="sym">${symbolSvgString(row.svg, { size: 48, color: row.color, strokeWidth: 2.4 })}</span>`;
}

function percent(value: number): string {
  const clamped = Math.max(0, Math.min(1, Number.isFinite(value) ? value : 0));
  return `${(clamped * 100).toFixed(3)}%`;
}

const PRINT_CSS = `
  @page { size: A4 landscape; margin: 10mm; }
  * { box-sizing: border-box; }
  body { margin: 0; font-family: Arial, Helvetica, sans-serif; color: #0f172a; font-size: 9pt; }
  .page { page-break-after: always; break-after: page; }
  .page:last-child { page-break-after: auto; break-after: auto; }
  header { display: flex; align-items: baseline; justify-content: space-between; gap: 8mm; border-bottom: 0.3mm solid #0f172a; padding-bottom: 1.5mm; margin-bottom: 3mm; }
  header h1 { font-size: 13pt; margin: 0; }
  header .meta { font-size: 8.5pt; color: #475569; text-align: right; }
  .plan-wrap { text-align: center; }
  .plan { position: relative; display: inline-block; line-height: 0; }
  .plan img { display: block; max-width: 277mm; max-height: 140mm; }
  .mark { position: absolute; width: 5.5mm; height: 5.5mm; transform: translate(-50%, -50%); filter: drop-shadow(0 0 0.25mm #fff) drop-shadow(0 0 0.25mm #fff); }
  .mark svg { width: 100%; height: 100%; display: block; }
  .mark .txt { position: absolute; left: 50%; top: 100%; transform: translateX(-50%); white-space: nowrap; font-size: 5.5pt; line-height: 1.1; font-weight: 700; color: #0f172a; background: rgba(255,255,255,0.75); padding: 0 0.4mm; }
  .legend { margin-top: 4mm; }
  .legend h2, .summary h2 { font-size: 9.5pt; margin: 0 0 1.5mm; }
  .legend ul { list-style: none; margin: 0; padding: 0; column-count: 4; column-gap: 6mm; }
  .legend li { display: flex; align-items: center; gap: 1.5mm; padding: 0.6mm 0; break-inside: avoid; }
  .sym { display: inline-block; width: 6mm; height: 6mm; flex: none; }
  .sym svg { width: 100%; height: 100%; display: block; }
  .code { font-weight: 700; min-width: 8mm; }
  .name { flex: 1; }
  .qty { font-weight: 700; font-variant-numeric: tabular-nums; }
  .group { break-inside: avoid; margin-bottom: 1.5mm; }
  .group-title { font-size: 7.5pt; font-weight: 700; text-transform: uppercase; letter-spacing: 0.04em; color: #475569; margin: 1.5mm 0 0.5mm; break-after: avoid; }
  table { border-collapse: collapse; width: 100%; }
  th, td { border-bottom: 0.2mm solid #cbd5e1; padding: 1mm 1.5mm; text-align: left; vertical-align: middle; }
  th { font-size: 8pt; border-bottom: 0.3mm solid #0f172a; }
  td.num, th.num { text-align: right; font-variant-numeric: tabular-nums; }
  tr.group-row td { font-size: 7.5pt; font-weight: 700; text-transform: uppercase; letter-spacing: 0.04em; color: #475569; border-bottom: 0.2mm solid #94a3b8; padding-top: 2.5mm; }
  .note { color: #64748b; font-size: 8pt; margin-top: 2mm; }
  @media screen { body { background: #e2e8f0; padding: 8mm; } .page { background: #fff; padding: 10mm; margin: 0 auto 8mm; max-width: 297mm; box-shadow: 0 1mm 4mm rgba(15,23,42,0.2); } }
`;

function disciplineLabel(id: PaletteDiscipline): string {
  return PALETTE_DISCIPLINES.find((d) => d.id === id)?.name ?? id;
}

/** HTML dokument k tisku. Ciste skladani retezce, aby slo otestovat bez okna prohlizece. */
export function buildPrintHtml(options: FloorplanPrintOptions): string {
  const { title, client, floors, elements, getType, colorOf } = options;
  const standardHeights = options.standardHeights ?? {};
  const heightsNote = HEIGHT_DISCIPLINES
    .filter((d) => standardHeights[d.id])
    .map((d) => `${d.name} ${standardHeights[d.id]} cm`)
    .join(', ');
  const heightsHtml = heightsNote
    ? `<p class="note">Výška osazení od podlahy: ${escapeHtml(heightsNote)}. Odlišná výška je uvedená u značky.</p>`
    : '';
  const date = (options.date ?? new Date()).toLocaleDateString('cs-CZ');
  const legend = buildLegend(floors, elements, getType, colorOf);
  const printable = floors.filter((f) => !!f.floorplanImg);
  const skipped = floors.filter((f) => !f.floorplanImg && legend.some((row) => (row.perFloor[f.id] ?? 0) > 0));

  const headerHtml = (subtitle: string) => `
    <header>
      <h1>${escapeHtml(title)}${subtitle ? ` · ${escapeHtml(subtitle)}` : ''}</h1>
      <div class="meta">${client ? `${escapeHtml(client)} · ` : ''}${escapeHtml(date)}</div>
    </header>`;

  const pages: string[] = [];

  for (const floor of printable) {
    const marks = elements
      .filter((el) => el.floor_id === floor.id)
      .map((el) => {
        const type = getType(el);
        if (!type) return '';
        const svg = symbolSvgString(symbolInner(type), {
          size: 48,
          color: colorFor(type, colorOf),
          rotation: el.rotation || 0,
          strokeWidth: 2.4,
        });
        const standard = mountingHeightOf(null, disciplineOf(type), standardHeights).text;
        const height = mountingHeightOf(el.mounting_height, disciplineOf(type), standardHeights);
        const texts = [
          el.quantity > 1 ? `${el.quantity}×` : '',
          height.local && height.text !== standard ? height.text : '',
          el.note ?? '',
        ].filter(Boolean).join(' | ');
        return `<div class="mark" style="left:${percent(el.x)};top:${percent(el.y)}">${svg}${texts ? `<span class="txt">${escapeHtml(texts)}</span>` : ''}</div>`;
      })
      .join('');

    const floorRows = legend.filter((row) => (row.perFloor[floor.id] ?? 0) > 0);
    const groups = PALETTE_DISCIPLINES
      .map((d) => ({ name: d.name, rows: floorRows.filter((row) => row.discipline === d.id) }))
      .filter((g) => g.rows.length > 0);
    const legendHtml = floorRows.length === 0
      ? '<p class="note">Na tomto patře nejsou žádné značky.</p>'
      : `<ul>${groups.map((g) => `
          <li class="group-title">${escapeHtml(g.name)}</li>
          ${g.rows.map((row) => `<li>${legendSymbol(row)}<span class="code">${escapeHtml(row.code)}</span><span class="name">${escapeHtml(row.name)}</span><span class="qty">${row.perFloor[floor.id]}×</span></li>`).join('')}`).join('')}</ul>`;

    pages.push(`
      <section class="page">
        ${headerHtml(floor.name)}
        <div class="plan-wrap"><div class="plan"><img src="${floor.floorplanImg}" alt="">${marks}</div></div>
        <div class="legend"><h2>Legenda značek</h2>${legendHtml}${heightsHtml}</div>
      </section>`);
  }

  if (legend.length > 0 && (floors.length > 1 || printable.length === 0)) {
    const columns = floors.filter((f) => legend.some((row) => (row.perFloor[f.id] ?? 0) > 0));
    const body = PALETTE_DISCIPLINES.map((d) => {
      const rows = legend.filter((row) => row.discipline === d.id);
      if (rows.length === 0) return '';
      return `<tr class="group-row"><td colspan="${3 + columns.length + 1}">${escapeHtml(disciplineLabel(d.id))}</td></tr>`
        + rows.map((row) => `<tr><td>${legendSymbol(row)}</td><td><b>${escapeHtml(row.code)}</b></td><td>${escapeHtml(row.name)}</td>${columns.map((f) => `<td class="num">${row.perFloor[f.id] ?? ''}</td>`).join('')}<td class="num"><b>${row.total}</b></td></tr>`).join('');
    }).join('');
    const total = legend.reduce((sum, row) => sum + row.total, 0);
    pages.push(`
      <section class="page summary">
        ${headerHtml('Souhrn značek')}
        <table>
          <thead><tr><th style="width:9mm"></th><th style="width:14mm">Kód</th><th>Značka</th>${columns.map((f) => `<th class="num">${escapeHtml(f.name)}</th>`).join('')}<th class="num">Celkem</th></tr></thead>
          <tbody>${body}</tbody>
          <tfoot><tr><td colspan="${3 + columns.length}"><b>Celkem značek</b></td><td class="num"><b>${total}</b></td></tr></tfoot>
        </table>
        ${skipped.length > 0 ? `<p class="note">Bez podkladu, proto bez výkresu: ${skipped.map((f) => escapeHtml(f.name)).join(', ')}.</p>` : ''}
      </section>`);
  }

  if (pages.length === 0) {
    pages.push(`<section class="page">${headerHtml('')}<p class="note">Návrh zatím nemá žádný půdorys ani značky.</p></section>`);
  }

  return `<!DOCTYPE html>
<html lang="cs">
<head>
<meta charset="utf-8">
<title>${escapeHtml(title)} – půdorys</title>
<style>${PRINT_CSS}</style>
</head>
<body>
${pages.join('\n')}
<script>window.onload = function () { setTimeout(function () { window.print(); }, 300); };</script>
</body>
</html>`;
}

/** Otevre tiskove okno. Vraci false, kdyz ho prohlizec zablokoval. */
export function printFloorplans(options: FloorplanPrintOptions): boolean {
  const win = window.open('', '_blank');
  if (!win) return false;
  win.document.open();
  win.document.write(buildPrintHtml(options));
  win.document.close();
  return true;
}
