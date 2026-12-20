// No new numbers: every digit group or spelled-out quantity outside a marker must already
// exist in the input or in the voice profile's facts.
import { stripMarkers } from '../protect';
import type { CheckResult } from '../types';
import { fullText, profileFactText, type ValidationContext } from './context';

const DIGITS = /\d+(?:[.,]\d+)*/g;
const NUMBER_WORDS = new Set([
  'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve', 'thirteen',
  'fourteen', 'fifteen', 'sixteen', 'seventeen', 'eighteen', 'nineteen', 'twenty', 'thirty', 'forty', 'fifty',
  'sixty', 'seventy', 'eighty', 'ninety', 'hundred', 'thousand', 'million', 'billion', 'dozen', 'dozens',
  'hundreds', 'thousands', 'millions', 'percent', 'twice', 'triple', 'tripled', 'doubled', 'halved',
]);

function digitSet(text: string): Set<string> {
  return new Set((text.match(DIGITS) ?? []).map((n) => n.replace(/,/g, '')));
}

function wordSet(text: string): Set<string> {
  return new Set(text.toLowerCase().match(/[a-z]+/g) ?? []);
}

export function validateNumbers(ctx: ValidationContext): CheckResult {
  const allowedSource = `${fullText(ctx.input)}\n${profileFactText(ctx.profile)}`;
  const allowedDigits = digitSet(allowedSource);
  const allowedWords = wordSet(allowedSource);
  const out = stripMarkers(fullText(ctx.candidate));

  const newDigits = [...digitSet(out)].filter((n) => !allowedDigits.has(n));
  const newWords = [...wordSet(out)].filter((w) => NUMBER_WORDS.has(w) && !allowedWords.has(w));
  const found = [...newDigits, ...newWords];
  if (found.length === 0) return { id: 'numbers', kind: 'gate', passed: true, message: 'No new numbers' };
  return {
    id: 'numbers',
    kind: 'gate',
    passed: false,
    message: `New numbers or quantities not in the input: ${found.join(', ')}`,
    feedback: `You added numbers or quantities that are not in the original: ${found.map((f) => `"${f}"`).join(', ')}. Remove them. Only use numbers that appear as placeholders.`,
    details: found,
  };
}
