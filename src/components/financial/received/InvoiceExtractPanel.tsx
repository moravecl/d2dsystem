import { useRef, useState, type DragEvent } from 'react';
import { AlertTriangle, ExternalLink, FileText, Info, Loader2, RefreshCw, Sparkles, Upload, X } from 'lucide-react';
import { INVOICE_FILE_ACCEPT } from '../../../lib/receivedInvoices/invoiceExtract';
import type { ExtractPanelState } from './extractPanelState';

/**
 * Nahrání originálu faktury a jeho vytěžení pomocí AI. Nad formulářem
 * přijaté faktury: přetažení nebo výběr souboru, průběh, výsledek kontrol.
 */
export default function InvoiceExtractPanel({ state, onFile, onRetry, onClear, keepsFile }: {
  state: ExtractPanelState;
  onFile: (file: File) => void;
  onRetry: () => void;
  onClear: () => void;
  /** Soubor se po uložení přiloží k faktuře (nová faktura). */
  keepsFile: boolean;
}) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [over, setOver] = useState(false);

  const pick = (files: FileList | null) => {
    const f = files?.[0];
    if (f) onFile(f);
    if (inputRef.current) inputRef.current.value = '';
  };

  const onDrop = (e: DragEvent) => {
    e.preventDefault();
    setOver(false);
    pick(e.dataTransfer.files);
  };

  const openOriginal = () => {
    if (!state.file) return;
    const url = URL.createObjectURL(state.file);
    window.open(url, '_blank', 'noopener');
    setTimeout(() => URL.revokeObjectURL(url), 60_000);
  };

  const warnings = state.checks.filter((c) => c.level === 'warning');
  const infos = state.checks.filter((c) => c.level === 'info');

  return (
    <section aria-label="Vytěžení faktury" className="space-y-3">
      <input ref={inputRef} type="file" accept={INVOICE_FILE_ACCEPT} className="hidden" onChange={(e) => pick(e.target.files)} />
      {!state.file ? (
        <div
          onDragOver={(e) => { e.preventDefault(); setOver(true); }}
          onDragLeave={() => setOver(false)}
          onDrop={onDrop}
          className={`flex flex-col sm:flex-row items-center gap-4 px-5 py-4 rounded-xl border-2 border-dashed transition ${over ? 'border-blue-400 bg-blue-500/10' : 'border-white/10 bg-white/[0.02]'}`}
        >
          <div className="w-10 h-10 rounded-xl bg-blue-500/10 flex items-center justify-center shrink-0">
            <Sparkles className="w-5 h-5 text-blue-400" />
          </div>
          <div className="flex-1 text-center sm:text-left">
            <div className="text-sm font-semibold text-white">Nahrajte fakturu a údaje vyplní AI</div>
            <div className="text-xs text-slate-500">PDF nebo fotka (JPG, PNG) do 10 MB. Přetáhněte sem, nebo vyberte soubor.
              {keepsFile && ' Soubor se uloží k faktuře jako příloha.'}</div>
          </div>
          <button
            type="button"
            onClick={() => inputRef.current?.click()}
            className="flex items-center gap-2 px-4 py-2 text-sm font-semibold text-white bg-blue-600 hover:bg-blue-700 rounded-lg transition"
          >
            <Upload className="w-4 h-4" /> Vybrat fakturu
          </button>
        </div>
      ) : (
        <div className="rounded-xl border border-white/10 bg-white/[0.03]">
          <div className="flex items-center gap-3 px-4 py-3">
            <FileText className="w-4 h-4 text-slate-400 shrink-0" />
            <div className="flex-1 min-w-0">
              <div className="text-sm font-medium text-white truncate">{state.file.name}</div>
              <div className="text-xs text-slate-500" role="status">
                {state.busy ? 'AI čte fakturu, obvykle to trvá 10 až 40 sekund…'
                  : state.error ? 'Vytěžení se nepovedlo.'
                  : state.done ? `Údaje vyplněné z faktury. Zkontrolujte je před uložením.${state.costUsd ? ` (cena čtení ${state.costUsd.toFixed(3)} $)` : ''}`
                  : ''}
              </div>
            </div>
            {state.busy && <Loader2 className="w-4 h-4 text-blue-400 animate-spin shrink-0" aria-hidden />}
            <button type="button" onClick={openOriginal} title="Otevřít originál"
              className="p-1.5 rounded-lg text-slate-400 hover:text-blue-400 hover:bg-blue-500/10 transition">
              <ExternalLink className="w-4 h-4" />
            </button>
            {!state.busy && (
              <button type="button" onClick={onRetry} title="Vytěžit znovu"
                className="p-1.5 rounded-lg text-slate-400 hover:text-blue-400 hover:bg-blue-500/10 transition">
                <RefreshCw className="w-4 h-4" />
              </button>
            )}
            {!state.busy && (
              <button type="button" onClick={onClear} title={keepsFile ? 'Odebrat soubor' : 'Zavřít'}
                className="p-1.5 rounded-lg text-slate-400 hover:text-red-400 hover:bg-red-500/10 transition">
                <X className="w-4 h-4" />
              </button>
            )}
          </div>
          {state.error && (
            <div className="px-4 pb-3 text-xs text-red-400" role="alert">{state.error}</div>
          )}
          {(warnings.length > 0 || infos.length > 0) && (
            <ul className="px-4 pb-3 space-y-1.5" aria-label="Kontrola vytěžených údajů">
              {warnings.map((c, i) => (
                <li key={`w${i}`} className="flex items-start gap-2 text-xs text-amber-300">
                  <AlertTriangle className="w-3.5 h-3.5 mt-0.5 shrink-0" aria-hidden /> {c.text}
                </li>
              ))}
              {infos.map((c, i) => (
                <li key={`i${i}`} className="flex items-start gap-2 text-xs text-slate-400">
                  <Info className="w-3.5 h-3.5 mt-0.5 shrink-0" aria-hidden /> {c.text}
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </section>
  );
}
