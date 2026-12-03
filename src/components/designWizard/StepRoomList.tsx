import { useMemo, useState } from 'react';
import { AlertTriangle, ChevronDown, Minus, Plus, RotateCcw, Wand2, Loader2 } from 'lucide-react';
import type { Floor, Room } from '../../hooks/useProjectState';
import { getSymbol } from '../../lib/floorplanSymbols';
import { plural } from '../../lib/money';
import {
  BRIEF_DISCIPLINES,
  ROOM_KINDS,
  STANDARD_LEVELS,
  isRoomKind,
  isStandardLevel,
  totalPieces,
  totalsBySymbol,
  type DesignBrief,
  type RoomItem,
  type RoomKind,
  type StandardLevel,
} from '../../lib/designWizard/roomStandards';
import { itemsForRoom, roomAreaM2, roomWindowCount } from '../../lib/designWizard/wizardGenerate';
import SymbolGlyph from '../editor/SymbolGlyph';
import { btnPrimary, card, input, num } from './ui';

interface Props {
  floors: Floor[];
  brief: DesignBrief;
  /** Značky, pro které v systému existuje typ prvku. */
  knownSymbols: ReadonlySet<string>;
  typesLoaded: boolean;
  generating: boolean;
  onRoom: (floorId: string, roomId: string, patch: Partial<Room>) => void;
  onGenerate: () => void;
}

const symbolName = (key: string) => getSymbol(key)?.name ?? key;

