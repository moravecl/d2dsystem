/**
 * Znacky navrhu v exportech (souhrn do PDF, tisk souhrnu): stejna kresba jako
 * v navrhari a v souhrnu na obrazovce, plus legenda pouzitych znacek.
 *
 * Vse je ciste skladani retezcu, aby slo otestovat bez okna prohlizece.
 * Kresby pochazeji ze staticke knihovny floorplanSymbols (duveryhodne retezce),
 * barva prochazi pres inkColor a cisla pres zaokrouhleni, takze do SVG se
 * nedostane nic z databaze krome nazvu, ktery se prevadi na ciselne entity.
 */
import type { DesignElementType } from '../types/designElements';
import { abbreviate, genericSymbolSvg } from './floorplanSymbols';
import { PALETTE_DISCIPLINES, disciplineOf, inkColor, legendCodeOf, symbolForType } from './designDisciplines';
import type { PaletteDiscipline } from './designDisciplines';

/**
 * Sirka znacky jako podil sirky pudorysu pri vychozi velikosti znacek (24).
 * Odpovida zhruba velikosti znacek v navrhari.
 */
export const DESIGN_MARK_WIDTH = 0.03;

/** Kresba jedne znacky: vnitrni SVG pro ctvercovy viewBox o strane `box`. */
export interface MarkDrawing {
  inner: string;
  box: number;
  strokeWidth: number;
}

type MarkType = Pick<DesignElementType, 'slug' | 'symbol_key' | 'icon' | 'name'>;

const SAFE_PATH = /^[\sMmLlHhVvCcSsQqTtAaZz0-9.,+\-eE]+$/;

/**
 * Kresba typu znacky ve stejnem poradi jako ElementTypeGlyph: znacka z knihovny,
 * jinak puvodni ikona (vytapeni, voda, plyn), jinak obdelnik se zkratkou.
 * `iconPath` je cesta puvodni ikony pro viewBox 0 0 24 24 (renderPinIconSvgPath).
 */
export function markDrawingOf(type: MarkType, iconPath?: string | null): MarkDrawing {
  const symbol = symbolForType(type);
  if (symbol) return { inner: symbol.svg, box: 48, strokeWidth: 2.4 };
  if (iconPath && SAFE_PATH.test(iconPath)) return { inner: `<path d="${iconPath}"/>`, box: 24, strokeWidth: 2 };
  return { inner: genericSymbolSvg(abbreviate(type.name) || '?'), box: 48, strokeWidth: 2.4 };
}

/** Barva znacky na bilem papire: barva kategorie ztmavena, bez ni vychozi tmava. */
export function markInkColor(categoryColor: string | null | undefined): string {
  return inkColor(categoryColor);
}

const num = (value: number, digits = 5): string => {
  if (!Number.isFinite(value)) return '0';
  const factor = 10 ** digits;
  return String(Math.round(value * factor) / factor);
};

const SAFE_HEX = /^#[0-9a-fA-F]{3,8}$/;
const safeColor = (color: string): string => (SAFE_HEX.test(color) ? color : '#0f172a');

function markBody(drawing: MarkDrawing, color: string, rotation: number, halo: boolean): string {
  const { inner, box, strokeWidth } = drawing;
  const ink = safeColor(color);
  const turn = rotation % 360 !== 0 ? ` transform="rotate(${num(rotation, 2)} ${box / 2} ${box / 2})"` : '';
  const haloWidth = strokeWidth + 3.4 * (box / 48);
  const haloLayer = halo
    ? `<g stroke="#ffffff" stroke-width="${num(haloWidth, 2)}" opacity="0.85">${inner.replace(/currentColor/g, '#ffffff')}</g>`
    : '';
  return `<g${turn}>${haloLayer}<g stroke="${ink}" stroke-width="${num(strokeWidth, 2)}">${inner.replace(/currentColor/g, ink)}</g></g>`;
}

export interface OverlayMarkOptions {
  drawing: MarkDrawing;
  /** Stred znacky v souradnicich 0–1 obrazku. */
  x: number;
  y: number;
  /** Sirka znacky jako podil sirky obrazku. */
  width: number;
  /** Pomer stran obrazku (sirka / vyska); bez nej by znacka vysla splostela. */
  aspect: number;
  color: string;
  rotation?: number;
  quantity?: number;
}

