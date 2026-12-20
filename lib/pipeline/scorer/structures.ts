import { findMatches, rulesIn } from '../../rules/loader';
import type { ScoreContext, SoftResult } from './context';

const DASH = /—|--|(?<=\s)–(?=\s)/g;

export function scoreStructures(ctx: ScoreContext): SoftResult {
  const text = `${ctx.candidate.subject}\n${ctx.candidate.body}`;
  const hits = rulesIn(ctx.rules, 'structures')
    .map((r) => ({ id: r.id, matches: findMatches(r, text), hint: r.fix_hint }))
    .filter((h) => h.matches.length > 0);
  const n = hits.reduce((a, h) => a + h.matches.length, 0);
  return {
    penalty: Math.min(24, n * 8),
    check: {
      id: 'structures',
      kind: 'soft',
      retryable: true,
      passed: hits.length === 0,
      message: hits.length ? `Structural tells: ${hits.map((h) => `${h.id} ("${h.matches[0]}")`).join(', ')}` : 'No structural tells',
      feedback: hits.length ? `Rewrite these AI-sounding structures: ${hits.map((h) => `"${h.matches[0]}" (${h.hint})`).join('; ')}.` : undefined,
      details: hits,
    },
  };
}

/** Em dashes the autofix left in place. */
export function scoreEmDash(ctx: ScoreContext): SoftResult {
  const n = Math.max(ctx.emDashUnsure, (`${ctx.candidate.subject}\n${ctx.candidate.body}`.match(DASH) ?? []).length);
  return {
    penalty: Math.min(10, n * 5),
    check: {
      id: 'emDash',
      kind: 'soft',
      retryable: true,
      passed: n === 0,
      message: n ? `${n} em dash(es) left` : 'No em dashes',
      feedback: n ? 'Do not use em dashes or double hyphens. Use a period, comma or parentheses.' : undefined,
    },
  };
}
