import type { CheckResult } from '../types';
import type { ValidationContext } from './context';

const CTA_RE =
  /\b(?:let me know|reply|respond|book(?:ing)?|grab (?:a |some )?time|schedule|calendar|worth a (?:chat|call|look|conversation)|open to|interested|happy to send|want me to send|shall i|can i send|should i send|hop on|jump on|(?:quick|short|15|20|30)[- ]?(?:min(?:ute)?s?\s+)?(?:call|chat))\b/i;

export function hasCta(text: string): boolean {
  return text.includes('?') || CTA_RE.test(text);
}

export function validateCta(ctx: ValidationContext): CheckResult {
  if (!hasCta(ctx.input.body)) return { id: 'cta', kind: 'gate', passed: true, message: 'Input has no CTA to preserve' };
  if (hasCta(ctx.restored.body)) return { id: 'cta', kind: 'gate', passed: true, message: 'CTA preserved' };
  return {
    id: 'cta',
    kind: 'gate',
    passed: false,
    message: 'The input asks for something but the rewrite has no question or call to action',
    feedback: 'You dropped the call to action. Keep the same ask as the original (a question or a clear next step).',
  };
}