/**
 * Znacka do prekryvu s viewBoxem "0 0 1 1" roztazenym pres obrazek pudorysu.
 * Prekryv ma na sirku a na vysku ruzne meritko, proto se vyska znacky nasobi
 * pomerem stran: na obrazku pak vyjde ctvercova a otaceni ji nezkosi.
 */
export function overlayMarkSvg(options: OverlayMarkOptions): string {
  const { drawing, x, y, color } = options;
  const aspect = Number.isFinite(options.aspect) && options.aspect > 0 ? options.aspect : 1;
  const width = Number.isFinite(options.width) && options.width > 0 ? options.width : 0.03;
  const height = width * aspect;
  const box = drawing.box;
  const quantity = Math.round(options.quantity ?? 1);

  let body = markBody(drawing, color, options.rotation ?? 0, true);
  if (quantity > 1) {
    body += `<text x="${num(box * 0.96, 2)}" y="${num(box * 0.22, 2)}" font-size="${num(box * 0.3, 2)}" `
      + 'font-family="Arial, Helvetica, sans-serif" font-weight="700" text-anchor="start" '
      + `fill="#1d4ed8" stroke="#ffffff" stroke-width="${num(box * 0.07, 2)}" paint-order="stroke">${quantity}&#xD7;</text>`;
  }

  return `<svg x="${num(x - width / 2)}" y="${num(y - height / 2)}" width="${num(width)}" height="${num(height)}" `
    + `viewBox="0 0 ${box} ${box}" preserveAspectRatio="none" overflow="visible" `
    + `fill="none" stroke-linecap="round" stroke-linejoin="round">${body}</svg>`;
}

/** Samostatne SVG znacky (obrazek do legendy v PDF). */
export function standaloneMarkSvg(drawing: MarkDrawing, color: string, size = 96): string {
  const box = drawing.box;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${box} ${box}" width="${num(size, 0)}" height="${num(size, 0)}" `
    + `fill="none" stroke-linecap="round" stroke-linejoin="round">${markBody(drawing, color, 0, false)}</svg>`;
}

export interface MarkLegendRow {
  typeId: string;
  code: string;
  name: string;
  discipline: PaletteDiscipline;
  disciplineName: string;
  drawing: MarkDrawing;
  color: string;
  /** Pocet kusu (soucet mnozstvi umistenych znacek). */
  count: number;
}

/**
 * Legenda znacek jednoho patra: jeden radek na typ, serazeno podle oboru a kodu.
 * `elements` jsou uz jen znacky daneho patra.
 */
export function buildMarkLegend(
  elements: { element_type_id: string; quantity: number }[],
  getType: (id: string) => DesignElementType | undefined,
  colorOf: (type: DesignElementType) => string,
  iconPathOf: (type: DesignElementType) => string | null | undefined = () => null,
): MarkLegendRow[] {
  const rows = new Map<string, MarkLegendRow>();
  for (const el of elements) {
    const type = getType(el.element_type_id);
    if (!type) continue;
    let row = rows.get(type.id);
    if (!row) {
      const discipline = disciplineOf(type);
      row = {
        typeId: type.id,
        code: legendCodeOf(type),
        name: type.name,
        discipline,
        disciplineName: PALETTE_DISCIPLINES.find((d) => d.id === discipline)?.name ?? discipline,
        drawing: markDrawingOf(type, iconPathOf(type)),
        color: safeColor(colorOf(type)),
        count: 0,
      };
      rows.set(type.id, row);
    }
    row.count += el.quantity > 0 ? el.quantity : 1;
  }
  const order = new Map(PALETTE_DISCIPLINES.map((d, index) => [d.id, index]));
  return Array.from(rows.values()).sort((a, b) =>
    (order.get(a.discipline) ?? 99) - (order.get(b.discipline) ?? 99)
    || a.code.localeCompare(b.code, 'cs', { numeric: true })
    || a.name.localeCompare(b.name, 'cs'));
}
