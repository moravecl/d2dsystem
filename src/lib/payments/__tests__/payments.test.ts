import { describe, expect, it } from 'vitest';
import {
  czAccountToIban, formatIban, ibanToCzAccount, isValidCzAccount, isValidIban, parseCzAccount, resolvePayeeAccount,
} from '../czAccount';
import { buildSpayd, cleanSymbol } from '../paymentQr';
import {
  aboBankOf, asciiText, buildAbo, buildPain001, isCzechHoliday, nextBusinessDay, type BatchPayment,
} from '../paymentBatch';

describe('czAccount', () => {
  it('rozloží a ověří český účet', () => {
    const acc = parseCzAccount('19-2000145399/0800')!;
    expect(acc).toEqual({ prefix: '19', number: '2000145399', bankCode: '0800' });
    expect(isValidCzAccount(acc)).toBe(true);
    expect(isValidCzAccount(parseCzAccount('2001234567/2010')!)).toBe(false);
    expect(parseCzAccount('000019-0002000145399/0800')).toBeNull();
    expect(parseCzAccount('12345/12')).toBeNull();
  });

  it('převádí mezi českým tvarem a IBANem', () => {
    const iban = czAccountToIban(parseCzAccount('19-2000145399/0800')!);
    expect(iban).toBe('CZ6508000000192000145399');
    expect(isValidIban(iban)).toBe(true);
    expect(isValidIban('CZ6508000000192000145398')).toBe(false);
    expect(ibanToCzAccount('CZ65 0800 0000 1920 0014 5399')).toEqual({ prefix: '19', number: '2000145399', bankCode: '0800' });
    expect(formatIban('cz6508000000192000145399')).toBe('CZ65 0800 0000 1920 0014 5399');
    expect(isValidIban('SK3112000000198742637541')).toBe(true);
  });

  it('účet příjemce: shoda, rozpor, chybějící', () => {
    expect(resolvePayeeAccount('19-2000145399/0800', 'CZ6508000000192000145399').problem).toBe('');
    expect(resolvePayeeAccount('', 'CZ6508000000192000145399').cz?.number).toBe('2000145399');
    expect(resolvePayeeAccount('1234567899/0100', 'CZ6508000000192000145399').problem).toMatch(/různé účty/);
    expect(resolvePayeeAccount('2001234567/2010', '').problem).toMatch(/modulo 11/);
    expect(resolvePayeeAccount('', '').problem).toMatch(/nemá účet/);
  });
});

describe('QR platba', () => {
  it('sestaví SPAYD se symboly, splatností a zprávou bez diakritiky', () => {
    const s = buildSpayd({
      iban: 'CZ6508000000192000145399', amount: 1250.5, variableSymbol: '0002026001', constantSymbol: '308',
      message: 'Faktura č. 2026*001', recipientName: 'Elektro Šťastný s.r.o.', dueDate: '2026-12-21',
    });
    expect(s).toBe('SPD*1.0*ACC:CZ6508000000192000145399*AM:1250.50*CC:CZK*DT:20261221*RN:Elektro Stastny s.r.o.*MSG:Faktura c. 2026%2A001*X-VS:2026001*X-KS:308');
  });

  it('bez účtu nebo částky nic', () => {
    expect(buildSpayd({ iban: '', amount: 10 })).toBe('');
    expect(buildSpayd({ iban: 'CZ6508000000192000145399', amount: 0 })).toBe('');
  });

  it('symbol jen číslice do 10 znaků', () => {
    expect(cleanSymbol(' 0123 ')).toBe('123');
    expect(cleanSymbol('FV-1')).toBe('');
    expect(cleanSymbol('12345678901')).toBe('');
  });
});

describe('pracovní dny', () => {
  it('svátky včetně Velikonoc', () => {
    expect(isCzechHoliday('2026-12-24')).toBe(true);
    expect(isCzechHoliday('2027-03-26')).toBe(true); // Velký pátek 2027
    expect(isCzechHoliday('2027-03-29')).toBe(true); // Velikonoční pondělí 2027
    expect(isCzechHoliday('2027-03-30')).toBe(false);
  });

  it('posune splatnost z víkendu a svátků', () => {
    expect(nextBusinessDay('2026-12-12')).toBe('2026-12-14'); // sobota
    expect(nextBusinessDay('2026-12-24')).toBe('2026-12-28'); // Štědrý den až neděle
    expect(nextBusinessDay('2026-12-08')).toBe('2026-12-08');
  });
});

const payment = (p: Partial<BatchPayment> & { account: string }): BatchPayment => ({
  id: p.account,
  amount: p.amount ?? 100,
  currency: 'CZK',
  payeeName: p.payeeName ?? 'Dodavatel',
  payeeIban: '',
  payeeCz: parseCzAccount(p.account),
  payeeBic: '',
  variableSymbol: p.variableSymbol ?? '',
  constantSymbol: p.constantSymbol ?? '',
  specificSymbol: p.specificSymbol ?? '',
  message: p.message ?? '',
  executionDate: p.executionDate ?? '2026-12-08',
});

