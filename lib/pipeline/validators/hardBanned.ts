import { findMatches } from '../../rules/loader';
import type { CheckResult } from '../types';
import { fullText, type ValidationContext } from './context';

/** Every rule with severity "block" (hard_banned.yaml plus any block rule elsewhere). */
export function validateHardBanned(ctx: ValidationContext): CheckResult {
  const text = fullText(ctx.candidate);
  const hits: Array<{ id: string; match: string; hint: string }> = [];
  for (const r of ctx.rules.rules) {
    if (r.severity !== 'block' || r.category === 'substitutions') continue;
    for (const m of findMatches(r, text)) hits.push({ id: r.id, match: m, hint: r.fix_hint });
  }
  if (hits.length === 0) return { id: 'hardBanned', kind: 'gate', passed: true, message: 'No banned phrases' };
  const list = [...new Set(hits.map((h) => `"${h.match}"`))].join(', ');
  return {
    id: 'hardBanned',
    kind: 'gate',
    passed: false,
    message: `Banned phrases: ${list}`,
    feedback: `Your draft used banned phrases: ${hits.map((h) => `"${h.match}" (${h.hint})`).join('; ')}.`,
    details: hits,
  };
}
