import { describe, expect, it, vi } from 'vitest';
import { flushUndoables, pendingUndoableCount, registerUndoHost, runUndoable, type UndoRequest } from '../undoableAction';

function withBar() {
  const shown: UndoRequest[] = [];
  const detach = registerUndoHost((request) => shown.push(request));
  return { shown, detach };
}

function action(overrides: Partial<Parameters<typeof runUndoable>[0]> = {}) {
  const calls: string[] = [];
  const options = {
    message: 'Úkol smazán',
    apply: () => calls.push('apply'),
    revert: () => calls.push('revert'),
    commit: async () => { calls.push('commit'); return { error: null }; },
    onCommitted: () => calls.push('committed'),
    onError: () => calls.push('error'),
    ...overrides,
  };
  return { calls, options };
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

describe('runUndoable', () => {
  it('změnu na obrazovce udělá hned, zápis až po zmizení lišty', async () => {
    const { shown, detach } = withBar();
    const { calls, options } = action();
    runUndoable(options);
    expect(calls).toEqual(['apply']);
    expect(shown[0]).toMatchObject({ message: 'Úkol smazán', undoLabel: 'Vrátit zpět', duration: 7000 });
    expect(pendingUndoableCount()).toBe(1);

    shown[0].onExpire();
    await settle();
    expect(calls).toEqual(['apply', 'commit', 'committed']);
    expect(pendingUndoableCount()).toBe(0);
    detach();
  });

  it('„Vrátit zpět“ změnu vrátí a do databáze se nic nezapíše', async () => {
    const { shown, detach } = withBar();
    const { calls, options } = action();
    runUndoable(options);
    shown[0].onUndo();
    shown[0].onExpire();
    await settle();
    expect(calls).toEqual(['apply', 'revert']);
    expect(pendingUndoableCount()).toBe(0);
    detach();
  });

  it('vrácení po dokončeném zápisu už nic neudělá', async () => {
    const { shown, detach } = withBar();
    const { calls, options } = action();
    runUndoable(options);
    shown[0].onExpire();
    await settle();
    shown[0].onUndo();
    expect(calls).toEqual(['apply', 'commit', 'committed']);
    detach();
  });

  it('chybu z odpovědi databáze bere jako selhání a změnu vrátí', async () => {
    const { shown, detach } = withBar();
    const onError = vi.fn();
    const { calls, options } = action({ commit: async () => ({ error: { message: 'zakázáno' } }), onError });
    runUndoable(options);
    shown[0].onExpire();
    await settle();
    expect(calls).toEqual(['apply', 'revert']);
    expect(onError).toHaveBeenCalledWith({ message: 'zakázáno' });
    detach();
  });

  it('vyhozenou chybu zpracuje stejně', async () => {
    const { shown, detach } = withBar();
    const onError = vi.fn();
    const { calls, options } = action({ commit: () => Promise.reject(new Error('síť')), onError });
    runUndoable(options);
    shown[0].onExpire();
    await settle();
    expect(calls).toEqual(['apply', 'revert']);
    expect(onError).toHaveBeenCalledTimes(1);
    detach();
  });

  it('zápis proběhne jen jednou, i když lišta zmizí dvakrát', async () => {
    const { shown, detach } = withBar();
    const { calls, options } = action();
    runUndoable(options);
    shown[0].onExpire();
    shown[0].onExpire();
    await settle();
    expect(calls.filter((call) => call === 'commit')).toHaveLength(1);
    detach();
  });

  it('flushUndoables dokončí všechny čekající akce hned', async () => {
    const { shown, detach } = withBar();
    const first = action();
    const second = action({ message: 'Poznámka smazána' });
    runUndoable(first.options);
    runUndoable(second.options);
    expect(pendingUndoableCount()).toBe(2);
    await flushUndoables();
    expect(first.calls).toEqual(['apply', 'commit', 'committed']);
    expect(second.calls).toEqual(['apply', 'commit', 'committed']);
    // Lišta, která zmizí až potom, už nic nezapisuje.
    shown[0].onExpire();
    await settle();
    expect(first.calls.filter((call) => call === 'commit')).toHaveLength(1);
    detach();
  });

  it('bez lišty zapíše hned, protože by akci nešlo vrátit', async () => {
    const { calls, options } = action();
    runUndoable(options);
    await settle();
    expect(calls).toEqual(['apply', 'commit', 'committed']);
  });

  it('předá vlastní text tlačítka a dobu', () => {
    const { shown, detach } = withBar();
    const { options } = action({ undoLabel: 'Obnovit', duration: 3000 });
    runUndoable(options);
    expect(shown[0]).toMatchObject({ undoLabel: 'Obnovit', duration: 3000 });
    shown[0].onUndo();
    detach();
  });
});
