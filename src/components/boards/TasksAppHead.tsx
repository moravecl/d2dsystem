import { useEffect } from 'react';
import { useLocation } from 'react-router-dom';
import { watchInstallPrompt } from '../../lib/boards/install';
import { isTasksPath } from '../../lib/boards/paths';
import { setTasksAppHead } from '../../lib/boards/pwaHead';

/** Drží manifest a ikonu stránky ve shodě s tím, zda je uživatel právě v Úkolech. Nic nevykresluje. */
export default function TasksAppHead() {
  const inTasks = isTasksPath(useLocation().pathname);
  useEffect(() => { watchInstallPrompt(); }, []);
  useEffect(() => { setTasksAppHead(inTasks); }, [inTasks]);
  return null;
}
