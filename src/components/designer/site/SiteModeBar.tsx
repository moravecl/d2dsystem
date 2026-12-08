import { HardHat, Loader2, Maximize2, Minimize2, MessageSquarePlus, Save, X } from 'lucide-react';

/**
 * Lišta návrhu na stavbě: jasně říká, že se upravuje návrh v realizaci,
 * proti které verzi a co se změnilo; ukládá verzi ze stavby.
 */
export default function SiteModeBar({
  baselineLabel, counts, saving, dirtyHint, noteMode, notesCount, fullscreen,
  onSave, onClose, onToggleNoteMode, onToggleFullscreen,
}: {
  baselineLabel: string | null;
  counts: { added: number; changed: number; moved: number; removed: number };
  saving: boolean;
  /** Návrh se ještě průběžně ukládá. */
  dirtyHint: boolean;
  noteMode: boolean;
  notesCount: number;
  fullscreen: boolean;
  onSave: () => void;
  onClose: () => void;
  onToggleNoteMode: () => void;
  onToggleFullscreen: (() => void) | null;
}) {
  const parts = [
    counts.added ? `+${counts.added} přidáno` : '',
    counts.changed ? `${counts.changed} změněno` : '',
    counts.moved ? `${counts.moved} posunuto` : '',
    counts.removed ? `−${counts.removed} odebráno` : '',
  ].filter(Boolean);
  const btn = 'flex items-center justify-center gap-1.5 min-h-[44px] min-w-[44px] px-3 rounded-xl text-sm font-extrabold transition';

  return (
    <div className="shrink-0 bg-orange-500/15 border-b-2 border-orange-400/60 px-2 sm:px-4 py-1.5 flex items-center gap-2 flex-wrap" role="region" aria-label="Úpravy v realizaci">
      <div className="flex items-center gap-2 min-w-0 flex-1">
        <HardHat className="w-5 h-5 text-orange-300 shrink-0" aria-hidden />
        <div className="min-w-0">
          <div className="text-sm font-extrabold text-orange-100 leading-tight">Úpravy v realizaci</div>
          <div className="text-[11px] text-orange-200/80 leading-tight truncate">
            {baselineLabel ? `Proti schválené verzi ${baselineLabel}` : 'Schválená verze není vybraná'}
            {parts.length > 0 ? ` · ${parts.join(', ')}` : ' · zatím beze změn'}
          </div>
        </div>
      </div>
      <button
        type="button"
        onClick={onToggleNoteMode}
        aria-pressed={noteMode}
        className={`${btn} ${noteMode ? 'bg-amber-400 text-slate-900' : 'bg-white/[0.08] text-orange-100 hover:bg-white/[0.14]'}`}
        title="Poznámka na stavbě: klepněte do plánu na místo, ke kterému patří"
      >
        <MessageSquarePlus className="w-4 h-4" />
        <span className="hidden sm:inline">{noteMode ? 'Klepněte do plánu' : 'Poznámka'}</span>
        {notesCount > 0 && <span className="text-[11px] tabular-nums opacity-80">{notesCount}</span>}
      </button>
      {onToggleFullscreen && (
        <button type="button" onClick={onToggleFullscreen} className={`${btn} bg-white/[0.08] text-orange-100 hover:bg-white/[0.14]`} title={fullscreen ? 'Ukončit celou obrazovku' : 'Celá obrazovka'}>
          {fullscreen ? <Minimize2 className="w-4 h-4" /> : <Maximize2 className="w-4 h-4" />}
        </button>
      )}
      <button
        type="button"
        onClick={onSave}
        disabled={saving || !baselineLabel}
        className={`${btn} bg-orange-600 text-white hover:bg-orange-700 disabled:opacity-50`}
        title="Uloží verzi ze stavby a přepočítá vícepráce"
      >
        {saving || dirtyHint ? <Loader2 className="w-4 h-4 animate-spin" /> : <Save className="w-4 h-4" />}
        <span>Uložit<span className="hidden sm:inline"> stav ze stavby</span></span>
      </button>
      <button type="button" onClick={onClose} className={`${btn} bg-white/[0.08] text-orange-100 hover:bg-white/[0.14]`} title="Zavřít návrh na stavbě">
        <X className="w-4 h-4" />
      </button>
    </div>
  );
}
