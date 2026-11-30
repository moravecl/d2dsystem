import { localDate } from './filters';

/** Normalizovaný obsah exportu nástěnky z Trella (Menu → Tisk, export a sdílení → Exportovat jako JSON). */
export interface ParsedTrello {
  board: { ref: string; name: string; description: string };
  lists: { ref: string; name: string; position: number; archived: boolean }[];
  labels: { ref: string; name: string; color: string }[];
  cards: {
    ref: string; listRef: string; title: string; description: string; position: number;
    dueDate: string | null; dueTime: string | null; startDate: string | null;
    done: boolean; archived: boolean; isTemplate: boolean;
    labelRefs: string[]; memberRefs: string[]; coverColor: string | null;
  }[];
  checklists: { ref: string; cardRef: string; name: string; position: number; items: { ref: string; text: string; done: boolean; position: number }[] }[];
  comments: { ref: string; cardRef: string; memberRef: string | null; authorName: string; body: string; createdAt: string }[];
  attachments: { ref: string; cardRef: string; name: string; url: string; mime: string; bytes: number; createdAt: string | null }[];
  members: { ref: string; name: string; username: string }[];
}

type Obj = Record<string, unknown>;
const arr = (v: unknown): Obj[] => (Array.isArray(v) ? (v.filter(x => x && typeof x === 'object') as Obj[]) : []);
const str = (v: unknown): string => (typeof v === 'string' ? v : v == null ? '' : String(v));
const num = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) ? v : parseFloat(str(v)) || 0);

const KNOWN_COLORS = new Set(['green', 'yellow', 'orange', 'red', 'purple', 'blue', 'sky', 'lime', 'pink']);

function mapColor(c: unknown): string {
  const base = str(c).replace(/_(dark|light)$/, '');
  if (KNOWN_COLORS.has(base)) return base;
  return 'gray'; // black, bez barvy
}

function splitDate(iso: unknown): { date: string | null; time: string | null } {
  const s = str(iso);
  if (!s) return { date: null, time: null };
  const d = new Date(s);
  if (Number.isNaN(d.getTime())) return { date: null, time: null };
  const p = (n: number) => String(n).padStart(2, '0');
  return { date: localDate(d), time: `${p(d.getHours())}:${p(d.getMinutes())}` };
}

export function parseTrelloExport(json: unknown): ParsedTrello {
  if (!json || typeof json !== 'object') throw new Error('Soubor není export nástěnky z Trella.');
  const b = json as Obj;
  if (!Array.isArray(b.lists) || !Array.isArray(b.cards) || !str(b.id)) {
    throw new Error('Soubor není export nástěnky z Trella (chybí seznamy nebo karty).');
  }
  const cardIds = new Set(arr(b.cards).map(c => str(c.id)));

  const attachments: ParsedTrello['attachments'] = [];
  const cards: ParsedTrello['cards'] = arr(b.cards).map(c => {
    const due = splitDate(c.due);
    const start = splitDate(c.start);
    const cover = (c.cover && typeof c.cover === 'object' ? c.cover : {}) as Obj;
    for (const a of arr(c.attachments)) {
      if (!str(a.url)) continue;
      attachments.push({
        ref: `trello:att:${str(a.id)}`, cardRef: `trello:card:${str(c.id)}`,
        name: str(a.name) || str(a.fileName) || 'Příloha', url: str(a.url),
        mime: str(a.mimeType), bytes: num(a.bytes), createdAt: str(a.date) || null,
      });
    }
    return {
      ref: `trello:card:${str(c.id)}`, listRef: `trello:list:${str(c.idList)}`,
      title: str(c.name) || '(bez názvu)', description: str(c.desc), position: num(c.pos),
      dueDate: due.date, dueTime: due.date ? due.time : null, startDate: start.date,
      done: c.dueComplete === true, archived: c.closed === true, isTemplate: c.isTemplate === true,
      labelRefs: (Array.isArray(c.idLabels) ? c.idLabels : []).map(id => `trello:label:${str(id)}`),
      memberRefs: (Array.isArray(c.idMembers) ? c.idMembers : []).map(id => str(id)),
      coverColor: cover.color ? mapColor(cover.color) : null,
    };
  });

  return {
    board: { ref: `trello:board:${str(b.id)}`, name: str(b.name) || 'Nástěnka z Trella', description: str(b.desc) },
    lists: arr(b.lists).map(l => ({ ref: `trello:list:${str(l.id)}`, name: str(l.name), position: num(l.pos), archived: l.closed === true })),
    labels: arr(b.labels).map(l => ({ ref: `trello:label:${str(l.id)}`, name: str(l.name), color: mapColor(l.color) })),
    cards,
    checklists: arr(b.checklists).filter(cl => cardIds.has(str(cl.idCard))).map(cl => ({
      ref: `trello:cl:${str(cl.id)}`, cardRef: `trello:card:${str(cl.idCard)}`, name: str(cl.name) || 'Checklist', position: num(cl.pos),
      items: arr(cl.checkItems).map(i => ({ ref: `trello:ci:${str(i.id)}`, text: str(i.name), done: i.state === 'complete', position: num(i.pos) })),
    })),
    comments: arr(b.actions).filter(a => a.type === 'commentCard').map(a => {
      const data = (a.data && typeof a.data === 'object' ? a.data : {}) as Obj;
      const cardRef = (data.card && typeof data.card === 'object' ? str((data.card as Obj).id) : '');
      const mc = (a.memberCreator && typeof a.memberCreator === 'object' ? a.memberCreator : {}) as Obj;
      return {
        ref: `trello:action:${str(a.id)}`, cardRef: `trello:card:${cardRef}`,
        memberRef: str(mc.id) || null, authorName: str(mc.fullName) || str(mc.username),
        body: str(data.text), createdAt: str(a.date) || new Date().toISOString(),
      };
    }).filter(c => c.body && cardIds.has(c.cardRef.replace('trello:card:', ''))),
    attachments,
    members: arr(b.members).map(m => ({ ref: str(m.id), name: str(m.fullName) || str(m.username), username: str(m.username) })),
  };
}
