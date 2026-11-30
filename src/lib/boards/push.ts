// Oznámení do telefonu a prohlížeče (web push). Zařízení se přihlásí k odběru u služby svého
// prohlížeče (Google, Apple, Mozilla), odběr se uloží k uživateli a edge funkce push-send na něj
// posílá zašifrované zprávy. Obsluhu příchozích oznámení má service worker aplikace Úkoly.
import { supabase } from '../supabase';

const b64u = (bytes: ArrayBuffer | Uint8Array) =>
  btoa(String.fromCharCode(...new Uint8Array(bytes as ArrayBuffer))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const fromB64u = (s: string) =>
  Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/').padEnd(Math.ceil(s.length / 4) * 4, '=')), c => c.charCodeAt(0));

export type PushState = 'unsupported' | 'ios-install' | 'denied' | 'off' | 'on';

const SW_SCOPE = '/nastenky';

const isIos = () => /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
const standalone = () =>
  window.matchMedia?.('(display-mode: standalone)').matches || (navigator as { standalone?: boolean }).standalone === true;
const supported = () => 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;

async function registration(): Promise<ServiceWorkerRegistration | null> {
  if (!supported()) return null;
  try {
    return (await navigator.serviceWorker.getRegistration(SW_SCOPE))
      || (await navigator.serviceWorker.register('/nastenky-sw.js', { scope: SW_SCOPE }));
  } catch {
    return null;
  }
}

/** Volání edge funkce push-send s tokenem přihlášeného uživatele; chybu vrací česky. */
async function call<T>(body: Record<string, unknown>): Promise<T> {
  const { data } = await supabase.auth.getSession();
  const token = data.session?.access_token;
  if (!token) throw new Error('Nejsi přihlášen.');
  let res: Response;
  try {
    res = await fetch(`${import.meta.env.VITE_SUPABASE_URL}/functions/v1/push-send`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}`, apikey: import.meta.env.VITE_SUPABASE_ANON_KEY },
      body: JSON.stringify(body),
    });
  } catch {
    throw new Error('Server oznámení není dostupný (funkce push-send zatím není nasazená).');
  }
  const json = (await res.json().catch(() => ({}))) as { error?: string } & T;
  if (!res.ok) {
    if (res.status === 404) throw new Error('Funkce push-send zatím není na serveru nasazená.');
    throw new Error(json.error || `Chyba serveru (${res.status}).`);
  }
  return json;
}

export async function pushState(): Promise<PushState> {
  // iPhone a iPad dovolí oznámení jen aplikaci přidané na plochu
  if (isIos() && !standalone()) return 'ios-install';
  if (!supported()) return 'unsupported';
  if (Notification.permission === 'denied') return 'denied';
  const reg = await registration();
  const sub = await reg?.pushManager.getSubscription();
  return sub && Notification.permission === 'granted' ? 'on' : 'off';
}

function deviceLabel(): string {
  const ua = navigator.userAgent;
  const browser = /Edg\//.test(ua) ? 'Edge' : /OPR\//.test(ua) ? 'Opera' : /Firefox\//.test(ua) ? 'Firefox' : /Chrome\//.test(ua) ? 'Chrome' : /Safari\//.test(ua) ? 'Safari' : 'prohlížeč';
  const os = /Android/.test(ua) ? 'Android' : isIos() ? 'iPhone / iPad' : /Windows/.test(ua) ? 'Windows' : /Mac OS X/.test(ua) ? 'Mac' : /Linux/.test(ua) ? 'Linux' : '';
  return [browser, os].filter(Boolean).join(' – ');
}

/** Zapne oznámení v tomto zařízení: povolení, odběr u služby prohlížeče, uložení k uživateli. */
export async function enablePush(): Promise<void> {
  if (!supported()) throw new Error('Tento prohlížeč oznámení nepodporuje.');
  // dotaz na povolení musí být první krok po klepnutí — Safari ho po čekání na server už nezobrazí
  const perm = await Notification.requestPermission();
  if (perm !== 'granted') throw new Error('Oznámení jsou pro tuto aplikaci zakázaná. Povol je v nastavení prohlížeče nebo telefonu a zkus to znovu.');
  const { key } = await call<{ key?: string }>({ action: 'key' });
  if (!key) throw new Error('Na serveru nejsou nastavené klíče pro oznámení (VAPID). Nastaví je správce — viz „Nastavení serveru".');
  const reg = await registration();
  if (!reg) throw new Error('Obsluhu oznámení se nepodařilo spustit.');
  await navigator.serviceWorker.ready;
  let sub = await reg.pushManager.getSubscription();
  const current = sub?.options.applicationServerKey ? b64u(sub.options.applicationServerKey) : '';
  if (sub && current && current !== key) {
    await sub.unsubscribe(); // klíče serveru se změnily, starý odběr by nefungoval
    sub = null;
  }
  sub ??= await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: fromB64u(key) });
  const j = sub.toJSON();
  if (!j.endpoint || !j.keys?.p256dh || !j.keys?.auth) throw new Error('Prohlížeč nevrátil údaje odběru.');
  const { error } = await supabase.rpc('push_subscribe', { p_endpoint: j.endpoint, p_p256dh: j.keys.p256dh, p_auth: j.keys.auth, p_label: deviceLabel() });
  if (error) {
    await sub.unsubscribe().catch(() => undefined);
    throw new Error(/push_subscribe|schema cache|PGRST202/.test(error.message)
      ? 'Databáze ještě není připravená na oznámení (migrace S33).' : error.message);
  }
}

/** Vypne oznámení v tomto zařízení (volá se i při odhlášení, ať je nedostává další uživatel). */
export async function disablePush(): Promise<void> {
  if (!supported()) return;
  const reg = await registration();
  const sub = await reg?.pushManager.getSubscription();
  if (!sub) return;
  await supabase.rpc('push_unsubscribe', { p_endpoint: sub.endpoint }).then(() => undefined, () => undefined);
  await sub.unsubscribe().catch(() => undefined);
}

/** Pošle zkušební oznámení na všechna zařízení přihlášeného uživatele; bez doručení vyhodí chybu s odpovědí služby. */
export async function testPush(): Promise<number> {
  const r = await call<{ sent?: number; result?: string }>({ action: 'test' });
  if (!r.sent) throw new Error(`Zkušební oznámení se nepodařilo doručit (${r.result || 'bez odpovědi'}).`);
  return r.sent;
}

/** Dvojice klíčů VAPID pro server (jednou pro celou instalaci). Vzniká v prohlížeči, nikam se neposílá. */
export async function generateVapidKeys(): Promise<{ publicKey: string; privateKey: string }> {
  const pair = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
  const raw = await crypto.subtle.exportKey('raw', pair.publicKey);
  const jwk = await crypto.subtle.exportKey('jwk', pair.privateKey);
  return { publicKey: b64u(raw), privateKey: String(jwk.d) };
}
