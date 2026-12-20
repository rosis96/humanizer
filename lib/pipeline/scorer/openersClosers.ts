import { findMatches, rulesIn } from '../../rules/loader';
import { isFrameLine, lines } from '../../text/sentences';
import type { ScoreContext, SoftResult } from './context';

/** Cold-email opener/closer tells. Opener = first 2 body lines after the greeting; closer = last 3 before the sign-off. */
export function scoreOpenersClosers(ctx: ScoreContext): SoftResult {
  const all = lines(ctx.candidate.body);
  let start = 0;
  while (start < all.length && isFrameLine(all[start]!)) start++;
  let end = all.length;
  while (end > start && isFrameLine(all[end - 1]!)) end--;
  const content = all.slice(start, end);
  const openers = content.slice(0, 2);
  const closers = content.slice(-3);

  const hits: Array<{ id: string; match: string; hint: string }> = [];
  for (const r of rulesIn(ctx.rules, 'cold_email')) {
    const scope = r.position === 'opener' ? openers : r.position === 'closer' ? closers : [ctx.candidate.subject, ...all];
    for (const line of scope) for (const m of findMatches(r, line)) hits.push({ id: r.id, match: m, hint: r.fix_hint });
  }
  return {
    penalty: Math.min(20, hits.length * 10),
    check: {
      id: 'openersClosers',
      kind: 'soft',
      retryable: true,
      passed: hits.length === 0,
      message: hits.length ? `Cold-email tells: ${hits.map((h) => `"${h.match}"`).join(', ')}` : 'No opener/closer tells',
      feedback: hits.length ? `Replace these cold-email cliches: ${hits.map((h) => `"${h.match}" (${h.hint})`).join('; ')}.` : undefined,
      details: hits,
    },
  };
}
