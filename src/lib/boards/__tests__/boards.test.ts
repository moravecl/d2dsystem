import { describe, it, expect } from 'vitest';
import { positionBetween, positionAfter, positionAtEnd, positionAtStart, needsRebalance, rebalanced, GAP } from '../position';
import { matchesFilter, dueState, addDays, EMPTY_FILTER, isFilterActive } from '../filters';
import { planAutomation } from '../automation';
import { describeRecurrence, nextRun, previewRuns } from '../recurrence';
import { parseTrelloExport } from '../trelloParse';
import { isTasksPath, tasksBaseOf, toMainAppLink } from '../paths';
import indexHtml from '../../../../index.html?raw';
import { ACTOR, type Automation, type BoardList, type Card } from '../types';

const card = (over: Partial<Card> = {}): Card => ({
  id: 'c1', board_id: 'b1', list_id: 'todo', position: GAP, title: 'Zavolat klientovi', description: '',
  status: 'todo', priority: 'medium', assigned_to: null, member_ids: [], label_ids: [], created_by: 'u1',
  due_date: null, due_time: null, start_date: null, completed_at: null, is_archived: false, is_template: false,
  cover_color: null, cover_url: null, checklist_total: 0, checklist_done: 0, comment_count: 0, attachment_count: 0,
  project_id: null, recurrence_parent_id: null, created_at: '2026-11-30T08:00:00Z', ...over,
});
const lists: BoardList[] = [
  { id: 'todo', board_id: 'b1', name: 'K vyřízení', position: 1, is_done_list: false, is_archived: false },
  { id: 'doing', board_id: 'b1', name: 'Rozpracováno', position: 2, is_done_list: false, is_archived: false },
  { id: 'done', board_id: 'b1', name: 'Hotovo', position: 3, is_done_list: true, is_archived: false },
  { id: 'arch', board_id: 'b1', name: 'Archiv', position: 4, is_done_list: false, is_archived: false },
];
const rule = (over: Partial<Automation>): Automation => ({
  id: 'r1', board_id: 'b1', name: 'Pravidlo', trigger: { type: 'completed' }, actions: [], is_active: true, position: 1, ...over,
});
const ctx = (automations: Automation[] = []) => ({ lists, automations, actorId: 'me', today: '2026-11-30' });

describe('position', () => {
  it('půlí mezi sousedy a přidává na okraje', () => {
    expect(positionBetween(100, 200)).toBe(150);
    expect(positionBetween(100, null)).toBe(100 + GAP);
    expect(positionBetween(null, 100)).toBe(100 - GAP);
    expect(positionBetween(null, null)).toBe(GAP);
    expect(positionAtEnd([{ position: 5 }, { position: 9 }])).toBe(9 + GAP);
    expect(positionAtStart([{ position: 5 }, { position: 9 }])).toBe(5 - GAP);
    expect(positionAtEnd([])).toBe(GAP);
  });
  it('vkládá za danou kartu v úplném seznamu', () => {
    const ordered = [{ id: 'a', position: 100 }, { id: 'b', position: 200 }, { id: 'c', position: 300 }];
    expect(positionAfter(ordered, null)).toBe(100 - GAP);
    expect(positionAfter(ordered, 'a')).toBe(150);
    expect(positionAfter(ordered, 'c')).toBe(300 + GAP);
    expect(positionAfter(ordered, 'neexistuje')).toBe(300 + GAP);
    expect(positionAfter([], null)).toBe(GAP);
  });
  it('pozná potřebu přečíslování', () => {
    expect(needsRebalance(1, 1 + 1e-9)).toBe(true);
    expect(needsRebalance(1, 2)).toBe(false);
    expect(rebalanced(3)).toEqual([GAP, 2 * GAP, 3 * GAP]);
  });
});

