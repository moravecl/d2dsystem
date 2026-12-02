import { abbreviate, genericSymbolSvg, getSymbol } from '../../lib/floorplanSymbols';

export interface SymbolGlyphProps {
  /** Klic znacky nebo slug typu prvku; kdyz se nenajde, kresli se obecny obdelnik s pismeny z `fallbackLabel`. */
  symbolKey?: string | null;
  /** Nazev, ze ktereho se sklada zkratka obecne znacky. */
  fallbackLabel?: string;
  /** Velikost v px, vychozi 24. */
  size?: number;
  /** Vychozi 'currentColor' (znacka prebira barvu textu). */
  color?: string;
  /** Otoceni ve stupnich kolem stredu, vychozi 0 (stena nahore). */
  rotation?: number;
  /** Tloustka cary v jednotkach viewBoxu, vychozi 1.8. */
  strokeWidth?: number;
  className?: string;
  title?: string;
}

/**
 * Schematicka znacka prvku pudorysu (viewBox 0 0 48 48).
 * Vnitrni kod pochazi ze staticke knihovny floorplanSymbols (duveryhodne retezce hlidane testem),
 * proto se vklada pres dangerouslySetInnerHTML.
 */
export default function SymbolGlyph({
  symbolKey,
  fallbackLabel,
  size = 24,
  color = 'currentColor',
  rotation = 0,
  strokeWidth = 1.8,
  className,
  title,
}: SymbolGlyphProps): JSX.Element {
  const def = getSymbol(symbolKey);
  const inner = def ? def.svg : genericSymbolSvg(abbreviate(fallbackLabel ?? '') || '?');

  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 48 48"
      width={size}
      height={size}
      fill="none"
      stroke="currentColor"
      strokeWidth={strokeWidth}
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
      style={{ flexShrink: 0, ...(color !== 'currentColor' ? { color } : null) }}
      role={title ? 'img' : undefined}
      aria-label={title || undefined}
      aria-hidden={title ? undefined : true}
    >
      {title ? <title>{title}</title> : null}
      <g
        transform={rotation ? `rotate(${rotation} 24 24)` : undefined}
        dangerouslySetInnerHTML={{ __html: inner }}
      />
    </svg>
  );
}
