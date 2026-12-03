import { describe, expect, it } from 'vitest';
import {
  daysOverdue,
  formatEmailDate,
  invoiceEmailDraft,
  invoiceFileName,
  isValidEmail,
  parseEmailList,
  reminderEmailDraft,
  textToEmailHtml,
  type InvoiceEmailData,
} from '../invoiceEmail';

const base: InvoiceEmailData = {
  documentLabel: 'Faktura',
  invoiceNumber: 'FV-2026-0042',
  total: 121000,
  remaining: 121000,
  dueDate: '2026-11-20',
  variableSymbol: '20260042',
  bankAccount: '123456789/0100',
  iban: 'CZ6501000000000123456789',
  payByTransfer: true,
  issuerName: 'Elektro Novák s.r.o.',
  clientName: 'Jan Dvořák',
};

describe('formatEmailDate', () => {
  it('formats an ISO date the Czech way', () => {
    expect(formatEmailDate('2026-11-05')).toBe('5. 11. 2026');
    expect(formatEmailDate('2026-11-05T10:00:00Z')).toBe('5. 11. 2026');
  });
  it('returns an empty string for missing or broken input', () => {
    expect(formatEmailDate(null)).toBe('');
    expect(formatEmailDate('')).toBe('');
    expect(formatEmailDate('nesmysl')).toBe('');
  });
});

describe('daysOverdue', () => {
  it('counts whole days after the due date', () => {
    expect(daysOverdue('2026-11-20', '2026-11-21')).toBe(1);
    expect(daysOverdue('2026-11-20', '2026-12-03')).toBe(13);
  });
  it('is zero on the due date, before it and without a date', () => {
    expect(daysOverdue('2026-11-20', '2026-11-20')).toBe(0);
    expect(daysOverdue('2026-11-20', '2026-11-01')).toBe(0);
    expect(daysOverdue(null, '2026-11-01')).toBe(0);
  });
});

describe('invoiceEmailDraft', () => {
  it('names the document, amount and due date and adds payment details', () => {
    const draft = invoiceEmailDraft(base);
    expect(draft.subject).toBe('Faktura FV-2026-0042 – Elektro Novák s.r.o.');
    expect(draft.text).toContain('doklad FV-2026-0042 (faktura)');
    expect(draft.text).toContain('se splatností 20. 11. 2026');
    expect(draft.text).toContain('Číslo účtu: 123456789/0100');
    expect(draft.text).toContain('Variabilní symbol: 20260042');
    expect(draft.text.replace(/\s/g, ' ')).toContain('Částka: 121 000 Kč');
    expect(draft.text.endsWith('Elektro Novák s.r.o.')).toBe(true);
  });

  it('leaves payment details out when the document is not paid by transfer', () => {
    const draft = invoiceEmailDraft({ ...base, payByTransfer: false });
    expect(draft.text).not.toContain('Platební údaje');
    expect(draft.text).not.toContain('Variabilní symbol');
  });

  it('leaves payment details out when nothing remains to be paid', () => {
    const draft = invoiceEmailDraft({ ...base, remaining: 0 });
    expect(draft.text).not.toContain('Platební údaje');
  });

  it('falls back to IBAN when the account number is missing', () => {
    const draft = invoiceEmailDraft({ ...base, bankAccount: '' });
    expect(draft.text).toContain('IBAN: CZ6501000000000123456789');
  });

  it('works without an issuer name and due date', () => {
    const draft = invoiceEmailDraft({ ...base, issuerName: '', dueDate: null });
    expect(draft.subject).toBe('Faktura FV-2026-0042');
    expect(draft.text).not.toContain('splatností');
    expect(draft.text.endsWith('S pozdravem')).toBe(true);
  });
});