describe('filters', () => {
  const today = '2026-11-30';
  it('stav termínu', () => {
    expect(dueState(card(), today)).toBe('none');
    expect(dueState(card({ due_date: '2026-11-29' }), today)).toBe('overdue');
    expect(dueState(card({ due_date: '2026-11-29', status: 'done' }), today)).toBe('done');
    expect(dueState(card({ due_date: today }), today)).toBe('today');
    expect(dueState(card({ due_date: '2026-12-02' }), today)).toBe('soon');
    expect(dueState(card({ due_date: '2026-12-20' }), today)).toBe('later');
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01');
  });
  it('text bez diakritiky, štítky, členové, termín', () => {
    expect(isFilterActive(EMPTY_FILTER)).toBe(false);
    expect(matchesFilter(card(), { ...EMPTY_FILTER, text: 'ZAVOLAT klient' }, today)).toBe(true);
    expect(matchesFilter(card({ title: 'Žádost o připojení' }), { ...EMPTY_FILTER, text: 'zadost' }, today)).toBe(true);
    expect(matchesFilter(card(), { ...EMPTY_FILTER, text: 'faktura' }, today)).toBe(false);
    expect(matchesFilter(card({ label_ids: ['l1'] }), { ...EMPTY_FILTER, labelIds: ['l1', 'l2'] }, today)).toBe(true);
    expect(matchesFilter(card({ label_ids: ['l3'] }), { ...EMPTY_FILTER, labelIds: ['l1'] }, today)).toBe(false);
    expect(matchesFilter(card(), { ...EMPTY_FILTER, memberIds: ['__none__'] }, today)).toBe(true);
    expect(matchesFilter(card({ member_ids: ['u2'] }), { ...EMPTY_FILTER, memberIds: ['u1'] }, today)).toBe(false);
    expect(matchesFilter(card({ due_date: '2026-11-20' }), { ...EMPTY_FILTER, due: 'overdue' }, today)).toBe(true);
    expect(matchesFilter(card({ due_date: '2026-12-05' }), { ...EMPTY_FILTER, due: 'week' }, today)).toBe(true);
    expect(matchesFilter(card({ due_date: '2026-12-25' }), { ...EMPTY_FILTER, due: 'week' }, today)).toBe(false);
    expect(matchesFilter(card({ status: 'done' }), { ...EMPTY_FILTER, due: 'open' }, today)).toBe(false);
  });
});

describe('filtr podle projektu', () => {
  it('konkrétní projekt, bez projektu, vše', () => {
    const a = card({ project_id: 'p1' });
    const none = card({ project_id: null });
    expect(matchesFilter(a, { ...EMPTY_FILTER, projectId: 'p1' }, '2026-11-30')).toBe(true);
    expect(matchesFilter(a, { ...EMPTY_FILTER, projectId: 'p2' }, '2026-11-30')).toBe(false);
    expect(matchesFilter(none, { ...EMPTY_FILTER, projectId: 'p1' }, '2026-11-30')).toBe(false);
    expect(matchesFilter(none, { ...EMPTY_FILTER, projectId: '__none__' }, '2026-11-30')).toBe(true);
    expect(matchesFilter(a, { ...EMPTY_FILTER, projectId: '__none__' }, '2026-11-30')).toBe(false);
    expect(matchesFilter(a, EMPTY_FILTER, '2026-11-30')).toBe(true);
    expect(isFilterActive({ ...EMPTY_FILTER, projectId: 'p1' })).toBe(true);
  });
});

