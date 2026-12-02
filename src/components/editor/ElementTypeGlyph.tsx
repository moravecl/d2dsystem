import type { DesignElementType } from '../../types/designElements';
import { symbolForType } from '../../lib/designDisciplines';
import { getFloorplanIcon, renderPinIcon } from '../catalog/floorplan/iconLibrary';
import SymbolGlyph from './SymbolGlyph';

interface Props {
  type: Pick<DesignElementType, 'slug' | 'symbol_key' | 'icon' | 'name'>;
  size?: number;
  color?: string;
  rotation?: number;
  /** Tloustka cary kreslene znacky v jednotkach viewBoxu 48 (vychozi podle SymbolGlyph). */
  strokeWidth?: number;
  className?: string;
}

/**
 * Kresba typu znacky. Typy z prvni vlny maji schematickou znacku z knihovny;
 * ostatni (vytapeni, voda, plyn) zatim puvodni ikonu. Typ bez kresby i bez
 * platne ikony dostane obdelnik se zkratkou, takze zadna znacka nezmizi.
 */
export default function ElementTypeGlyph({ type, size = 24, color = 'currentColor', rotation = 0, strokeWidth, className }: Props) {
  const symbol = symbolForType(type);
  if (symbol) {
    return <SymbolGlyph symbolKey={symbol.key} size={size} color={color} rotation={rotation} strokeWidth={strokeWidth} className={className} title={type.name} />;
  }
  if (type.icon && getFloorplanIcon(type.icon)) {
    return (
      <span className={className} style={{ display: 'inline-flex', transform: rotation ? `rotate(${rotation}deg)` : undefined, color }}>
        {renderPinIcon(type.icon, Math.round(size * 0.9), 'currentColor', color === 'currentColor' ? undefined : color)}
      </span>
    );
  }
  return <SymbolGlyph symbolKey={null} fallbackLabel={type.name} size={size} color={color} rotation={rotation} strokeWidth={strokeWidth} className={className} title={type.name} />;
}
