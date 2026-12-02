/**
 * Jednotné dotazy aplikace: potvrzení, oznámení a zadání textu.
 *
 * Nahrazují systémová okénka prohlížeče (confirm, alert, prompt). Volají se
 * odkudkoli, i mimo komponenty:
 *
 *   if (!(await confirmDialog('Opravdu smazat tento úkol?'))) return;
 *
 * Okno kreslí komponenta DialogHost připojená jednou v kořeni aplikace.
 * Dotazy se řadí do fronty, takže se dva nikdy nepřekryjí.
 */

export type DialogTone = 'default' | 'danger';

export interface ConfirmOptions {
  /** Otázka. Bez samostatného nadpisu se stane nadpisem okna a text za ní vysvětlením. */
  message: string;
  /** Nadpis okna; `message` je pak text pod ním. */
  title?: string;
  /** Doplňující vysvětlení pod otázkou (co se stane, co nejde vrátit). */
  detail?: string;
  /** Text potvrzovacího tlačítka; bez něj se odvodí ze slovesa v otázce. */
  confirmLabel?: string;
  cancelLabel?: string;
  /** danger = červené tlačítko a výchozí zaměření na „Zrušit“. */
  tone?: DialogTone;
}

export interface AlertOptions {
  message: string;
  title?: string;
  detail?: string;
  closeLabel?: string;
  tone?: DialogTone;
}

export interface PromptOptions {
  /** Otázka nad polem. */
  message: string;
  title?: string;
  defaultValue?: string;
  placeholder?: string;
  confirmLabel?: string;
  cancelLabel?: string;
  /** true = víceřádkové pole. */
  multiline?: boolean;
  /** true = prázdnou hodnotu nelze potvrdit. */
  required?: boolean;
}

export type DialogRequest =
  | { id: number; kind: 'confirm'; options: Required<Pick<ConfirmOptions, 'message' | 'title' | 'confirmLabel' | 'cancelLabel' | 'tone'>> & Pick<ConfirmOptions, 'detail'>; resolve: (value: boolean) => void }
  | { id: number; kind: 'alert'; options: Required<Pick<AlertOptions, 'message' | 'title' | 'closeLabel' | 'tone'>> & Pick<AlertOptions, 'detail'>; resolve: () => void }
  | { id: number; kind: 'prompt'; options: Required<Pick<PromptOptions, 'message' | 'title' | 'defaultValue' | 'placeholder' | 'confirmLabel' | 'cancelLabel' | 'multiline' | 'required'>>; resolve: (value: string | null) => void };

type Host = (request: DialogRequest) => void;

let host: Host | null = null;
let nextId = 1;

/**
 * Připojí kreslicí komponentu. Vrací funkci pro odpojení.
 * Dokud není nic připojeno (testy, chyba při startu), použijí se okénka prohlížeče.
 */
export function registerDialogHost(next: Host): () => void {
  host = next;
  return () => {
    if (host === next) host = null;
  };
}

const word = (pattern: string) => new RegExp(`(?<!\\p{L})(?:${pattern})(?!\\p{L})`, 'iu');

/** Slovesa, podle kterých se pojmenuje potvrzovací tlačítko. Pořadí určuje přednost. */
const VERBS: { test: RegExp; label: string; danger: boolean; cancelLabel?: string }[] = [
  { test: word('smazat|smazání|vymazat'), label: 'Smazat', danger: true },
  { test: word('odstranit|odstranění'), label: 'Odstranit', danger: true },
  { test: word('odebrat'), label: 'Odebrat', danger: true },
  { test: word('stornovat'), label: 'Stornovat', danger: true },
  { test: word('deaktivovat'), label: 'Deaktivovat', danger: true },
  // „Zrušit“ je i text druhého tlačítka, proto se obě přejmenují.
  { test: word('zrušit'), label: 'Ano, zrušit', danger: true, cancelLabel: 'Ne' },
  { test: word('resetovat'), label: 'Resetovat', danger: true },
  { test: word('rozpojit'), label: 'Rozpojit', danger: true },
  { test: word('archivovat'), label: 'Archivovat', danger: false },
  { test: word('obnovit'), label: 'Obnovit', danger: false },
];
const DANGER_WORDS = word('trvale|nevratn\\p{L}*|nenávratně|nelze vrátit|zahodit|přepsat|přepíše|vyprázdnit');

/** Odvodí tón a texty tlačítek z otázky, aby šla stará volání převést beze změny textu. */
export function inferConfirmDefaults(message: string): { tone: DialogTone; confirmLabel: string; cancelLabel: string; title: string } {
  const verb = VERBS.find((entry) => entry.test.test(message));
  const danger = (verb?.danger ?? false) || DANGER_WORDS.test(message);
  return {
    tone: danger ? 'danger' : 'default',
    confirmLabel: verb?.label ?? 'Pokračovat',
    cancelLabel: verb?.cancelLabel ?? 'Zrušit',
    title: danger ? 'Opravdu pokračovat?' : 'Potvrzení',
  };
}

