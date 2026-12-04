import { Check, X } from 'lucide-react';
import type { FloorScale } from '../../hooks/useProjectState';
import { polylineLengthM } from '../catalog/floorplan/geometry';
import { WALL_KINDS, boxKindName, isWallKind, wallKindColor } from '../../lib/designWalls';
import type { FloorWall, WallKind } from '../../lib/designWalls';

interface Props {
  walls: FloorWall[];
  scale?: FloorScale;
  /** Materiál stěn, které v půdorysu nakreslené nejsou. */
  defaultKind: WallKind;
  onDefaultKindChange: (kind: WallKind) => void;
  /** Materiál právě kreslené stěny; null = nekreslí se. */
  drawingKind: WallKind | null;
  drawingPointCount: number;
  activeWallId: string | null;
  onStartDraw: (kind: WallKind) => void;
  onFinishWall: () => void;
  onStopDraw: () => void;
  onSelect: (wallId: string | null) => void;
  onUpdateKind: (wallId: string, kind: WallKind) => void;
  onRemove: (wallId: string) => void;
}

const SELECT = 'w-full px-2 py-1.5 rounded-lg bg-white/[0.06] border border-white/10 text-xs text-white focus:outline-none focus:ring-2 focus:ring-blue-500/30';

/** Pravý panel nástroje Stěny: výchozí materiál, kreslení a seznam nakreslených stěn. */
export default function WallsPanel({
  walls, scale, defaultKind, onDefaultKindChange, drawingKind, drawingPointCount, activeWallId,
  onStartDraw, onFinishWall, onStopDraw, onSelect, onUpdateKind, onRemove,
}: Props) {
  return (
    <div className="p-4 border-b border-white/10 space-y-4">
      <div className="text-[10px] font-extrabold uppercase tracking-widest text-slate-400 flex items-center gap-2">
        Stěny {walls.length > 0 && <span className="bg-white/[0.06] px-1.5 py-0.5 rounded text-[10px]">{walls.length}</span>}
      </div>

      <div>
        <label htmlFor="walls-default" className="block text-[11px] font-bold text-slate-400 mb-1">Ostatní stěny v projektu</label>
        <select
          id="walls-default"
          value={defaultKind}
          onChange={(e) => { if (isWallKind(e.target.value)) onDefaultKindChange(e.target.value); }}
          className={SELECT}
        >
          {WALL_KINDS.map((kind) => <option key={kind.id} value={kind.id} className="bg-slate-800">{kind.name}</option>)}
        </select>
        <p className="mt-1.5 text-[11px] text-slate-500 leading-snug">
          Kreslete jen stěny z jiného materiálu. Značka u nakreslené stěny dostane ve výkazu krabici podle ní,
          ostatní krabici {boxKindName(defaultKind)}.
        </p>
      </div>

      <div>
        <div className="text-[11px] font-bold text-slate-400 mb-1.5">Nakreslit stěnu z materiálu</div>
        <div className="grid grid-cols-1 gap-1">
          {WALL_KINDS.map((kind) => {
            const active = drawingKind === kind.id;
            return (
              <button
                key={kind.id}
                type="button"
                onClick={() => onStartDraw(kind.id)}
                aria-pressed={active}
                title={kind.hint}
                className={`flex items-center gap-2 px-2.5 py-1.5 rounded-lg text-left text-xs font-bold transition border ${
                  active ? 'bg-blue-600 border-blue-500 text-white' : 'bg-white/[0.04] border-white/[0.06] text-slate-300 hover:bg-white/[0.08]'
                }`}
              >
                <span className="w-3 h-3 rounded-full shrink-0 border border-white/40" style={{ backgroundColor: kind.color }} />
                <span className="flex-1 truncate">{kind.name}</span>
                <span className={`text-[10px] font-medium truncate ${active ? 'text-blue-100' : 'text-slate-400'}`}>krabice {kind.box}</span>
              </button>
            );
          })}
        </div>
      </div>

      {drawingKind && (
        <div className="bg-blue-500/10 border border-blue-400/30 rounded-xl p-2.5 text-xs text-blue-200">
          <p className="font-bold">
            {drawingPointCount === 0 ? 'Klikněte na začátek stěny.' : 'Klikejte další body stěny. Stěnu dokončí dvojklik nebo Enter.'}
          </p>
          <div className="mt-2 flex gap-1.5">
            <button
              type="button"
              onClick={onFinishWall}
              disabled={drawingPointCount < 2}
              className="flex-1 px-2 py-1.5 rounded-lg bg-blue-600 text-white font-bold hover:bg-blue-700 transition disabled:opacity-40 flex items-center justify-center gap-1"
            >
              <Check className="w-3 h-3" /> Dokončit stěnu
            </button>
            <button type="button" onClick={onStopDraw} className="px-2 py-1.5 rounded-lg bg-white/[0.06] text-slate-200 font-bold hover:bg-white/[0.1] transition">
              Konec kreslení
            </button>
          </div>
        </div>
      )}

      {walls.length === 0 ? (
        !drawingKind && (
          <div className="bg-white/[0.04] border border-white/[0.06] rounded-xl p-2.5 text-xs text-slate-500">
            Zatím není nakreslená žádná stěna; všechny se berou jako {WALL_KINDS.find((k) => k.id === defaultKind)?.name.toLowerCase()}.
          </div>
        )
      ) : (
        <ul className="space-y-1" aria-label="Nakreslené stěny">
          {walls.map((wall, index) => {
            const active = wall.id === activeWallId;
            const meters = scale ? polylineLengthM(wall.points, scale) : 0;
            return (
              <li
                key={wall.id}
                className={`flex items-center gap-2 rounded-lg px-2 py-1.5 border text-[11px] ${
                  active ? 'bg-blue-500/10 border-blue-400/40' : 'bg-navy-800/60 border-white/[0.06]'
                }`}
              >
                <button
                  type="button"
                  onClick={() => onSelect(active ? null : wall.id)}
                  aria-pressed={active}
                  title="Ukázat stěnu ve výkresu"
                  className="flex items-center gap-1.5 shrink-0 font-extrabold text-slate-200"
                >
                  <span className="w-3 h-3 rounded-full border border-white/40" style={{ backgroundColor: wallKindColor(wall.kind) }} />
                  {index + 1}
                </button>
                <select
                  value={wall.kind}
                  onChange={(e) => { if (isWallKind(e.target.value)) onUpdateKind(wall.id, e.target.value); }}
                  aria-label={`Materiál stěny ${index + 1}`}
                  className="flex-1 min-w-0 px-1.5 py-1 rounded bg-white/[0.06] border border-white/10 text-[11px] text-white focus:outline-none"
                >
                  {WALL_KINDS.map((kind) => <option key={kind.id} value={kind.id} className="bg-slate-800">{kind.name}</option>)}
                </select>
                {meters > 0 && <span className="shrink-0 text-slate-400 tabular-nums">{meters.toLocaleString('cs-CZ', { maximumFractionDigits: 1 })} m</span>}
                <button
                  type="button"
                  onClick={() => onRemove(wall.id)}
                  aria-label={`Smazat stěnu ${index + 1}`}
                  className="p-0.5 rounded text-slate-400 hover:text-red-400 transition shrink-0"
                >
                  <X className="w-3 h-3" />
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
