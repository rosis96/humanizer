// Length gate: body within ±tolerance of the input, capped by the per-client max word count.
// When the cap is below the upper bound, the lower bound becomes cap × (1 − tolerance), so an
// over-long input can be cut down instead of blocked (see DECISIONS.md).
import { wordCount } from '../../text/sentences';
import type { CheckResult } from '../types';
import type { ValidationContext } from './context';

export interface LengthBounds {
  inputWords: number;
  min: number;
  max: number;
  cap?: number;
}

export function lengthBounds(ctx: Pick<ValidationContext, 'input' | 'profile' | 'settings' | 'step'>): LengthBounds {
  const tol = ctx.settings.lengthTolerance;
  const inputWords = wordCount(ctx.input.body);
  const cap = ctx.step === 1 ? (ctx.profile.maxWords ?? ctx.settings.defaultMaxWordsStep1) : ctx.profile.maxWordsFollowUp;
  let min = Math.floor(inputWords * (1 - tol));
  let max = Math.ceil(inputWords * (1 + tol));
  if (cap !== undefined && cap < max) {
    max = cap;
    min = Math.min(min, Math.floor(cap * (1 - tol)));
  }
  return { inputWords, min, max, cap };
}

export function validateLength(ctx: ValidationContext): CheckResult {
  const b = lengthBounds(ctx);
  const w = wordCount(ctx.restored.body);
  const range = `${b.min}–${b.max} words`;
  if (w >= b.min && w <= b.max) return { id: 'length', kind: 'gate', passed: true, message: `${w} words (allowed ${range})`, details: { words: w, ...b } };
  const dir = w > b.max ? `too long (${w} words, max ${b.max})` : `too short (${w} words, min ${b.min})`;
  return {
    id: 'length',
    kind: 'gate',
    passed: false,
    message: `Body is ${dir}`,
    feedback: `The body is ${dir}. Aim for about ${Math.round((b.min + b.max) / 2)} words.`,
    details: { words: w, ...b },
  };
}
