/**
 * Akce s možností vrátit zpět – místo dotazu „Opravdu smazat?“.
 *
 * Položka z obrazovky zmizí hned a dole se ukáže lišta „Smazáno – Vrátit zpět“.
 * Skutečný zápis do databáze proběhne až ve chvíli, kdy lišta zmizí. Do té doby
 * se nic nesmazalo, takže vrácení je jisté a nic se neobnovuje ze zálohy.
 *
 *   runUndoable({
 *     message: 'Poznámka smazána',
 *     apply: () => setNotes((prev) => prev.filter((n) => n.id !== id)),
 *     revert: () => setNotes(before),
 *     commit: () => supabase.from('notes').delete().eq('id', id),
 *   });
 *
 * Hodí se pro běžné mazání jedné položky v seznamu. Pro akce, které mají
 * následky jinde (faktury, sklad, odeslané e-maily), patří confirmDialog.
 */
import { alertDialog } from './dialogs';

export interface UndoRequest {
  message: string;
  undoLabel: string;
  duration: number;
  onUndo: () => void;
  onExpire: () => void;
}

type UndoHost = (request: UndoRequest) => void;

let undoHost: UndoHost | null = null;

/** Připojí lištu, která nabídne vrácení. Vrací funkci pro odpojení. */
export function registerUndoHost(next: UndoHost): () => void {
  undoHost = next;
  return () => {
    if (undoHost === next) undoHost = null;
  };
}

export interface UndoableOptions {
  /** Text lišty, např. „Úkol smazán“. */
  message: string;
  /** Okamžitá změna na obrazovce (schování položky). */
  apply: () => void;
  /** Vrácení změny na obrazovce. Volá se při „Vrátit zpět“ i při chybě zápisu. */
  revert: () => void;
  /** Skutečný zápis. Smí vrátit odpověď Supabase; její `error` se bere jako selhání. */
  commit: () => PromiseLike<unknown>;
  /** Po úspěšném zápisu (např. znovunačtení souvisejících součtů). */
  onCommitted?: () => void;
  /** Při selhání zápisu, po vrácení změny na obrazovce. Bez něj se ukáže společné oznámení. */
  onError?: (error: unknown) => void;
  undoLabel?: string;
  /**
   * Označení řádku ve tvaru „tabulka:id“. Dokud akce čeká na zápis, vyřadí
   * withoutPendingUndo takový řádek i z nově načteného seznamu.
   */
  key?: string;
  /** Jak dlouho jde akce vrátit (ms). */
  duration?: number;
}

interface Pending {
  settled: boolean;
  finish: () => Promise<void>;
}

const pending = new Set<Pending>();
const hiddenKeys = new Set<string>();

/**
 * Vyřadí ze seznamu řádky, jejichž smazání čeká na zápis. Volá se při načítání
 * seznamu, aby znovunačtení během lhůty pro vrácení smazaný řádek neukázalo.
 */
export function withoutPendingUndo<T extends { id: string }>(scope: string, rows: T[]): T[] {
  if (hiddenKeys.size === 0) return rows;
  return rows.filter((row) => !hiddenKeys.has(`${scope}:${row.id}`));
}
let unloadHooked = false;

function describeError(error: unknown): string {
  if (error && typeof error === 'object' && 'message' in error && typeof (error as { message: unknown }).message === 'string') {
    return (error as { message: string }).message;
  }
  return typeof error === 'string' ? error : '';
}

export function runUndoable(options: UndoableOptions): void {
  const entry: Pending = {
    settled: false,
    finish: async () => {
      if (entry.settled) return;
      entry.settled = true;
      pending.delete(entry);
      if (options.key) hiddenKeys.delete(options.key);
      try {
        const result = await options.commit();
        const failure = result && typeof result === 'object' && 'error' in result ? (result as { error: unknown }).error : null;
        if (failure) throw failure;
        options.onCommitted?.();
      } catch (error) {
        options.revert();
        if (options.onError) options.onError(error);
        else void alertDialog({ message: 'Akci se nepodařilo dokončit, položka zůstala beze změny.', detail: describeError(error) || undefined, tone: 'danger' });
      }
    },
  };

  options.apply();
  if (options.key && undoHost) hiddenKeys.add(options.key);

  // Bez lišty není jak akci vrátit, zapíše se tedy hned.
  if (!undoHost) {
    void entry.finish();
    return;
  }

  pending.add(entry);
  hookUnload();
  undoHost({
    message: options.message,
    undoLabel: options.undoLabel ?? 'Vrátit zpět',
    duration: options.duration ?? 7000,
    onUndo: () => {
      if (entry.settled) return;
      entry.settled = true;
      pending.delete(entry);
      if (options.key) hiddenKeys.delete(options.key);
      options.revert();
    },
    onExpire: () => void entry.finish(),
  });
}

/** Dokončí všechny čekající akce hned (zavření karty, odhlášení). */
export function flushUndoables(): Promise<void> {
  return Promise.all([...pending].map((entry) => entry.finish())).then(() => undefined);
}

/** Počet akcí, které ještě čekají na zápis. */
export function pendingUndoableCount(): number {
  return pending.size;
}

function hookUnload() {
  if (unloadHooked || typeof window === 'undefined' || typeof window.addEventListener !== 'function') return;
  unloadHooked = true;
  // Při zavření karty nebo přechodu jinam se čekající zápisy odešlou hned.
  window.addEventListener('pagehide', () => void flushUndoables());
}
