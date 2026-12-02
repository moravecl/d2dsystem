import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { AlertTriangle, ArrowRight, FileText, Info, Layers, Package } from 'lucide-react';
import { supabase } from '../../lib/supabase';
import { loadBoq } from '../../lib/designBoqLoader';
import { BOQ_SECTIONS, boqToQuoteSections, formatQuantity } from '../../lib/designPricing';
import type { Boq } from '../../lib/designPricing';
import { formatKc, formatKcRounded, plural } from '../../lib/money';

interface Props {
  projectId: string;
}

/**
 * Záložka Výkaz v detailu projektu: přehled toho, co vyjde z půdorysu.
 * Upravuje se na samostatné obrazovce Výkaz a nabídka.
 */
export default function ProjectAssignmentsTab({ projectId }: Props) {
  const navigate = useNavigate();
  const [boq, setBoq] = useState<Boq | null>(null);
  const [quotesCount, setQuotesCount] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(null);
    Promise.all([
      loadBoq(projectId),
      supabase.from('project_quotes').select('id', { count: 'exact', head: true }).eq('project_id', projectId),
    ]).then(([result, quotes]) => {
      if (cancelled) return;
      setBoq(result.boq);
      setQuotesCount(quotes.count ?? 0);
      setLoading(false);
    }).catch((err: unknown) => {
      if (cancelled) return;
      setError(err instanceof Error ? err.message : 'Výkaz se nepodařilo načíst.');
      setLoading(false);
    });
    return () => { cancelled = true; };
  }, [projectId]);

  if (loading) {
    return (
      <div className="flex items-center justify-center py-20">
        <div className="animate-spin rounded-full h-8 w-8 border-2 border-blue-500 border-t-transparent" />
      </div>
    );
  }

  if (error || !boq) {
    return (
      <div className="p-6 max-w-4xl mx-auto">
        <div className="flex items-start gap-3 px-4 py-3 rounded-xl bg-red-500/10 border border-red-500/20 text-sm text-red-300" role="alert">
          <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
          <span>{error ?? 'Výkaz se nepodařilo načíst.'}</span>
        </div>
      </div>
    );
  }

  const hasMarks = boq.stats.totalPieces > 0;
  const openBoq = () => navigate(`/projekty/${projectId}/prirazeni`);
  const problems = boq.warnings.filter((w) => w.severity !== 'info');
  // Pocty polozek stejne jako v nabidce (stejne polozky ruznych znacek se scitaji).
  const quoteSections = boqToQuoteSections(boq);

  if (!hasMarks) {
    return (
      <div className="p-6 max-w-4xl mx-auto">
        <div className="text-center py-10 px-4 rounded-2xl border border-white/10 bg-white/[0.02]">
          <Layers className="w-10 h-10 text-slate-600 mx-auto mb-3" />
          <h2 className="text-sm font-bold text-white mb-1">V půdorysu nejsou žádné značky</h2>
          <p className="text-xs text-slate-400 mb-4">Výkaz a nabídka se sestaví ze značek umístěných v půdorysu.</p>
          <button
            onClick={() => navigate(`/projekty/${projectId}/navrh`)}
            className="px-4 py-2 rounded-xl bg-blue-600 text-white font-bold text-sm hover:bg-blue-700 transition"
          >
            Otevřít půdorys
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="p-6 max-w-4xl mx-auto space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h2 className="text-xl font-bold text-white mb-1">Výkaz z půdorysu</h2>
          <p className="text-sm text-slate-400">
            Přístroje, rámečky, montážní materiál, kabely a práce, které vycházejí ze značek v půdorysu.
          </p>
        </div>
        <button
          onClick={openBoq}
          className="flex items-center gap-2 px-4 py-2 rounded-xl bg-emerald-600 text-white font-extrabold text-sm hover:bg-emerald-700 transition"
        >
          <Package className="w-4 h-4" /> Otevřít výkaz
        </button>
      </div>

      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
        <div className="rounded-2xl border border-white/10 bg-white/[0.02] p-4">
          <div className="text-2xl font-extrabold text-white">{formatQuantity(boq.stats.totalPieces)}</div>
          <div className="text-xs text-slate-500">značek v půdorysu</div>
        </div>
        <div className="rounded-2xl border border-white/10 bg-white/[0.02] p-4">
          <div className={`text-2xl font-extrabold ${boq.stats.unassignedPieces > 0 ? 'text-amber-400' : 'text-emerald-400'}`}>
            {formatQuantity(boq.stats.unassignedPieces)}
          </div>
          <div className="text-xs text-slate-500">bez produktu</div>
        </div>
        <div className="rounded-2xl border border-white/10 bg-white/[0.02] p-4">
          <div className="text-2xl font-extrabold text-white tabular-nums">{formatKcRounded(boq.totals.selling)}</div>
          <div className="text-xs text-slate-500">celkem bez DPH</div>
        </div>
        <button
          onClick={() => navigate(`/projekty/${projectId}?tab=quotes`)}
          className="rounded-2xl border border-white/10 bg-white/[0.02] p-4 text-left hover:bg-white/[0.05] transition"
        >
          <div className="flex items-center gap-2 text-2xl font-extrabold text-white">
            {quotesCount} <FileText className="w-4 h-4 text-slate-500" />
          </div>
          <div className="text-xs text-slate-500">{quotesCount === 1 ? 'nabídka' : quotesCount >= 2 && quotesCount <= 4 ? 'nabídky' : 'nabídek'} projektu</div>
        </button>
      </div>

      <div className="rounded-2xl border border-white/10 bg-white/[0.02] overflow-hidden">
        {BOQ_SECTIONS.map((section) => {
          const totals = boq.totals.bySection[section.id];
          const count = quoteSections.find((s) => s.name === section.name)?.items.length ?? 0;
          return (
            <div key={section.id} className="flex items-center justify-between gap-3 px-4 py-2.5 border-b border-white/5 last:border-b-0">
              <div className="min-w-0">
                <span className="text-sm font-bold text-white">{section.name}</span>
                <span className="ml-2 text-xs text-slate-500">{plural(count, 'položka', 'položky', 'položek')}</span>
              </div>
              <span className="text-sm font-bold text-white tabular-nums">{formatKc(totals.selling)}</span>
            </div>
          );
        })}
      </div>

      {problems.length > 0 && (
        <div className="space-y-1.5" aria-label="Upozornění k výkazu">
          {problems.slice(0, 4).map((warning, index) => (
            <div key={index} className="flex items-start gap-2 px-3 py-2 rounded-lg border bg-amber-500/10 border-amber-500/20 text-xs text-amber-300">
              <AlertTriangle className="w-4 h-4 shrink-0" />
              <span>{warning.message}</span>
            </div>
          ))}
          {problems.length > 4 && <p className="text-xs text-slate-500">… a další {problems.length - 4} ve výkazu</p>}
        </div>
      )}

      <button
        onClick={openBoq}
        className="w-full flex items-center gap-3 px-4 py-3 rounded-xl bg-white/[0.03] border border-white/10 hover:bg-white/[0.06] transition text-left"
      >
        <Info className="w-4 h-4 text-slate-400 shrink-0" />
        <span className="flex-1 text-sm text-slate-300">
          Ve výkazu vyberete designovou řadu a produkty, upravíte doplňky a vytvoříte nabídku.
        </span>
        <ArrowRight className="w-4 h-4 text-slate-500" />
      </button>
    </div>
  );
}