describe('automation', () => {
  it('sloupec dokončených označí kartu hotovou a po vrácení ji znovu otevře', () => {
    const p = planAutomation(card({ list_id: 'done' }), { type: 'card_moved', fromListId: 'todo', toListId: 'done' }, ctx());
    expect(p.patch).toEqual({ status: 'done' });
    const back = planAutomation(card({ list_id: 'todo', status: 'done' }), { type: 'card_moved', fromListId: 'done', toListId: 'todo' }, ctx());
    expect(back.patch).toEqual({ status: 'todo' });
    // přesun mezi běžnými sloupci stav nemění
    expect(planAutomation(card({ list_id: 'doing' }), { type: 'card_moved', fromListId: 'todo', toListId: 'doing' }, ctx()).patch).toEqual({});
  });
  it('pravidlo při přesunu: štítek, člen (já), termín', () => {
    const r = rule({
      name: 'Rozpracováno', trigger: { type: 'moved_to_list', list_id: 'doing' },
      actions: [{ type: 'add_label', label_id: 'l1' }, { type: 'add_member', user_id: ACTOR }, { type: 'set_due_in_days', days: 3 }],
    });
    const p = planAutomation(card({ list_id: 'doing' }), { type: 'card_moved', fromListId: 'todo', toListId: 'doing' }, ctx([r]));
    expect(p.patch).toEqual({ label_ids: ['l1'], member_ids: ['me'], due_date: '2026-12-03' });
    expect(p.fired).toEqual(['Rozpracováno']);
  });
  it('řetězení: dokončení → přesun do Hotovo → navazující pravidlo, bez zacyklení', () => {
    const toDone = rule({ id: 'a', name: 'Dokončené do Hotovo', trigger: { type: 'completed' }, actions: [{ type: 'move_to_list', list_id: 'done', at: 'top' }] });
    const onDone = rule({ id: 'b', name: 'Úklid', position: 2, trigger: { type: 'moved_to_list', list_id: 'done' }, actions: [{ type: 'clear_due' }, { type: 'mark_done' }] });
    const p = planAutomation(card({ status: 'done', due_date: '2026-12-01', due_time: '10:00:00' }), { type: 'card_completed' }, ctx([toDone, onDone]));
    expect(p.moveTo).toEqual({ listId: 'done', at: 'top' });
    expect(p.patch).toEqual({ due_date: null, due_time: null, list_id: 'done' });
    expect(p.fired).toEqual(['Dokončené do Hotovo', 'Úklid']);
  });
  it('dvě pravidla, která si kartu přehazují, se nezacyklí', () => {
    const a = rule({ id: 'a', trigger: { type: 'moved_to_list', list_id: 'doing' }, actions: [{ type: 'move_to_list', list_id: 'arch', at: 'bottom' }] });
    const b = rule({ id: 'b', trigger: { type: 'moved_to_list', list_id: 'arch' }, actions: [{ type: 'move_to_list', list_id: 'doing', at: 'bottom' }] });
    const p = planAutomation(card({ list_id: 'doing' }), { type: 'card_moved', fromListId: 'todo', toListId: 'doing' }, ctx([a, b]));
    expect(p.fired.length).toBe(2);
    expect(p.patch.list_id).toBeUndefined(); // skončila zpět v „doing"
  });
  it('neaktivní pravidlo a přesun do neexistujícího sloupce se ignorují; checklist a archiv se naplánují', () => {
    const off = rule({ id: 'x', is_active: false, trigger: { type: 'created_in_list', list_id: '' }, actions: [{ type: 'clear_members' }, { type: 'mark_done' }] });
    const created = rule({
      id: 'y', trigger: { type: 'created_in_list', list_id: '' },
      actions: [{ type: 'move_to_list', list_id: 'smazany', at: 'top' }, { type: 'add_checklist', name: 'Postup', items: ['A', '', 'B'] }, { type: 'archive' }],
    });
    const p = planAutomation(card(), { type: 'card_created', listId: 'todo' }, ctx([off, created]));
    expect(p.moveTo).toBeNull();
    expect(p.newChecklists).toEqual([{ name: 'Postup', items: ['A', 'B'] }]);
    expect(p.patch).toEqual({ is_archived: true });
  });
});

