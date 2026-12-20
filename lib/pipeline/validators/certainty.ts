// Certainty drift: hedges in the input must survive (same family is fine: "usually" →
// "most of the time"), and the output must not add absolutes the input did not have.
import { stripMarkers } from '../protect';
import type { CheckResult } from '../types';
import { fullText, type ValidationContext } from './context';

export const HEDGE_FAMILIES: Record<string, string[]> = {
  frequency: ['usually', 'often', 'typically', 'generally', 'most of the time', 'tend to', 'tends to', 'sometimes', 'in most cases', 'frequently', 'normally', 'most'],
  possibility: ['might', 'may', 'could', 'maybe', 'perhaps', 'possibly', 'probably', 'likely', 'chance', 'potentially'],
  opinion: ['i think', 'i believe', 'i suspect', 'i feel', 'in my experience', 'my guess', 'seems', 'seem to', 'my take', 'i\'d guess', 'from what i\'ve seen'],
};

const ABSOLUTES = ['always', 'never', 'guaranteed', 'guarantee', 'guarantees', 'every single', 'certainly', 'definitely', 'without fail', 'no doubt', 'undoubtedly', '100%', 'all of them', 'everyone'];

function count(text: string, phrase: string): number {
  const esc = phrase.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\s+/g, '\\s+');
  const re = new RegExp(`(?<![\\w'])${esc}(?![\\w'])`, 'gi');
  return (text.match(re) ?? []).length;
}

export function validateCertainty(ctx: ValidationContext): CheckResult {
  const input = fullText(ctx.input).toLowerCase();
  const output = stripMarkers(fullText(ctx.restored)).toLowerCase();
  const lost: string[] = [];
  for (const [family, terms] of Object.entries(HEDGE_FAMILIES)) {
    const inTerms = terms.filter((t) => count(input, t) > 0);
    if (inTerms.length === 0) continue;
    if (!terms.some((t) => count(output, t) > 0)) lost.push(`${inTerms.join('/')} (${family})`);
  }
  const added = ABSOLUTES.filter((a) => count(output, a) > count(input, a));
  if (lost.length === 0 && added.length === 0) {
    return { id: 'certainty', kind: 'gate', passed: true, message: 'Certainty level preserved' };
  }
  const parts: string[] = [];
  if (lost.length) parts.push(`hedges dropped: ${lost.join(', ')}`);
  if (added.length) parts.push(`absolutes added: ${added.join(', ')}`);
  return {
    id: 'certainty',
    kind: 'gate',
    passed: false,
    message: `Certainty drift: ${parts.join('; ')}`,
    feedback: `Keep the sender's certainty level. ${lost.length ? `The original hedged with ${lost.join(', ')}; keep a hedge like that. ` : ''}${added.length ? `Don't add absolutes: ${added.map((a) => `"${a}"`).join(', ')}.` : ''}`.trim(),
    details: { lost, added },
  };
}
