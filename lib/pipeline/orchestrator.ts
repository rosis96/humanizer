// The only module that wires the pipeline stages together. Stages never call each other.
//
// sanitize → protect → build prompt → LLM rewrite (N) → per candidate:
//   [autofix → validators (gates) → scorer (soft) → targeted retry]×≤maxRetries
// → restore → rank → report
import type { AppConfig, Preset } from '../config';
import { cosine, type EmbeddingProvider } from '../embeddings';
import { costFor } from '../llm/pricing';
import type { CompletionResult, LlmProvider } from '../llm/types';
import type { RuleSet } from '../rules/loader';
import { rulesIn } from '../rules/loader';
import { autofix } from './autofix';
import { buildRetryPrompt, buildRewritePrompt, type BuiltPrompt, type PromptTemplates } from './promptBuilder';
import { protectDraft, restoreDraft, restoreDraftLenient, TokenIntegrityError } from './protect';
import { rankOrder } from './rank';
import { buildFeedback, failingChecks } from './retryFeedback';
import { generate } from './rewrite';
import { sanitize, sanitizeSubject } from './sanitize';
import { score } from './scorer/humanScore';
import {
  LlmOutputParseError,
  type Attempt,
  type AutoFixEntry,
  type CheckResult,
  type Draft,
  type Mode,
  type RunReport,
  type TokenMap,
  type Usage,
  type VariantReport,
  type VoiceProfile,
} from './types';
import { runValidators } from './validators';
import { lengthBounds } from './validators/length';

export interface HumanizeDeps {
  rewriteLlm: LlmProvider;
  retryLlm: LlmProvider;
  embeddings: EmbeddingProvider;
  rules: RuleSet;
  templates: PromptTemplates;
  config: AppConfig;
  preset: Preset;
}

export interface HumanizeRequest {
  draft: Draft;
  profile: VoiceProfile;
  mode?: Mode;
  n?: number;
  /** 1-based step number in a sequence. */
  step?: number;
  /** Final text of earlier steps (sequence mode). */
  previousSteps?: Draft[];
}

export interface HumanizeOutput {
  report: RunReport;
  /** Prompt sent for the first generation, for run logs. Never shown to end users. */
  prompt: BuiltPrompt;
  /** Raw model outputs, for run logs. */
  rawOutputs: string[];
}

interface Evaluation {
  fixed: Draft;
  fixes: AutoFixEntry[];
  checks: CheckResult[];
  humanScore: number;
  failedGates: CheckResult[];
}

class UsageMeter {
  readonly usage: Usage = { inputTokens: 0, outputTokens: 0, costUsd: 0, calls: 0 };
  readonly unknownModels = new Set<string>();
  readonly raw: string[] = [];

  constructor(private readonly pricing: AppConfig['pricing']) {}

  add(provider: string, model: string, input: number, output: number) {
    const c = costFor(this.pricing, provider, model, input, output);
    if (!c.known && provider !== 'mock') this.unknownModels.add(`${provider}/${model}`);
    this.usage.inputTokens += input;
    this.usage.outputTokens += output;
    this.usage.costUsd += c.costUsd;
    this.usage.calls += 1;
  }

  addCalls(calls: CompletionResult[]) {
    for (const c of calls) {
      this.add(c.provider, c.model, c.inputTokens, c.outputTokens);
      this.raw.push(c.text);
    }
  }
}

function better(a: Evaluation, b: Evaluation | undefined): boolean {
  if (!b) return true;
  if (a.failedGates.length !== b.failedGates.length) return a.failedGates.length < b.failedGates.length;
  return a.humanScore > b.humanScore;
}