describe('reminderEmailDraft', () => {
  it('first reminder is polite and admits the payment may be on its way', () => {
    const draft = reminderEmailDraft(base, 1, '2026-12-03');
    expect(draft.subject).toBe('Upomínka: faktura FV-2026-0042 po splatnosti');
    expect(draft.text).toContain('dovolujeme si připomenout');
    expect(draft.text).toContain('považujte prosím tuto zprávu za bezpředmětnou');
    expect(draft.text.replace(/\s/g, ' ')).toContain('K úhradě: 121 000 Kč');
    expect(draft.text).toContain('Variabilní symbol: 20260042');
  });

  it('later reminders are numbered and state the days overdue', () => {
    const draft = reminderEmailDraft(base, 2, '2026-12-03');
    expect(draft.subject).toBe('2. upomínka: faktura FV-2026-0042 po splatnosti');
    expect(draft.text).toContain('ani po předchozí upomínce');
    expect(draft.text).toContain('(13 dní po splatnosti)');
    expect(draft.text).toContain('bez dalšího odkladu');
  });

  it('uses the right Czech plural for days', () => {
    expect(reminderEmailDraft(base, 2, '2026-11-21').text).toContain('(1 den po splatnosti)');
    expect(reminderEmailDraft(base, 2, '2026-11-23').text).toContain('(3 dny po splatnosti)');
    expect(reminderEmailDraft(base, 2, '2026-11-25').text).toContain('(5 dní po splatnosti)');
  });

  it('shows what remains on a partly paid invoice', () => {
    const draft = reminderEmailDraft({ ...base, remaining: 21000 }, 1, '2026-12-03');
    const text = draft.text.replace(/\s/g, ' ');
    expect(text).toContain('Zbývá uhradit: 21 000 Kč z celkových 121 000 Kč');
  });

  it('does not repeat the amount among the payment details', () => {
    const draft = reminderEmailDraft(base, 1, '2026-12-03');
    expect(draft.text).not.toContain('Částka:');
  });
});

describe('isValidEmail and parseEmailList', () => {
  it('accepts ordinary addresses and rejects broken ones', () => {
    expect(isValidEmail('jan.dvorak@example.cz')).toBe(true);
    expect(isValidEmail(' jan@example.cz ')).toBe(true);
    expect(isValidEmail('jan@example')).toBe(false);
    expect(isValidEmail('jan example.cz')).toBe(false);
    expect(isValidEmail('@example.cz')).toBe(false);
    expect(isValidEmail('')).toBe(false);
  });

  it('splits by comma, semicolon, space and new line', () => {
    const result = parseEmailList('a@x.cz, b@x.cz;c@x.cz\nd@x.cz');
    expect(result.valid).toEqual(['a@x.cz', 'b@x.cz', 'c@x.cz', 'd@x.cz']);
    expect(result.invalid).toEqual([]);
  });

  it('reports invalid entries separately and drops duplicates regardless of case', () => {
    const result = parseEmailList('a@x.cz, spatne, A@X.cz');
    expect(result.valid).toEqual(['a@x.cz']);
    expect(result.invalid).toEqual(['spatne']);
  });

  it('returns empty lists for empty input', () => {
    expect(parseEmailList('  ')).toEqual({ valid: [], invalid: [] });
  });
});

describe('textToEmailHtml', () => {
  it('turns blank lines into paragraphs and single line breaks into <br>', () => {
    const html = textToEmailHtml('Dobrý den,\n\nřádek 1\nřádek 2');
    expect(html).toContain('<p style="margin:0 0 14px">Dobrý den,</p>');
    expect(html).toContain('řádek 1<br>řádek 2');
  });

  it('escapes HTML so typed text cannot inject markup', () => {
    const html = textToEmailHtml('<script>alert("x")</script> & spol.');
    expect(html).not.toContain('<script>');
    expect(html).toContain('&lt;script&gt;alert(&quot;x&quot;)&lt;/script&gt; &amp; spol.');
  });
});

describe('invoiceFileName', () => {
  it('builds an ASCII file name without diacritics', () => {
    expect(invoiceFileName('Zálohová faktura', 'ZF-2026/0007')).toBe('Zalohova-faktura-ZF-2026-0007.pdf');
  });
  it('matches what the send-email function accepts', () => {
    const name = invoiceFileName('Daňový doklad k přijaté platbě', 'DD 2026 / 15 (oprava)');
    expect(name).toMatch(/^[A-Za-z0-9._ -]{1,120}$/);
  });
  it('falls back when the inputs are empty', () => {
    expect(invoiceFileName('', '')).toBe('Faktura-doklad.pdf');
  });
});
