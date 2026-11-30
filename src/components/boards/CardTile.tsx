import { AlignLeft, CheckSquare, Clock, FolderKanban, MessageSquare, Paperclip, Repeat, CheckCircle2, Circle } from 'lucide-react';
import { dueState, formatDue, localDate } from '../../lib/boards/filters';
import { BOARD_COLORS, LABEL_COLORS, type Card, type Label, type Member } from '../../lib/boards/types';
import { Avatar, LabelChip } from './ui';

const DUE_CLS: Record<string, string> = {
  done: 'bg-emerald-400/20 text-emerald-300',
  overdue: 'bg-red-400/25 text-red-200',
  today: 'bg-amber-400/25 text-amber-200',
  soon: 'bg-amber-400/10 text-amber-300',
  later: 'bg-white/[0.06] text-slate-300',
};

interface Props {
  card: Card;
  labels: Label[];
  members: Member[];
  onOpen?: () => void;
  onToggleDone?: () => void;
  dragging?: boolean;
  recurring?: boolean;
  /** Název projektu, ke kterému úkol patří. */
  projectName?: string;
}

/** Náhled karty ve sloupci: obal, štítky, název, odznaky a členové. */
export default function CardTile({ card, labels, members, onOpen, onToggleDone, dragging, recurring, projectName }: Props) {
  const cardLabels = card.label_ids.map(id => labels.find(l => l.id === id)).filter((l): l is Label => !!l);
  const cardMembers = card.member_ids.map(id => members.find(m => m.id === id)).filter((m): m is Member => !!m);
  const due = dueState(card, localDate());
  const done = card.status === 'done';
  const coverCls = card.cover_color ? (LABEL_COLORS[card.cover_color]?.dot || BOARD_COLORS[card.cover_color]?.solid || 'bg-[#64748b]') : '';
  const hasBadges = card.due_date || card.description || card.checklist_total > 0 || card.comment_count > 0 || card.attachment_count > 0 || recurring || cardMembers.length > 0;

  return (
    <div
      onClick={onOpen}
      className={`group relative cursor-pointer overflow-hidden rounded-lg border text-left shadow-sm transition
        ${dragging ? 'rotate-2 border-blue-400/60 bg-[#1B3A6B] shadow-2xl' : 'border-white/[0.07] bg-navy-700/90 hover:border-blue-400/50'}`}
    >
      {card.cover_url
        ? <img src={card.cover_url} alt="" className="h-28 w-full object-cover" loading="lazy" />
        : coverCls && <div className={`h-6 w-full ${coverCls}`} />}
      <div className="px-2.5 py-2">
        {cardLabels.length > 0 && (
          <div className="mb-1.5 flex flex-wrap gap-1">
            {cardLabels.map(l => <LabelChip key={l.id} label={l} compact />)}
          </div>
        )}
        <div className="flex items-start gap-1.5">
          {onToggleDone && (
            <button
              onClick={e => { e.stopPropagation(); onToggleDone(); }}
              title={done ? 'Vrátit mezi nedokončené' : 'Označit jako dokončené'}
              className={`mt-0.5 shrink-0 transition ${done ? 'text-emerald-400' : 'text-slate-500 hover:text-emerald-400 md:hidden md:group-hover:block'}`}
            >
              {done ? <CheckCircle2 className="h-4 w-4" /> : <Circle className="h-4 w-4" />}
            </button>
          )}
          <span className={`text-sm leading-snug ${done ? 'text-slate-400 line-through decoration-slate-500/60' : 'text-slate-100'} break-words`} style={{ overflowWrap: 'anywhere' }}>
            {card.title}
          </span>
        </div>
        {projectName && (
          <div className="mt-1.5 flex items-center gap-1 text-[11px] text-slate-400">
            <FolderKanban className="h-3 w-3 shrink-0" /> <span className="truncate">{projectName}</span>
          </div>
        )}
        {hasBadges && (
          <div className="mt-2 flex flex-wrap items-center gap-x-2.5 gap-y-1 text-[11px] text-slate-400">
            {card.due_date && (
              <span className={`inline-flex items-center gap-1 rounded px-1.5 py-0.5 font-semibold ${DUE_CLS[due] || DUE_CLS.later}`}>
                <Clock className="h-3 w-3" /> {formatDue(card)}
              </span>
            )}
            {recurring && <Repeat className="h-3 w-3" aria-label="Opakovaná karta" />}
            {card.description && <AlignLeft className="h-3 w-3" aria-label="Karta má popis" />}
            {card.checklist_total > 0 && (
              <span className={`inline-flex items-center gap-1 ${card.checklist_done === card.checklist_total ? 'rounded bg-emerald-400/20 px-1.5 py-0.5 font-semibold text-emerald-300' : ''}`}>
                <CheckSquare className="h-3 w-3" /> {card.checklist_done}/{card.checklist_total}
              </span>
            )}
            {card.comment_count > 0 && <span className="inline-flex items-center gap-1"><MessageSquare className="h-3 w-3" /> {card.comment_count}</span>}
            {card.attachment_count > 0 && <span className="inline-flex items-center gap-1"><Paperclip className="h-3 w-3" /> {card.attachment_count}</span>}
            {cardMembers.length > 0 && (
              <span className="ml-auto flex -space-x-1">
                {cardMembers.slice(0, 4).map(m => <Avatar key={m.id} member={m} size="xs" />)}
                {cardMembers.length > 4 && <span className="inline-flex h-5 items-center rounded-full bg-white/10 px-1 text-[9px] font-bold text-slate-300">+{cardMembers.length - 4}</span>}
              </span>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