export async function humanize(req: HumanizeRequest, deps: HumanizeDeps): Promise<HumanizeOutput> {
  const t0 = Date.now();
  const settings = deps.config.pipeline;
  const mode = req.mode ?? req.profile.defaultMode ?? 'full';
  const n = req.n ?? settings.n;
  const step = req.step ?? 1;
  const meter = new UsageMeter(deps.config.pricing);
  const warnings: string[] = [];

  // 1. sanitize
  const s = sanitizeSubject(req.draft.subject);
  const b = sanitize(req.draft.body);
  const input: Draft = { subject: s.text, body: b.text };
  const sanitizeChanges = [...s.changes, ...b.changes];

  // 2. protect
  const protectedInput = protectDraft(input, { lockedPhrases: req.profile.lockedPhrases });
  warnings.push(...protectedInput.warnings);
  const tokens: TokenMap = protectedInput.tokens;
  const bounds = lengthBounds({ input, profile: req.profile, settings, step });
  const wordRange = { min: bounds.min, max: bounds.max };

  // 3. prompt
  const prompt = buildRewritePrompt(deps.templates, {
    mode,
    draft: protectedInput.draft,
    tokens,
    profile: req.profile,
    rules: deps.rules,
    n,
    wordRange,
    previousSteps: req.previousSteps,
  });

  const baseReport = {
    mode,
    model: deps.preset.rewrite.model,
    provider: deps.preset.rewrite.provider,
    promptVersion: `${prompt.version}+${deps.templates.retry.version}`,
    rulesVersion: deps.rules.version,
    sanitizeChanges,
    tokenCount: tokens.length,
  };

  // 4. rewrite
  let drafts: Draft[];
  try {
    const gen = await generate(deps.rewriteLlm, deps.preset.rewrite, prompt.messages, settings.parseRetries);
    meter.addCalls(gen.calls);
    drafts = gen.drafts.slice(0, n);
    if (gen.drafts.length < n) warnings.push(`Model returned ${gen.drafts.length} of ${n} requested variants.`);
  } catch (e) {
    if (!(e instanceof LlmOutputParseError)) throw e;
    return {
      prompt,
      rawOutputs: meter.raw,
      report: { ...baseReport, status: 'blocked', variants: [], droppedCount: 0, usage: meter.usage, latencyMs: Date.now() - t0, warnings: [...warnings, `Model output could not be parsed: ${e.message}`] },
    };
  }

  const inputEmbedding = await deps.embeddings.embed([input.body]);
  meter.add(inputEmbedding.provider, inputEmbedding.model, inputEmbedding.inputTokens, 0);
  const inputVector = inputEmbedding.vectors[0]!;
  const substitutions = rulesIn(deps.rules, 'substitutions');

  // 5–7. autofix → validators → scorer
  const evaluate = async (draft: Draft): Promise<Evaluation> => {
    const fs = autofix(draft.subject, substitutions);
    const fb = autofix(draft.body, substitutions);
    const fixed: Draft = { subject: fs.text, body: fb.text };
    const restored = restoreDraftLenient(fixed, tokens);
    const emb = await deps.embeddings.embed([restored.body]);
    meter.add(emb.provider, emb.model, emb.inputTokens, 0);
    const similarity = cosine(inputVector, emb.vectors[0]!);
    const gates = runValidators({ input, candidate: fixed, restored, tokens, profile: req.profile, rules: deps.rules, settings, similarity, step });
    const soft = score({ candidate: fixed, rules: deps.rules, profile: req.profile, settings, emDashUnsure: fs.emDashUnsure + fb.emDashUnsure });
    return {
      fixed,
      fixes: [...fs.fixes, ...fb.fixes],
      checks: [...gates, ...soft.checks],
      humanScore: soft.humanScore,
      failedGates: gates.filter((g) => !g.passed),
    };
  };

  // 8. targeted retry per candidate
  const processCandidate = async (first: Draft) => {
    let draft = first;
    const attempts: Attempt[] = [];
    let best: Evaluation | undefined;
    let retries = 0;
    for (let attempt = 0; attempt <= settings.maxRetries; attempt++) {
      const ev = await evaluate(draft);
      if (better(ev, best)) best = ev;
      const failing = failingChecks(ev.checks);
      const feedback = failing.length ? buildFeedback(ev.checks) : undefined;
      attempts.push({ attempt, draft: ev.fixed, failedChecks: failing.map((c) => c.id), feedback });
      if (!failing.length || attempt === settings.maxRetries) break;
      retries++;
      const messages = buildRetryPrompt(deps.templates, prompt, { original: protectedInput.draft, previous: ev.fixed, feedback: feedback!, wordRange });
      try {
        const r = await generate(deps.retryLlm, deps.preset.retry, messages, settings.parseRetries);
        meter.addCalls(r.calls);
        draft = r.drafts[0]!;
      } catch (e) {
        if (!(e instanceof LlmOutputParseError)) throw e;
        warnings.push(`Retry ${attempt + 1} returned unparseable output; kept the previous draft.`);
      }
    }
    return { best: best!, attempts, retries };
  };

  const processed = await Promise.all(drafts.map(processCandidate));

  // 10. restore (strict for anything that ships)
  const variants = processed.map(({ best, attempts, retries }) => {
    let status: 'ok' | 'blocked' = best.failedGates.length === 0 ? 'ok' : 'blocked';
    const blockedReasons = best.failedGates.map((g) => g.message);
    let final: Draft;
    try {
      final = status === 'ok' ? restoreDraft(best.fixed, tokens) : restoreDraftLenient(best.fixed, tokens);
    } catch (e) {
      if (!(e instanceof TokenIntegrityError)) throw e;
      status = 'blocked';
      blockedReasons.push(e.message);
      final = restoreDraftLenient(best.fixed, tokens);
    }
    return { status, final, best, attempts, retries, blockedReasons, failedGates: blockedReasons.length, humanScore: best.humanScore };
  });

  // 11. rank. Drop blocked candidates when any passed; otherwise return the best one, BLOCKED.
  const ranked = rankOrder(variants);
  const anyOk = ranked.some((v) => v.status === 'ok');
  const kept = anyOk ? ranked.filter((v) => v.status === 'ok') : ranked.slice(0, 1);
  const out: VariantReport[] = kept.map((v, i) => ({
    rank: i + 1,
    status: v.status,
    subject: v.final.subject,
    body: v.final.body,
    humanScore: v.humanScore,
    checks: v.best.checks,
    autofixes: v.best.fixes,
    retries: v.retries,
    attempts: v.attempts,
    blockedReasons: v.blockedReasons,
  }));
  for (const v of out) {
    const softFails = v.checks.filter((c) => c.kind === 'soft' && !c.passed).map((c) => c.id);
    if (v.status === 'ok' && softFails.length) warnings.push(`Variant ${v.rank} ships with soft warnings: ${softFails.join(', ')}.`);
  }
  if (meter.unknownModels.size) warnings.push(`No pricing for ${[...meter.unknownModels].join(', ')}; add it to config/models.yaml.`);

  return {
    prompt,
    rawOutputs: meter.raw,
    report: {
      ...baseReport,
      status: anyOk ? 'ok' : 'blocked',
      variants: out,
      droppedCount: ranked.length - kept.length,
      usage: meter.usage,
      latencyMs: Date.now() - t0,
      warnings,
    },
  };
}

/** Sequence mode: each step is rewritten with the earlier (already rewritten) steps as context. */
export async function humanizeSequence(
  steps: Draft[],
  req: Omit<HumanizeRequest, 'draft' | 'step' | 'previousSteps'>,
  deps: HumanizeDeps,
): Promise<HumanizeOutput[]> {
  const outputs: HumanizeOutput[] = [];
  const previous: Draft[] = [];
  for (let i = 0; i < steps.length; i++) {
    const o = await humanize({ ...req, draft: steps[i]!, step: i + 1, previousSteps: [...previous] }, deps);
    outputs.push(o);
    const top = o.report.variants[0];
    // A blocked step contributes its original text as context, never the failed rewrite.
    previous.push(top && top.status === 'ok' ? { subject: top.subject, body: top.body } : steps[i]!);
  }
  return outputs;
}
