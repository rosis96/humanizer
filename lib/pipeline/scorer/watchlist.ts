import { findMatches, rulesIn } from '../../rules/loader';
import type { ScoreContext, SoftResult } from './context';

/** Fails if any watchlist word appears twice, or 3+ different ones appear in one email. */
export function scoreWatchlist(ctx: ScoreContext): SoftResult {
  const text = `${ctx.candidate.subject}\n${ctx.candidate.body}`;
  const hits = rulesIn(ctx.rules, 'watchlist')
    .map((r) => ({ id: r.id, matches: findMatches(r, text), hint: r.fix_hint }))
    .filter((h) => h.matches.length > 0);
  const total = hits.reduce((n, h) => n + h.matches.length, 0);
  const repeated = hits.filter((h) => h.matches.length >= 2);
  const failed = repeated.length > 0 || hits.length >= 3;
  const words = hits.map((h) => `"${h.matches[0]!.toLowerCase()}"${h.matches.length > 1 ? ` ×${h.matches.length}` : ''}`);
  return {
    penalty: Math.min(25, total * 5),
    check: {
      id: 'watchlist',
      kind: 'soft',
      retryable: true,
      passed: !failed,
      message: hits.length ? `Watchlist words: ${words.join(', ')}` : 'No watchlist words',
      feedback: failed ? `Too many over-used words: ${words.join(', ')}. ${hits.map((h) => h.hint).join(' ')}` : undefined,
      details: hits,
    },
  };
}
