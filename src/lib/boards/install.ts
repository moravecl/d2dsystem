/** Přidání aplikace Úkoly na plochu: rozpoznání prostředí a nabídka instalace od prohlížeče. */

interface InstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

export const isIos = () =>
  /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);

/** Běží stránka jako nainstalovaná aplikace (spuštěná z ikony na ploše)? */
export const isStandalone = () =>
  window.matchMedia?.('(display-mode: standalone)').matches || (navigator as { standalone?: boolean }).standalone === true;

let deferred: InstallPromptEvent | null = null;
let watching = false;

/** Začne zachytávat nabídku instalace (Chrome, Edge, Android). Volat hned po startu — přijde jen jednou. */
export function watchInstallPrompt(): void {
  if (watching) return;
  watching = true;
  window.addEventListener('beforeinstallprompt', e => { deferred = e as InstallPromptEvent; });
  window.addEventListener('appinstalled', () => { deferred = null; });
}

export const canPromptInstall = () => !!deferred;

/** Otevře systémové okno instalace. Vrací, zda ji uživatel potvrdil. */
export async function promptInstall(): Promise<boolean> {
  const ev = deferred;
  if (!ev) return false;
  deferred = null;
  await ev.prompt();
  return (await ev.userChoice).outcome === 'accepted';
}
