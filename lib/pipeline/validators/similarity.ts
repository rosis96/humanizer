import type { CheckResult } from '../types';
import type { ValidationContext } from './context';

export function validateSimilarity(ctx: ValidationContext): CheckResult {
  const min = ctx.settings.similarityMin;
  if (ctx.similarity === undefined || Number.isNaN(ctx.similarity)) {
    return { id: 'similarity', kind: 'gate', passed: false, message: 'Meaning similarity was not computed' };
  }
  const s = Math.round(ctx.similarity * 1000) / 1000;
  if (s >= min) return { id: 'similarity', kind: 'gate', passed: true, message: `Meaning preserved (cosine ${s})`, details: s };
  return {
    id: 'similarity',
    kind: 'gate',
    passed: false,
    message: `Meaning drifted: cosine ${s} < ${min}`,
    feedback: `The rewrite drifted from the original meaning (similarity ${s}, need ≥ ${min}). Keep every point, claim and the ask from the original. Change wording, not content.`,
    details: s,
  };
}