/**
 * Rozdělí starší jednořádkový text na otázku (nadpis okna) a vysvětlení.
 * Dělí se na prázdném řádku nebo za první otázkou či zvoláním.
 */
export function splitQuestion(text: string): { head: string; rest: string } {
  const trimmed = text.trim();
  const blank = trimmed.search(/\n\s*\n/);
  const first = blank === -1 ? trimmed : trimmed.slice(0, blank).trim();
  const after = blank === -1 ? '' : trimmed.slice(blank).trim();
  const sentence = first.match(/^([\s\S]*?[?!])\s+(\S[\s\S]*)$/);
  if (!sentence) return { head: first, rest: after };
  return { head: sentence[1], rest: [sentence[2], after].filter(Boolean).join('\n\n') };
}

const TITLE_LIMIT = 110;

function nativeText(parts: (string | undefined)[]): string {
  return parts.filter(Boolean).join('\n\n');
}

export function confirmDialog(input: string | ConfirmOptions): Promise<boolean> {
  const given = typeof input === 'string' ? { message: input } : input;
  const inferred = inferConfirmDefaults([given.title, given.message].filter(Boolean).join(' '));
  const tone = given.tone ?? inferred.tone;

  let title = given.title;
  let message = given.message.trim();
  if (!title) {
    // Otázka se stane nadpisem okna, zbytek textu vysvětlením pod ní.
    const { head, rest } = splitQuestion(message);
    if (head.length <= TITLE_LIMIT) {
      title = head;
      message = rest;
    } else {
      title = tone === 'danger' ? 'Opravdu pokračovat?' : 'Potvrzení';
    }
  }

  const options = {
    title,
    message,
    detail: given.detail,
    tone,
    confirmLabel: given.confirmLabel ?? inferred.confirmLabel,
    cancelLabel: given.cancelLabel ?? inferred.cancelLabel,
  };

  if (!host) {
    const text = nativeText([options.title, options.message, options.detail]);
    return Promise.resolve(typeof window !== 'undefined' && typeof window.confirm === 'function' ? window.confirm(text) : false);
  }
  const activeHost = host;
  return new Promise<boolean>((resolve) => {
    activeHost({ id: nextId++, kind: 'confirm', options, resolve });
  });
}

export function alertDialog(input: string | AlertOptions): Promise<void> {
  const given = typeof input === 'string' ? { message: input } : input;
  const tone = given.tone ?? 'default';
  const options = {
    message: given.message.trim(),
    detail: given.detail,
    tone,
    title: given.title ?? (tone === 'danger' ? 'Něco se nepovedlo' : 'Upozornění'),
    closeLabel: given.closeLabel ?? 'Rozumím',
  };

  if (!host) {
    if (typeof window !== 'undefined' && typeof window.alert === 'function') {
      window.alert(nativeText([options.message, options.detail]));
    }
    return Promise.resolve();
  }
  const activeHost = host;
  return new Promise<void>((resolve) => {
    activeHost({ id: nextId++, kind: 'alert', options, resolve });
  });
}

/** Vrací zadaný text, nebo null při zrušení (stejně jako prompt prohlížeče). */
export function promptDialog(input: string | PromptOptions): Promise<string | null> {
  const given = typeof input === 'string' ? { message: input } : input;
  const options = {
    message: given.message.trim(),
    title: given.title ?? 'Zadejte údaj',
    defaultValue: given.defaultValue ?? '',
    placeholder: given.placeholder ?? '',
    confirmLabel: given.confirmLabel ?? 'Potvrdit',
    cancelLabel: given.cancelLabel ?? 'Zrušit',
    multiline: given.multiline ?? false,
    required: given.required ?? false,
  };

  if (!host) {
    return Promise.resolve(typeof window !== 'undefined' && typeof window.prompt === 'function' ? window.prompt(options.message, options.defaultValue) : null);
  }
  const activeHost = host;
  return new Promise<string | null>((resolve) => {
    activeHost({ id: nextId++, kind: 'prompt', options, resolve });
  });
}

/**
 * Fronta dotazů pro kreslicí komponentu: zobrazen je vždy první, další čekají.
 * Čistá funkce nad polem, aby šla otestovat bez prohlížeče.
 */
export function enqueueDialog(queue: DialogRequest[], request: DialogRequest): DialogRequest[] {
  return [...queue, request];
}

export function settleDialog(queue: DialogRequest[], id: number): DialogRequest[] {
  return queue.filter((request) => request.id !== id);
}
