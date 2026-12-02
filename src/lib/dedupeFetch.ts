/**
 * Sdileni stejnych soubeznych cteni z databaze.
 *
 * Jedna obrazovka sklada data z mnoha komponent a ty se casto ptaji na totez
 * (profil, organizace, patra projektu, pocty dokladu). Databaze pritom zvlada
 * jen par dotazu naraz, takze kazdy zbytecny dotaz zdrzuje vsechny ostatni.
 * Dokud prvni dotaz bezi, dalsi stejny dotaz se k nemu pripoji a dostane
 * kopii jeho odpovedi.
 *
 * Zadna mezipamet: po dokonceni dotazu se nic neuchovava. Jakmile odejde
 * zapis, nova cteni se k drive odeslanym uz nepripojuji, aby nedostala stav
 * pred zapisem.
 */

type FetchLike = (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;

/**
 * Zapisy, po kterych neni treba cteni oddelovat: zaznam o navsteve stranky
 * odchazi s kazdou navigaci uprostred nacitani a zadna obrazovka aplikace
 * ho hned po zapisu necte.
 */
const WRITES_WITHOUT_EFFECT_ON_READS = ['/rest/v1/user_activity_log'];

/** Hlavicky, ktere meni odpoved na jinak stejnou adresu. */
const KEY_HEADERS = ['authorization', 'accept', 'prefer', 'range', 'range-unit', 'accept-profile'];

function requestUrl(input: RequestInfo | URL): string {
  if (typeof input === 'string') return input;
  if (input instanceof URL) return input.href;
  return input.url;
}

export function createDedupingFetch(baseFetch: FetchLike): FetchLike {
  const inflight = new Map<string, Promise<Response>>();

  return (input, init) => {
    const url = requestUrl(input);
    // Jen cteni tabulek; prihlaseni, soubory a funkce jdou beze zmeny.
    if (!url.includes('/rest/v1/')) return baseFetch(input, init);

    const request = typeof input === 'object' && !(input instanceof URL) ? input : null;
    const method = (init?.method ?? request?.method ?? 'GET').toUpperCase();
    if (method !== 'GET' && method !== 'HEAD') {
      const path = url.split('?')[0];
      if (!WRITES_WITHOUT_EFFECT_ON_READS.some((logPath) => path.endsWith(logPath))) inflight.clear();
      return baseFetch(input, init);
    }
    // Dotaz, ktery jde zrusit, zustava samostatny: zruseni by vzalo odpoved i ostatnim.
    if (init?.signal || request?.signal?.aborted) return baseFetch(input, init);

    const headers = new Headers(init?.headers ?? request?.headers);
    const key = [method, url, ...KEY_HEADERS.map((name) => headers.get(name) ?? '')].join('\n');

    let shared = inflight.get(key);
    if (!shared) {
      const started = baseFetch(input, init);
      shared = started;
      inflight.set(key, started);
      const forget = () => { if (inflight.get(key) === started) inflight.delete(key); };
      started.then(forget, forget);
    }
    // Kazdy volajici cte vlastni kopii; puvodni odpoved zustava neprectena.
    return shared.then((response) => response.clone());
  };
}
