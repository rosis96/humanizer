// Stage 7: combine soft metrics into one humanScore (0–100) plus a per-check breakdown.
import type { ScoreResult } from '../types';
import { scoreBurstiness } from './burstiness';
import type { ScoreContext, SoftResult } from './context';
import { scoreOpenersClosers } from './openersClosers';
import { scoreReadability } from './readability';
import { scoreEmDash, scoreStructures } from './structures';
import { scoreWatchlist } from './watchlist';

export type { ScoreContext } from './context';

const SCORERS: Array<(ctx: ScoreContext) => SoftResult> = [
  scoreWatchlist,
  scoreBurstiness,
  scoreStructures,
  scoreReadability,
  scoreOpenersClosers,
  scoreEmDash,
];

export function score(ctx: ScoreContext): ScoreResult {
  const results = SCORERS.map((s) => s(ctx));
  const breakdown: Record<string, number> = {};
  let total = 100;
  for (const r of results) {
    breakdown[r.check.id] = -r.penalty;
    total -= r.penalty;
  }
  return { humanScore: Math.max(0, Math.min(100, total)), checks: results.map((r) => r.check), breakdown };
}
