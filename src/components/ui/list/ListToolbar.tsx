import { useId, useState, type ReactNode } from 'react';
import { Search, SlidersHorizontal, X } from 'lucide-react';

interface ListToolbarProps {
  /** Hledání vlevo. Bez něj se pole nezobrazí. */
  search?: { value: string; onChange: (value: string) => void; placeholder: string };
  /** Filtry viditelné stále, v řádku vedle hledání (jeden až dva nejpoužívanější). */
  children?: ReactNode;
  /** Obsah panelu „Další filtry“. Bez něj se tlačítko nezobrazí. */
  more?: ReactNode;
  /** Kolik filtrů z panelu je zapnutých – ukáže se u tlačítka, i když je panel zavřený. */
  moreCount?: number;
  /** Kolik filtrů je zapnutých celkem; od jednoho výš se nabídne „Zrušit filtry“. */
  activeCount: number;
  onReset: () => void;
  /** Ovládání vpravo: řazení, přepínač zobrazení, export. */
  right?: ReactNode;
  /** Atribut pro průvodce aplikací. */
  tourId?: string;
  /** true = bez vlastního rámečku (lišta uvnitř karty, např. pod záložkami). */
  bare?: boolean;
}

/**
 * Jednotný řádek nad seznamem: hledání, hlavní filtry, „Další filtry“, řazení.
 * Hlavní akce stránky (Nový …) sem nepatří, ta je v hlavičce.
 */
export default function ListToolbar({ search, children, more, moreCount = 0, activeCount, onReset, right, tourId, bare }: ListToolbarProps) {
  const [open, setOpen] = useState(false);
  const panelId = useId();

  return (
    <div data-tour={tourId} className={bare ? undefined : 'bg-navy-800/60 backdrop-blur-sm rounded-2xl border border-white/[0.08] p-3 sm:p-4'}>
      <div className="flex flex-wrap items-center gap-2">
        {search && (
          <div className="relative flex-1 min-w-[12rem]">
            <Search className="absolute left-3.5 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-400 pointer-events-none" />
            <input
              type="search"
              aria-label={search.placeholder}
              placeholder={search.placeholder}
              value={search.value}
              onChange={(event) => search.onChange(event.target.value)}
              className="w-full pl-10 pr-4 py-2.5 text-sm border border-white/10 rounded-xl bg-white/[0.04] text-white placeholder:text-slate-500 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500/50 transition"
            />
          </div>
        )}
        {children}
        {more && (
          <button
            type="button"
            onClick={() => setOpen((value) => !value)}
            aria-expanded={open}
            aria-controls={panelId}
            className={`flex items-center gap-1.5 px-3 py-2.5 text-sm font-medium rounded-xl border transition shrink-0 ${
              open || moreCount > 0
                ? 'bg-blue-500/15 text-blue-200 border-blue-500/40'
                : 'bg-white/[0.07] text-slate-300 border-white/10 hover:bg-white/[0.12]'
            }`}
          >
            <SlidersHorizontal className="w-3.5 h-3.5" />
            Další filtry
            {moreCount > 0 && (
              <span className="min-w-5 px-1.5 rounded-md bg-blue-600 text-white text-[11px] font-bold text-center">{moreCount}</span>
            )}
          </button>
        )}
        {activeCount > 0 && (
          <button
            type="button"
            onClick={onReset}
            className="flex items-center gap-1 px-3 py-2.5 text-sm font-medium rounded-xl text-slate-300 hover:text-white border border-white/10 hover:border-white/20 transition shrink-0"
          >
            <X className="w-3.5 h-3.5" />
            Zrušit filtry
          </button>
        )}
        {right && <div className="flex items-center gap-2 ml-auto shrink-0">{right}</div>}
      </div>
      {more && open && (
        <div id={panelId} className="mt-3 pt-3 border-t border-white/[0.06] space-y-2.5">
          {more}
        </div>
      )}
    </div>
  );
}

interface FilterChipsProps {
  label: string;
  options: { key: string; label: string; activeClass?: string }[];
  /** Zapnuté hodnoty; u výběru jedné hodnoty pole s jedním prvkem. */
  selected: string[];
  onToggle: (key: string) => void;
}

/** Skupina přepínacích štítků s popiskem, např. „Stav: Lead · Návrh · Nabídka“. */
export function FilterChips({ label, options, selected, onToggle }: FilterChipsProps) {
  if (options.length === 0) return null;
  return (
    <div className="flex flex-wrap gap-1.5 items-center" role="group" aria-label={label}>
      <span className="text-[10px] font-semibold text-slate-500 uppercase tracking-wider mr-1 w-14 shrink-0">{label}</span>
      {options.map((option) => {
        const active = selected.includes(option.key);
        return (
          <button
            key={option.key}
            type="button"
            aria-pressed={active}
            onClick={() => onToggle(option.key)}
            className={`px-2.5 py-1 text-xs font-medium rounded-lg border transition-all ${
              active
                ? option.activeClass ?? 'bg-blue-500/20 text-blue-300 border-blue-500/40'
                : 'border-white/10 text-slate-400 hover:text-slate-200 hover:border-white/20 bg-transparent'
            }`}
          >
            {option.label}
          </button>
        );
      })}
    </div>
  );
}
