// Oznámení do telefonu a prohlížeče (web push) pro aplikaci Úkoly.
// Zprávu zašifruje pro každé zařízení, kde si uživatel oznámení zapnul, a předá ji službě
// prohlížeče (Google, Apple, Mozilla). Šifrování (RFC 8291, aes128gcm) i podpis serveru
// (VAPID, RFC 8292) jsou zde přímo přes WebCrypto, bez dalších knihoven.
//
// Tajné proměnné (Edge Functions → Secrets): VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY,
// VAPID_SUBJECT (mailto:… kontakt na provozovatele) a CRON_SECRET (stejný jako u ostatních funkcí).
// Funkce musí mít VYPNUTÉ „Verify JWT" — volá ji i databáze (trigger přes pg_net) bez tokenu uživatele;
// oprávnění si ověřuje sama.
//
// Volání:
//   { action: 'key' }   přihlášený uživatel → veřejný klíč pro přihlášení zařízení k odběru
//   { action: 'test' }  přihlášený uživatel → zkušební oznámení na jeho zařízení
//   { notification: { id, user_id, title, body, link } } + hlavička x-cron-secret → odeslat (volá DB trigger)
import { createClient } from 'npm:@supabase/supabase-js@2';

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type, x-cron-secret',
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json' } });

const URL_BASE = Deno.env.get('SUPABASE_URL') ?? '';
const ANON_KEY = Deno.env.get('SUPABASE_ANON_KEY') ?? '';
const SERVICE_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '';

// ---------- pomocné převody ----------
const enc = new TextEncoder();
const b64u = (bytes: ArrayBuffer | Uint8Array) => btoa(String.fromCharCode(...new Uint8Array(bytes as ArrayBuffer))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const fromB64u = (s: string) => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/').padEnd(Math.ceil(s.length / 4) * 4, '=')), (c) => c.charCodeAt(0));
function concat(...parts: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}
async function hkdf(salt: Uint8Array, ikm: Uint8Array, info: Uint8Array, bytes: number): Promise<Uint8Array> {
  const key = await crypto.subtle.importKey('raw', ikm as BufferSource, 'HKDF', false, ['deriveBits']);
  return new Uint8Array(await crypto.subtle.deriveBits({ name: 'HKDF', hash: 'SHA-256', salt: salt as BufferSource, info: info as BufferSource }, key, bytes * 8));
}

/** Zašifruje zprávu pro jeden prohlížeč (RFC 8291: ECDH P-256 + HKDF + AES-128-GCM, kódování aes128gcm). */
export async function encryptPush(plain: Uint8Array, p256dh: string, auth: string): Promise<Uint8Array> {
  const uaPublic = fromB64u(p256dh); // veřejný klíč prohlížeče, 65 bajtů
  const authSecret = fromB64u(auth);
  const uaKey = await crypto.subtle.importKey('raw', uaPublic as BufferSource, { name: 'ECDH', namedCurve: 'P-256' }, false, []);
  const own = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']);
  const ownPublic = new Uint8Array(await crypto.subtle.exportKey('raw', own.publicKey));
  const shared = new Uint8Array(await crypto.subtle.deriveBits({ name: 'ECDH', public: uaKey }, own.privateKey, 256));
  const ikm = await hkdf(authSecret, shared, concat(enc.encode('WebPush: info\0'), uaPublic, ownPublic), 32);
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const cek = await hkdf(salt, ikm, enc.encode('Content-Encoding: aes128gcm\0'), 16);
  const nonce = await hkdf(salt, ikm, enc.encode('Content-Encoding: nonce\0'), 12);
  const key = await crypto.subtle.importKey('raw', cek as BufferSource, { name: 'AES-GCM' }, false, ['encrypt']);
  // za zprávou je oddělovač 0x02 (poslední záznam)
  const cipher = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv: nonce as BufferSource, tagLength: 128 }, key, concat(plain, new Uint8Array([2])) as BufferSource));
  const header = new Uint8Array(16 + 4 + 1 + ownPublic.length);
  header.set(salt, 0);
  new DataView(header.buffer).setUint32(16, 4096); // velikost záznamu
  header[20] = ownPublic.length;
  header.set(ownPublic, 21);
  return concat(header, cipher);
}

/** Hlavička Authorization podle VAPID: krátkodobý token podepsaný soukromým klíčem serveru. */
export async function vapidAuth(endpoint: string, publicKey: string, privateKey: string, subject: string): Promise<string> {
  const pub = fromB64u(publicKey);
  const jwk = { kty: 'EC', crv: 'P-256', x: b64u(pub.slice(1, 33)), y: b64u(pub.slice(33, 65)), d: privateKey, ext: true };
  const key = await crypto.subtle.importKey('jwk', jwk, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign']);
  const head = b64u(enc.encode(JSON.stringify({ typ: 'JWT', alg: 'ES256' })));
  const claims = b64u(enc.encode(JSON.stringify({ aud: new URL(endpoint).origin, exp: Math.floor(Date.now() / 1000) + 12 * 3600, sub: subject })));
  const sig = await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, key, enc.encode(`${head}.${claims}`) as BufferSource);
  return `vapid t=${head}.${claims}.${b64u(sig)}, k=${publicKey}`;
}