describe('hlavní nástěnka: sloupec = stav úkolu', () => {
  const main: BoardList[] = [
    { id: 'L-todo', board_id: 'm', name: 'K vyřízení', position: 1, is_done_list: false, is_archived: false, status_key: 'todo' },
    { id: 'L-prog', board_id: 'm', name: 'Rozpracováno', position: 2, is_done_list: false, is_archived: false, status_key: 'in_progress' },
    { id: 'L-done', board_id: 'm', name: 'Hotovo', position: 3, is_done_list: true, is_archived: false, status_key: 'done' },
    { id: 'L-wait', board_id: 'm', name: 'Čekáme na podklady', position: 4, is_done_list: false, is_archived: false, status_key: 'cekame_na_podklady' },
    { id: 'L-old', board_id: 'm', name: 'Blokováno', position: 5, is_done_list: false, is_archived: true, status_key: 'blocked' },
  ];
  const mctx = (automations: Automation[] = []) => ({ lists: main, automations, actorId: 'me', today: '2026-11-30' });
  const mcard = (over: Partial<Card> = {}) => card({ board_id: 'm', list_id: 'L-todo', ...over });

  it('přesun do sloupce nastaví jeho stav (i z Hotovo zpět)', () => {
    expect(planAutomation(mcard({ list_id: 'L-prog' }), { type: 'card_moved', fromListId: 'L-todo', toListId: 'L-prog' }, mctx()).patch).toEqual({ status: 'in_progress' });
    expect(planAutomation(mcard({ list_id: 'L-wait' }), { type: 'card_moved', fromListId: 'L-prog', toListId: 'L-wait' }, mctx()).patch).toEqual({ status: 'cekame_na_podklady' });
    const done = planAutomation(mcard({ list_id: 'L-done', status: 'in_progress' }), { type: 'card_moved', fromListId: 'L-prog', toListId: 'L-done' }, mctx());
    expect(done.patch).toEqual({ status: 'done' });
    expect(done.moveTo).toBeNull();
    const back = planAutomation(mcard({ list_id: 'L-prog', status: 'done' }), { type: 'card_moved', fromListId: 'L-done', toListId: 'L-prog' }, mctx());
    expect(back.patch).toEqual({ status: 'in_progress' });
  });
  it('karta založená ve sloupci dostane jeho stav', () => {
    expect(planAutomation(mcard({ list_id: 'L-wait' }), { type: 'card_created', listId: 'L-wait' }, mctx()).patch).toEqual({ status: 'cekame_na_podklady' });
    expect(planAutomation(mcard(), { type: 'card_created', listId: 'L-todo' }, mctx()).patch).toEqual({});
  });
  it('odškrtnutí přesune kartu nahoru do Hotovo, zrušení ji vrátí do K vyřízení', () => {
    const done = planAutomation(mcard({ list_id: 'L-prog', status: 'done' }), { type: 'card_completed' }, mctx());
    expect(done.moveTo).toEqual({ listId: 'L-done', at: 'top' });
    expect(done.patch).toEqual({ list_id: 'L-done' });
    const reopened = planAutomation(mcard({ list_id: 'L-done', status: 'todo' }), { type: 'card_reopened' }, mctx());
    expect(reopened.moveTo).toEqual({ listId: 'L-todo', at: 'top' });
    expect(reopened.patch).toEqual({ list_id: 'L-todo' });
    // karta už ve správném sloupci se nehýbe
    expect(planAutomation(mcard({ list_id: 'L-done', status: 'done' }), { type: 'card_completed' }, mctx()).moveTo).toBeNull();
  });
  it('pravidlo „označit hotové" při přesunu kartu dovede do Hotovo; archivovaný sloupec se přeskočí', () => {
    const r = rule({ name: 'Hotovo po podkladech', trigger: { type: 'moved_to_list', list_id: 'L-wait' }, actions: [{ type: 'mark_done' }] });
    const p = planAutomation(mcard({ list_id: 'L-wait' }), { type: 'card_moved', fromListId: 'L-todo', toListId: 'L-wait' }, mctx([r]));
    expect(p.patch).toEqual({ status: 'done', list_id: 'L-done' });
    expect(p.moveTo).toEqual({ listId: 'L-done', at: 'top' });
    // stav „blocked" má jen archivovaný sloupec → karta zůstane, kde je
    expect(planAutomation(mcard({ status: 'blocked' }), { type: 'card_reopened' }, mctx()).patch).toEqual({});
  });
  it('běžná nástěnka (sloupce bez stavu) se odškrtnutím nepřesouvá', () => {
    expect(planAutomation(card({ status: 'done' }), { type: 'card_completed' }, ctx()).moveTo).toBeNull();
    expect(planAutomation(card({ list_id: 'done', status: 'todo' }), { type: 'card_reopened' }, ctx()).patch).toEqual({});
  });
});

