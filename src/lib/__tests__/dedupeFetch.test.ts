import { describe, expect, it } from 'vitest';
import { createDedupingFetch } from '../dedupeFetch';

const REST = 'https://db.example/rest/v1';

/** Falesny fetch: pocita volani a odpovida az na pokyn testu. */
function fakeFetch() {
  const calls: { url: string; method: string; release: (body: string) => void; fail: (error: Error) => void }[] = [];
  const fetch = (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    return new Promise<Response>((resolve, reject) => {
      calls.push({
        url,
        method: (init?.method ?? 'GET').toUpperCase(),
        release: (body) => resolve(new Response(body, { status: 200, headers: { 'content-range': '0-0/1' } })),
        fail: reject,
      });
    });
  };
  return { fetch, calls };
}

const auth = (token: string): RequestInit => ({ headers: { Authorization: `Bearer ${token}` } });

describe('createDedupingFetch', () => {
  it('stejné souběžné čtení odešle jednou a všem vrátí čitelnou odpověď', async () => {
    const { fetch, calls } = fakeFetch();
    const deduped = createDedupingFetch(fetch);

    const a = deduped(`${REST}/projects?select=id&id=eq.1`, auth('t'));
    const b = deduped(`${REST}/projects?select=id&id=eq.1`, auth('t'));
    const c = deduped(`${REST}/projects?select=id&id=eq.1`, auth('t'));
    expect(calls).toHaveLength(1);

    calls[0].release('[{"id":1}]');
    const responses = await Promise.all([a, b, c]);
    expect(await Promise.all(responses.map((r) => r.text()))).toEqual(['[{"id":1}]', '[{"id":1}]', '[{"id":1}]']);
    expect(responses[2].headers.get('content-range')).toBe('0-0/1');
  });

  it('jiná adresa, metoda, uživatel nebo hlavička Prefer znamená samostatný dotaz', () => {
    const { fetch, calls } = fakeFetch();
    const deduped = createDedupingFetch(fetch);

    void deduped(`${REST}/projects?select=id`, auth('t'));
    void deduped(`${REST}/projects?select=name`, auth('t'));
    void deduped(`${REST}/projects?select=id`, { ...auth('t'), method: 'HEAD' });
    void deduped(`${REST}/projects?select=id`, auth('jiny'));
    void deduped(`${REST}/projects?select=id`, { headers: { Authorization: 'Bearer t', Prefer: 'count=exact' } });
    expect(calls).toHaveLength(5);
  });

  it('po dokončení se nic neuchovává, další dotaz jde znovu do databáze', async () => {
    const { fetch, calls } = fakeFetch();
    const deduped = createDedupingFetch(fetch);

    const first = deduped(`${REST}/tasks?select=id`, auth('t'));
    calls[0].release('[1]');
    expect(await (await first).text()).toBe('[1]');

    const second = deduped(`${REST}/tasks?select=id`, auth('t'));
    expect(calls).toHaveLength(2);
    calls[1].release('[1,2]');
    expect(await (await second).text()).toBe('[1,2]');
  });

  it('čtení odeslané po zápisu se nepřipojí ke čtení odeslanému před ním', async () => {
    const { fetch, calls } = fakeFetch();
    const deduped = createDedupingFetch(fetch);

    const before = deduped(`${REST}/tasks?select=id`, auth('t'));
    void deduped(`${REST}/tasks`, { ...auth('t'), method: 'POST', body: '{}' });
    const after = deduped(`${REST}/tasks?select=id`, auth('t'));
    expect(calls.map((c) => c.method)).toEqual(['GET', 'POST', 'GET']);

    calls[0].release('[1]');
    calls[2].release('[1,2]');
    expect(await (await before).text()).toBe('[1]');
    expect(await (await after).text()).toBe('[1,2]');
  });

  it('záznam o návštěvě stránky sdílení čtení nepřeruší', () => {
    const { fetch, calls } = fakeFetch();
    const deduped = createDedupingFetch(fetch);

    void deduped(`${REST}/tasks?select=id`, auth('t'));
    void deduped(`${REST}/user_activity_log`, { ...auth('t'), method: 'POST', body: '{}' });
    void deduped(`${REST}/tasks?select=id`, auth('t'));
    expect(calls.map((c) => c.method)).toEqual(['GET', 'POST']);
  });

  it('zápisy se nikdy neslučují', () => {
    const { fetch, calls } = fakeFetch();
    const deduped = createDedupingFetch(fetch);

    void deduped(`${REST}/user_activity_log`, { ...auth('t'), method: 'POST', body: '{}' });
    void deduped(`${REST}/user_activity_log`, { ...auth('t'), method: 'POST', body: '{}' });
    void deduped(`${REST}/rpc/next_number`, { ...auth('t'), method: 'POST', body: '{}' });
    void deduped(`${REST}/rpc/next_number`, { ...auth('t'), method: 'POST', body: '{}' });
    expect(calls).toHaveLength(4);
  });

  it('přihlášení, soubory a zrušitelné dotazy nechává být', () => {
    const { fetch, calls } = fakeFetch();
    const deduped = createDedupingFetch(fetch);

    void deduped('https://db.example/auth/v1/user', auth('t'));
    void deduped('https://db.example/auth/v1/user', auth('t'));
    void deduped('https://db.example/storage/v1/object/a.png', auth('t'));
    void deduped('https://db.example/storage/v1/object/a.png', auth('t'));
    const controller = new AbortController();
    void deduped(`${REST}/projects?select=id`, { ...auth('t'), signal: controller.signal });
    void deduped(`${REST}/projects?select=id`, { ...auth('t'), signal: controller.signal });
    expect(calls).toHaveLength(6);
  });

  it('chybu dostanou všichni připojení a další pokus jde znovu', async () => {
    const { fetch, calls } = fakeFetch();
    const deduped = createDedupingFetch(fetch);

    const a = deduped(`${REST}/projects?select=id`, auth('t'));
    const b = deduped(`${REST}/projects?select=id`, auth('t'));
    calls[0].fail(new TypeError('Failed to fetch'));
    await expect(a).rejects.toThrow('Failed to fetch');
    await expect(b).rejects.toThrow('Failed to fetch');

    void deduped(`${REST}/projects?select=id`, auth('t'));
    expect(calls).toHaveLength(2);
  });
});
