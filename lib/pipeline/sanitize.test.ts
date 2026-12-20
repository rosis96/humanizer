import { describe, expect, it } from 'vitest';
import { sanitize, sanitizeSubject } from './sanitize';

describe('sanitize', () => {
  it('normalizes CRLF and collapses spaces', () => {
    const r = sanitize('Hi  there,\r\n\r\n\r\n\r\nThanks   a lot  ');
    expect(r.text).toBe('Hi there,\n\nThanks a lot');
    expect(r.changes.map((c) => c.kind)).toContain('line_endings');
  });

  it('strips zero-width and invisible characters', () => {
    const r = sanitize('he\u200Bllo\uFEFF wor\u00ADld\u2060');
    expect(r.text).toBe('hello world');
    expect(r.changes).toContainEqual({ kind: 'invisible_chars', count: 4 });
  });

  it('converts Cyrillic and Greek homoglyphs to ASCII', () => {
    const r = sanitize('Ηеllо Аcmе'); // Greek Eta, Cyrillic e/o/A/e
    expect(r.text).toBe('Hello Acme');
    expect(r.changes.find((c) => c.kind === 'homoglyphs')?.count).toBe(5);
  });

  it('straightens curly quotes', () => {
    const r = sanitize('\u201CIt\u2019s fine\u201D');
    expect(r.text).toBe('"It\'s fine"');
    expect(r.changes).toContainEqual({ kind: 'curly_quotes', count: 3 });
  });

  it('leaves merge tags and normal text untouched and reports nothing', () => {
    const r = sanitize('Hi {{firstName}},\n\nWorth a chat?');
    expect(r.text).toBe('Hi {{firstName}},\n\nWorth a chat?');
    expect(r.changes).toEqual([]);
  });

  it('keeps subjects on one line', () => {
    expect(sanitizeSubject('quick\nidea').text).toBe('quick idea');
  });
});
