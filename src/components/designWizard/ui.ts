/** Společné styly kroků průvodce návrhem. */
export const btnPrimary =
  'inline-flex items-center justify-center gap-2 px-4 py-2 rounded-xl text-sm font-extrabold bg-blue-600 text-white hover:bg-blue-700 transition disabled:opacity-40 disabled:cursor-not-allowed';
export const btnGhost =
  'inline-flex items-center justify-center gap-2 px-3 py-2 rounded-xl text-sm font-bold text-slate-200 bg-white/[0.04] border border-white/[0.08] hover:bg-white/[0.08] transition disabled:opacity-40 disabled:cursor-not-allowed';
export const btnSmall =
  'inline-flex items-center justify-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-bold text-slate-200 bg-white/[0.04] border border-white/[0.08] hover:bg-white/[0.08] transition disabled:opacity-40 disabled:cursor-not-allowed';
export const card = 'rounded-2xl border border-white/[0.08] bg-white/[0.03] p-4';
export const fieldLabel = 'block text-[11px] font-extrabold uppercase tracking-wide text-slate-400 mb-1';
export const input = 'input-dark px-3 py-2 text-sm w-full';

/** Volba s popisem (obor, úroveň, způsob práce s podkladem). */
export function choiceClass(active: boolean): string {
  return `text-left rounded-2xl border p-3.5 transition ${
    active
      ? 'border-blue-400/60 bg-blue-500/10 text-white'
      : 'border-white/[0.08] bg-white/[0.03] text-slate-300 hover:bg-white/[0.06]'
  }`;
}

/** Číslo s českou desetinnou čárkou. */
export function num(value: number, digits = 1): string {
  return value.toLocaleString('cs-CZ', { minimumFractionDigits: digits, maximumFractionDigits: digits });
}
