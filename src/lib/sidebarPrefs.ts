/**
 * Osobni nastaveni hlavniho menu: ktere sekce ma uzivatel sbalene, jestli chce
 * sekci Oblibene a jak casto ktery modul otevira.
 *
 * Poradi a skupiny menu nastavuje spravce pro celou firmu (sidebar_settings);
 * tohle je vrstva nad tim pro jednoho cloveka. Uklada se do localStorage pod
 * klicem s id uzivatele, takze plati pro dany prohlizec a nepotrebuje zmenu
 * databaze.
 */

export interface ModuleUsage {
  /** Vazeny pocet otevreni; starsi otevreni postupne ztraci vahu. */
  score: number;
  /** Cas posledniho zapocitaneho otevreni (ms). */
  at: number;
}

export interface SidebarPrefs {
  /** Id sbalenych sekci. */
  collapsed: string[];
  /** true = nahore se ukazuje sekce Oblibene. */
  favorites: boolean;
  usage: Record<string, ModuleUsage>;
}

/** Id sekce Oblibene v seznamu sbalenych sekci. */
export const FAVORITES_GROUP_ID = '__oblibene';

/** Za tuhle dobu klesne vaha jednoho otevreni na polovinu. */
export const USAGE_HALF_LIFE_MS = 14 * 24 * 60 * 60 * 1000;
/** Dalsi otevreni tehoz modulu se zapocita nejdriv po teto dobe. */
export const VISIT_MIN_INTERVAL_MS = 5 * 60 * 1000;
/** Kolik modulu se v Oblibenych ukaze nejvys. */
export const FAVORITES_LIMIT = 5;
/** Od jake vahy se modul mezi oblibene dostane (zhruba tri zapocitana otevreni v poslednich dnech). */
export const FAVORITES_MIN_SCORE = 2.5;

export const DEFAULT_SIDEBAR_PREFS: SidebarPrefs = { collapsed: [], favorites: true, usage: {} };

/** Cerstva kopie vychoziho nastaveni (pole a objekty se nesmi sdilet mezi uzivateli). */
const defaults = (): SidebarPrefs => ({ collapsed: [], favorites: DEFAULT_SIDEBAR_PREFS.favorites, usage: {} });

const storageKey = (userId: string) => `hs-sidebar-prefs:${userId}`;

/** Ulozena data mohou byt poskozena nebo ze starsi verze; vezme se jen to, co dava smysl. */
export function parseSidebarPrefs(raw: string | null | undefined): SidebarPrefs {
  if (!raw) return defaults();
  try {
    const data = JSON.parse(raw) as Partial<SidebarPrefs> | null;
    if (!data || typeof data !== 'object') return defaults();
    const usage: Record<string, ModuleUsage> = {};
    if (data.usage && typeof data.usage === 'object') {
      for (const [key, value] of Object.entries(data.usage)) {
        const score = Number((value as ModuleUsage | null)?.score);
        const at = Number((value as ModuleUsage | null)?.at);
        if (Number.isFinite(score) && score > 0 && Number.isFinite(at)) usage[key] = { score, at };
      }
    }
    return {
      collapsed: Array.isArray(data.collapsed) ? data.collapsed.filter((id): id is string => typeof id === 'string') : [],
      favorites: typeof data.favorites === 'boolean' ? data.favorites : true,
      usage,
    };
  } catch {
    return defaults();
  }
}

export function loadSidebarPrefs(userId: string | null | undefined): SidebarPrefs {
  if (!userId) return defaults();
  try {
    return parseSidebarPrefs(localStorage.getItem(storageKey(userId)));
  } catch {
    return defaults();
  }
}

export function saveSidebarPrefs(userId: string | null | undefined, prefs: SidebarPrefs): void {
  if (!userId) return;
  try {
    localStorage.setItem(storageKey(userId), JSON.stringify(prefs));
  } catch {
    // soukromy rezim nebo plne uloziste: nastaveni vydrzi jen do obnoveni stranky
  }
}

/** Aktualni vaha modulu: ulozena vaha zmensena o cas, ktery od posledniho otevreni uplynul. */
export function currentScore(usage: ModuleUsage | undefined, now: number): number {
  if (!usage) return 0;
  const age = Math.max(0, now - usage.at);
  return usage.score * 0.5 ** (age / USAGE_HALF_LIFE_MS);
}

/**
 * Zapocita jedno otevreni modulu. Opakovane otevreni tehoz modulu v kratke
 * dobe (obnoveni stranky, odskok jinam a zpet) se nepocita znovu.
 */
export function recordVisit(prefs: SidebarPrefs, key: string, now: number): SidebarPrefs {
  const last = prefs.usage[key];
  if (last && now >= last.at && now - last.at < VISIT_MIN_INTERVAL_MS) return prefs;
  const score = currentScore(prefs.usage[key], now) + 1;
  return { ...prefs, usage: { ...prefs.usage, [key]: { score, at: now } } };
}

/**
 * Nejpouzivanejsi moduly v poradi od nejcastejsiho. `allowed` jsou moduly,
 * ktere uzivatel v menu vidi (v jejich poradi v menu, to rozhoduje pri shode).
 */
export function topFavorites(
  usage: Record<string, ModuleUsage>,
  now: number,
  allowed: string[],
  limit = FAVORITES_LIMIT,
  minScore = FAVORITES_MIN_SCORE,
): string[] {
  return allowed
    .map((key, index) => ({ key, index, score: currentScore(usage[key], now) }))
    .filter((entry) => entry.score >= minScore)
    .sort((a, b) => b.score - a.score || a.index - b.index)
    .slice(0, limit)
    .map((entry) => entry.key);
}

/** Modul, do ktereho adresa patri: polozka s nejdelsi shodnou cestou. */
export function matchSidebarKey(pathname: string, items: { key: string; to: string }[]): string | null {
  let best: { key: string; length: number } | null = null;
  for (const item of items) {
    if (pathname === item.to || pathname.startsWith(`${item.to}/`)) {
      if (!best || item.to.length > best.length) best = { key: item.key, length: item.to.length };
    }
  }
  return best?.key ?? null;
}

export function toggleCollapsed(prefs: SidebarPrefs, groupId: string): SidebarPrefs {
  const collapsed = prefs.collapsed.includes(groupId)
    ? prefs.collapsed.filter((id) => id !== groupId)
    : [...prefs.collapsed, groupId];
  return { ...prefs, collapsed };
}
