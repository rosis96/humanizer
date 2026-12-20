import { sentences, words } from '../../text/sentences';
import { syllables } from '../../text/syllables';
import { proseBody, type ScoreContext, type SoftResult } from './context';

/** Flesch-Kincaid grade level. */
export function fleschKincaid(text: string): number {
  const sents = sentences(text, true);
  const ws = sents.flatMap((s) => words(s));
  if (sents.length === 0 || ws.length === 0) return 0;
  const syl = ws.reduce((n, w) => n + syllables(w), 0);
  const grade = 0.39 * (ws.length / sents.length) + 11.8 * (syl / ws.length) - 15.59;
  return Math.round(grade * 10) / 10;
}

export function scoreReadability(ctx: ScoreContext): SoftResult {
  const grade = fleschKincaid(proseBody(ctx));
  const { max } = ctx.profile.readingLevel;
  const limit = max + ctx.settings.readabilitySlack;
  const over = Math.max(0, grade - max);
  const passed = grade <= limit;
  return {
    penalty: Math.min(15, Math.round(over * 3)),
    check: {
      id: 'readability',
      kind: 'soft',
      retryable: true,
      passed,
      message: `Flesch-Kincaid grade ${grade} (target ${ctx.profile.readingLevel.min}–${max})`,
      feedback: passed ? undefined : `Reading level is too high (grade ${grade}, target ≤ ${max}). Use shorter words and sentences.`,
      details: grade,
    },
  };
}
