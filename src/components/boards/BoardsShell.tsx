import { useEffect, useState, type FormEvent } from 'react';
import { Link, Outlet } from 'react-router-dom';
import { BellRing, ExternalLink, KanbanSquare, Loader2, LogOut } from 'lucide-react';
import { useAuth } from '../../contexts/AuthContext';
import { useOrganization } from '../../contexts/OrganizationContext';
import { useToast } from '../ui/Toast';
import { disablePush } from '../../lib/boards/push';
import NotificationsBell from './NotificationsBell';
import PushSettings from './PushSettings';
import { Avatar, Pop, btnPrimary, inputCls } from './ui';

/** Samostatná instalovatelná aplikace: vlastní manifest, ikona a service worker pro /nastenky. */
function useBoardsPwa() {
  useEffect(() => {
    const manifest = document.querySelector('link[rel="manifest"]');
    const origManifest = manifest?.getAttribute('href') || '/manifest.json';
    manifest?.setAttribute('href', '/nastenky-manifest.json');

    const apple = document.querySelector('link[rel="apple-touch-icon"]');
    const origApple = apple?.getAttribute('href') || '';
    apple?.setAttribute('href', '/nastenky-icon-180.png');

    let title = document.querySelector('meta[name="apple-mobile-web-app-title"]');
    const createdTitle = !title;
    if (!title) {
      title = document.createElement('meta');
      title.setAttribute('name', 'apple-mobile-web-app-title');
      document.head.appendChild(title);
    }
    const origTitle = title.getAttribute('content');
    title.setAttribute('content', 'Úkoly');

    if ('serviceWorker' in navigator) {
      navigator.serviceWorker.register('/nastenky-sw.js', { scope: '/nastenky' }).catch(() => undefined);
    }
    return () => {
      manifest?.setAttribute('href', origManifest);
      if (origApple) apple?.setAttribute('href', origApple);
      if (createdTitle) title?.remove(); else if (origTitle) title?.setAttribute('content', origTitle);
    };
  }, []);
}

export default function BoardsShell() {
  const { user, profile, loading, signOut } = useAuth();
  const { organization, isAdmin } = useOrganization();
  const { toast } = useToast();
  const [menu, setMenu] = useState(false);
  const [pushOpen, setPushOpen] = useState(false);

  // při odhlášení zrušit odběr oznámení v tomto zařízení, ať je nedostává další uživatel
  const logout = async () => {
    await disablePush().catch(() => undefined);
    await signOut();
  };
  useBoardsPwa();

  if (loading) {
    return <div className="flex h-[100dvh] items-center justify-center bg-navy-950"><Loader2 className="h-8 w-8 animate-spin text-blue-400" /></div>;
  }
  if (!user) return <BoardsLogin />;
  if (profile?.is_portal_client || (profile && !profile.organization_id)) {
    return (
      <div className="flex h-[100dvh] flex-col items-center justify-center gap-4 bg-navy-950 p-6 text-center">
        <p className="max-w-sm text-sm text-slate-300">Tento účet nemá přístup k úkolům organizace.</p>
        <button onClick={() => signOut()} className={btnPrimary}>Odhlásit se</button>
      </div>
    );
  }

  const me = { id: user.id, name: profile?.display_name || profile?.email || user.email || 'Já', email: profile?.email || '' };

  return (
    <div className="flex h-[100dvh] flex-col bg-navy-950 text-slate-100">
      <header className="z-30 flex shrink-0 items-center gap-2 border-b border-white/[0.08] bg-navy-950 px-3" style={{ paddingTop: 'env(safe-area-inset-top)' }}>
        <Link to="/nastenky" className="flex items-center gap-2 py-2.5">
          <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-gradient-to-br from-blue-500 to-blue-700 shadow-lg shadow-blue-500/20">
            <KanbanSquare className="h-[18px] w-[18px] text-white" />
          </span>
          <span className="leading-tight">
            <span className="block text-sm font-extrabold text-white">Úkoly</span>
            {organization && <span className="block max-w-[10rem] truncate text-[10px] font-medium text-slate-500">{organization.name}</span>}
          </span>
        </Link>
        <div className="ml-auto flex items-center gap-1">
          <NotificationsBell userId={user.id} />
          <div className="relative">
            <button onClick={() => setMenu(v => !v)} className="rounded-full p-1 hover:bg-white/10"><Avatar member={me} size="md" /></button>
            <Pop open={menu} onClose={() => setMenu(false)} title={me.name} align="right">
              <div className="space-y-1">
                <button onClick={() => { setMenu(false); setPushOpen(true); }} className="flex w-full items-center gap-2 rounded-lg px-2 py-2 text-left text-sm text-slate-200 hover:bg-white/[0.08]"><BellRing className="h-4 w-4" /> Oznámení do telefonu</button>
                <a href="/dashboard" className="flex items-center gap-2 rounded-lg px-2 py-2 text-sm text-slate-200 hover:bg-white/[0.08]"><ExternalLink className="h-4 w-4" /> Otevřít hlavní systém</a>
                <a href="/ukoly" className="flex items-center gap-2 rounded-lg px-2 py-2 text-sm text-slate-200 hover:bg-white/[0.08]"><ExternalLink className="h-4 w-4" /> Úkoly projektů (přehled)</a>
                <button onClick={logout} className="flex w-full items-center gap-2 rounded-lg px-2 py-2 text-left text-sm text-red-300 hover:bg-red-400/10"><LogOut className="h-4 w-4" /> Odhlásit se</button>
              </div>
            </Pop>
          </div>
        </div>
      </header>
      <main className="min-h-0 flex-1">
        <Outlet />
      </main>
      <PushSettings open={pushOpen} onClose={() => setPushOpen(false)} isAdmin={isAdmin} contactEmail={me.email} onInfo={m => toast(m)} />
    </div>
  );
}

function BoardsLogin() {
  const { signIn } = useAuth();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError('');
    const { error: err } = await signIn(email.trim(), password);
    if (err) setError('Přihlášení se nezdařilo. Zkontroluj e-mail a heslo.');
    setBusy(false);
  };

  return (
    <div className="flex min-h-[100dvh] items-center justify-center bg-navy-950 p-5">
      <form onSubmit={submit} className="w-full max-w-sm space-y-4 rounded-2xl border border-white/10 bg-navy-800 p-6 shadow-2xl">
        <div className="flex items-center gap-3">
          <span className="flex h-11 w-11 items-center justify-center rounded-xl bg-gradient-to-br from-blue-500 to-blue-700"><KanbanSquare className="h-6 w-6 text-white" /></span>
          <div>
            <div className="text-lg font-extrabold text-white">Úkoly</div>
            <div className="text-xs text-slate-400">Přihlas se účtem ze systému</div>
          </div>
        </div>
        <input type="email" autoComplete="username" required value={email} onChange={e => setEmail(e.target.value)} placeholder="E-mail" className={inputCls} />
        <input type="password" autoComplete="current-password" required value={password} onChange={e => setPassword(e.target.value)} placeholder="Heslo" className={inputCls} />
        {error && <p className="rounded-lg bg-red-400/10 px-3 py-2 text-xs text-red-300">{error}</p>}
        <button type="submit" disabled={busy} className={`${btnPrimary} w-full py-2.5`}>{busy && <Loader2 className="h-4 w-4 animate-spin" />} Přihlásit se</button>
        <a href="/login" className="block text-center text-xs text-slate-500 hover:text-slate-300">Zapomenuté heslo / hlavní přihlášení</a>
      </form>
    </div>
  );
}
