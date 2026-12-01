/**
 * Úkoly běží na dvou adresách se stejným obsahem: uvnitř hlavního systému (/ukoly)
 * a jako samostatná instalovatelná aplikace (/nastenky). Odkazy uvnitř zůstávají tam,
 * kde uživatel právě je.
 */
export const TASKS_BASE = '/ukoly';
export const APP_BASE = '/nastenky';

const under = (path: string, base: string) => path === base || path.startsWith(`${base}/`);

export function tasksBaseOf(pathname: string): string {
  return under(pathname, APP_BASE) ? APP_BASE : TASKS_BASE;
}

/** Odkaz z notifikace (ukládá se s adresou samostatné aplikace) přepsaný pro hlavní systém. */
export function toMainAppLink(link: string): string {
  return under(link, APP_BASE) ? TASKS_BASE + link.slice(APP_BASE.length) : link;
}

/** Je adresa součástí Úkolů (v systému i v samostatné aplikaci)? Stejné pravidlo má skript v index.html. */
export function isTasksPath(pathname: string): boolean {
  return under(pathname, APP_BASE) || under(pathname, TASKS_BASE);
}
