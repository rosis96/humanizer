import { checkDraftMarkers, describeIssues } from '../protect';
import type { CheckResult } from '../types';
import type { ValidationContext } from './context';

export function validateTokens(ctx: ValidationContext): CheckResult {
  const issues = checkDraftMarkers(ctx.candidate, ctx.tokens);
  if (issues.length === 0) {
    return { id: 'tokens', kind: 'gate', passed: true, message: `All ${ctx.tokens.length} markers present exactly once` };
  }
  const text = describeIssues(issues);
  return {
    id: 'tokens',
    kind: 'gate',
    passed: false,
    message: `Token integrity failed: ${text}`,
    feedback: `Placeholder problems: ${text}. Every placeholder [[T1]]…[[T${ctx.tokens.length}]] must appear exactly once, written exactly like that.`,
    details: issues,
  };
}
