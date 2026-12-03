import { useEffect, useRef, useState, type MouseEvent, type ReactNode } from 'react';
import { Minus, Plus } from 'lucide-react';
import type { Floor } from '../../hooks/useProjectState';
import { floorAspectRatio } from '../../lib/designWizard/wizardGenerate';

/** Šířka kreslicí plochy v jednotkách SVG; výška se dopočítá z poměru stran. */
export const VIEW_W = 1000;

export interface CanvasDims {
  w: number;
  h: number;
  /** Zvětšení výkresu (1 = celý list na šířku); úchyty se jím dělí, aby zůstaly stejně velké. */
  zoom: number;
}
export interface NormPoint { x: number; y: number }

interface Props {
  floor: Floor;
  cursor?: string;
  /** Klepnutí do výkresu, souřadnice 0..1 v obou osách. */
  onPoint?: (p: NormPoint) => void;
  onMove?: (p: NormPoint | null) => void;
  onDoubleClick?: () => void;
  /**
   * Probíhá tažení (roh obrysu, dveře): pohyb a puštění se hlásí odkudkoli z
   * okna, ne jen nad výkresem. Klepnutí, kterým tažení skončí, se nepředává.
   */
  drag?: { onMove: (p: NormPoint) => void; onEnd: () => void } | null;
  /** Kresba přes výkres v jednotkách SVG: x = nx * dims.w, y = ny * dims.h. */
  children?: (dims: CanvasDims) => ReactNode;
}

const ZOOMS = [1, 1.5, 2, 3, 4];

/** Podklad patra s kresbou přes něj a jednoduchým zvětšením. */
export default function WizardCanvas({ floor, cursor = 'default', onPoint, onMove, onDoubleClick, drag, children }: Props) {
  const [zoom, setZoom] = useState(1);
  const svgRef = useRef<SVGSVGElement>(null);
  const dims: CanvasDims = { w: VIEW_W, h: VIEW_W / floorAspectRatio(floor), zoom };

  const toNorm = (e: MouseEvent): NormPoint | null => {
    const rect = svgRef.current?.getBoundingClientRect();
    if (!rect || rect.width === 0 || rect.height === 0) return null;
    return {
      x: Math.min(1, Math.max(0, (e.clientX - rect.left) / rect.width)),
      y: Math.min(1, Math.max(0, (e.clientY - rect.top) / rect.height)),
    };
  };

  const dragRef = useRef(drag);
  useEffect(() => { dragRef.current = drag; });
  const swallowClick = useRef(false);
  const dragging = Boolean(drag);
  useEffect(() => {
    if (!dragging) return undefined;
    const move = (e: PointerEvent) => {
      const rect = svgRef.current?.getBoundingClientRect();
      if (!rect || rect.width === 0 || rect.height === 0) return;
      dragRef.current?.onMove({
        x: Math.min(1, Math.max(0, (e.clientX - rect.left) / rect.width)),
        y: Math.min(1, Math.max(0, (e.clientY - rect.top) / rect.height)),
      });
    };
    const end = () => {
      // Po puštění přijde ještě klepnutí; to by vybralo jinou místnost.
      swallowClick.current = true;
      window.setTimeout(() => { swallowClick.current = false; }, 80);
      dragRef.current?.onEnd();
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', end);
    window.addEventListener('pointercancel', end);
    return () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', end);
      window.removeEventListener('pointercancel', end);
    };
  }, [dragging]);

  const step = (dir: 1 | -1) => {
    const i = ZOOMS.indexOf(zoom);
    setZoom(ZOOMS[Math.min(ZOOMS.length - 1, Math.max(0, i + dir))]);
  };

  if (!floor.floorplanImg) {
    return (
      <div className="rounded-2xl border border-dashed border-white/[0.15] p-10 text-center text-sm text-slate-400">
        Patro „{floor.name}“ nemá nahraný podklad.
      </div>
    );
  }

  return (
    <div className="relative rounded-2xl border border-white/[0.08] bg-white overflow-hidden">
      <div className="overflow-auto max-h-[72vh]">
        <div className="relative" style={{ width: `${zoom * 100}%` }}>
          <img src={floor.floorplanImg} alt={`Půdorys ${floor.name}`} draggable={false} className="block w-full select-none" />
          <svg
            ref={svgRef}
            viewBox={`0 0 ${dims.w} ${dims.h}`}
            preserveAspectRatio="none"
            className="absolute inset-0 w-full h-full"
            style={{ cursor }}
            onClick={(e) => {
              if (swallowClick.current) { swallowClick.current = false; return; }
              const p = toNorm(e);
              if (p) onPoint?.(p);
            }}
            onMouseMove={(e) => onMove?.(toNorm(e))}
            onMouseLeave={() => onMove?.(null)}
            onDoubleClick={onDoubleClick}
          >
            {children?.(dims)}
          </svg>
        </div>
      </div>
      <div className="absolute top-2 right-2 flex items-center gap-1 rounded-xl bg-slate-900/85 border border-white/10 p-1">
        <button type="button" onClick={() => step(-1)} disabled={zoom === ZOOMS[0]} className="p-1.5 rounded-lg text-slate-200 hover:bg-white/10 disabled:opacity-30" title="Zmenšit" aria-label="Zmenšit">
          <Minus className="w-3.5 h-3.5" />
        </button>
        <span className="text-[11px] font-extrabold text-slate-200 tabular-nums w-10 text-center">{Math.round(zoom * 100)} %</span>
        <button type="button" onClick={() => step(1)} disabled={zoom === ZOOMS[ZOOMS.length - 1]} className="p-1.5 rounded-lg text-slate-200 hover:bg-white/10 disabled:opacity-30" title="Zvětšit" aria-label="Zvětšit">
          <Plus className="w-3.5 h-3.5" />
        </button>
      </div>
    </div>
  );
}
