import { describe, expect, it } from 'vitest';
import { mailHref, telHref } from '../contactLinks';

describe('telHref', () => {
  it('strips spaces and punctuation from a Czech number', () => {
    expect(telHref('600 111 222')).toBe('tel:600111222');
    expect(telHref(' 600-111-222 ')).toBe('tel:600111222');
    expect(telHref('(600) 111.222')).toBe('tel:600111222');
  });

  it('keeps the international prefix', () => {
    expect(telHref('+420 600 111 222')).toBe('tel:+420600111222');
    expect(telHref('00420 600 111 222')).toBe('tel:+420600111222');
  });

  it('returns null for empty or missing values', () => {
    expect(telHref('')).toBeNull();
    expect(telHref('   ')).toBeNull();
    expect(telHref(null)).toBeNull();
    expect(telHref(undefined)).toBeNull();
  });

  it('returns null when the text is not exactly one number', () => {
    expect(telHref('600 111 222, 700 333 444')).toBeNull();
    expect(telHref('600 111 222 700 333 444')).toBeNull();
    expect(telHref('600 111 222 po 16. hodině')).toBeNull();
    expect(telHref('viz e-mail')).toBeNull();
    expect(telHref('12345')).toBeNull();
  });
});

describe('mailHref', () => {
  it('builds a mailto link from one address', () => {
    expect(mailHref('jan.novak@example.cz')).toBe('mailto:jan.novak@example.cz');
    expect(mailHref('  jan@example.cz ')).toBe('mailto:jan@example.cz');
  });

  it('returns null for empty or missing values', () => {
    expect(mailHref('')).toBeNull();
    expect(mailHref(null)).toBeNull();
    expect(mailHref(undefined)).toBeNull();
  });

  it('returns null when the text is not exactly one address', () => {
    expect(mailHref('jan@example.cz, eva@example.cz')).toBeNull();
    expect(mailHref('jan@example.cz eva@example.cz')).toBeNull();
    expect(mailHref('jan@example')).toBeNull();
    expect(mailHref('Jan Novák <jan@example.cz>')).toBeNull();
    expect(mailHref('nemá')).toBeNull();
  });
});
