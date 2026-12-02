/**
 * Opakované obnovování dat jen u viditelné karty prohlížeče.
 *
 * Karta na pozadí se databáze neptá (dřív se ptala každou minutu, i když ji
 * nikdo neviděl). Po návratu na kartu se zeptá hned, pokud mezitím uplynul
 * celý interval. Vrací funkci, která obnovování ukončí.
 */
export function startVisiblePolling(load: () => void, intervalMs: number): () => void {
  let lastRun = Date.now();

  const run = () => {
    lastRun = Date.now();
    load();
  };
  const onTick = () => {
    if (document.visibilityState === 'visible') run();
  };
  const onVisibilityChange = () => {
    if (document.visibilityState === 'visible' && Date.now() - lastRun >= intervalMs) run();
  };

  const timer = setInterval(onTick, intervalMs);
  document.addEventListener('visibilitychange', onVisibilityChange);
  return () => {
    clearInterval(timer);
    document.removeEventListener('visibilitychange', onVisibilityChange);
  };
}
