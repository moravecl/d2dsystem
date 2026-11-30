import type { Activity } from './types';

/** Lidsky čitelný popis záznamu historie (bez jména — to doplní UI). */
export function describeActivity(a: Pick<Activity, 'action' | 'data'>): string {
  const d = (a.data || {}) as Record<string, unknown>;
  const s = (k: string) => String(d[k] ?? '');
  switch (a.action) {
    case 'created': return `vytvořil(a) kartu${s('list') ? ` ve sloupci „${s('list')}"` : ''}`;
    case 'moved': return `přesunul(a) kartu z „${s('from')}" do „${s('to')}"`;
    case 'moved_board': return `přesunul(a) kartu na nástěnku „${s('to')}"`;
    case 'done': return 'označil(a) kartu jako dokončenou';
    case 'reopened': return 'vrátil(a) kartu mezi nedokončené';
    case 'archived': return 'archivoval(a) kartu';
    case 'restored': return 'obnovil(a) kartu z archivu';
    case 'renamed': return `přejmenoval(a) kartu na „${s('title')}"`;
    case 'description': return 'upravil(a) popis';
    case 'due_set': return `nastavil(a) termín na ${s('due')}`;
    case 'due_cleared': return 'zrušil(a) termín';
    case 'member_added': return `přidal(a) člena ${s('name')}`;
    case 'member_removed': return `odebral(a) člena ${s('name')}`;
    case 'label_added': return `přidal(a) štítek „${s('name')}"`;
    case 'label_removed': return `odebral(a) štítek „${s('name')}"`;
    case 'checklist_added': return `přidal(a) checklist „${s('name')}"`;
    case 'checklist_removed': return `smazal(a) checklist „${s('name')}"`;
    case 'attachment_added': return `přiložil(a) ${s('name')}`;
    case 'attachment_removed': return `odebral(a) přílohu ${s('name')}`;
    case 'automation': return `spustilo se pravidlo: ${Array.isArray(d.rules) ? (d.rules as unknown[]).join(', ') : ''}`;
    case 'copied': return `vytvořil(a) kartu jako kopii „${s('from')}"`;
    case 'recurrence': return s('text') || 'změnil(a) opakování';
    case 'imported': return 'naimportoval(a) nástěnku z Trella';
    default: return a.action;
  }
}
