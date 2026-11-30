import { useCallback, useEffect, useState } from 'react';
import { BellRing, BellOff, Copy, KeyRound, Loader2, Send, Smartphone } from 'lucide-react';
import Modal from '../ui/Modal';
import { disablePush, enablePush, generateVapidKeys, pushState, testPush, type PushState } from '../../lib/boards/push';
import { btnGhost, btnPrimary } from './ui';

interface Props {
  open: boolean;
  onClose: () => void;
  isAdmin: boolean;
  contactEmail: string;
  onInfo: (m: string) => void;
}

/** Oznámení do telefonu: zapnutí v tomto zařízení + jednorázové nastavení serveru pro správce. */
export default function PushSettings({ open, onClose, isAdmin, contactEmail, onInfo }: Props) {
  const [state, setState] = useState<PushState | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [showServer, setShowServer] = useState(false);
  const [keys, setKeys] = useState<{ publicKey: string; privateKey: string } | null>(null);

  const refresh = useCallback(() => { pushState().then(setState).catch(() => setState('unsupported')); }, []);
  useEffect(() => { if (open) { setError(''); refresh(); } }, [open, refresh]);

  const run = async (fn: () => Promise<unknown>, done?: string) => {
    setBusy(true);
    setError('');
    try {
      await fn();
      if (done) onInfo(done);
    } catch (e) {
      const msg = (e as Error).message;
      setError(msg);
      if (/VAPID|push-send|S33/.test(msg) && isAdmin) setShowServer(true);
    }
    setBusy(false);
    refresh();
  };

  const copy = (text: string, label: string) => navigator.clipboard?.writeText(text).then(() => onInfo(`${label} zkopírováno`), () => undefined);

  return (
    <Modal open={open} onClose={onClose} title="Oznámení do telefonu" size="md">
      <div className="space-y-4">
        <p className="text-sm leading-relaxed text-slate-300">
          Přiřazení úkolu, komentář u tvé karty a blížící se termín ti přijdou jako oznámení přímo do tohoto zařízení — i když aplikaci nemáš otevřenou.
        </p>

        {state === null && <Loader2 className="mx-auto h-5 w-5 animate-spin text-slate-500" />}

        {state === 'ios-install' && (
          <div className="flex items-start gap-3 rounded-xl border border-blue-400/30 bg-blue-400/10 p-3 text-sm text-blue-100">
            <Smartphone className="mt-0.5 h-5 w-5 shrink-0" />
            <div>
              <div className="font-bold">Na iPhonu nejdřív přidej aplikaci na plochu</div>
              <div className="text-blue-100/80">V Safari klepni na Sdílet → „Přidat na plochu" a aplikaci Úkoly otevři z plochy. Oznámení pak zapneš tady.</div>
            </div>
          </div>
        )}
        {state === 'unsupported' && <p className="rounded-xl bg-white/[0.05] px-3 py-2 text-sm text-slate-400">Tento prohlížeč oznámení nepodporuje.</p>}
        {state === 'denied' && <p className="rounded-xl bg-amber-400/10 px-3 py-2 text-sm text-amber-200">Oznámení jsou pro tuto aplikaci zakázaná. Povol je v nastavení prohlížeče (ikona vedle adresy) nebo v nastavení telefonu.</p>}

        {(state === 'off' || state === 'on') && (
          <div className="flex items-center gap-3 rounded-xl border border-white/10 bg-white/[0.04] p-3">
            {state === 'on' ? <BellRing className="h-5 w-5 shrink-0 text-emerald-400" /> : <BellOff className="h-5 w-5 shrink-0 text-slate-500" />}
            <div className="min-w-0 flex-1 text-sm">
              <div className="font-bold text-white">{state === 'on' ? 'V tomto zařízení zapnuto' : 'V tomto zařízení vypnuto'}</div>
              <div className="text-xs text-slate-400">Nastavuje se pro každé zařízení zvlášť (telefon, počítač).</div>
            </div>
            {state === 'on'
              ? <button disabled={busy} onClick={() => run(disablePush, 'Oznámení vypnuta')} className={btnGhost}>Vypnout</button>
              : <button disabled={busy} onClick={() => run(enablePush, 'Oznámení zapnuta')} className={btnPrimary}>{busy && <Loader2 className="h-4 w-4 animate-spin" />} Zapnout</button>}
          </div>
        )}

        {state === 'on' && (
          <button disabled={busy} onClick={() => run(testPush, 'Zkušební oznámení odesláno')}
            className={`${btnGhost} bg-white/[0.06]`}>
            <Send className="h-4 w-4" /> Poslat zkušební oznámení
          </button>
        )}

        {error && <p className="rounded-xl bg-red-400/10 px-3 py-2 text-sm text-red-200">{error}</p>}

        {isAdmin && (
          <div className="border-t border-white/10 pt-3">
            <button onClick={() => setShowServer(v => !v)} className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-400 hover:text-white">
              <KeyRound className="h-3.5 w-3.5" /> Nastavení serveru (jednorázově, pro správce)
            </button>
            {showServer && (
              <div className="mt-3 space-y-3 text-xs leading-relaxed text-slate-400">
                <ol className="list-decimal space-y-1 pl-4">
                  <li>V Supabase otevři <span className="font-semibold text-slate-200">Edge Functions</span> a nasaď funkci <span className="font-semibold text-slate-200">push-send</span> (kód je v repozitáři, „Verify JWT" vypnuté).</li>
                  <li>Vygeneruj klíče tlačítkem níže a ulož je v <span className="font-semibold text-slate-200">Edge Functions → Secrets</span> pod uvedenými názvy.</li>
                  <li>V SQL editoru spusť migraci <span className="font-semibold text-slate-200">S33</span>.</li>
                </ol>
                {!keys ? (
                  <button onClick={() => generateVapidKeys().then(setKeys)} className={`${btnGhost} bg-white/[0.06]`}><KeyRound className="h-4 w-4" /> Vygenerovat klíče</button>
                ) : (
                  <div className="space-y-2">
                    {([
                      ['VAPID_PUBLIC_KEY', keys.publicKey],
                      ['VAPID_PRIVATE_KEY', keys.privateKey],
                      ['VAPID_SUBJECT', `mailto:${contactEmail || 'info@example.com'}`],
                    ] as const).map(([name, value]) => (
                      <div key={name} className="rounded-lg border border-white/10 bg-black/20 p-2">
                        <div className="mb-1 flex items-center justify-between">
                          <span className="font-mono text-[11px] font-bold text-slate-200">{name}</span>
                          <button onClick={() => copy(value, name)} className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[11px] font-semibold text-blue-300 hover:bg-white/10"><Copy className="h-3 w-3" /> Kopírovat</button>
                        </div>
                        <div className="break-all font-mono text-[11px] text-slate-400">{value}</div>
                      </div>
                    ))}
                    <p className="text-amber-200/80">Klíče vznikly jen v tomto prohlížeči a nikam se neposlaly. Po zavření okna už je nezobrazím — ulož je hned. Nové klíče zneplatní dříve zapnutá zařízení.</p>
                  </div>
                )}
              </div>
            )}
          </div>
        )}
      </div>
    </Modal>
  );
}
