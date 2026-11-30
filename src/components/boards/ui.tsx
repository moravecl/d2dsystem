import { useEffect, useRef, type ReactNode } from 'react';
import { X } from 'lucide-react';
import { LABEL_COLORS, type Label, type Member } from '../../lib/boards/types';

const AVATAR_COLORS = ['bg-blue-600', 'bg-emerald-600', 'bg-orange-600', 'bg-purple-600', 'bg-pink-600', 'bg-teal-600', 'bg-rose-600', 'bg-indigo-600'];

function initials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return '?';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
}

export function Avatar({ member, size = 'sm' }: { member: Member | undefined; size?: 'xs' | 'sm' | 'md' }) {
  const name = member?.name || '?';
  let hash = 0;
  for (const ch of member?.id || name) hash = (hash * 31 + ch.charCodeAt(0)) >>> 0;
  const cls = size === 'xs' ? 'w-5 h-5 text-[9px]' : size === 'md' ? 'w-8 h-8 text-xs' : 'w-6 h-6 text-[10px]';
  return (
    <span title={name} className={`${cls} ${AVATAR_COLORS[hash % AVATAR_COLORS.length]} rounded-full inline-flex items-center justify-center font-bold text-white shrink-0 ring-1 ring-black/20`}>
      {initials(name)}
    </span>
  );
}

export function LabelChip({ label, compact = false, onClick }: { label: Label; compact?: boolean; onClick?: () => void }) {
  const c = LABEL_COLORS[label.color] || LABEL_COLORS.gray;
  if (compact && !label.name) return <span className={`h-2 w-8 rounded-full ${c.dot}`} title={c.name} />;
  return (
    <span
      onClick={onClick}
      className={`inline-flex items-center max-w-[10rem] truncate rounded border px-1.5 ${compact ? 'py-0 text-[10px]' : 'py-0.5 text-xs'} font-semibold ${c.chip} ${onClick ? 'cursor-pointer' : ''}`}
      title={label.name || c.name}
    >
      <span className="truncate">{label.name || '   '}</span>
    </span>
  );
}

/**
 * Vyskakovací panel: na telefonu spodní list přes celou šířku, na desktopu
 * okno ukotvené pod tlačítkem. Zavírá se klikem mimo nebo klávesou Esc.
 */
export function Pop({ open, onClose, title, children, align = 'left', wide = false }: {
  open: boolean; onClose: () => void; title: string; children: ReactNode; align?: 'left' | 'right'; wide?: boolean;
}) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent | TouchEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) onClose();
    };
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.stopPropagation(); onClose(); } };
    const t = setTimeout(() => {
      document.addEventListener('mousedown', onDown);
      document.addEventListener('touchstart', onDown);
    }, 0);
    document.addEventListener('keydown', onKey, true);
    return () => {
      clearTimeout(t);
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('touchstart', onDown);
      document.removeEventListener('keydown', onKey, true);
    };
  }, [open, onClose]);
  if (!open) return null;
  return (
    <>
      <div className="fixed inset-0 z-[70] bg-black/40 md:hidden" />
      <div
        ref={ref}
        className={`fixed inset-x-0 bottom-0 z-[71] max-h-[80vh] overflow-y-auto rounded-t-2xl border border-white/10 bg-navy-800 p-3 shadow-2xl
          md:absolute md:inset-auto md:top-full md:mt-1 md:rounded-xl md:max-h-[70vh] ${align === 'right' ? 'md:right-0' : 'md:left-0'} ${wide ? 'md:w-96' : 'md:w-72'}`}
        style={{ paddingBottom: 'max(0.75rem, env(safe-area-inset-bottom))' }}
      >
        <div className="mb-2 flex items-center justify-between">
          <span className="text-xs font-bold uppercase tracking-wider text-slate-400">{title}</span>
          <button onClick={onClose} className="rounded p-1 text-slate-400 hover:bg-white/10 hover:text-white"><X className="h-4 w-4" /></button>
        </div>
        {children}
      </div>
    </>
  );
}

/** Text s klikacími odkazy a zachovanými konci řádků. */
export function RichText({ text, className = '' }: { text: string; className?: string }) {
  const parts = text.split(/(https?:\/\/[^\s<>"]+)/g);
  return (
    <p className={`whitespace-pre-wrap break-words ${className}`}>
      {parts.map((part, i) =>
        /^https?:\/\//.test(part)
          ? <a key={i} href={part} target="_blank" rel="noreferrer" className="text-blue-400 underline decoration-blue-400/40 hover:text-blue-300">{part}</a>
          : <span key={i}>{part}</span>)}
    </p>
  );
}

export const inputCls = 'w-full rounded-lg border border-white/10 bg-white/[0.06] px-3 py-2 text-sm text-slate-100 placeholder:text-slate-500 focus:border-blue-400 focus:outline-none focus:ring-2 focus:ring-blue-500/20';
export const btnPrimary = 'inline-flex items-center justify-center gap-1.5 rounded-lg bg-blue-600 px-3 py-2 text-sm font-bold text-white transition hover:bg-blue-700 disabled:opacity-50';
export const btnGhost = 'inline-flex items-center justify-center gap-1.5 rounded-lg px-3 py-2 text-sm font-semibold text-slate-300 transition hover:bg-white/[0.08] hover:text-white';
export const sideBtn = 'flex w-full items-center gap-2 rounded-lg bg-white/[0.06] px-3 py-2 text-left text-sm font-semibold text-slate-200 transition hover:bg-white/[0.12]';
