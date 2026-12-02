import type { ComponentType, ReactNode } from 'react';
import { Inbox, SearchX } from 'lucide-react';

interface EmptyStateProps {
  /** true = seznam je prázdný kvůli hledání nebo filtru, ne proto, že v něm nic není. */
  filtered: boolean;
  /** Ikona pro stav „zatím nic“. */
  icon?: ComponentType<{ className?: string }>;
  /** Text, když v seznamu zatím nic není: „Zatím tu nejsou žádné projekty“. */
  emptyTitle: string;
  /** Rada, jak první položku založit. */
  emptyHint?: ReactNode;
  /** Text, když filtru nic neodpovídá: „Hledání ani filtrům neodpovídá žádný projekt“. */
  filteredTitle: string;
  /** Zruší filtry; zobrazí se jako tlačítko u prázdného výsledku filtru. */
  onReset?: () => void;
  /** Tlačítko pro stav „zatím nic“ (např. „Přidat první zakázku“). */
  action?: { label: string; onClick: () => void };
  /** true = bez vlastního rámečku (uvnitř tabulky nebo karty). */
  bare?: boolean;
}

/**
 * Prázdný seznam. Rozlišuje „zatím nic nemáte“ od „filtru nic neodpovídá“,
 * aby prázdný výsledek hledání neradil zakládat novou položku.
 */
export default function EmptyState({ filtered, icon, emptyTitle, emptyHint, filteredTitle, onReset, action, bare }: EmptyStateProps) {
  const Icon = filtered ? SearchX : icon ?? Inbox;
  return (
    <div className={bare ? 'px-6 py-12 text-center' : 'bg-navy-800/60 backdrop-blur-sm rounded-2xl border border-white/[0.08] px-6 py-14 text-center'}>
      <div className="w-14 h-14 rounded-2xl bg-white/[0.04] flex items-center justify-center mx-auto mb-4">
        <Icon className="w-7 h-7 text-slate-500" />
      </div>
      <p className="text-sm font-medium text-slate-300">{filtered ? filteredTitle : emptyTitle}</p>
      {filtered ? (
        <>
          <p className="text-xs text-slate-500 mt-1">Zkuste upravit hledání nebo zrušit filtry.</p>
          {onReset && (
            <button
              type="button"
              onClick={onReset}
              className="mt-4 px-4 py-2 text-sm font-semibold text-slate-200 bg-white/[0.07] hover:bg-white/[0.12] border border-white/10 rounded-xl transition"
            >
              Zrušit filtry
            </button>
          )}
        </>
      ) : (
        <>
          {emptyHint && <p className="text-xs text-slate-500 mt-1">{emptyHint}</p>}
          {action && (
            <button
              type="button"
              onClick={action.onClick}
              className="mt-4 px-4 py-2 text-sm font-semibold text-white bg-blue-600 hover:bg-blue-700 rounded-xl transition"
            >
              {action.label}
            </button>
          )}
        </>
      )}
    </div>
  );
}