function RoomCard({ floor, room, brief, knownSymbols, typesLoaded, onRoom }: {
  floor: Floor; room: Room; brief: DesignBrief; knownSymbols: ReadonlySet<string>; typesLoaded: boolean;
  onRoom: (patch: Partial<Room>) => void;
}) {
  const [showMore, setShowMore] = useState(false);
  const items = itemsForRoom(room, floor, brief);
  const kind = isRoomKind(room.wizardKind) ? room.wizardKind : null;
  const area = roomAreaM2(room, floor);
  const counts = room.wizardCounts ?? {};
  const shown = items.filter((item) => item.qty > 0 || item.standardQty > 0 || counts[item.symbol] !== undefined);
  const more = items.filter((item) => !shown.includes(item));
  const windows = roomWindowCount(room);
  const windowsGuessed = typeof room.windowCount !== 'number' && !room.wizardWindows;

  const setQty = (item: RoomItem, qty: number) => {
    const next = { ...counts };
    const value = Math.max(0, Math.min(99, qty));
    if (value === item.standardQty) delete next[item.symbol];
    else next[item.symbol] = value;
    onRoom({ wizardCounts: Object.keys(next).length > 0 ? next : undefined });
  };

  return (
    <div className={card}>
      <div className="flex flex-wrap items-end gap-3">
        <div className="min-w-[160px] flex-1">
          <p className="text-base font-extrabold text-white">{room.name}</p>
          <p className="text-xs text-slate-400 mt-0.5">
            {area !== null ? `${num(area)} m²` : 'Plocha neznámá (chybí měřítko)'} · {plural(totalPieces(items), 'značka', 'značky', 'značek')}
          </p>
        </div>
        <label className="w-44">
          <span className="block text-[10px] font-extrabold uppercase tracking-wide text-slate-500 mb-1">Typ místnosti</span>
          <select
            className={`${input} !py-1.5 ${kind ? '' : '!border-amber-400/50'}`}
            value={kind ?? ''}
            onChange={(e) => onRoom({ wizardKind: (e.target.value as RoomKind) || undefined, wizardCounts: undefined })}
          >
            <option value="">Vyberte typ…</option>
            {ROOM_KINDS.map((k) => <option key={k.id} value={k.id}>{k.name}</option>)}
          </select>
        </label>
        <label className="w-44">
          <span className="block text-[10px] font-extrabold uppercase tracking-wide text-slate-500 mb-1">Standard</span>
          <select
            className={`${input} !py-1.5`}
            value={isStandardLevel(room.wizardLevel) ? room.wizardLevel : ''}
            onChange={(e) => onRoom({ wizardLevel: (e.target.value as StandardLevel) || undefined, wizardCounts: undefined })}
          >
            <option value="">Podle zadání ({STANDARD_LEVELS.find((l) => l.id === brief.level)?.name})</option>
            {STANDARD_LEVELS.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
          </select>
        </label>
        <label className="w-24">
          <span className="block text-[10px] font-extrabold uppercase tracking-wide text-slate-500 mb-1" title="Podle počtu oken se navrhuje stínění a kontakty zabezpečení. Odhad platí, dokud okna nejsou zakreslená v kroku Místnosti.">
            Okna{windowsGuessed ? ' (odhad)' : ''}
          </span>
          <input
            type="number" min={0} max={20} className={`${input} !py-1.5`} value={windows}
            onChange={(e) => onRoom({ windowCount: Math.max(0, Math.min(20, Math.round(Number(e.target.value) || 0))) })}
          />
        </label>
      </div>

      {shown.length === 0 ? (
        <p className="text-xs text-slate-400 mt-3">Ve zvolených oborech do této místnosti standard nic nenavrhuje.</p>
      ) : (
        <ul className="mt-3 grid gap-2 sm:grid-cols-2 2xl:grid-cols-3">
          {shown.map((item) => {
            const changed = item.qty !== item.standardQty;
            const unknown = typesLoaded && !knownSymbols.has(item.symbol);
            return (
              <li key={item.symbol} className={`flex items-center gap-2 rounded-xl border px-2.5 py-2 ${changed ? 'border-amber-400/40 bg-amber-500/5' : 'border-white/[0.08] bg-white/[0.02]'} ${item.qty === 0 ? 'opacity-60' : ''}`}>
                <span className="text-slate-200 shrink-0"><SymbolGlyph symbolKey={item.symbol} size={22} /></span>
                <span className="flex-1 min-w-0">
                  <span className="block text-xs font-bold text-slate-100 truncate" title={symbolName(item.symbol)}>{symbolName(item.symbol)}</span>
                  {changed && <span className="block text-[10px] text-amber-300">standard {item.standardQty}</span>}
                  {unknown && <span className="block text-[10px] text-red-300">typ prvku chybí, nerozmístí se</span>}
                </span>
                {changed && (
                  <button type="button" onClick={() => setQty(item, item.standardQty)} className="p-1 rounded-md text-amber-300 hover:bg-white/10" title="Vrátit počet podle standardu" aria-label={`Vrátit počet podle standardu: ${symbolName(item.symbol)}`}>
                    <RotateCcw className="w-3.5 h-3.5" />
                  </button>
                )}
                <span className="flex items-center gap-1 shrink-0">
                  <button type="button" onClick={() => setQty(item, item.qty - 1)} disabled={item.qty === 0} className="w-6 h-6 rounded-md bg-white/[0.06] text-slate-200 hover:bg-white/15 disabled:opacity-30 flex items-center justify-center" aria-label={`Ubrat: ${symbolName(item.symbol)}`}>
                    <Minus className="w-3 h-3" />
                  </button>
                  <span className="w-6 text-center text-sm font-extrabold text-white tabular-nums">{item.qty}</span>
                  <button type="button" onClick={() => setQty(item, item.qty + 1)} className="w-6 h-6 rounded-md bg-white/[0.06] text-slate-200 hover:bg-white/15 flex items-center justify-center" aria-label={`Přidat: ${symbolName(item.symbol)}`}>
                    <Plus className="w-3 h-3" />
                  </button>
                </span>
              </li>
            );
          })}
        </ul>
      )}

      {more.length > 0 && (
        <div className="mt-2">
          <button type="button" onClick={() => setShowMore((v) => !v)} className="text-xs font-bold text-slate-400 hover:text-white inline-flex items-center gap-1" aria-expanded={showMore}>
            <ChevronDown className={`w-3.5 h-3.5 transition ${showMore ? 'rotate-180' : ''}`} /> Další možnosti z vyšších standardů ({more.length})
          </button>
          {showMore && (
            <div className="mt-2 flex flex-wrap gap-1.5">
              {more.map((item) => (
                <button key={item.symbol} type="button" onClick={() => setQty(item, 1)} className="inline-flex items-center gap-1.5 rounded-lg border border-white/[0.08] bg-white/[0.02] px-2 py-1 text-xs text-slate-300 hover:bg-white/[0.08]">
                  <Plus className="w-3 h-3" /> <SymbolGlyph symbolKey={item.symbol} size={16} /> {symbolName(item.symbol)}
                </button>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

/** Krok 5: co do které místnosti přijde, s možností upravit typ, standard a počty. */
export default function StepRoomList({ floors, brief, knownSymbols, typesLoaded, generating, onRoom, onGenerate }: Props) {
  const withRooms = floors.filter((f) => (f.rooms ?? []).length > 0);
  const all = useMemo(
    () => withRooms.flatMap((floor) => (floor.rooms ?? []).map((room) => itemsForRoom(room, floor, brief))),
    [withRooms, brief],
  );
  const totals = totalsBySymbol(all);
  const total = [...totals.values()].reduce((sum, n) => sum + n, 0);
  const roomCount = withRooms.reduce((sum, f) => sum + (f.rooms ?? []).length, 0);
  const noKind = withRooms.reduce((sum, f) => sum + (f.rooms ?? []).filter((r) => !isRoomKind(r.wizardKind)).length, 0);
  const noScale = withRooms.filter((f) => !f.scale);
  const missing = typesLoaded ? [...totals.keys()].filter((key) => !knownSymbols.has(key)) : [];
  const keep = brief.underlay === 'keep';

  const byDiscipline = BRIEF_DISCIPLINES.map((d) => {
    const rows = new Map<string, number>();
    for (const items of all) for (const item of items) {
      if (item.discipline === d.id && item.qty > 0) rows.set(item.symbol, (rows.get(item.symbol) ?? 0) + item.qty);
    }
    return { discipline: d, rows: [...rows.entries()] };
  }).filter((group) => group.rows.length > 0);

  return (
    <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_340px]">
      <div className="space-y-5">
        {withRooms.map((floor) => (
          <section key={floor.id} className="space-y-3">
            {withRooms.length > 1 && <h2 className="text-sm font-extrabold uppercase tracking-wide text-slate-400">{floor.name}</h2>}
            {(floor.rooms ?? []).map((room) => (
              <RoomCard
                key={room.id} floor={floor} room={room} brief={brief} knownSymbols={knownSymbols} typesLoaded={typesLoaded}
                onRoom={(patch) => onRoom(floor.id, room.id, patch)}
              />
            ))}
          </section>
        ))}
      </div>

      <aside className="lg:sticky lg:top-0 self-start space-y-4">
        <div className={card}>
          <p className="text-sm font-extrabold text-white">Souhrn návrhu</p>
          <p className="text-xs text-slate-400 mt-1">{plural(roomCount, 'místnost', 'místnosti', 'místností')}, {plural(total, 'značka', 'značky', 'značek')}</p>
          <div className="mt-3 space-y-3 max-h-[44vh] overflow-y-auto pr-1">
            {byDiscipline.map(({ discipline, rows }) => (
              <div key={discipline.id}>
                <p className="text-[10px] font-extrabold uppercase tracking-wide text-slate-500">{discipline.name}</p>
                <ul className="mt-1 space-y-0.5">
                  {rows.map(([symbol, qty]) => (
                    <li key={symbol} className="flex items-center gap-2 text-xs text-slate-200">
                      <SymbolGlyph symbolKey={symbol} size={16} />
                      <span className="flex-1 truncate">{symbolName(symbol)}</span>
                      <span className="font-extrabold tabular-nums">{qty}</span>
                    </li>
                  ))}
                </ul>
              </div>
            ))}
            {byDiscipline.length === 0 && <p className="text-xs text-slate-400">Zatím nic. Vyberte u místností typ.</p>}
          </div>
        </div>

        {(noKind > 0 || noScale.length > 0 || missing.length > 0) && (
          <div className={`${card} border-amber-400/30 space-y-2`}>
            {noKind > 0 && <p className="flex items-start gap-2 text-xs text-amber-200"><AlertTriangle className="w-4 h-4 shrink-0" /> U {plural(noKind, 'místnosti', 'místností', 'místností')} chybí typ, dostanou jen obecné vybavení.</p>}
            {noScale.length > 0 && <p className="flex items-start gap-2 text-xs text-amber-200"><AlertTriangle className="w-4 h-4 shrink-0" /> Bez měřítka ({noScale.map((f) => f.name).join(', ')}) se počty podle plochy berou jako nejmenší možné.</p>}
            {missing.length > 0 && <p className="flex items-start gap-2 text-xs text-amber-200"><AlertTriangle className="w-4 h-4 shrink-0" /> Pro tyto značky v systému chybí typ prvku a nerozmístí se: {missing.map(symbolName).join(', ')}.</p>}
          </div>
        )}

        <div className={card}>
          {keep ? (
            <p className="text-xs text-slate-400 leading-relaxed">Zvolili jste, že se budete držet prvků nakreslených ve výkresu. Průvodce proto nic nerozmístí; seznam vlevo poslouží jako kontrola, co má v které místnosti být.</p>
          ) : (
            <p className="text-xs text-slate-400 leading-relaxed">Značky se rozmístí do místností: vypínače ke dveřím, zásuvky po stěnách, světla do plochy. V návrháři je pak jen posunete tam, kam patří.</p>
          )}
          <button type="button" onClick={onGenerate} disabled={generating || (!keep && total === 0)} className={`${btnPrimary} mt-3 w-full`}>
            {generating ? <Loader2 className="w-4 h-4 animate-spin" /> : <Wand2 className="w-4 h-4" />}
            {keep ? 'Otevřít návrhář' : 'Rozmístit značky do návrhu'}
          </button>
        </div>
      </aside>
    </div>
  );
}