describe('ABO', () => {
  const now = new Date(2026, 11, 7, 0, 0, 0); // 7. 12. 2026, číslo souboru 001
  const payments = [
    payment({ account: '19-2000145399/0800', amount: 1250.5, variableSymbol: '2026001', constantSymbol: '0308', message: 'Faktura 2026001' }),
    payment({ account: '1234567899/0100', amount: 500, variableSymbol: '2026002', message: 'Záloha na materiál' }),
  ];

  it('odpovídá vzoru Fio (hromadný příkaz, CRLF)', () => {
    const file = buildAbo({ name: 'Firma s.r.o.', iban: '', cz: parseCzAccount('2001234561/2010'), currency: 'CZK' }, payments, now);
    expect(file.content).toBe([
      'UHL1071226FIRMA S.R.O.        0000000000001999',
      '1 1501 001000 2010',
      '2 2001234561 175050 081226',
      '19-2000145399 125050 2026001 08000308 0 AV:Faktura 2026001',
      '1234567899 50000 2026002 01000000 0 AV:Zaloha na material',
      '3 +',
      '5 +',
      '',
    ].join('\r\n'));
    expect(file.fileName).toBe('prikaz_20261207_001.kpc');
    expect(/^[\x20-\x7E\r\n]*$/.test(file.content)).toBe(true);
  });

  it('KB a ČS: kód banky v hlavičce, ČS číslo klienta a zpráva bez AV:', () => {
    const kb = buildAbo({ name: 'Firma', iban: '', cz: parseCzAccount('1234567899/0100'), currency: 'CZK' }, payments, now);
    expect(kb.content.split('\r\n')[1]).toBe('1 1501 001000 0100');
    const cs = buildAbo({ name: 'Firma', iban: '', cz: parseCzAccount('19-2000145399/0800'), currency: 'CZK' }, payments, now);
    const lines = cs.content.split('\r\n');
    expect(lines[0]).toBe('UHL1071226FIRMA               2000145399001999');
    expect(lines[1]).toBe('1 1501 001000 0800');
    expect(lines[2]).toBe('2 19-2000145399 175050 081226');
    expect(lines[3]).toBe('19-2000145399 125050 2026001 08000308 0 Faktura 2026001');
    expect(aboBankOf('0300')).toBe('csob');
  });

  it('skupina pro každé datum splatnosti, minulost a víkend posune', () => {
    const file = buildAbo({ name: 'Firma', iban: '', cz: parseCzAccount('2001234561/2010'), currency: 'CZK' }, [
      payment({ account: '19-2000145399/0800', amount: 10, executionDate: '2026-11-30' }),
      payment({ account: '1234567899/0100', amount: 20, executionDate: '2026-12-12' }),
    ], now);
    const lines = file.content.split('\r\n');
    expect(lines[2]).toBe('2 2001234561 1000 071226');
    expect(lines[3]).toBe('19-2000145399 1000 0 08000000 0');
    expect(lines[4]).toBe('3 +');
    expect(lines[5]).toBe('2 2001234561 2000 141226');
  });

  it('odmítne cizí účet a jinou měnu', () => {
    const debtor = { name: 'Firma', iban: '', cz: parseCzAccount('2001234561/2010'), currency: 'CZK' };
    expect(() => buildAbo(debtor, [{ ...payment({ account: 'x' }), payeeCz: null }], now)).toThrow(/není český/);
    expect(() => buildAbo(debtor, [{ ...payment({ account: '1234567899/0100' }), currency: 'EUR' }], now)).toThrow(/korunách/);
  });
});

describe('pain.001', () => {
  it('tuzemská platba podle ČBA', () => {
    const xml = buildPain001(
      { name: 'Firma & syn', iban: '', cz: parseCzAccount('1234567899/0100'), currency: 'CZK' },
      [payment({ account: '19-2000145399/0800', amount: 1250.5, variableSymbol: '2026001', constantSymbol: '308', message: 'Faktura 2026001', payeeName: 'Šťastný' })],
      new Date(2026, 11, 7, 10, 15, 0),
    ).content;
    expect(xml).toContain('<Document xmlns="urn:iso:std:iso:20022:tech:xsd:pain.001.001.03">');
    expect(xml).toContain('<NbOfTxs>1</NbOfTxs><CtrlSum>1250.50</CtrlSum><InitgPty><Nm>Firma &amp; syn</Nm>');
    expect(xml).toContain('<ReqdExctnDt>2026-12-08</ReqdExctnDt>');
    expect(xml).toContain('<DbtrAcct><Id><Othr><Id>1234567899</Id></Othr></Id></DbtrAcct>');
    expect(xml).toContain('<CdtrAcct><Id><Othr><Id>0000192000145399</Id></Othr></Id></CdtrAcct>');
    expect(xml).toContain('<Cdtr><Nm>Stastny</Nm></Cdtr>');
    expect(xml).toContain('<RmtInf><Ustrd>Faktura 2026001</Ustrd><Strd><CdtrRefInf><Ref>VS:2026001</Ref></CdtrRefInf></Strd><Strd><CdtrRefInf><Ref>KS:0308</Ref></CdtrRefInf></Strd></RmtInf>');
  });

  it('asciiText odstraní diakritiku a řídicí znaky', () => {
    expect(asciiText('Příliš\nžluťoučký kůň')).toBe('Prilis zlutoucky kun');
  });
});
