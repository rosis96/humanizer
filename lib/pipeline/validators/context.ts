import type { PipelineSettings } from '../../config';
import type { RuleSet } from '../../rules/loader';
import type { Draft, TokenMap, VoiceProfile } from '../types';

export interface ValidationContext {
  /** Sanitized original, tokens in place. */
  input: Draft;
  /** Candidate in protected form ([[T#]] markers), after autofix. */
  candidate: Draft;
  /** Candidate with markers restored (lenient: used only for measuring). */
  restored: Draft;
  tokens: TokenMap;
  profile: VoiceProfile;
  rules: RuleSet;
  settings: PipelineSettings;
  /** Cosine similarity of input body vs restored body. Computed by the orchestrator. */
  similarity?: number;
  /** 1-based step in a sequence. Step 1 gets the cold-email word cap. */
  step: number;
}

/** Profile text the output may draw facts from. Samples are excluded on purpose: details in an
 * old email (client names, numbers) must not leak into new copy. */
export function profileFactText(p: VoiceProfile): string {
  return [p.clientName, p.senderName, p.signOff ?? '', ...p.lockedPhrases, ...p.facts, ...p.povQuotes].join('\n');
}

export function fullText(d: Draft): string {
  return `${d.subject}\n${d.body}`;
}