interface Sub {
  id: string;
  endpoint: string;
  p256dh: string;
  auth: string;
}

interface IncomingNotification {
  id?: string;
  user_id?: string;
  title?: string;
  body?: string;
  link?: string | null;
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response(null, { headers: cors });
  try {
    const body = (await req.json().catch(() => ({}))) as { action?: string; notification?: IncomingNotification };
    const vapidPublic = (Deno.env.get('VAPID_PUBLIC_KEY') ?? '').trim();
    const vapidPrivate = (Deno.env.get('VAPID_PRIVATE_KEY') ?? '').trim();
    const subject = (Deno.env.get('VAPID_SUBJECT') ?? '').trim() || 'mailto:info@example.com';
    const cronSecret = Deno.env.get('CRON_SECRET') ?? '';
    const fromDb = Boolean(body.notification) && cronSecret !== '' && req.headers.get('x-cron-secret') === cronSecret;

    // kdo volá: databáze se společným heslem, nebo přihlášený uživatel
    let userId = '';
    if (!fromDb) {
      if (body.notification) return json({ error: 'Unauthorized' }, 401);
      const token = (req.headers.get('Authorization') ?? '').replace(/^Bearer\s+/i, '');
      const key = ANON_KEY || req.headers.get('apikey') || SERVICE_KEY;
      if (!token || !key) return json({ error: 'Funkce je jen pro přihlášené uživatele.' }, 401);
      const sb = createClient(URL_BASE, key, {
        global: { headers: { Authorization: `Bearer ${token}` } },
        auth: { persistSession: false, autoRefreshToken: false },
      });
      const { data, error } = await sb.auth.getUser(token);
      if (error || !data.user) return json({ error: 'Přihlášení se nepodařilo ověřit. Odhlas se a přihlas znovu.' }, 401);
      userId = data.user.id;
    }

    if (body.action === 'key') return json({ key: vapidPublic });
    if (!vapidPublic || !vapidPrivate) {
      return json({ error: 'Na serveru nejsou nastavené klíče pro oznámení (VAPID_PUBLIC_KEY a VAPID_PRIVATE_KEY v Secrets).' }, 500);
    }
    if (!SERVICE_KEY) return json({ error: 'Funkce nemá servisní klíč projektu.' }, 500);
    const admin = createClient(URL_BASE, SERVICE_KEY, { auth: { persistSession: false, autoRefreshToken: false } });

    // odeslání jedné zprávy na všechna zařízení uživatele; zrušené odběry se rovnou smažou
    const deliver = async (user: string, message: Record<string, unknown>): Promise<{ sent: number; result: string }> => {
      const { data: subs, error } = await admin.from('push_subscriptions').select('id, endpoint, p256dh, auth').eq('user_id', user);
      if (error) throw new Error(`push_subscriptions: ${error.message}`);
      let sent = 0;
      const results: string[] = [];
      for (const s of (subs ?? []) as Sub[]) {
        try {
          const payload = await encryptPush(enc.encode(JSON.stringify(message)), s.p256dh, s.auth);
          const res = await fetch(s.endpoint, {
            method: 'POST',
            headers: {
              Authorization: await vapidAuth(s.endpoint, vapidPublic, vapidPrivate, subject),
              'Content-Encoding': 'aes128gcm',
              'Content-Type': 'application/octet-stream',
              TTL: '86400',
              Urgency: 'normal',
            },
            body: payload as BodyInit,
          });
          await res.body?.cancel();
          results.push(String(res.status));
          if (res.ok) sent++;
          // 404 a 410 = prohlížeč odběr zrušil
          else if (res.status === 404 || res.status === 410) await admin.from('push_subscriptions').delete().eq('id', s.id);
        } catch (e) {
          results.push(e instanceof Error ? e.message.slice(0, 60) : 'chyba');
        }
      }
      return { sent, result: results.join(',') || 'bez zařízení' };
    };

    if (body.action === 'test') {
      return json(await deliver(userId, { title: 'Zkušební oznámení', body: 'Oznámení z aplikace Úkoly v tomto zařízení fungují.', link: '/nastenky', tag: 'test' }));
    }

    if (fromDb) {
      const n = body.notification!;
      if (!n.user_id) return json({ error: 'Chybí user_id.' }, 400);
      return json(await deliver(n.user_id, { title: n.title || 'Úkoly', body: n.body || '', link: n.link || '/nastenky', tag: n.id || undefined }));
    }
    return json({ error: 'Neznámá akce.' }, 400);
  } catch (e) {
    return json({ error: `Chyba funkce: ${e instanceof Error ? e.message : String(e)}` }, 500);
  }
});
