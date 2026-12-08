import { useState } from 'react';
import { ArrowRight, CheckCircle2, Loader2, Minus, Plus } from 'lucide-react';
import Modal from '../../ui/Modal';
import type { SiteBaseVersion } from '../../../lib/siteDesign/siteData';
import type { SiteSaveResult } from '../../../hooks/useSiteDesign';
import { versionTitle } from '../../../hooks/useSiteDesign';

const fmtMoney = (n: number) => `${n.toLocaleString('cs-CZ', { minimumFractionDigits: 0, maximumFractionDigits: 2 })} Kč`;
const fmtQty = (n: number) => n.toLocaleString('cs-CZ', { maximumFractionDigits: 2 });

/** Výběr schválené verze, když ji nejde vzít ze schválené nabídky. */
export function SiteBaselineDialog({ open, candidates, error, onChoose, onFromCurrent, onClose }: {
  open: boolean;
  candidates: SiteBaseVersion[];
  error: string;
  onChoose: (versionId: string) => Promise<void>;
  onFromCurrent: () => Promise<void>;
  onClose: () => void;
}) {
  const [busy, setBusy] = useState<string | null>(null);
  const [failure, setFailure] = useState('');
  const run = async (key: string, fn: () => Promise<void>) => {
    setBusy(key); setFailure('');
    try { await fn(); } catch (err) { setFailure(err instanceof Error ? err.message : 'Nepodařilo se uložit.'); } finally { setBusy(null); }
  };
  return (
    <Modal open={open} onClose={onClose} title="Schválená verze návrhu" size="md"
      footer={<button onClick={onClose} className="px-4 py-2 text-sm font-medium text-slate-300 hover:bg-white/[0.06] rounded-lg transition">Zpět na projekt</button>}>
      <div className="space-y-4">
        {error ? (
          <p className="text-sm text-amber-300" role="alert">{error}</p>
        ) : (
          <p className="text-sm text-slate-300">
            Projekt nemá schválenou nabídku vytvořenou z návrhu, a tak není jasné, se kterou verzí se mají úpravy na stavbě porovnávat.
            Vyberte verzi, kterou klient schválil. Rozdíl proti ní se zapíše do víceprací.
          </p>
        )}
        {!error && (
          <ul className="space-y-2">
            {candidates.map((v) => (
              <li key={v.id}>
                <button type="button" disabled={!!busy} onClick={() => run(v.id, () => onChoose(v.id))}
                  className="w-full flex items-center justify-between gap-3 px-4 py-3 rounded-xl border border-white/10 bg-white/[0.03] hover:bg-white/[0.08] text-left transition disabled:opacity-50 min-h-[48px]">
                  <span>
                    <span className="block text-sm font-bold text-white">{versionTitle(v)}</span>
                    <span className="block text-xs text-slate-500">{new Date(v.created_at).toLocaleString('cs-CZ')}</span>
                  </span>
                  {busy === v.id ? <Loader2 className="w-4 h-4 animate-spin text-slate-400" /> : <ArrowRight className="w-4 h-4 text-slate-500" />}
                </button>
              </li>
            ))}
            <li>
              <button type="button" disabled={!!busy} onClick={() => run('current', onFromCurrent)}
                className="w-full flex items-center justify-between gap-3 px-4 py-3 rounded-xl border border-dashed border-orange-400/50 text-left hover:bg-orange-500/10 transition disabled:opacity-50 min-h-[48px]">
                <span>
                  <span className="block text-sm font-bold text-orange-100">Současný návrh je schválený</span>
                  <span className="block text-xs text-slate-400">Uloží se jako verze „Schválená pro realizaci“.</span>
                </span>
                {busy === 'current' ? <Loader2 className="w-4 h-4 animate-spin text-slate-400" /> : <ArrowRight className="w-4 h-4 text-slate-500" />}
              </button>
            </li>
          </ul>
        )}
        {failure && <p className="text-xs text-red-400" role="alert">{failure}</p>}
      </div>
    </Modal>
  );
}

/** Co se po uložení ze stavby zapsalo: verze a průběžné vícepráce. */
export function SiteSaveResultDialog({ result, onClose, onOpenViceprace }: {
  result: SiteSaveResult | null;
  onClose: () => void;
  onOpenViceprace: () => void;
}) {
  const more = result?.viceprace.items.filter((it) => it.unit_price >= 0) ?? [];
  const less = result?.viceprace.items.filter((it) => it.unit_price < 0) ?? [];
  return (
    <Modal open={!!result} onClose={onClose} title="Stav ze stavby uložen" size="md"
      footer={(
        <>
          {result?.viceprace.vicepraceId && (
            <button onClick={onOpenViceprace} className="px-4 py-2 text-sm font-medium text-slate-300 hover:bg-white/[0.06] rounded-lg transition">Otevřít vícepráce</button>
          )}
          <button onClick={onClose} className="px-5 py-2 text-sm font-semibold text-white bg-orange-600 hover:bg-orange-700 rounded-lg transition">Pokračovat</button>
        </>
      )}>
      {result && (
        <div className="space-y-4 text-sm">
          <div className="flex items-start gap-2 text-emerald-300">
            <CheckCircle2 className="w-5 h-5 shrink-0" />
            <span>Uloženo jako verze <strong>{versionTitle(result.version)}</strong>. Je v historii verzí označená jako úprava v realizaci.</span>
          </div>
          {result.viceprace.items.length === 0 ? (
            <p className="text-slate-400">Materiál je stejný jako ve schválené verzi (nebo už je v dřívějších vícepracích), průběžný návrh víceprací je prázdný.</p>
          ) : (
            <>
              <p className="text-slate-300">
                Průběžný návrh víceprací (stav Koncept) teď obsahuje {result.viceprace.items.length} {result.viceprace.items.length === 1 ? 'položku' : result.viceprace.items.length < 5 ? 'položky' : 'položek'} za <strong className="text-white">{fmtMoney(result.viceprace.amount)}</strong> bez DPH.
                Klientovi ho pošlete ke schválení ve Vícepracích.
              </p>
              {[{ title: 'Vícepráce', list: more, icon: Plus, cls: 'text-orange-300' }, { title: 'Méněpráce', list: less, icon: Minus, cls: 'text-sky-300' }]
                .filter((g) => g.list.length > 0)
                .map((g) => (
                  <div key={g.title}>
                    <div className={`text-xs font-bold uppercase tracking-wider mb-1 ${g.cls}`}>{g.title}</div>
                    <ul className="space-y-1 max-h-48 overflow-y-auto">
                      {g.list.map((it) => (
                        <li key={it.line_key} className="flex items-center justify-between gap-3 text-xs">
                          <span className="flex items-center gap-1.5 min-w-0 text-slate-300"><g.icon className={`w-3 h-3 shrink-0 ${g.cls}`} /><span className="truncate">{it.name}</span></span>
                          <span className="shrink-0 tabular-nums text-slate-400">{fmtQty(it.quantity)} {it.unit} · {fmtMoney(it.quantity * it.unit_price)}</span>
                        </li>
                      ))}
                    </ul>
                  </div>
                ))}
            </>
          )}
        </div>
      )}
    </Modal>
  );
}
