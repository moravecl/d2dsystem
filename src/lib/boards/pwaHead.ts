/**
 * Hlavička stránky pro aplikaci Úkoly: manifest, ikona na plochu a název.
 *
 * Při načtení stránky ji podle adresy sestaví skript v index.html — Safari v iOS načte manifest
 * ve chvíli, kdy na odkaz v hlavičce narazí, a pozdější změnu ignoruje (ikona přidaná na plochu
 * by pak otevírala dashboard místo úkolů). Tady se hlavička jen dorovnává při přechodech uvnitř
 * aplikace bez nového načtení, pro prohlížeče, které manifest čtou až při instalaci (Chrome).
 */
const TASKS_MANIFEST = '/nastenky-manifest.json';
const TASKS_ICON = '/nastenky-icon-180.png';
const TASKS_TITLE = 'Úkoly';
const TITLE_META = 'meta[name="apple-mobile-web-app-title"]';

function swap(selector: string, tasksHref: string, on: boolean) {
  const el = document.querySelector(selector);
  if (!el) return;
  // adresu hlavního systému si prvek nese v data-main (nastavuje ji už skript v index.html)
  if (!el.hasAttribute('data-main')) el.setAttribute('data-main', el.getAttribute('href') || '');
  const next = on ? tasksHref : el.getAttribute('data-main') || '';
  if (el.getAttribute('href') !== next) el.setAttribute('href', next);
}

/** Je hlavička právě přepnutá na Úkoly? Dokud se nezeptáme, platí to, co nastavil index.html. */
let active: boolean | null = null;

export function setTasksAppHead(on: boolean): void {
  if (active === null) active = document.querySelector('link[rel="manifest"]')?.getAttribute('href') === TASKS_MANIFEST;
  if (on === active) return;
  active = on;
  swap('link[rel="manifest"]', TASKS_MANIFEST, on);
  swap('link[rel="apple-touch-icon"]', TASKS_ICON, on);
  const title = document.querySelector(TITLE_META);
  if (on && !title) {
    const meta = document.createElement('meta');
    meta.setAttribute('name', 'apple-mobile-web-app-title');
    meta.setAttribute('content', TASKS_TITLE);
    document.head.appendChild(meta);
  } else if (!on && title) {
    title.remove();
  }
}
