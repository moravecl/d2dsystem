import { describe, expect, it } from 'vitest';
import {
  DEFAULT_SIDEBAR_PREFS,
  FAVORITES_GROUP_ID,
  FAVORITES_MIN_SCORE,
  USAGE_HALF_LIFE_MS,
  VISIT_MIN_INTERVAL_MS,
  currentScore,
  matchSidebarKey,
  parseSidebarPrefs,
  recordVisit,
  toggleCollapsed,
  topFavorites,
  type SidebarPrefs,
} from '../sidebarPrefs';

const NOW = 1_800_000_000_000;
const DAY = 24 * 60 * 60 * 1000;

const empty = (): SidebarPrefs => ({ collapsed: [], favorites: true, usage: {} });

describe('parseSidebarPrefs', () => {
  it('bez ulozenych dat vraci vychozi nastaveni', () => {
    expect(parseSidebarPrefs(null)).toEqual(DEFAULT_SIDEBAR_PREFS);
    expect(parseSidebarPrefs('')).toEqual(DEFAULT_SIDEBAR_PREFS);
  });

  it('poskozena data nezpusobi chybu', () => {
    expect(parseSidebarPrefs('{neni json')).toEqual(DEFAULT_SIDEBAR_PREFS);
    expect(parseSidebarPrefs('null')).toEqual(DEFAULT_SIDEBAR_PREFS);
    expect(parseSidebarPrefs('"text"')).toEqual(DEFAULT_SIDEBAR_PREFS);
  });

  it('vychozi nastaveni se mezi volanimi nesdili', () => {
    const first = parseSidebarPrefs(null);
    first.usage.crm = { score: 5, at: NOW };
    first.collapsed.push('obchod');
    expect(parseSidebarPrefs(null)).toEqual({ collapsed: [], favorites: true, usage: {} });
  });

  it('vezme jen platne casti ulozenych dat', () => {
    const raw = JSON.stringify({
      collapsed: ['obchod', 5, null, 'provoz'],
      favorites: false,
      usage: {
        crm: { score: 3, at: NOW },
        spatne: { score: 'x', at: NOW },
        nula: { score: 0, at: NOW },
        bezCasu: { score: 2 },
        prazdne: null,
      },
    });
    expect(parseSidebarPrefs(raw)).toEqual({
      collapsed: ['obchod', 'provoz'],
      favorites: false,
      usage: { crm: { score: 3, at: NOW } },
    });
  });

  it('chybejici volba Oblibenych znamena zapnuto', () => {
    expect(parseSidebarPrefs(JSON.stringify({ collapsed: [] })).favorites).toBe(true);
  });
});

describe('currentScore a recordVisit', () => {
  it('neznamy modul ma nulovou vahu', () => {
    expect(currentScore(undefined, NOW)).toBe(0);
  });

  it('vaha klesne na polovinu za dobu polocasu', () => {
    expect(currentScore({ score: 4, at: NOW }, NOW)).toBe(4);
    expect(currentScore({ score: 4, at: NOW }, NOW + USAGE_HALF_LIFE_MS)).toBeCloseTo(2, 6);
    expect(currentScore({ score: 4, at: NOW }, NOW + 2 * USAGE_HALF_LIFE_MS)).toBeCloseTo(1, 6);
  });

  it('cas posunuty zpet vahu nezvysi', () => {
    expect(currentScore({ score: 4, at: NOW }, NOW - DAY)).toBe(4);
  });

  it('otevreni pricte jednicku k zestarle vaze a nemeni puvodni objekt', () => {
    const start = empty();
    const once = recordVisit(start, 'crm', NOW);
    expect(start.usage).toEqual({});
    expect(once.usage.crm).toEqual({ score: 1, at: NOW });
    const later = recordVisit(once, 'crm', NOW + USAGE_HALF_LIFE_MS);
    expect(later.usage.crm.score).toBeCloseTo(1.5, 6);
    expect(later.usage.crm.at).toBe(NOW + USAGE_HALF_LIFE_MS);
  });

  it('tri otevreni behem jednoho dne staci na Oblibene', () => {
    let prefs = empty();
    for (let i = 0; i < 3; i += 1) prefs = recordVisit(prefs, 'ukoly', NOW + i * 60 * 60_000);
    expect(currentScore(prefs.usage.ukoly, NOW + DAY)).toBeGreaterThanOrEqual(FAVORITES_MIN_SCORE);
  });

  it('opakovane otevreni v kratke dobe se nepocita znovu', () => {
    const once = recordVisit(empty(), 'crm', NOW);
    expect(recordVisit(once, 'crm', NOW + 1000)).toBe(once);
    expect(recordVisit(once, 'crm', NOW + VISIT_MIN_INTERVAL_MS - 1)).toBe(once);
    expect(recordVisit(once, 'crm', NOW + VISIT_MIN_INTERVAL_MS).usage.crm.score).toBeGreaterThan(1.99);
    // jiny modul se pocita hned
    expect(recordVisit(once, 'sklad', NOW + 1000).usage.sklad).toEqual({ score: 1, at: NOW + 1000 });
  });
});

