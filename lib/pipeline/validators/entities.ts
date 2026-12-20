// No new named entities: flags capitalized multi-word names (companies, people, products)
// that do not appear in the input or the profile's facts. A simple heuristic, not NER.
import type { CheckResult } from '../types';
import { fullText, profileFactText, type ValidationContext } from './context';

const COMMON = new Set(
  (
    'i hi hey hello dear thanks thank best cheers regards the a an our we you your my if so but and or most this that ' +
    'these those it its when what why how who where just also not no yes sure quick happy glad worth open would could ' +
    'should can will let here there p.s ps re fwd monday tuesday wednesday thursday friday saturday sunday january ' +
    'february march april may june july august september october november december ceo cfo cto coo vp sdr sdrs bdr ' +
    'ae saas b2b crm us usa'
  ).split(' '),
);

// Capitalized words joined by spaces (or of/and/&/the/for), within one line.
const NAME_RE = /\b[A-Z][\w'&.-]*(?:[ \t]+(?:(?:of|and|&|the|for|de)[ \t]+)?[A-Z][\w'&.-]*)+/g;

export function findNewEntities(ctx: ValidationContext): string[] {
  const allowed = `${fullText(ctx.input)}\n${profileFactText(ctx.profile)}`.toLowerCase();
  const allowedWords = new Set(allowed.match(/[\w'&.-]+/g) ?? []);
  // Markers break names apart so "Hi [[T1]] Best" can't join "Hi" and "Best".
  const text = fullText(ctx.candidate).replace(/\[\[T\d+\]\]/g, ' ; ');
  const found: string[] = [];
  for (const m of text.matchAll(NAME_RE)) {
    let words = m[0].split(/[ \t]+/);
    while (words.length && COMMON.has(words[0]!.toLowerCase().replace(/[.,]$/, ''))) words = words.slice(1);
    const content = words.filter((w) => !/^(?:of|and|&|the|for|de)$/i.test(w));
    if (content.length < 2) continue;
    const name = words.join(' ').replace(/[.,'"]+$/, '');
    if (allowed.includes(name.toLowerCase())) continue;
    const unknown = content.some((w) => {
      const lw = w.toLowerCase().replace(/[.,'"]+$/, '');
      return !COMMON.has(lw) && !allowedWords.has(lw);
    });
    if (unknown) found.push(name);
  }
  return [...new Set(found)];
}

export function validateEntities(ctx: ValidationContext): CheckResult {
  const found = findNewEntities(ctx);
  if (found.length === 0) return { id: 'entities', kind: 'gate', passed: true, message: 'No new named entities' };
  return {
    id: 'entities',
    kind: 'gate',
    passed: false,
    message: `Possible new names not in the input or profile: ${found.join(', ')}`,
    feedback: `You introduced names that are not in the original: ${found.map((f) => `"${f}"`).join(', ')}. Remove them. Do not invent companies, people, products or case studies.`,
    details: found,
  };
}
