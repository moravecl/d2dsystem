import { useEffect, useState } from 'react';
import { AlertTriangle, Check, Ruler } from 'lucide-react';
import type { Floor, FloorScale } from '../../hooks/useProjectState';
import { drawingWidthM, parseRatio, ratioFromScale, scaleFromRatio, scaleWarning } from '../../lib/designWizard/drawingScale';
import { floorAspectRatio } from '../../lib/designWizard/wizardGenerate';
import WizardCanvas, { type NormPoint } from './WizardCanvas';
import { btnGhost, btnPrimary, btnSmall, card, fieldLabel, input, num } from './ui';

interface Props {
  floor: Floor;
  onScale: (scale: FloorScale | undefined) => void;
}

const QUICK_RATIOS = [50, 100];

/** Krok 2: měřítko patra, buď poměrem 1 : N (u PDF), nebo dvěma body. */
export default function StepScale({ floor, onScale }: Props) {
  const ar = floorAspectRatio(floor);
  const [picking, setPicking] = useState(false);
  const [points, setPoints] = useState<NormPoint[]>([]);
  const [hover, setHover] = useState<NormPoint | null>(null);
  const [distance, setDistance] = useState('');
  const [ratioText, setRatioText] = useState('');

  useEffect(() => { setPicking(false); setPoints([]); setDistance(''); setRatioText(''); }, [floor.id]);

  const widthM = drawingWidthM(floor.scale ? { ...floor.scale, aspectRatio: ar } : null);
  const warning = scaleWarning(floor.scale ? { ...floor.scale, aspectRatio: ar } : null);
  const currentRatio = ratioFromScale(floor.scale ? { ...floor.scale, aspectRatio: ar } : null, floor.pageWidthMm);
  const detected = floor.drawingRatios ?? [];
  const ratioButtons = [...new Set([...detected, ...QUICK_RATIOS])];

  const applyRatio = (ratio: number | null) => {
    if (!ratio || !floor.pageWidthMm) return;
    const scale = scaleFromRatio(ratio, floor.pageWidthMm, ar);
    if (scale) { onScale(scale); setPicking(false); setPoints([]); }
  };

  const meters = Number(distance.replace(',', '.'));
  const canApplyPoints = points.length === 2 && Number.isFinite(meters) && meters > 0;
  const applyPoints = () => {
    if (!canApplyPoints) return;
    onScale({ p1: points[0], p2: points[1], realDistanceM: meters, aspectRatio: ar });
    setPicking(false); setPoints([]); setDistance('');
  };

  const handlePoint = (p: NormPoint) => {
    if (!picking) return;
    setPoints((prev) => (prev.length >= 2 ? [p] : [...prev, p]));
  };

  // Kontrolní úsečka 5 m v levém dolním rohu: dá se porovnat třeba se dveřmi.
  const barM = widthM && widthM > 60 ? 10 : 5;
  const barFrac = widthM ? barM / widthM : null;

  return (
    <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_340px]">
      <WizardCanvas floor={floor} cursor={picking ? 'crosshair' : 'default'} onPoint={handlePoint} onMove={picking ? setHover : undefined}>
        {({ w, h }) => (
          <>
            {floor.scale && !picking && (
              <g>
                <line x1={floor.scale.p1.x * w} y1={floor.scale.p1.y * h} x2={floor.scale.p2.x * w} y2={floor.scale.p2.y * h} stroke="#2563eb" strokeWidth={2} strokeDasharray="6 4" vectorEffect="non-scaling-stroke" opacity={0.7} />
              </g>
            )}
            {barFrac !== null && barFrac < 0.9 && !picking && (
              <g>
                <rect x={0.03 * w - 6} y={h - 0.03 * w - 26} width={barFrac * w + 12} height={34} rx={6} fill="#0f172a" opacity={0.85} />
                <line x1={0.03 * w} y1={h - 0.03 * w} x2={0.03 * w + barFrac * w} y2={h - 0.03 * w} stroke="#60a5fa" strokeWidth={4} vectorEffect="non-scaling-stroke" />
                <text x={0.03 * w + (barFrac * w) / 2} y={h - 0.03 * w - 9} textAnchor="middle" fontSize={13} fontWeight={800} fill="#e2e8f0">{barM} m</text>
              </g>
            )}
            {picking && points.length === 1 && hover && (
              <line x1={points[0].x * w} y1={points[0].y * h} x2={hover.x * w} y2={hover.y * h} stroke="#dc2626" strokeWidth={2} strokeDasharray="5 4" vectorEffect="non-scaling-stroke" />
            )}
            {picking && points.length === 2 && (
              <line x1={points[0].x * w} y1={points[0].y * h} x2={points[1].x * w} y2={points[1].y * h} stroke="#dc2626" strokeWidth={2.5} vectorEffect="non-scaling-stroke" />
            )}
            {picking && points.map((p, i) => (
              <circle key={i} cx={p.x * w} cy={p.y * h} r={5} fill="#dc2626" stroke="#fff" strokeWidth={2} vectorEffect="non-scaling-stroke" />
            ))}
          </>
        )}
      </WizardCanvas>

      <div className="space-y-4">
        <div className={`${card} ${floor.scale ? 'border-emerald-400/30' : 'border-amber-400/30'}`}>
          {floor.scale && widthM ? (
            <>
              <p className="flex items-center gap-2 text-sm font-extrabold text-emerald-300"><Check className="w-4 h-4" /> Měřítko je nastavené</p>
              <p className="text-sm text-slate-300 mt-2">
                Celý výkres měří na šířku <strong className="text-white">{num(widthM)} m</strong>
                {currentRatio ? <>, což odpovídá měřítku <strong className="text-white">1 : {currentRatio}</strong></> : null}.
              </p>
              <p className="text-xs text-slate-400 mt-1.5">Porovnejte modrou úsečku {barM} m ve výkresu s něčím, co znáte, třeba s dveřmi (80 cm).</p>
              {warning && <p className="mt-2 flex items-start gap-2 text-xs text-amber-300"><AlertTriangle className="w-4 h-4 shrink-0" /> {warning}</p>}
              <button type="button" onClick={() => onScale(undefined)} className={`${btnSmall} mt-3`}>Zrušit měřítko</button>
            </>
          ) : (
            <>
              <p className="flex items-center gap-2 text-sm font-extrabold text-amber-300"><AlertTriangle className="w-4 h-4" /> Měřítko chybí</p>
              <p className="text-xs text-slate-400 mt-1.5">Bez měřítka průvodce nezná plochy místností a počty značek vezme jako nejmenší možné.</p>
            </>
          )}
        </div>

        {floor.pageWidthMm ? (
          <div className={card}>
            <p className="text-sm font-extrabold text-white">Z měřítka výkresu</p>
            <p className="text-xs text-slate-400 mt-1">
              List měří na šířku {Math.round(floor.pageWidthMm)} mm.
              {detected.length > 0 ? ` V textu výkresu je uvedeno měřítko 1 : ${detected[0]}.` : ' Vyberte měřítko, které je napsané v rozpisce výkresu.'}
            </p>
            <div className="mt-3 flex flex-wrap gap-2">
              {ratioButtons.map((ratio) => (
                <button key={ratio} type="button" onClick={() => applyRatio(ratio)} className={currentRatio === ratio ? btnPrimary : btnGhost}>
                  1 : {ratio}{detected.includes(ratio) ? ' (z výkresu)' : ''}
                </button>
              ))}
            </div>
            <form className="mt-3 flex items-end gap-2" onSubmit={(e) => { e.preventDefault(); applyRatio(parseRatio(ratioText)); }}>
              <label className="flex-1">
                <span className={fieldLabel}>Jiné měřítko</span>
                <input className={input} value={ratioText} onChange={(e) => setRatioText(e.target.value)} placeholder="1 : 75" inputMode="numeric" />
              </label>
              <button type="submit" className={btnGhost} disabled={!parseRatio(ratioText)}>Použít</button>
            </form>
          </div>
        ) : null}

        <div className={card}>
          <p className="text-sm font-extrabold text-white">Dvěma body</p>
          <p className="text-xs text-slate-400 mt-1">
            {floor.pageWidthMm
              ? 'Pro sken nebo výkres, který není vytištěný v měřítku.'
              : 'U obrázku rozměr listu neznáme. Klepněte na dva body, mezi kterými znáte vzdálenost, třeba na konce okótované stěny.'}
          </p>
          {!picking ? (
            <button type="button" onClick={() => { setPicking(true); setPoints([]); }} className={`${btnGhost} mt-3`}><Ruler className="w-4 h-4" /> Zaměřit dva body</button>
          ) : (
            <form className="mt-3 space-y-3" onSubmit={(e) => { e.preventDefault(); applyPoints(); }}>
              <p className="text-xs font-bold text-blue-300">
                {points.length === 0 && 'Klepněte ve výkresu na první bod.'}
                {points.length === 1 && 'Klepněte na druhý bod.'}
                {points.length === 2 && 'Zadejte skutečnou vzdálenost mezi body.'}
              </p>
              <label className="block">
                <span className={fieldLabel}>Vzdálenost v metrech</span>
                <input className={input} value={distance} onChange={(e) => setDistance(e.target.value)} placeholder="např. 4,25" inputMode="decimal" disabled={points.length < 2} />
              </label>
              <div className="flex gap-2">
                <button type="submit" className={btnPrimary} disabled={!canApplyPoints}>Nastavit měřítko</button>
                <button type="button" className={btnGhost} onClick={() => { setPicking(false); setPoints([]); }}>Zrušit</button>
              </div>
            </form>
          )}
        </div>
      </div>
    </div>
  );
}
