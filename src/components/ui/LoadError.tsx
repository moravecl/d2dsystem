import { AlertTriangle, RefreshCw } from 'lucide-react';

interface Props {
  /** Co se nepodařilo načíst, ve 4. pádě: „klienty", „projekty". */
  what: string;
  onRetry: () => void;
}

/**
 * Stav „data se nepodařilo načíst". Odlišuje výpadek od prázdného seznamu –
 * dřív stránka při chybě tvrdila „Žádní klienti" a uživatel nevěděl, že má zkusit načtení znovu.
 */
export default function LoadError({ what, onRetry }: Props) {
  return (
    <div className="p-12 text-center" role="alert">
      <AlertTriangle className="w-10 h-10 text-amber-400 mx-auto mb-3" />
      <p className="text-sm font-semibold text-white">Nepodařilo se načíst {what}</p>
      <p className="text-xs text-slate-500 mt-1">Zkontrolujte připojení k internetu a zkuste to znovu.</p>
      <button
        onClick={onRetry}
        className="mt-4 inline-flex items-center gap-2 px-4 py-2 text-sm font-medium text-white bg-white/[0.08] hover:bg-white/[0.14] border border-white/10 rounded-xl transition"
      >
        <RefreshCw className="w-4 h-4" /> Zkusit znovu
      </button>
    </div>
  );
}
