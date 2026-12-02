import { ALL_SIDEBAR_ITEMS } from './sidebarConfig';
import { MODULE_KEYS, type ModuleKey } from './permissions';

/**
 * Co o stránce plyne z její adresy: kterému modulu patří (kvůli oprávnění)
 * a jaký název ukázat, když si stránka záhlaví sama nenastaví.
 */

/** Adresy, které nejsou v hlavním menu, ale patří k některému modulu. */
const EXTRA_MODULE_PREFIXES: [string, ModuleKey][] = [
  ['/warehouse', 'sklad'],
  ['/konfigurator', 'projekty'],
];

const MODULE_KEY_SET = new Set<string>(MODULE_KEYS);

function hasPrefix(pathname: string, prefix: string): boolean {
  return pathname === prefix || pathname.startsWith(`${prefix}/`);
}

/** Modul, jehož oprávnění je k otevření adresy potřeba. `null` = adresa není vázaná na modul. */
export function moduleForPath(pathname: string): ModuleKey | null {
  for (const [prefix, key] of EXTRA_MODULE_PREFIXES) {
    if (hasPrefix(pathname, prefix)) return key;
  }
  // Nejdelší shoda vyhrává (kdyby jedna adresa byla začátkem druhé).
  let best: { len: number; key: ModuleKey } | null = null;
  for (const item of ALL_SIDEBAR_ITEMS) {
    if (!MODULE_KEY_SET.has(item.key)) continue;
    if (hasPrefix(pathname, item.to) && (!best || item.to.length > best.len)) {
      best = { len: item.to.length, key: item.key as ModuleKey };
    }
  }
  return best?.key ?? null;
}

interface Crumb {
  label: string;
  href?: string;
}

/** Podstránky projektu, které si záhlaví nenastavují. */
const PROJECT_SUBPAGES: [RegExp, string][] = [
  [/^\/projekty\/[^/]+\/fv-navrh$/, 'Návrh fotovoltaiky'],
  [/^\/projekty\/[^/]+\/kamerovy-system\/kalkulace$/, 'Kalkulace kamerového systému'],
  [/^\/projekty\/[^/]+\/kamerovy-system$/, 'Kamerový systém'],
  [/^\/projekty\/[^/]+\/eps-navrh\/kalkulace$/, 'Kalkulace EPS/EZS'],
  [/^\/projekty\/[^/]+\/eps-navrh$/, 'Návrh EPS/EZS'],
];

/** Výchozí drobečková navigace podle adresy – použije se, když stránka žádnou nenastaví. */
export function defaultBreadcrumbs(pathname: string): Crumb[] {
  for (const [pattern, label] of PROJECT_SUBPAGES) {
    if (pattern.test(pathname)) return [{ label: 'Projekty', href: '/projekty' }, { label }];
  }
  if (hasPrefix(pathname, '/konfigurator')) return [{ label: 'Konfigurátor' }];

  let best: { len: number; label: string } | null = null;
  for (const item of ALL_SIDEBAR_ITEMS) {
    if (hasPrefix(pathname, item.to) && (!best || item.to.length > best.len)) {
      best = { len: item.to.length, label: item.label };
    }
  }
  return best ? [{ label: best.label }] : [];
}
