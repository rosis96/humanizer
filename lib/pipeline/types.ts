// Shared types for the humanize pipeline. Stages depend on these, never on each other.

export type Mode = 'light' | 'full';

export interface Draft {
  subject: string;
  body: string;
}

export type SampleType = 'transcript' | 'email' | 'linkedin_post' | 'other';

export interface VoiceSample {
  type: SampleType;
  text: string;
  isHoldout?: boolean;
  embedding?: number[];
}

/** 1–5 each. 1 = left side of the pair, 5 = right side. */
export interface ToneSliders {
  warmAuthoritative: number;
  formalConversational: number;
  straightforwardPolite: number;
  playfulSerious: number;
}

export interface VoiceProfile {
  id: string;
  clientName: string;
  senderName: string;
  /** Text that must never change: company name, product names, offer wording. */
  lockedPhrases: string[];
  /** Per-client word cap. Applies to step 1 unless maxWordsFollowUp is set. */
  maxWords?: number;
  maxWordsFollowUp?: number;
  defaultMode?: Mode;
  tone: ToneSliders;
  readingLevel: { min: number; max: number };
  sentenceLength: 'short' | 'mixed' | 'long';
  firstPerson: boolean;
  contractions: boolean;
  signOff?: string;
  usesPhrases: string[];
  neverUses: string[];
  /** Facts the sender may state (numbers, client names, results). Numbers/entities here are allowed in output. */
  facts: string[];
  samples: VoiceSample[];
  /** Quotes pulled from transcripts (Phase 2 extracts these automatically). */
  povQuotes: string[];
  notes?: string;
}

export interface TokenEntry {
  marker: string; // e.g. [[T3]]
  id: number;
  value: string; // original text
  kind: TokenKind;
}

export type TokenKind = 'merge_tag' | 'spintax' | 'url' | 'email' | 'locked_phrase' | 'number';

export type TokenMap = TokenEntry[];

export interface SanitizeChange {
  kind: 'line_endings' | 'whitespace' | 'invisible_chars' | 'homoglyphs' | 'curly_quotes' | 'fullwidth';
  count: number;
}

export interface AutoFixEntry {
  ruleId: string;
  before: string;
  after: string;
}

export interface CheckResult {
  id: string;
  kind: 'gate' | 'soft';
  passed: boolean;
  /** Human-readable summary for the report. */
  message: string;
  /** Specific instruction for the retry prompt when failed. */
  feedback?: string;
  /** Soft checks: does failing this one trigger a retry? */
  retryable?: boolean;
  details?: unknown;
}

export interface ScoreResult {
  humanScore: number;
  checks: CheckResult[];
  breakdown: Record<string, number>;
}

export interface Usage {
  inputTokens: number;
  outputTokens: number;
  costUsd: number;
  calls: number;
}

export type VariantStatus = 'ok' | 'blocked';

export interface Attempt {
  attempt: number; // 0 = first generation
  draft: Draft; // protected text, after autofix
  failedChecks: string[];
  feedback?: string;
}

export interface VariantReport {
  rank: number;
  status: VariantStatus;
  subject: string;
  body: string;
  humanScore: number;
  checks: CheckResult[];
  autofixes: AutoFixEntry[];
  retries: number;
  attempts: Attempt[];
  blockedReasons: string[];
}

export interface RunReport {
  status: 'ok' | 'blocked';
  mode: Mode;
  model: string;
  provider: string;
  promptVersion: string;
  rulesVersion: string;
  sanitizeChanges: SanitizeChange[];
  tokenCount: number;
  variants: VariantReport[];
  droppedCount: number;
  usage: Usage;
  latencyMs: number;
  warnings: string[];
}

/** Errors in the pipeline are typed so callers can tell retryable from fatal. */
export class PipelineError extends Error {
  constructor(
    message: string,
    public readonly code: string,
    public readonly retryable = false,
  ) {
    super(message);
    this.name = 'PipelineError';
  }
}

export class LlmOutputParseError extends PipelineError {
  constructor(message: string) {
    super(message, 'LLM_OUTPUT_PARSE', true);
    this.name = 'LlmOutputParseError';
  }
}

export class InputError extends PipelineError {
  constructor(message: string) {
    super(message, 'INPUT', false);
    this.name = 'InputError';
  }
}
