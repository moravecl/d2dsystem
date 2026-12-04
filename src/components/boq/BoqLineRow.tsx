import { useEffect, useState } from 'react';
import { Link2, RotateCcw } from 'lucide-react';
import type { BoqLine, LineOverride } from '../../lib/designPricing';
import { formatQuantity, overrideHasContent, sectionName } from '../../lib/designPricing';
import { formatKc } from '../../lib/money';

interface Props {
  line: BoqLine;
  /** Zobrazit stitek sekce (u spolecnych polozek se skupinami se vynechava). */
  showSection?: boolean;
  /** Zvyraznit radek (pravidlo vybrane v administraci k vyzkouseni). */
  highlighted?: boolean;
  readOnly?: boolean;
  onOverride: (key: string, override: LineOverride | null) => void;
  /** Otevře výběr produktu, na který se má doplněk v projektu napojit. */
  onLink?: (line: BoqLine) => void;
}

const SECTION_DOT: Record<string, string> = {
  devices: 'bg-blue-400',
  frames: 'bg-teal-400',
  mounting: 'bg-amber-400',
  cables: 'bg-yellow-300',
  labor: 'bg-slate-300',
};

function parseQuantity(text: string): number | null {
  const value = Number(text.replace(/\s/g, '').replace(',', '.'));
  return Number.isFinite(value) && value >= 0 ? value : null;
}

/** Jeden radek vykazu: pristroj nebo doplnena polozka s duvodem, vypnutim a prepsanim mnozstvi. */
export default function BoqLineRow({ line, showSection = true, highlighted = false, readOnly = false, onOverride, onLink }: Props) {
  const [text, setText] = useState(formatQuantity(line.quantity));
  useEffect(() => { setText(formatQuantity(line.quantity)); }, [line.quantity]);

  // Napojení na produkt se při změně množství nebo vypnutí nesmí ztratit.
  const base = (): LineOverride => (line.overrideProductId ? { productId: line.overrideProductId } : {});
  const save = (next: LineOverride) => onOverride(line.key, overrideHasContent(next) ? next : null);

  const commit = () => {
    const value = parseQuantity(text);
    if (value === null) { setText(formatQuantity(line.quantity)); return; }
    if (value === line.quantity) return;
    const next = base();
    if (line.disabled) next.disabled = true;
    if (value !== line.autoQuantity) next.quantity = value;
    save(next);
  };

  const toggle = () => {
    const next = base();
    if (!line.disabled) next.disabled = true;
    if (line.overridden) next.quantity = line.quantity;
    save(next);
  };

  const reset = () => {
    const next = base();
    if (line.disabled) next.disabled = true;
    save(next);
  };

  const total = line.quantity * line.unitPrice;
  const editable = !readOnly && line.canOverrideQuantity && !line.disabled;

  return (
    <div
      data-line-key={line.key}
      className={`flex items-center gap-3 px-3 py-1.5 rounded-lg text-sm ${
        highlighted ? 'bg-blue-500/10 ring-1 ring-blue-500/30' : 'hover:bg-white/[0.03]'
      } ${line.disabled ? 'opacity-45' : ''}`}
    >
      {line.canDisable && !readOnly ? (
        <input
          type="checkbox"
          checked={!line.disabled}
          onChange={toggle}
          aria-label={line.disabled ? `Zapnout položku ${line.name}` : `Vypnout položku ${line.name}`}
          title={line.disabled ? 'Položka je pro tento projekt vypnutá' : 'Vypnout jen pro tento projekt'}
          className="w-4 h-4 shrink-0 rounded border-white/20 bg-white/[0.06] accent-blue-500"
        />
      ) : (
        <span className="w-4 shrink-0" />
      )}

      <span className={`w-1.5 h-1.5 rounded-full shrink-0 ${SECTION_DOT[line.section] ?? 'bg-slate-400'}`} title={sectionName(line.section)} />

      <div className="min-w-0 flex-1">
        <div className={`truncate ${line.origin === 'device' ? 'font-bold text-white' : 'text-slate-200'} ${line.disabled ? 'line-through' : ''}`}>
          {line.name}
          {line.code && <span className="ml-2 text-xs text-slate-500">{line.code}</span>}
        </div>
        <div className="text-[11px] text-slate-500 truncate">
          {showSection && <span className="text-slate-400">{sectionName(line.section)} · </span>}
          {line.reason}
          {line.overrideProductId && <span className="text-blue-300"> · napojeno na produkt</span>}
          {line.overridden && <span className="text-blue-300"> · přepsáno (z pravidla {formatQuantity(line.autoQuantity)} {line.unit})</span>}
          {!line.disabled && line.missingPrice && <span className="text-amber-400"> · chybí cena</span>}
          {!line.disabled && !line.missingPrice && line.missingCost && <span className="text-amber-400/80"> · bez nákupní ceny</span>}
        </div>
      </div>

      <div className="flex items-center gap-1.5 shrink-0">
        {line.canLinkProduct && !readOnly && onLink && !line.disabled && (
          <button
            type="button"
            onClick={() => onLink(line)}
            title={line.overrideProductId ? 'Změnit produkt, na který je položka napojená' : 'Napojit na produkt z katalogu'}
            aria-label={`${line.overrideProductId ? 'Změnit produkt položky' : 'Napojit na produkt položku'} ${line.name}`}
            className={`p-1 rounded hover:bg-white/[0.08] ${line.overrideProductId ? 'text-blue-300' : line.productId ? 'text-slate-500' : 'text-amber-300'}`}
          >
            <Link2 className="w-3.5 h-3.5" />
          </button>
        )}
        {line.overridden && !readOnly && (
          <button type="button" onClick={reset} title="Vrátit množství podle pravidla" aria-label="Vrátit množství podle pravidla" className="p-1 rounded hover:bg-white/[0.08] text-blue-300">
            <RotateCcw className="w-3.5 h-3.5" />
          </button>
        )}
        {editable ? (
          <input
            value={text}
            onChange={(e) => setText(e.target.value)}
            onBlur={commit}
            onKeyDown={(e) => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur(); }}
            inputMode="decimal"
            aria-label={`Množství položky ${line.name}`}
            className={`w-16 px-2 py-1 rounded-md bg-white/[0.06] border text-right text-sm text-white focus:outline-none focus:ring-2 focus:ring-blue-500/30 ${
              line.overridden ? 'border-blue-500/50' : 'border-white/10'
            }`}
          />
        ) : (
          <span className="w-16 text-right text-white tabular-nums">{formatQuantity(line.quantity)}</span>
        )}
        <span className="w-7 text-xs text-slate-400">{line.unit}</span>
      </div>

      <div className="hidden sm:block w-24 text-right text-xs text-slate-400 tabular-nums shrink-0">{formatKc(line.unitPrice)}</div>
      <div className="w-28 text-right font-bold text-white tabular-nums shrink-0">{line.disabled ? '–' : formatKc(total)}</div>
    </div>
  );
}
