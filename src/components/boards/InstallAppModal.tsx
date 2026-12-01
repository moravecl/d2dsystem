import { useState, type ReactNode } from 'react';
import { Download, ExternalLink } from 'lucide-react';
import Modal from '../ui/Modal';
import { canPromptInstall, isIos, promptInstall } from '../../lib/boards/install';
import { APP_BASE } from '../../lib/boards/paths';
import { btnPrimary } from './ui';

interface Props {
  open: boolean;
  onClose: () => void;
  /** Otevřeno z Úkolů uvnitř hlavního systému — ikona se přidává až z adresy samostatné aplikace. */
  inMainApp: boolean;
}

function Step({ n, children }: { n: number; children: ReactNode }) {
  return (
    <li className="flex gap-3">
      <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-blue-400/20 text-xs font-bold text-blue-300">{n}</span>
      <span className="text-sm leading-relaxed text-slate-200">{children}</span>
    </li>
  );
}

/** Návod, jak si Úkoly přidat na plochu telefonu nebo počítače jako samostatnou aplikaci. */
export default function InstallAppModal({ open, onClose, inMainApp }: Props) {
  // po zavření systémového okna instalace (nebo když ho prohlížeč nenabídl) zbývá ruční postup
  const [manual, setManual] = useState(false);
  const ios = isIos();
  const native = !inMainApp && !ios && !manual && canPromptInstall();

  const install = async () => {
    try {
      if (await promptInstall()) { onClose(); return; }
    } catch { /* prohlížeč okno neotevřel — ukážeme ruční postup */ }
    setManual(true);
  };

  return (
    <Modal open={open} onClose={onClose} title="Úkoly na plochu" size="sm">
      <div className="space-y-4">
        <p className="text-sm leading-relaxed text-slate-300">
          Ikona na ploše telefonu nebo počítače otevře rovnou tvoje úkoly, bez zbytku systému okolo.
        </p>
        {inMainApp ? (
          <>
            <ol className="space-y-2.5">
              <Step n={1}>Otevři Úkoly jako samostatnou aplikaci tlačítkem níže.</Step>
              <Step n={2}>Tam ji přidej na plochu: na iPhonu přes <b>Sdílet → Přidat na plochu</b>, na Androidu a v počítači přes <b>Nainstalovat aplikaci</b> v nabídce prohlížeče.</Step>
            </ol>
            <p className="rounded-lg bg-amber-400/10 px-3 py-2 text-xs leading-relaxed text-amber-200">
              Ikona přidaná přímo z této stránky může na iPhonu otevírat úvodní stránku systému místo úkolů.
            </p>
            <a href={APP_BASE} className={`${btnPrimary} w-full`}><ExternalLink className="h-4 w-4" /> Otevřít aplikaci Úkoly</a>
          </>
        ) : ios ? (
          <>
            <ol className="space-y-2.5">
              <Step n={1}>V Safari otevři <b>Sdílet</b> (čtvereček se šipkou; v novějším iOS je pod tlačítkem <b>⋯</b>).</Step>
              <Step n={2}>Zvol <b>Přidat na plochu</b>. Když ho nevidíš, klepni nejdřív na <b>Zobrazit další</b>.</Step>
              <Step n={3}>Zkontroluj, že název je „Úkoly“, a potvrď <b>Přidat</b>.</Step>
            </ol>
            <p className="text-xs leading-relaxed text-slate-400">Při prvním spuštění z plochy se přihlas stejným účtem jako do systému.</p>
          </>
        ) : native ? (
          <button onClick={install} className={`${btnPrimary} w-full`}><Download className="h-4 w-4" /> Nainstalovat aplikaci</button>
        ) : (
          <ol className="space-y-2.5">
            <Step n={1}>Otevři nabídku prohlížeče (<b>⋮</b>).</Step>
            <Step n={2}>Zvol <b>Nainstalovat aplikaci</b> nebo <b>Přidat na plochu</b>. V Chromu na počítači je ikona instalace i vpravo v adresním řádku.</Step>
          </ol>
        )}
      </div>
    </Modal>
  );
}
