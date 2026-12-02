import { useEffect, useMemo, useState } from 'react';
import { Search, X } from 'lucide-react';
import type { DesignElementType, ProjectDesignElement } from '../../types/designElements';
import { PALETTE_DISCIPLINES, disciplineOf, legendCodeOf, paletteTypes } from '../../lib/designDisciplines';
import type { PaletteDiscipline } from '../../lib/designDisciplines';
import { foldText } from '../../lib/textFold';
import ElementTypeGlyph from './ElementTypeGlyph';

interface Props {
  elementTypes: DesignElementType[];
  placedElements: ProjectDesignElement[];
  activeTypeId: string | null;
  onStartPlacing: (typeId: string) => void;
}

const RECENT_KEY = 'hs-designer-recent-types';
const RECENT_MAX = 6;

function loadRecent(): string[] {
  try {
    const raw = JSON.parse(localStorage.getItem(RECENT_KEY) ?? '[]');
    return Array.isArray(raw) ? raw.filter((v): v is string => typeof v === 'string').slice(0, RECENT_MAX) : [];
  } catch {
    return [];
  }
}

/**
 * Paleta značek půdorysného návrháře: značky podle oboru, hledání a řádek
 * naposledy použitých. Klik značku „vezme do ruky"; umisťuje se klikáním do
 * půdorysu, dokud uživatel nestiskne Esc.
 */
