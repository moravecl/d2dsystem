import { useEffect, useId, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { AlertTriangle, HelpCircle, Info } from 'lucide-react';
import { enqueueDialog, registerDialogHost, settleDialog, type DialogRequest } from '../../lib/dialogs';

/**
 * Kreslí dotazy z lib/dialogs (potvrzení, oznámení, zadání textu).
 * Připojuje se jednou v kořeni aplikace. Okno leží nad běžnými modály,
 * protože se na potvrzení často ptá akce uvnitř jiného okna.
 */
export default function DialogHost() {
  const [queue, setQueue] = useState<DialogRequest[]>([]);

  useEffect(() => registerDialogHost((request) => setQueue((prev) => enqueueDialog(prev, request))), []);

  const current = queue[0];
  if (!current) return null;

  const close = () => setQueue((prev) => settleDialog(prev, current.id));
  return createPortal(<DialogWindow key={current.id} request={current} onSettled={close} />, document.body);
}

function DialogWindow({ request, onSettled }: { request: DialogRequest; onSettled: () => void }) {
  const titleId = useId();
  const textId = useId();
  const confirmRef = useRef<HTMLButtonElement>(null);
  const cancelRef = useRef<HTMLButtonElement>(null);
  const inputRef = useRef<HTMLInputElement & HTMLTextAreaElement>(null);
  const [value, setValue] = useState(request.kind === 'prompt' ? request.options.defaultValue : '');

  const danger = request.kind !== 'prompt' && request.options.tone === 'danger';

  // Vrátit zaměření tam, kde bylo před otevřením okna.
  useEffect(() => {
    const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    return () => previous?.focus?.();
  }, []);

  // U nevratných akcí je výchozí „Zrušit“, aby Enter nic nesmazal omylem.
  useEffect(() => {
    if (request.kind === 'prompt') {
      inputRef.current?.focus();
      inputRef.current?.select?.();
    } else if (request.kind === 'confirm' && danger) {
      cancelRef.current?.focus();
    } else {
      confirmRef.current?.focus();
    }
  }, [request.kind, danger]);

  const cancel = () => {
    if (request.kind === 'confirm') request.resolve(false);
    else if (request.kind === 'alert') request.resolve();
    else request.resolve(null);
    onSettled();
  };

  const promptBlocked = request.kind === 'prompt' && request.options.required && value.trim() === '';

  const accept = () => {
    if (promptBlocked) return;
    if (request.kind === 'confirm') request.resolve(true);
    else if (request.kind === 'alert') request.resolve();
    else request.resolve(value);
    onSettled();
  };

  // Klávesy se odchytí dřív, než se dostanou ke zkratkám stránky pod oknem
  // (Delete v návrháři, Escape zavírající kartu). Systémové okénko je blokovalo samo.
  const keyHandler = useRef<(event: KeyboardEvent) => void>(() => {});
  keyHandler.current = (event: KeyboardEvent) => {
    event.stopImmediatePropagation();
    if (event.key === 'Escape') {
      event.preventDefault();
      cancel();
      return;
    }
    if (event.key === 'Enter' && request.kind === 'prompt' && !(request.options.multiline && !event.metaKey && !event.ctrlKey)) {
      event.preventDefault();
      accept();
      return;
    }
    if (event.key !== 'Tab') return;
    // Zaměření zůstává uvnitř okna.
    const focusable = [inputRef.current, cancelRef.current, confirmRef.current].filter((el): el is NonNullable<typeof el> => !!el && !(el as HTMLButtonElement).disabled);
    if (focusable.length === 0) return;
    const index = focusable.indexOf(document.activeElement as never);
    const next = event.shiftKey ? (index <= 0 ? focusable.length - 1 : index - 1) : (index === focusable.length - 1 ? 0 : index + 1);
    event.preventDefault();
    focusable[next].focus();
  };

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => keyHandler.current(event);
    const swallow = (event: KeyboardEvent) => event.stopImmediatePropagation();
    window.addEventListener('keydown', onKey, true);
    window.addEventListener('keyup', swallow, true);
    return () => {
      window.removeEventListener('keydown', onKey, true);
      window.removeEventListener('keyup', swallow, true);
    };
  }, []);

  const Icon = request.kind === 'prompt' ? HelpCircle : danger ? AlertTriangle : request.kind === 'alert' ? Info : HelpCircle;
  const iconClass = danger ? 'bg-red-500/15 text-red-400' : 'bg-blue-500/15 text-blue-400';
  // Pozor: třídy obsahující „bg-red-50“ nebo „bg-blue-50“ (tedy i …-500) přebíjí
  // tmavý motiv v index.css průhlednou barvou, proto se tu používá odstín 700.
  const acceptClass = danger
    ? 'bg-red-600 hover:bg-red-700 text-white'
    : 'bg-blue-600 hover:bg-blue-700 text-white';
  const acceptLabel = request.kind === 'alert' ? request.options.closeLabel : request.options.confirmLabel;
  const detail = request.kind === 'prompt' ? undefined : request.options.detail;

  return (
    <div className="fixed inset-0 z-[10050] flex items-center justify-center px-4 py-6">
      <div className="absolute inset-0 bg-black/70 backdrop-blur-sm animate-backdrop-enter" onClick={cancel} />
      <div
        role={request.kind === 'prompt' ? 'dialog' : 'alertdialog'}
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={request.options.message ? textId : undefined}
        className="relative z-10 glass-modal w-full max-w-md animate-modal-enter"
      >
        <div className="flex gap-4 px-6 pt-6 pb-5">
          <div className={`flex items-center justify-center w-10 h-10 rounded-xl shrink-0 ${iconClass}`}>
            <Icon className="w-5 h-5" />
          </div>
          <div className="min-w-0 flex-1">
            <h2 id={titleId} className="text-base font-bold text-white break-words">{request.options.title}</h2>
            {request.options.message && (
              <p id={textId} className="mt-1.5 text-sm text-slate-200 whitespace-pre-line break-words">{request.options.message}</p>
            )}
            {detail && <p className="mt-2 text-sm text-slate-400 whitespace-pre-line break-words">{detail}</p>}
            {request.kind === 'prompt' && (
              request.options.multiline ? (
                <textarea
                  ref={inputRef}
                  value={value}
                  onChange={(event) => setValue(event.target.value)}
                  placeholder={request.options.placeholder}
                  rows={4}
                  className="mt-3 w-full px-3 py-2 rounded-xl bg-white/[0.06] border border-white/10 text-sm text-white placeholder-slate-500 focus:outline-none focus:border-blue-500"
                />
              ) : (
                <input
                  ref={inputRef}
                  type="text"
                  value={value}
                  onChange={(event) => setValue(event.target.value)}
                  placeholder={request.options.placeholder}
                  className="mt-3 w-full px-3 py-2 rounded-xl bg-white/[0.06] border border-white/10 text-sm text-white placeholder-slate-500 focus:outline-none focus:border-blue-500"
                />
              )
            )}
          </div>
        </div>
        <div className="flex items-center justify-end gap-3 px-6 py-4 border-t border-white/[0.08] bg-white/[0.02] rounded-b-2xl">
          {request.kind !== 'alert' && (
            <button
              ref={cancelRef}
              type="button"
              onClick={cancel}
              className="px-4 py-2 rounded-xl text-sm font-semibold text-slate-200 bg-white/[0.06] hover:bg-white/10 focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-400"
            >
              {request.options.cancelLabel}
            </button>
          )}
          <button
            ref={confirmRef}
            type="button"
            onClick={accept}
            disabled={promptBlocked}
            className={`px-4 py-2 rounded-xl text-sm font-semibold focus:outline-none focus-visible:ring-2 focus-visible:ring-white/70 disabled:opacity-50 disabled:cursor-not-allowed ${acceptClass}`}
          >
            {acceptLabel}
          </button>
        </div>
      </div>
    </div>
  );
}
