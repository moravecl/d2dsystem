import { useEffect, useState } from 'react';
import { X } from 'lucide-react';
import {
  DEFAULT_WALL_KIND, HEIGHT_DISCIPLINES, HEIGHT_MAX_CM, WALL_KINDS, boxKindName, isWallKind,
} from '../../lib/designWalls';
import type { StandardHeights, WallKind } from '../../lib/designWalls';

interface Props {
  heights: StandardHeights;
  wallKind: WallKind | null;
  onChange: (changes: { heights?: StandardHeights; wallKind?: WallKind | null }) => void;
  onClose: () => void;
}

const INPUT = 'w-20 px-2 py-1.5 rounded-lg bg-white/[0.06] border border-white/10 text-sm text-right text-white placeholder-slate-600 focus:outline-none focus:ring-2 focus:ring-blue-500/30';

/**
 * Standardy projektu: v jaké výšce se osazují vypínače a zásuvky a z čeho
 * jsou stěny. Výšku jedné značky lze změnit v jejím detailu.
 */
export default function DesignStandardsModal({ heights, wallKind, onChange, onClose }: Props) {
  const [texts, setTexts] = useState<Record<string, string>>(
    () => Object.fromEntries(HEIGHT_DISCIPLINES.map((d) => [d.id, heights[d.id] ? String(heights[d.id]) : ''])),
  );

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const commit = (next: Record<string, string>) => {
    const out: StandardHeights = {};
    for (const discipline of HEIGHT_DISCIPLINES) {
      const cm = Number((next[discipline.id] ?? '').replace(',', '.'));
      if (Number.isFinite(cm) && cm > 0 && cm <= HEIGHT_MAX_CM) out[discipline.id] = Math.round(cm);
    }
    onChange({ heights: out });
  };

  const fillSuggested = () => {
    const next = { ...texts };
    for (const discipline of HEIGHT_DISCIPLINES) {
      if (!next[discipline.id]?.trim()) next[discipline.id] = String(discipline.suggested);
    }
    setTexts(next);
    commit(next);
  };

  const effectiveKind = wallKind ?? DEFAULT_WALL_KIND;
  const anyEmpty = HEIGHT_DISCIPLINES.some((d) => !texts[d.id]?.trim());

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm p-4" role="dialog" aria-modal="true" aria-label="Standardy projektu">
      <div className="bg-slate-900 border border-white/10 rounded-2xl shadow-2xl w-full max-w-md flex flex-col" style={{ maxHeight: '92vh' }}>
        <div className="px-5 py-4 border-b border-white/10 flex items-center justify-between">
          <h2 className="text-base font-extrabold text-white">Standardy projektu</h2>
          <button onClick={onClose} aria-label="Zavřít" className="p-2 rounded-lg hover:bg-white/[0.06] transition">
            <X className="w-4 h-4 text-slate-400" />
          </button>
        </div>

        <div className="p-5 space-y-6 overflow-y-auto">
          <section>
            <div className="flex items-center justify-between gap-3 mb-2">
              <h3 className="text-xs font-bold uppercase tracking-wider text-slate-400">Výška osazení od podlahy</h3>
              {anyEmpty && (
                <button type="button" onClick={fillSuggested} className="text-xs font-bold text-blue-400 hover:text-blue-300">
                  Doplnit obvyklé výšky
                </button>
              )}
            </div>
            <div className="space-y-2">
              {HEIGHT_DISCIPLINES.map((discipline) => (
                <div key={discipline.id} className="flex items-center gap-3">
                  <label htmlFor={`height-${discipline.id}`} className="flex-1 text-sm text-slate-200">{discipline.name}</label>
                  <input
                    id={`height-${discipline.id}`}
                    value={texts[discipline.id] ?? ''}
                    onChange={(e) => setTexts((prev) => ({ ...prev, [discipline.id]: e.target.value }))}
                    onBlur={() => commit(texts)}
                    onKeyDown={(e) => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur(); }}
                    inputMode="numeric"
                    placeholder={String(discipline.suggested)}
                    className={INPUT}
                  />
                  <span className="w-6 text-xs text-slate-400">cm</span>
                </div>
              ))}
            </div>
            <p className="mt-2 text-xs text-slate-500">
              Platí pro všechny značky oboru. Jinou výšku jedné značky zadáte v jejím detailu (pole Výška);
              taková značka je pak ve výkresu a v tisku popsaná. Prázdné pole znamená, že se výška neuvádí.
            </p>
          </section>

          <section>
            <h3 className="text-xs font-bold uppercase tracking-wider text-slate-400 mb-2">Materiál stěn</h3>
            <select
              value={effectiveKind}
              onChange={(e) => {
                if (isWallKind(e.target.value)) onChange({ wallKind: e.target.value === DEFAULT_WALL_KIND ? null : e.target.value });
              }}
              aria-label="Materiál stěn v projektu"
              className="w-full px-3 py-2 rounded-lg bg-white/[0.06] border border-white/10 text-sm text-white focus:outline-none focus:ring-2 focus:ring-blue-500/30"
            >
              {WALL_KINDS.map((kind) => (
                <option key={kind.id} value={kind.id} className="bg-slate-800">{kind.name} ({kind.hint.toLowerCase()})</option>
              ))}
            </select>
            <p className="mt-2 text-xs text-slate-500">
              Značky dostanou ve výkazu krabici {boxKindName(effectiveKind)}. Stěny z jiného materiálu nakreslíte nástrojem Stěny
              v levé liště; krabice u nich se řídí jejich materiálem.
            </p>
          </section>
        </div>

        <div className="px-5 py-4 border-t border-white/10 flex justify-end">
          <button onClick={onClose} className="px-4 py-2 rounded-xl bg-blue-600 text-white text-sm font-bold hover:bg-blue-700 transition">Hotovo</button>
        </div>
      </div>
    </div>
  );
}