describe('recurrence', () => {
  it('popis', () => {
    expect(describeRecurrence({ freq: 'weekly', interval_n: 1, weekdays_only: false })).toBe('každý týden');
    expect(describeRecurrence({ freq: 'weekly', interval_n: 2, weekdays_only: false })).toBe('každé 2 týdny');
    expect(describeRecurrence({ freq: 'monthly', interval_n: 6, weekdays_only: false })).toBe('každých 6 měsíců');
    expect(describeRecurrence({ freq: 'daily', interval_n: 1, weekdays_only: true })).toBe('každý den (jen pracovní dny)');
  });
  it('další výskyt včetně konce měsíce a přestupného roku', () => {
    expect(nextRun('2026-11-30', 'daily', 1)).toBe('2026-12-01');
    expect(nextRun('2026-11-30', 'weekly', 2)).toBe('2026-12-14');
    expect(nextRun('2027-01-31', 'monthly', 1)).toBe('2027-02-28');
    expect(nextRun('2026-11-30', 'monthly', 3)).toBe('2027-02-28');
    expect(nextRun('2028-02-29', 'yearly', 1)).toBe('2029-02-28');
  });
  it('náhled přeskočí víkendy', () => {
    // 2026-12-04 je pátek
    expect(previewRuns('2026-12-04', 'daily', 1, true, 3)).toEqual(['2026-12-04', '2026-12-07', '2026-12-08']);
    expect(previewRuns('2026-12-04', 'weekly', 1, false, 2)).toEqual(['2026-12-04', '2026-12-11']);
  });
});

describe('trello import', () => {
  const sample = {
    id: 'B1', name: 'Realizace FVE', desc: 'Popis',
    lists: [{ id: 'L1', name: 'K vyřízení', pos: 100, closed: false }, { id: 'L2', name: 'Staré', pos: 200, closed: true }],
    labels: [{ id: 'LB1', name: 'Urgent', color: 'red_dark' }, { id: 'LB2', name: '', color: null }],
    members: [{ id: 'M1', fullName: 'Luboš Moravec', username: 'lubos' }],
    cards: [
      { id: 'C1', name: 'Objednat panely', desc: 'AIKO 450', idList: 'L1', pos: 10, closed: false, due: '2026-12-01T09:30:00.000Z', dueComplete: true,
        start: null, idLabels: ['LB1'], idMembers: ['M1'], cover: { color: 'green' }, isTemplate: false,
        attachments: [{ id: 'A1', name: 'nabidka.pdf', url: 'https://trello.com/1/cards/C1/attachments/A1/download/nabidka.pdf', bytes: 1200, mimeType: 'application/pdf', isUpload: true, date: '2026-11-01T10:00:00.000Z' }] },
      { id: 'C2', name: 'Archivní', desc: '', idList: 'L2', pos: 5, closed: true, due: null, dueComplete: false, idLabels: [], idMembers: [] },
    ],
    checklists: [{ id: 'CL1', idCard: 'C1', name: 'Postup', pos: 1, checkItems: [{ id: 'I1', name: 'Poptat', state: 'complete', pos: 1 }, { id: 'I2', name: 'Objednat', state: 'incomplete', pos: 2 }] }],
    actions: [
      { id: 'AC1', type: 'commentCard', date: '2026-11-02T08:00:00.000Z', data: { text: 'Čekáme na cenu', card: { id: 'C1' } }, memberCreator: { id: 'M1', fullName: 'Luboš Moravec' } },
      { id: 'AC2', type: 'updateCard', date: '2026-11-02T09:00:00.000Z', data: { card: { id: 'C1' } } },
    ],
  };
  it('rozebere export nástěnky', () => {
    const p = parseTrelloExport(sample);
    expect(p.board).toEqual({ ref: 'trello:board:B1', name: 'Realizace FVE', description: 'Popis' });
    expect(p.lists.map(l => [l.name, l.archived])).toEqual([['K vyřízení', false], ['Staré', true]]);
    expect(p.labels).toEqual([
      { ref: 'trello:label:LB1', name: 'Urgent', color: 'red' },
      { ref: 'trello:label:LB2', name: '', color: 'gray' },
    ]);
    const c = p.cards[0];
    expect(c.title).toBe('Objednat panely');
    expect(c.done).toBe(true);
    expect(c.dueDate).toMatch(/^2026-12-01$/);
    expect(c.dueTime).toMatch(/^\d{2}:\d{2}$/);
    expect(c.labelRefs).toEqual(['trello:label:LB1']);
    expect(c.memberRefs).toEqual(['M1']);
    expect(c.coverColor).toBe('green');
    expect(p.cards[1].archived).toBe(true);
    expect(p.checklists[0].items.map(i => i.done)).toEqual([true, false]);
    expect(p.comments).toHaveLength(1);
    expect(p.comments[0].body).toBe('Čekáme na cenu');
    expect(p.attachments[0].name).toBe('nabidka.pdf');
    expect(p.members).toEqual([{ ref: 'M1', name: 'Luboš Moravec', username: 'lubos' }]);
  });
  it('odmítne soubor, který není export nástěnky Trella', () => {
    expect(() => parseTrelloExport({ foo: 1 })).toThrow();
    expect(() => parseTrelloExport(null)).toThrow();
  });
});