describe('topFavorites', () => {
  const usage = {
    crm: { score: 10, at: NOW },
    ukoly: { score: 6, at: NOW },
    sklad: { score: 6, at: NOW },
    posta: { score: 1, at: NOW },
    finance: { score: 40, at: NOW - 10 * USAGE_HALF_LIFE_MS },
    skryty: { score: 99, at: NOW },
  };
  const allowed = ['sklad', 'ukoly', 'crm', 'posta', 'finance'];

  it('radi od nejpouzivanejsiho, pri shode podle poradi v menu', () => {
    expect(topFavorites(usage, NOW, allowed)).toEqual(['crm', 'sklad', 'ukoly']);
  });

  it('vynecha moduly, ktere uzivatel v menu nevidi', () => {
    expect(topFavorites(usage, NOW, allowed)).not.toContain('skryty');
  });

  it('davno nepouzivany modul vypadne, i kdyz mel vysokou vahu', () => {
    expect(topFavorites(usage, NOW, allowed)).not.toContain('finance');
  });

  it('dodrzi nejvyssi pocet', () => {
    expect(topFavorites(usage, NOW, allowed, 2)).toEqual(['crm', 'sklad']);
  });

  it('bez pouzivani je seznam prazdny', () => {
    expect(topFavorites({}, NOW, allowed)).toEqual([]);
  });
});

describe('matchSidebarKey', () => {
  const items = [
    { key: 'dashboard', to: '/' },
    { key: 'projekty', to: '/projekty' },
    { key: 'finance', to: '/finance' },
    { key: 'faktury', to: '/finance/faktury' },
  ];

  it('najde modul podle presne adresy i podle podstranky', () => {
    expect(matchSidebarKey('/projekty', items)).toBe('projekty');
    expect(matchSidebarKey('/projekty/123', items)).toBe('projekty');
  });

  it('pri vice shodach vyhraje delsi cesta', () => {
    expect(matchSidebarKey('/finance/faktury/7', items)).toBe('faktury');
    expect(matchSidebarKey('/finance/pokladna', items)).toBe('finance');
  });

  it('podobne zacinajici adresa neni shoda', () => {
    expect(matchSidebarKey('/projekty-archiv', items)).toBeNull();
    expect(matchSidebarKey('/admin/uzivatele', items)).toBeNull();
  });

  it('uvodni stranka odpovida jen sama sobe', () => {
    expect(matchSidebarKey('/', items)).toBe('dashboard');
  });
});

describe('toggleCollapsed', () => {
  it('sekci sbali a znovu rozbali', () => {
    const collapsed = toggleCollapsed(empty(), 'obchod');
    expect(collapsed.collapsed).toEqual(['obchod']);
    const withFavorites = toggleCollapsed(collapsed, FAVORITES_GROUP_ID);
    expect(withFavorites.collapsed).toEqual(['obchod', FAVORITES_GROUP_ID]);
    expect(toggleCollapsed(withFavorites, 'obchod').collapsed).toEqual([FAVORITES_GROUP_ID]);
  });
});
