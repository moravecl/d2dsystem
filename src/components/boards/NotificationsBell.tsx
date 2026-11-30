import { timeAgo } from '../../lib/boards/filters';
import { useCallback, useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Bell } from 'lucide-react';
import { supabase } from '../../lib/supabase';
import { Pop } from './ui';

interface Row {
  id: string;
  title: string;
  message: string;
  link: string | null;
  is_read: boolean;
  created_at: string;
}

/** Zvoneček aplikace Úkoly — stejné notifikace jako v hlavním systému. */
export default function NotificationsBell({ userId }: { userId: string }) {
  const navigate = useNavigate();
  const [rows, setRows] = useState<Row[]>([]);
  const [open, setOpen] = useState(false);

  const load = useCallback(async () => {
    const { data } = await supabase.from('notifications')
      .select('id, title, message, link, is_read, created_at')
      .eq('user_id', userId).order('created_at', { ascending: false }).limit(30);
    setRows((data || []) as Row[]);
  }, [userId]);

  useEffect(() => {
    load();
    const channel = supabase.channel(`boards-bell-${userId}`)
      .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'notifications', filter: `user_id=eq.${userId}` }, () => load())
      .subscribe();
    const poll = setInterval(() => { if (document.visibilityState === 'visible') load(); }, 60000);
    return () => { clearInterval(poll); supabase.removeChannel(channel); };
  }, [userId, load]);

  const unread = rows.filter(r => !r.is_read).length;

  const openRow = async (r: Row) => {
    setOpen(false);
    if (!r.is_read) {
      setRows(prev => prev.map(x => (x.id === r.id ? { ...x, is_read: true } : x)));
      await supabase.from('notifications').update({ is_read: true }).eq('id', r.id);
    }
    if (!r.link) return;
    if (r.link.startsWith('/nastenky')) navigate(r.link);
    else window.location.href = r.link;
  };

  const markAll = async () => {
    setRows(prev => prev.map(x => ({ ...x, is_read: true })));
    await supabase.from('notifications').update({ is_read: true }).eq('user_id', userId).eq('is_read', false);
  };

  return (
    <div className="relative">
      <button onClick={() => setOpen(v => !v)} className="relative rounded-lg p-2 text-slate-300 hover:bg-white/10 hover:text-white" title="Oznámení">
        <Bell className="h-5 w-5" />
        {unread > 0 && <span className="absolute right-1 top-1 flex h-4 min-w-[1rem] items-center justify-center rounded-full bg-[#ef4444] px-1 text-[10px] font-bold text-white">{unread > 9 ? '9+' : unread}</span>}
      </button>
      <Pop open={open} onClose={() => setOpen(false)} title="Oznámení" align="right" wide>
        {unread > 0 && <button onClick={markAll} className="mb-2 text-xs font-semibold text-blue-400 hover:underline">Označit vše jako přečtené</button>}
        <div className="max-h-[60vh] space-y-1 overflow-y-auto">
          {rows.length === 0 && <p className="py-4 text-center text-xs text-slate-500">Žádná oznámení.</p>}
          {rows.map(r => (
            <button key={r.id} onClick={() => openRow(r)} className={`block w-full rounded-lg px-2.5 py-2 text-left hover:bg-white/[0.08] ${r.is_read ? 'opacity-60' : 'bg-blue-400/10'}`}>
              <div className="flex items-start gap-2">
                {!r.is_read && <span className="mt-1.5 h-2 w-2 shrink-0 rounded-full bg-blue-400" />}
                <div className="min-w-0 flex-1">
                  <div className="truncate text-sm font-bold text-white">{r.title}</div>
                  <div className="line-clamp-2 text-xs text-slate-300">{r.message}</div>
                  <div className="mt-0.5 text-[10px] text-slate-500">{timeAgo(r.created_at)}</div>
                </div>
              </div>
            </button>
          ))}
        </div>
      </Pop>
    </div>
  );
}
