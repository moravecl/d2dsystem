import { Check, Cpu } from 'lucide-react';
import {
  BRIEF_DISCIPLINES,
  STANDARD_LEVELS,
  type BriefDiscipline,
  type DesignBrief,
} from '../../lib/designWizard/roomStandards';
import { choiceClass } from './ui';

interface Props {
  brief: DesignBrief;
  onChange: (brief: DesignBrief) => void;
}

/** Krok 3: které obory se řeší a v jakém standardu. */
export default function StepBrief({ brief, onChange }: Props) {
  const toggle = (id: BriefDiscipline) => {
    const has = brief.disciplines.includes(id);
    onChange({ ...brief, disciplines: has ? brief.disciplines.filter((d) => d !== id) : [...brief.disciplines, id] });
  };

  return (
    <div className="space-y-7 max-w-5xl">
      <section>
        <h2 className="text-lg font-extrabold text-white">Co budeme řešit</h2>
        <p className="text-sm text-slate-400 mt-1">Vyberte obory. Průvodce do místností navrhne jen značky z vybraných oborů.</p>
        <div className="mt-3 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {BRIEF_DISCIPLINES.map((d) => {
            const active = brief.disciplines.includes(d.id);
            return (
              <button key={d.id} type="button" role="checkbox" aria-checked={active} onClick={() => toggle(d.id)} className={choiceClass(active)}>
                <span className="flex items-center gap-2">
                  <span className={`w-5 h-5 rounded-md border flex items-center justify-center shrink-0 ${active ? 'bg-blue-600 border-blue-600' : 'border-white/25'}`}>
                    {active && <Check className="w-3.5 h-3.5 text-white" />}
                  </span>
                  <span className="text-sm font-extrabold">{d.name}</span>
                </span>
                <span className="block text-xs text-slate-400 mt-1.5 leading-relaxed">{d.hint}</span>
              </button>
            );
          })}
        </div>
        {brief.disciplines.length === 0 && <p className="mt-2 text-sm text-amber-300">Vyberte aspoň jeden obor.</p>}
      </section>

      <section>
        <h2 className="text-lg font-extrabold text-white">V jakém standardu</h2>
        <p className="text-sm text-slate-400 mt-1">Platí pro celý projekt. U každé místnosti ho pak půjde změnit zvlášť.</p>
        <div className="mt-3 grid gap-3 md:grid-cols-3" role="radiogroup" aria-label="Standard vybavení">
          {STANDARD_LEVELS.map((level) => (
            <button key={level.id} type="button" role="radio" aria-checked={brief.level === level.id} onClick={() => onChange({ ...brief, level: level.id })} className={choiceClass(brief.level === level.id)}>
              <span className="block text-sm font-extrabold">{level.name}</span>
              <span className="block text-xs text-slate-400 mt-1 leading-relaxed">{level.hint}</span>
            </button>
          ))}
        </div>
      </section>

      <section>
        <h2 className="text-lg font-extrabold text-white">Ovládání</h2>
        <button type="button" role="switch" aria-checked={brief.smartHome} onClick={() => onChange({ ...brief, smartHome: !brief.smartHome })} className={`mt-3 w-full md:w-auto ${choiceClass(brief.smartHome)}`}>
          <span className="flex items-center gap-3">
            <span className={`relative w-10 h-6 rounded-full transition shrink-0 ${brief.smartHome ? 'bg-blue-600' : 'bg-white/15'}`}>
              <span className={`absolute top-0.5 w-5 h-5 rounded-full bg-white transition-all ${brief.smartHome ? 'left-[18px]' : 'left-0.5'}`} />
            </span>
            <Cpu className="w-4 h-4 text-blue-300" />
            <span className="text-sm font-extrabold">Chytrá domácnost</span>
          </span>
          <span className="block text-xs text-slate-400 mt-1.5 leading-relaxed max-w-xl">
            Místo klasických vypínačů přijdou ovladače Loxone a čidla přítomnosti, k oknům vývody pro stínění. Bez chytré domácnosti se navrhnou běžné vypínače.
          </span>
        </button>
      </section>
    </div>
  );
}
