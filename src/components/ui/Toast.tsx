import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { CheckCircle, AlertCircle, X, Info, Undo2 } from 'lucide-react';
import { registerUndoHost, type UndoRequest } from '../../lib/undoableAction';

type ToastType = 'success' | 'error' | 'info';

export interface ToastOptions {
  /** Tlačítko v liště, typicky „Vrátit zpět“. Po kliknutí lišta zmizí. */
  action?: { label: string; onClick: () => void };
  /** Jak dlouho lišta zůstane (ms). Výchozí 4 s, s tlačítkem 7 s. */
  duration?: number;
  /** Zavolá se, když lišta zmizí jinak než kliknutím na tlačítko akce. */
  onExpire?: () => void;
}

interface Toast {
  id: number;
  message: string;
  type: ToastType;
  action?: ToastOptions['action'];
  onExpire?: () => void;
}

interface ToastCtx {
  toast: (message: string, type?: ToastType, options?: ToastOptions) => void;
}

const ToastContext = createContext<ToastCtx | undefined>(undefined);

let nextId = 0;

export function ToastProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<Toast[]>([]);
  const live = useRef(new Map<number, Toast>());

  /** Odebere lištu; expired = zmizela sama nebo křížkem (ne tlačítkem akce). */
  const remove = useCallback((id: number, expired: boolean) => {
    const found = live.current.get(id);
    if (!found) return;
    live.current.delete(id);
    setToasts((prev) => prev.filter((t) => t.id !== id));
    if (expired) found.onExpire?.();
  }, []);

  const toast = useCallback((message: string, type: ToastType = 'success', options?: ToastOptions) => {
    const id = nextId++;
    const entry: Toast = { id, message, type, action: options?.action, onExpire: options?.onExpire };
    live.current.set(id, entry);
    setToasts((prev) => [...prev, entry]);
    setTimeout(() => remove(id, true), options?.duration ?? (options?.action ? 7000 : 4000));
  }, [remove]);

  // Akce s možností vrátit zpět (lib/undoableAction) se hlásí touto lištou.
  useEffect(() => registerUndoHost((request: UndoRequest) => {
    toast(request.message, 'success', {
      duration: request.duration,
      action: { label: request.undoLabel, onClick: request.onUndo },
      onExpire: request.onExpire,
    });
  }), [toast]);

  const icons = {
    success: <CheckCircle className="w-5 h-5 text-emerald-400 shrink-0" />,
    error: <AlertCircle className="w-5 h-5 text-red-400 shrink-0" />,
    info: <Info className="w-5 h-5 text-blue-400 shrink-0" />,
  };

  const bgColors = {
    success: 'bg-navy-800/95 border-emerald-500/30 backdrop-blur-xl',
    error: 'bg-navy-800/95 border-red-500/30 backdrop-blur-xl',
    info: 'bg-navy-800/95 border-blue-500/30 backdrop-blur-xl',
  };

  const value = useMemo(() => ({ toast }), [toast]);

  return (
    <ToastContext.Provider value={value}>
      {children}
      <div className="fixed bottom-4 right-4 z-[10060] flex flex-col gap-2 max-w-sm" role="status" aria-live="polite">
        {toasts.map((t) => (
          <div
            key={t.id}
            className={`flex items-center gap-3 px-4 py-3 rounded-xl border shadow-lg ${bgColors[t.type]} animate-slide-up`}
          >
            {icons[t.type]}
            <span className="text-sm font-semibold text-white flex-1">{t.message}</span>
            {t.action && (
              <button
                type="button"
                onClick={() => {
                  const run = t.action?.onClick;
                  remove(t.id, false);
                  run?.();
                }}
                className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-sm font-bold text-blue-300 hover:text-white hover:bg-white/10 shrink-0"
              >
                <Undo2 className="w-4 h-4" />
                {t.action.label}
              </button>
            )}
            <button type="button" aria-label="Zavřít" onClick={() => remove(t.id, true)} className="text-slate-500 hover:text-slate-300">
              <X className="w-4 h-4" />
            </button>
          </div>
        ))}
      </div>
    </ToastContext.Provider>
  );
}

export function useToast() {
  const ctx = useContext(ToastContext);
  if (!ctx) throw new Error('useToast must be used within ToastProvider');
  return ctx;
}
