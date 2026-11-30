import { useEffect } from 'react';
import { useLocation } from 'react-router-dom';
import { Plus } from 'lucide-react';
import { useOptionalHeader } from '../../contexts/HeaderContext';
import { tasksBaseOf } from '../../lib/boards/paths';

/** Základ adres pro odkazy uvnitř Úkolů: /ukoly v hlavním systému, /nastenky v samostatné aplikaci. */
export function useTasksBase(): string {
  return tasksBaseOf(useLocation().pathname);
}

/**
 * V hlavním systému nastaví záhlaví stránky (drobečky, tlačítko „Nový úkol") a rozložení
 * na celou výšku. V samostatné aplikaci záhlaví hlavního systému není — nedělá nic.
 * Vrací, zda stránka běží v hlavním systému (tlačítko „Nový úkol" je pak v jeho záhlaví).
 */
export function useTasksHeader(boardName: string | null, onNewTask: (() => void) | null): boolean {
  const setConfig = useOptionalHeader()?.setConfig;
  const base = useTasksBase();
  useEffect(() => {
    if (!setConfig) return;
    setConfig({
      breadcrumbs: boardName ? [{ label: 'Úkoly', href: base }, { label: boardName }] : [{ label: 'Úkoly' }],
      fullBleed: true,
      primaryAction: onNewTask ? { label: 'Nový úkol', icon: <Plus className="w-4 h-4" />, onClick: onNewTask } : undefined,
    });
  }, [setConfig, base, boardName, onNewTask]);
  return !!setConfig;
}
