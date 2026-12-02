import { runUndoable } from '../../../lib/undoableAction';
import { timeAgo } from '../../../lib/boards/filters';
import { useState } from 'react';
import { Activity as ActivityIcon, MessageSquare, Send } from 'lucide-react';
import * as api from '../../../lib/boards/api';
import type { CardDetail } from '../../../lib/boards/api';
import { describeActivity } from '../../../lib/boards/activityText';
import type { CardComment, Member } from '../../../lib/boards/types';
import { Avatar, RichText } from '../ui';

interface Props {
  cardId: string;
  detail: CardDetail;
  setDetail: (fn: (d: CardDetail) => CardDetail) => void;
  members: Member[];
  userId: string;
  userName: string;
  onError: (msg: string) => void;
}

/** Komentáře a (na vyžádání) historie změn karty v jednom časovém sledu. */
export default function CardComments({ cardId, detail, setDetail, members, userId, userName, onError }: Props) {
  const [text, setText] = useState('');
  const [sending, setSending] = useState(false);
  const [showActivity, setShowActivity] = useState(false);
  const [editId, setEditId] = useState<string | null>(null);
  const [editText, setEditText] = useState('');
  const memberOf = (id: string | null) => members.find(m => m.id === id);

  const send = async () => {
    const body = text.trim();
    if (!body || sending) return;
    setSending(true);
    try {
      const c = await api.addComment(cardId, body, userId, userName);
      setDetail(d => ({ ...d, comments: [c, ...d.comments] }));
      setText('');
    } catch (e) {
      onError((e as Error).message);
    }
    setSending(false);
  };

  const saveEdit = async (c: CardComment) => {
    const body = editText.trim();
    setEditId(null);
    if (!body || body === c.body) return;
    setDetail(d => ({ ...d, comments: d.comments.map(x => (x.id === c.id ? { ...x, body, updated_at: new Date().toISOString() } : x)) }));
    try { await api.updateComment(c.id, body); } catch (e) { onError((e as Error).message); }
  };

  const remove = (c: CardComment) => {
    runUndoable({
      message: 'Komentář smazán',
      apply: () => setDetail(d => ({ ...d, comments: d.comments.filter(x => x.id !== c.id) })),
      revert: () => setDetail(d => (d.comments.some(x => x.id === c.id) ? d : { ...d, comments: [...d.comments, c] })),
      commit: () => api.deleteComment(c.id),
      onError: (e) => onError((e as Error).message),
    });
  };

  type Row = { kind: 'comment'; at: string; c: CardComment } | { kind: 'activity'; at: string; a: CardDetail['activity'][number] };
  const rows: Row[] = [
    ...detail.comments.map(c => ({ kind: 'comment' as const, at: c.created_at, c })),
    ...(showActivity ? detail.activity.map(a => ({ kind: 'activity' as const, at: a.created_at, a })) : []),
  ].sort((x, y) => y.at.localeCompare(x.at));

  return (
    <div>
      <div className="mb-2 flex items-center gap-2">
        <MessageSquare className="h-4 w-4 text-slate-400" />
        <span className="text-sm font-bold text-white">Komentáře a aktivita</span>
        <button onClick={() => setShowActivity(v => !v)} className="ml-auto inline-flex items-center gap-1.5 rounded-lg bg-white/[0.06] px-2.5 py-1.5 text-xs font-semibold text-slate-300 hover:bg-white/[0.12]">
          <ActivityIcon className="h-3.5 w-3.5" /> {showActivity ? 'Skrýt historii' : 'Zobrazit historii'}
        </button>
      </div>

      <div className="mb-3 flex items-start gap-2">
        <Avatar member={memberOf(userId) || { id: userId, name: userName, email: '' }} size="md" />
        <div className="min-w-0 flex-1">
          <textarea
            rows={text ? 3 : 1} value={text} onChange={e => setText(e.target.value)} placeholder="Napsat komentář…"
            onKeyDown={e => { if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) send(); }}
            className="w-full resize-none rounded-lg border border-white/10 bg-navy-900 px-3 py-2 text-sm text-white placeholder:text-slate-500 focus:border-blue-400 focus:outline-none"
          />
          {text.trim() && (
            <button onClick={send} disabled={sending} className="mt-1 inline-flex items-center gap-1.5 rounded-lg bg-blue-600 px-3 py-1.5 text-xs font-bold text-white hover:bg-blue-700 disabled:opacity-50">
              <Send className="h-3.5 w-3.5" /> Odeslat
            </button>
          )}
        </div>
      </div>

      <div className="space-y-3">
        {rows.map(row => {
          if (row.kind === 'activity') {
            const who = memberOf(row.a.user_id);
            return (
              <div key={`a${row.a.id}`} className="flex items-start gap-2 text-xs text-slate-400">
                <Avatar member={who} size="sm" />
                <p className="min-w-0 flex-1 pt-0.5">
                  <span className="font-semibold text-slate-300">{who?.name || 'Systém'}</span> {describeActivity(row.a)}
                  <span className="ml-1.5 text-slate-500">· {timeAgo(row.a.created_at)}</span>
                </p>
              </div>
            );
          }
          const c = row.c;
          const who = memberOf(c.user_id);
          const mine = c.user_id === userId;
          return (
            <div key={`c${c.id}`} className="flex items-start gap-2">
              <Avatar member={who || { id: c.id, name: c.author_name || '?', email: '' }} size="md" />
              <div className="min-w-0 flex-1">
                <div className="text-xs">
                  <span className="font-bold text-slate-200">{who?.name || c.author_name || 'Neznámý'}</span>
                  <span className="ml-1.5 text-slate-500">{timeAgo(c.created_at)}{c.updated_at > c.created_at ? ' (upraveno)' : ''}</span>
                </div>
                {editId === c.id ? (
                  <div className="mt-1">
                    <textarea autoFocus rows={3} value={editText} onChange={e => setEditText(e.target.value)} className="w-full resize-none rounded-lg border border-blue-400 bg-navy-900 px-3 py-2 text-sm text-white focus:outline-none" />
                    <div className="mt-1 flex gap-1">
                      <button onClick={() => saveEdit(c)} className="rounded-lg bg-blue-600 px-3 py-1 text-xs font-bold text-white hover:bg-blue-700">Uložit</button>
                      <button onClick={() => setEditId(null)} className="rounded-lg px-3 py-1 text-xs font-semibold text-slate-400 hover:bg-white/10">Zrušit</button>
                    </div>
                  </div>
                ) : (
                  <>
                    <div className="mt-1 rounded-lg border border-white/[0.06] bg-white/[0.04] px-3 py-2">
                      <RichText text={c.body} className="text-sm text-slate-200" />
                    </div>
                    {mine && (
                      <div className="mt-0.5 flex gap-3 text-[11px] text-slate-500">
                        <button onClick={() => { setEditId(c.id); setEditText(c.body); }} className="hover:text-white hover:underline">Upravit</button>
                        <button onClick={() => remove(c)} className="hover:text-red-400 hover:underline">Smazat</button>
                      </div>
                    )}
                  </>
                )}
              </div>
            </div>
          );
        })}
        {rows.length === 0 && <p className="pl-10 text-xs text-slate-500">Zatím bez komentářů.</p>}
      </div>
    </div>
  );
}
