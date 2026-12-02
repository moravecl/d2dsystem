import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { startVisiblePolling } from '../visiblePolling';

/** Náhrada dokumentu: stav viditelnosti a posluchač, kterého test spouští sám. */
function fakeDocument() {
  const listeners = new Set<() => void>();
  const doc = {
    visibilityState: 'visible' as 'visible' | 'hidden',
    addEventListener: (_type: string, fn: () => void) => { listeners.add(fn); },
    removeEventListener: (_type: string, fn: () => void) => { listeners.delete(fn); },
  };
  const show = () => { doc.visibilityState = 'visible'; listeners.forEach((fn) => fn()); };
  const hide = () => { doc.visibilityState = 'hidden'; listeners.forEach((fn) => fn()); };
  return { doc, show, hide, listeners };
}

describe('startVisiblePolling', () => {
  let fake: ReturnType<typeof fakeDocument>;

  beforeEach(() => {
    vi.useFakeTimers();
    fake = fakeDocument();
    vi.stubGlobal('document', fake.doc);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  it('u viditelné karty obnovuje v zadaném intervalu', () => {
    const load = vi.fn();
    const stop = startVisiblePolling(load, 30_000);

    vi.advanceTimersByTime(29_000);
    expect(load).not.toHaveBeenCalled();
    vi.advanceTimersByTime(61_000);
    expect(load).toHaveBeenCalledTimes(3);
    stop();
  });

  it('karta na pozadí se neptá a po návratu se zeptá hned', () => {
    const load = vi.fn();
    const stop = startVisiblePolling(load, 30_000);

    fake.hide();
    vi.advanceTimersByTime(10 * 60_000);
    expect(load).not.toHaveBeenCalled();

    fake.show();
    expect(load).toHaveBeenCalledTimes(1);
    stop();
  });

  it('krátké přepnutí jinam nevyvolá dotaz navíc', () => {
    const load = vi.fn();
    const stop = startVisiblePolling(load, 30_000);

    vi.advanceTimersByTime(30_000);
    expect(load).toHaveBeenCalledTimes(1);
    fake.hide();
    vi.advanceTimersByTime(5_000);
    fake.show();
    expect(load).toHaveBeenCalledTimes(1);
    stop();
  });

  it('po ukončení se už neptá a posluchač je odebraný', () => {
    const load = vi.fn();
    const stop = startVisiblePolling(load, 30_000);
    stop();

    vi.advanceTimersByTime(120_000);
    fake.show();
    expect(load).not.toHaveBeenCalled();
    expect(fake.listeners.size).toBe(0);
  });
});
