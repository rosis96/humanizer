import { sentences, wordCount } from '../../text/sentences';
import { proseBody, type ScoreContext, type SoftResult } from './context';

/** Coefficient of variation of sentence length (words). Humans mix short and long sentences. */
export function burstiness(text: string): { cv: number; lengths: number[] } {
  const lengths = sentences(text, true).map(wordCount).filter((n) => n > 0);
  if (lengths.length < 2) return { cv: 0, lengths };
  const mean = lengths.reduce((a, b) => a + b, 0) / lengths.length;
  const sd = Math.sqrt(lengths.reduce((a, b) => a + (b - mean) ** 2, 0) / lengths.length);
  return { cv: Math.round((sd / mean) * 100) / 100, lengths };
}

export function scoreBurstiness(ctx: ScoreContext): SoftResult {
  const min = ctx.settings.burstinessMin;
  const { cv, lengths } = burstiness(proseBody(ctx));
  if (lengths.length < 3) {
    return { penalty: 0, check: { id: 'burstiness', kind: 'soft', retryable: true, passed: true, message: `Too few sentences to measure (${lengths.length})` } };
  }
  const passed = cv >= min;
  return {
    penalty: passed ? 0 : Math.min(15, Math.round((min - cv) * 60)),
    check: {
      id: 'burstiness',
      kind: 'soft',
      retryable: true,
      passed,
      message: `Sentence-length variation CV ${cv} (min ${min}); lengths ${lengths.join(', ')}`,
      feedback: passed ? undefined : `Sentences are too uniform (CV ${cv}, need ≥ ${min}). Mix very short sentences with longer ones.`,
      details: { cv, lengths },
    },
  };
}
