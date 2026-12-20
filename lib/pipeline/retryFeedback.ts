// Stage 8 helper: turns failing checks into specific retry instructions.
import type { CheckResult } from './types';

/** Checks that should trigger a retry: failed gates plus failed retryable soft checks. */
export function failingChecks(checks: CheckResult[]): CheckResult[] {
  return checks.filter((c) => !c.passed && (c.kind === 'gate' || c.retryable));
}

export function buildFeedback(checks: CheckResult[]): string {
  const failing = failingChecks(checks);
  // Gates first: correctness beats style.
  failing.sort((a, b) => (a.kind === b.kind ? 0 : a.kind === 'gate' ? -1 : 1));
  return failing.map((c, i) => `${i + 1}. ${c.feedback ?? c.message}`).join('\n');
}
