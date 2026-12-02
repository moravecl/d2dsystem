import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  alertDialog,
  confirmDialog,
  enqueueDialog,
  inferConfirmDefaults,
  promptDialog,
  registerDialogHost,
  settleDialog,
  splitQuestion,
  type DialogRequest,
} from '../dialogs';

/** Připojí náhradní kreslicí komponentu a vrací zachycené dotazy. */
function withHost() {
  const requests: DialogRequest[] = [];
  const detach = registerDialogHost((request) => requests.push(request));
  return { requests, detach };
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('inferConfirmDefaults', () => {
  it('mazání pozná jako nevratnou akci a pojmenuje tlačítko „Smazat“', () => {
    expect(inferConfirmDefaults('Opravdu smazat tento úkol?')).toMatchObject({ tone: 'danger', confirmLabel: 'Smazat', cancelLabel: 'Zrušit' });
    expect(inferConfirmDefaults('Kartu trvale smazat? Tuto akci nelze vrátit.')).toMatchObject({ tone: 'danger', confirmLabel: 'Smazat' });
  });

  it('pozná i slova končící písmenem s diakritikou', () => {
    expect(inferConfirmDefaults('Potvrďte smazání')).toMatchObject({ tone: 'danger', confirmLabel: 'Smazat' });
    expect(inferConfirmDefaults('Potvrďte odstranění položky')).toMatchObject({ tone: 'danger', confirmLabel: 'Odstranit' });
    expect(inferConfirmDefaults('Tato akce je nevratná.')).toMatchObject({ tone: 'danger' });
  });

  it('tlačítko pojmenuje podle slovesa v otázce', () => {
    expect(inferConfirmDefaults('Stornovat doklad 2026001?').confirmLabel).toBe('Stornovat');
    expect(inferConfirmDefaults('Deaktivovat klienta „Novák"?').confirmLabel).toBe('Deaktivovat');
    expect(inferConfirmDefaults('Odebrat přílohu „a.pdf"?').confirmLabel).toBe('Odebrat');
    expect(inferConfirmDefaults('Opravdu resetovat výběr?').confirmLabel).toBe('Resetovat');
  });

  it('u otázky „Zrušit…?“ přejmenuje obě tlačítka, aby nebyla dvě „Zrušit“', () => {
    expect(inferConfirmDefaults('Zrušit projekt „Vila"?')).toMatchObject({ tone: 'danger', confirmLabel: 'Ano, zrušit', cancelLabel: 'Ne' });
  });

  it('vratné akce nechá v běžném tónu', () => {
    expect(inferConfirmDefaults('Archivovat sloupec „Hotovo"?')).toMatchObject({ tone: 'default', confirmLabel: 'Archivovat' });
    expect(inferConfirmDefaults('Obnovit projekt?')).toMatchObject({ tone: 'default', confirmLabel: 'Obnovit' });
    expect(inferConfirmDefaults('Začít nový návrh?')).toMatchObject({ tone: 'default', confirmLabel: 'Pokračovat' });
  });

  it('obnovení, které něco přepíše, je nevratné', () => {
    expect(inferConfirmDefaults('Obnovit návrh do stavu verze „A"? Současný stav návrhu se přepíše.')).toMatchObject({ tone: 'danger', confirmLabel: 'Obnovit' });
  });

  it('nespletou ho slova, která hledané sloveso jen obsahují', () => {
    expect(inferConfirmDefaults('Chcete nesmazatelný záznam uložit?').tone).toBe('default');
  });
});

describe('splitQuestion', () => {
  it('oddělí otázku od vysvětlení za ní', () => {
    expect(splitQuestion('Smazat milník? Úkoly zůstanou, jen se odlinkují.')).toEqual({ head: 'Smazat milník?', rest: 'Úkoly zůstanou, jen se odlinkují.' });
  });

  it('dělí i na prázdném řádku', () => {
    expect(splitQuestion('Stornovat doklad 12?\n\nUž ho nepůjde upravit.')).toEqual({ head: 'Stornovat doklad 12?', rest: 'Už ho nepůjde upravit.' });
  });

  it('samotnou otázku nechá celou', () => {
    expect(splitQuestion('  Smazat úkol?  ')).toEqual({ head: 'Smazat úkol?', rest: '' });
  });

  it('nedělí na tečce uvnitř názvu nebo adresy', () => {
    expect(splitQuestion('Smazat soubor "plán v2.1 final.pdf"?')).toEqual({ head: 'Smazat soubor "plán v2.1 final.pdf"?', rest: '' });
  });
});

describe('confirmDialog', () => {
  it('pošle kreslicí komponentě otázku jako nadpis a vysvětlení jako text', async () => {
    const { requests, detach } = withHost();
    const answer = confirmDialog('Smazat štítek „Urgent"? Odebere se ze všech karet.');
    expect(requests).toHaveLength(1);
    const request = requests[0];
    expect(request.kind).toBe('confirm');
    expect(request.options).toMatchObject({
      title: 'Smazat štítek „Urgent"?',
      message: 'Odebere se ze všech karet.',
      tone: 'danger',
      confirmLabel: 'Smazat',
      cancelLabel: 'Zrušit',
    });
    if (request.kind === 'confirm') request.resolve(true);
    await expect(answer).resolves.toBe(true);
    detach();
  });

  it('zamítnutí vrací false', async () => {
    const { requests, detach } = withHost();
    const answer = confirmDialog('Smazat úkol?');
    const request = requests[0];
    if (request.kind === 'confirm') request.resolve(false);
    await expect(answer).resolves.toBe(false);
    detach();
  });

  it('výslovně zadané texty mají přednost před odvozenými', () => {
    const { requests, detach } = withHost();
    void confirmDialog({ title: 'Uložit adresu ke klientovi?', message: 'Příště se přiřadí sama.', confirmLabel: 'Uložit adresu', cancelLabel: 'Neukládat' });
    expect(requests[0].options).toMatchObject({
      title: 'Uložit adresu ke klientovi?',
      message: 'Příště se přiřadí sama.',
      tone: 'default',
      confirmLabel: 'Uložit adresu',
      cancelLabel: 'Neukládat',
    });
    detach();
  });

  it('příliš dlouhou otázku nechá v textu a nadpis dá obecný', () => {
    const { requests, detach } = withHost();
    const long = `Smazat ${'velmi '.repeat(30)}dlouhou položku?`;
    void confirmDialog(long);
    expect(requests[0].options.title).toBe('Opravdu pokračovat?');
    expect(requests[0].options.message).toBe(long);
    detach();
  });

  it('každý dotaz dostane vlastní číslo', () => {
    const { requests, detach } = withHost();
    void confirmDialog('Smazat první?');
    void confirmDialog('Smazat druhý?');
    expect(requests[0].id).not.toBe(requests[1].id);
    detach();
  });

  it('bez připojené komponenty použije okénko prohlížeče', async () => {
    const confirm = vi.fn(() => true);
    vi.stubGlobal('window', { confirm });
    await expect(confirmDialog('Smazat milník? Úkoly zůstanou.')).resolves.toBe(true);
    expect(confirm).toHaveBeenCalledWith('Smazat milník?\n\nÚkoly zůstanou.');
  });

  it('bez komponenty i bez prohlížeče nic nepotvrdí', async () => {
    await expect(confirmDialog('Smazat úkol?')).resolves.toBe(false);
  });

  it('po odpojení komponenty se vrátí k okénku prohlížeče', async () => {
    const { requests, detach } = withHost();
    detach();
    const confirm = vi.fn(() => false);
    vi.stubGlobal('window', { confirm });
    await expect(confirmDialog('Smazat úkol?')).resolves.toBe(false);
    expect(requests).toHaveLength(0);
    expect(confirm).toHaveBeenCalledTimes(1);
  });
});

describe('alertDialog a promptDialog', () => {
  it('oznámení má výchozí nadpis podle tónu', () => {
    const { requests, detach } = withHost();
    void alertDialog('Sloupec nejde smazat, obsahuje 3 položky.');
    void alertDialog({ message: 'Zkuste to znovu.', tone: 'danger' });
    expect(requests[0].options).toMatchObject({ title: 'Upozornění', closeLabel: 'Rozumím', tone: 'default' });
    expect(requests[1].options).toMatchObject({ title: 'Něco se nepovedlo', tone: 'danger' });
    detach();
  });

  it('zadání textu vrací hodnotu, při zrušení null', async () => {
    const { requests, detach } = withHost();
    const first = promptDialog({ message: 'Adresa odkazu', defaultValue: 'https://' });
    const second = promptDialog('Název');
    expect(requests[0].options).toMatchObject({ message: 'Adresa odkazu', defaultValue: 'https://', multiline: false, required: false });
    const [a, b] = requests;
    if (a.kind === 'prompt') a.resolve('https://example.cz');
    if (b.kind === 'prompt') b.resolve(null);
    await expect(first).resolves.toBe('https://example.cz');
    await expect(second).resolves.toBeNull();
    detach();
  });
});

describe('fronta dotazů', () => {
  const make = (id: number): DialogRequest => ({
    id,
    kind: 'alert',
    options: { message: 'x', title: 'y', closeLabel: 'z', tone: 'default' },
    resolve: () => {},
  });

  it('nový dotaz čeká za zobrazeným', () => {
    const queue = enqueueDialog(enqueueDialog([], make(1)), make(2));
    expect(queue.map((request) => request.id)).toEqual([1, 2]);
  });

  it('po vyřízení se ukáže další', () => {
    const queue = settleDialog([make(1), make(2)], 1);
    expect(queue.map((request) => request.id)).toEqual([2]);
  });
});
