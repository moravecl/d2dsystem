import { ChevronLeft, ChevronRight } from 'lucide-react';
import { pageWindow, type PageInfo } from '../../../lib/listState';

interface PaginationProps {
  info: PageInfo;
  onPage: (page: number) => void;
  /** Čeho je seznam, ve 2. pádě množného čísla: „projektů“, „pohybů“. */
  unit?: string;
}

/**
 * Stránkování pod seznamem: „1–50 z 132 projektů“ a přechod mezi stranami.
 * Když se vše vejde na jednu stranu, ukáže jen počet.
 */
export default function Pagination({ info, onPage, unit = 'položek' }: PaginationProps) {
  if (info.total === 0) return null;
  const single = info.pageCount <= 1;
  const buttonBase = 'min-w-9 h-9 px-2 rounded-lg text-sm font-medium transition flex items-center justify-center';

  return (
    <nav aria-label="Stránkování" className="flex flex-wrap items-center justify-between gap-3 px-1">
      <p className="text-xs text-slate-400" aria-live="polite">
        {single
          ? `${info.total.toLocaleString('cs-CZ')} ${unit}`
          : `${info.from.toLocaleString('cs-CZ')}–${info.to.toLocaleString('cs-CZ')} z ${info.total.toLocaleString('cs-CZ')} ${unit}`}
      </p>
      {!single && (
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={() => onPage(info.page - 1)}
            disabled={info.page <= 1}
            aria-label="Předchozí strana"
            className={`${buttonBase} text-slate-300 hover:bg-white/[0.08] disabled:opacity-30 disabled:hover:bg-transparent`}
          >
            <ChevronLeft className="w-4 h-4" />
          </button>
          {pageWindow(info.page, info.pageCount).map((entry, index) => entry === 'gap' ? (
            <span key={`gap-${index}`} className="px-1 text-slate-500 text-sm" aria-hidden="true">…</span>
          ) : (
            <button
              key={entry}
              type="button"
              onClick={() => onPage(entry)}
              aria-current={entry === info.page ? 'page' : undefined}
              aria-label={`Strana ${entry}`}
              className={`${buttonBase} ${entry === info.page ? 'bg-blue-600 text-white' : 'text-slate-300 hover:bg-white/[0.08]'}`}
            >
              {entry}
            </button>
          ))}
          <button
            type="button"
            onClick={() => onPage(info.page + 1)}
            disabled={info.page >= info.pageCount}
            aria-label="Další strana"
            className={`${buttonBase} text-slate-300 hover:bg-white/[0.08] disabled:opacity-30 disabled:hover:bg-transparent`}
          >
            <ChevronRight className="w-4 h-4" />
          </button>
        </div>
      )}
    </nav>
  );
}
