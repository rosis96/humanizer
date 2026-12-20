// Stage 6: hard gates. Any failure means retry, then block.
import type { CheckResult } from '../types';
import { validateCertainty } from './certainty';
import type { ValidationContext } from './context';
import { validateCta } from './cta';
import { validateEntities } from './entities';
import { validateHardBanned } from './hardBanned';
import { validateLength } from './length';
import { validateNumbers } from './numbers';
import { validateSimilarity } from './similarity';
import { validateTokens } from './tokens';

export type { ValidationContext } from './context';

export const VALIDATORS = [
  validateTokens,
  validateNumbers,
  validateEntities,
  validateSimilarity,
  validateCta,
  validateLength,
  validateHardBanned,
  validateCertainty,
] as const;

export function runValidators(ctx: ValidationContext): CheckResult[] {
  return VALIDATORS.map((v) => v(ctx));
}