export default function SymbolPalette({ elementTypes, placedElements, activeTypeId, onStartPlacing }: Props) {
  const [query, setQuery] = useState('');
  const [discipline, setDiscipline] = useState<PaletteDiscipline | 'all'>('all');
  const [recent, setRecent] = useState<string[]>(loadRecent);

  const countByType = useMemo(() => {
    const counts = new Map<string, number>();
    for (const el of placedElements) counts.set(el.element_type_id, (counts.get(el.element_type_id) ?? 0) + (el.quantity || 1));
    return counts;
  }, [placedElements]);

  const offered = useMemo(
    () => paletteTypes(elementTypes, new Set(countByType.keys())),
    [elementTypes, countByType],
  );

  const groups = useMemo(() => {
    const q = foldText(query);
    const byDiscipline = new Map<PaletteDiscipline, DesignElementType[]>();
    for (const type of offered) {
      if (q && !foldText(`${type.name} ${legendCodeOf(type)}`).includes(q)) continue;
      const d = disciplineOf(type);
      if (!byDiscipline.has(d)) byDiscipline.set(d, []);
      byDiscipline.get(d)!.push(type);
    }
    return PALETTE_DISCIPLINES
      .map((d) => ({ ...d, types: byDiscipline.get(d.id) ?? [] }))
      .filter((g) => g.types.length > 0);
  }, [offered, query]);

  const availableDisciplines = useMemo(() => {
    const present = new Set(offered.map((t) => disciplineOf(t)));
    return PALETTE_DISCIPLINES.filter((d) => present.has(d.id));
  }, [offered]);

  // Obor, ve kterém po změně nabídky nic není, by nechal paletu prázdnou.
  useEffect(() => {
    if (discipline !== 'all' && !availableDisciplines.some((d) => d.id === discipline)) setDiscipline('all');
  }, [discipline, availableDisciplines]);

  const recentTypes = useMemo(
    () => recent.map((typeId) => offered.find((t) => t.id === typeId)).filter((t): t is DesignElementType => !!t),
    [recent, offered],
  );

  const pick = (typeId: string) => {
    setRecent((prev) => {
      const next = [typeId, ...prev.filter((v) => v !== typeId)].slice(0, RECENT_MAX);
      try { localStorage.setItem(RECENT_KEY, JSON.stringify(next)); } catch { /* bez paměti naposledy použitých */ }
      return next;
    });
    onStartPlacing(typeId);
  };

  const visibleGroups = query.trim() || discipline === 'all' ? groups : groups.filter((g) => g.id === discipline);

  const tile = (type: DesignElementType) => {
    const active = type.id === activeTypeId;
    const count = countByType.get(type.id) ?? 0;
    return (
      <button
        key={type.id}
        type="button"
        onClick={() => pick(type.id)}
        title={`${type.name} (${legendCodeOf(type)})`}
        className={`relative flex flex-col items-center gap-1 rounded-xl border px-1.5 pt-2 pb-1.5 transition ${
          active
            ? 'border-blue-400 bg-blue-500/20 text-white'
            : 'border-white/[0.08] bg-white/[0.04] text-slate-200 hover:border-white/20 hover:bg-white/[0.08]'
        }`}
      >
        <ElementTypeGlyph type={type} size={30} />
        <span className="w-full text-center text-[10px] font-semibold leading-tight line-clamp-2 min-h-[24px]">{type.name}</span>
        {count > 0 && (
          <span className="absolute top-1 right-1 min-w-[16px] h-4 px-1 rounded-full bg-blue-600 text-white text-[9px] font-extrabold flex items-center justify-center">
            {count}
          </span>
        )}
      </button>
    );
  };

  return (
    <div className="h-full flex flex-col min-h-0">
      <div className="p-3 border-b border-white/10 shrink-0 space-y-2">
        <div className="relative">
          <Search className="w-3.5 h-3.5 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Hledat značku…"
            className="w-full pl-8 pr-8 py-2 text-xs rounded-xl bg-white/[0.06] border border-white/10 text-white placeholder:text-slate-500 focus:outline-none focus:ring-2 focus:ring-blue-500/30"
          />
          {query && (
            <button type="button" onClick={() => setQuery('')} className="absolute right-2 top-1/2 -translate-y-1/2 p-1 text-slate-500 hover:text-white" title="Smazat hledání">
              <X className="w-3 h-3" />
            </button>
          )}
        </div>
        {!query.trim() && availableDisciplines.length > 1 && (
          <div className="flex flex-wrap gap-1">
            <button
              type="button"
              onClick={() => setDiscipline('all')}
              className={`px-2 py-1 rounded-lg text-[10px] font-extrabold transition ${discipline === 'all' ? 'bg-slate-900 text-white' : 'bg-white/[0.06] text-slate-400 hover:text-slate-200'}`}
            >
              Vše
            </button>
            {availableDisciplines.map((d) => (
              <button
                key={d.id}
                type="button"
                onClick={() => setDiscipline(d.id)}
                className={`px-2 py-1 rounded-lg text-[10px] font-extrabold transition ${discipline === d.id ? 'bg-slate-900 text-white' : 'bg-white/[0.06] text-slate-400 hover:text-slate-200'}`}
              >
                {d.name}
              </button>
            ))}
          </div>
        )}
      </div>

      <div className="flex-1 overflow-y-auto p-3 space-y-4">
        {!query.trim() && discipline === 'all' && recentTypes.length > 0 && (
          <section>
            <h3 className="text-[10px] font-extrabold uppercase tracking-widest text-slate-500 mb-2">Naposledy použité</h3>
            <div className="grid grid-cols-3 gap-1.5">{recentTypes.map(tile)}</div>
          </section>
        )}
        {visibleGroups.map((group) => (
          <section key={group.id}>
            <h3 className="text-[10px] font-extrabold uppercase tracking-widest text-slate-400 mb-2 flex items-center gap-2">
              {group.name}
              <span className="text-slate-600">{group.types.length}</span>
            </h3>
            <div className="grid grid-cols-3 gap-1.5">{group.types.map(tile)}</div>
          </section>
        ))}
        {visibleGroups.length === 0 && (
          <p className="text-xs text-slate-500 text-center py-8">
            {query.trim() ? `Žádná značka neodpovídá hledání „${query.trim()}".` : 'Zatím tu nejsou žádné značky.'}
          </p>
        )}
      </div>

      <div className="px-3 py-2 border-t border-white/10 shrink-0 text-[10px] text-slate-500 leading-snug">
        Klikněte na značku a potom do půdorysu. Značka zůstává v ruce, dokud nestisknete Esc. Klávesa R otáčí.
      </div>
    </div>
  );
}