describe('adresy Úkolů', () => {
  it('odkazy zůstávají v hlavním systému nebo v samostatné aplikaci', () => {
    expect(tasksBaseOf('/ukoly')).toBe('/ukoly');
    expect(tasksBaseOf('/ukoly/b/1/c/2')).toBe('/ukoly');
    expect(tasksBaseOf('/nastenky')).toBe('/nastenky');
    expect(tasksBaseOf('/nastenky/b/1')).toBe('/nastenky');
    expect(tasksBaseOf('/nastenka')).toBe('/ukoly'); // firemní nástěnka novinek je jiný modul
  });
  it('odkaz z notifikace se v hlavním systému otevře v modulu Úkoly', () => {
    expect(toMainAppLink('/nastenky/b/1/c/2')).toBe('/ukoly/b/1/c/2');
    expect(toMainAppLink('/nastenky')).toBe('/ukoly');
    expect(toMainAppLink('/projekty/5')).toBe('/projekty/5');
    expect(toMainAppLink('/nastenka')).toBe('/nastenka');
  });
});

describe('aplikace Úkoly na ploše', () => {
  const PATHS = ['/nastenky', '/nastenky/', '/nastenky/b/1/c/2', '/ukoly', '/ukoly/b/1', '/', '/dashboard', '/nastenka', '/ukolyx', '/projekty/ukoly', '/login'];

  it('Úkoly jsou /ukoly i /nastenky, nic dalšího', () => {
    expect(PATHS.filter(isTasksPath)).toEqual(['/nastenky', '/nastenky/', '/nastenky/b/1/c/2', '/ukoly', '/ukoly/b/1']);
  });

  // Safari v iOS načte manifest ve chvíli, kdy na odkaz v hlavičce narazí, a pozdější změnu ignoruje.
  // Odkaz proto nesmí být v HTML napevno: vytváří ho skript rovnou se správnou adresou,
  // a to pro stejné adresy, jaké za Úkoly považuje aplikace.
  it('index.html vytváří odkaz na manifest skriptem a pro stejné adresy jako aplikace', () => {
    expect(indexHtml).not.toMatch(/<link[^>]+rel="manifest"/);
    const rule = indexHtml.match(/var tasks = \/(.+)\/\.test\(path\);/);
    expect(rule).not.toBeNull();
    const re = new RegExp(rule![1]);
    for (const p of PATHS) expect([p, re.test(p)]).toEqual([p, isTasksPath(p)]);
    expect(indexHtml).toContain("href: tasks ? '/nastenky-manifest.json' : portal ? '/portal-manifest.json' : '/manifest.json'");
    expect(indexHtml).toContain("href: tasks ? '/nastenky-icon-180.png' : portal ? '/portal-icon-180.png' : '/housesmart-icon-180.png'");
    // skript běží hned v hlavičce, před načtením aplikace
    expect(indexHtml.indexOf('<script>')).toBeGreaterThan(-1);
    expect(indexHtml.indexOf('<script>')).toBeLessThan(indexHtml.indexOf('type="module"'));
  });
});
