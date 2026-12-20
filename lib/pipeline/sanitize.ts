// Stage 1: normalize input. Strips invisible characters and homoglyphs (detector-evasion
// artifacts) and records every change for the run report.
import type { SanitizeChange } from './types';

// Zero-width, soft hyphen, bidi controls, word joiners, BOM.
const INVISIBLE = /[\u00AD\u180E\u200B-\u200F\u202A-\u202E\u2060-\u2064\u2066-\u2069\uFEFF]/g;

// Cyrillic / Greek letters that render identically to Latin ones.
const HOMOGLYPHS: Record<string, string> = {
  а: 'a', е: 'e', о: 'o', р: 'p', с: 'c', у: 'y', х: 'x', і: 'i', ј: 'j', ѕ: 's', һ: 'h', ԁ: 'd', ɡ: 'g',
  А: 'A', В: 'B', Е: 'E', К: 'K', М: 'M', Н: 'H', О: 'O', Р: 'P', С: 'C', Т: 'T', Х: 'X', І: 'I', Ј: 'J', Ѕ: 'S',
  ο: 'o', α: 'a', ν: 'v', ι: 'i', Α: 'A', Β: 'B', Ε: 'E', Ζ: 'Z', Η: 'H', Ι: 'I', Κ: 'K', Μ: 'M', Ν: 'N', Ο: 'O',
  Ρ: 'P', Τ: 'T', Υ: 'Y', Χ: 'X',
};
const HOMOGLYPH_RE = new RegExp(`[${Object.keys(HOMOGLYPHS).join('')}]`, 'g');

const CURLY: Array<[RegExp, string]> = [
  [/[\u2018\u2019\u201A\u201B\u2032]/g, "'"],
  [/[\u201C\u201D\u201E\u201F\u2033]/g, '"'],
];

// Fullwidth ASCII (U+FF01–FF5E) → ASCII.
const FULLWIDTH = /[\uFF01-\uFF5E]/g;

function count(text: string, re: RegExp): number {
  return (text.match(re) || []).length;
}

export interface SanitizeResult {
  text: string;
  changes: SanitizeChange[];
}

export function sanitize(input: string): SanitizeResult {
  const changes: SanitizeChange[] = [];
  let t = input;

  const crlf = count(t, /\r\n?/g);
  if (crlf) {
    t = t.replace(/\r\n?/g, '\n');
    changes.push({ kind: 'line_endings', count: crlf });
  }

  const inv = count(t, INVISIBLE);
  if (inv) {
    t = t.replace(INVISIBLE, '');
    changes.push({ kind: 'invisible_chars', count: inv });
  }

  const hg = count(t, HOMOGLYPH_RE);
  if (hg) {
    t = t.replace(HOMOGLYPH_RE, (c) => HOMOGLYPHS[c] ?? c);
    changes.push({ kind: 'homoglyphs', count: hg });
  }

  const fw = count(t, FULLWIDTH);
  if (fw) {
    t = t.replace(FULLWIDTH, (c) => String.fromCharCode(c.charCodeAt(0) - 0xfee0));
    changes.push({ kind: 'fullwidth', count: fw });
  }

  let curly = 0;
  for (const [re, rep] of CURLY) {
    curly += count(t, re);
    t = t.replace(re, rep);
  }
  if (curly) changes.push({ kind: 'curly_quotes', count: curly });

  const before = t;
  t = t
    .replace(/[\t\u00A0\u2000-\u200A\u202F\u205F\u3000]/g, ' ')
    .split('\n')
    .map((l) => l.replace(/ {2,}/g, ' ').trimEnd().replace(/^ +/, ''))
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
  if (t !== before) changes.push({ kind: 'whitespace', count: 1 });

  return { text: t, changes };
}

/** Subjects are single-line. */
export function sanitizeSubject(input: string): SanitizeResult {
  const r = sanitize(input);
  return { text: r.text.replace(/\s*\n\s*/g, ' '), changes: r.changes };
}
