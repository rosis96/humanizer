import type { PipelineSettings } from '../../config';
import type { RuleSet } from '../../rules/loader';
import type { CheckResult, Draft, VoiceProfile } from '../types';

export interface ScoreContext {
  /** Protected candidate (markers in place). */
  candidate: Draft;
  rules: RuleSet;
  profile: VoiceProfile;
  settings: PipelineSettings;
  /** Dashes autofix could not place. */
  emDashUnsure: number;
}

export interface SoftResult {
  check: CheckResult;
  /** Points to subtract from 100. */
  penalty: number;
}

/** Body text for prose metrics: markers become a neutral one-syllable word. */
export function proseBody(ctx: ScoreContext): string {
  return ctx.candidate.body.replace(/\[\[T\d+\]\]/g, 'X');
}
