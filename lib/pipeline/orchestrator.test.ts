// Integration tests: full pipeline with a mock LLM and mock embeddings. Offline and deterministic.
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { getPreset, loadConfig } from '../config';
import { MockEmbeddings } from '../embeddings';
import { extractDraftFromPrompt, MockLlm, type MockResponder } from '../llm/mock';
import { loadRules } from '../rules/loader';
import { humanize, humanizeSequence, type HumanizeDeps } from './orchestrator';
import { loadProfileFile } from './profile';
import { loadPromptTemplates } from './promptBuilder';
import type { Draft } from './types';

const config = loadConfig();
const profile = loadProfileFile(join(process.cwd(), 'profiles', 'sample.json'));

const INPUT: Draft = {
  subject: 'Dispatch idea for {{companyName}}',
  body:
    "{Hi|Hey} {{firstName}},\n\nSaw {{companyName}} is hiring dispatchers. Most brokers we work with usually lose hours to carrier calls. FreightPilot cut that by 40% for one team last quarter.\n\nWorth a 15-minute call? Here's my calendar: https://cal.com/dana/15\n\nDana",
};

function deps(rewrite: MockResponder, retry: MockResponder = rewrite): HumanizeDeps & { rewriteLlm: MockLlm; retryLlm: MockLlm } {
  return {
    rewriteLlm: new MockLlm(rewrite),
    retryLlm: new MockLlm(retry),
    embeddings: new MockEmbeddings(),
    rules: loadRules({ dir: join(process.cwd(), 'rules') }),
    templates: loadPromptTemplates(join(process.cwd(), 'prompts')),
    config,
    preset: getPreset(config, 'offline').preset,
  };
}

/** Responds with the protected input, transformed per variant. */
const respond =
  (f: (d: Draft, k: number) => Draft): MockResponder =>
  (req) => {
    const d = extractDraftFromPrompt(req);
    return JSON.stringify({ variants: Array.from({ length: d.n }, (_, k) => f({ subject: d.subject, body: d.body }, k)) });
  };
const echo = respond((d) => d);

describe('humanize pipeline (mock LLM)', () => {
  it('returns N ranked OK variants with every token restored byte-identical', async () => {
    const { report } = await humanize({ draft: INPUT, profile, n: 3 }, deps(echo));
    expect(report.status).toBe('ok');
    expect(report.variants).toHaveLength(3);
    expect(report.variants.map((v) => v.rank)).toEqual([1, 2, 3]);
    for (const v of report.variants) {
      expect(v.status).toBe('ok');
      expect(v.subject).toBe(INPUT.subject);
      expect(v.body).toBe(INPUT.body);
      expect(v.retries).toBe(0);
    }
    expect(report.tokenCount).toBeGreaterThanOrEqual(8);
    expect(report.rulesVersion).toMatch(/^rules-/);
    expect(report.promptVersion).toBe('rewrite-full.v1+retry.v1');
  });

  it('the prompt carries placeholders, voice, POV quotes and exemplars but never holdouts or raw tags', async () => {
    const d = deps(echo);
    await humanize({ draft: INPUT, profile, n: 1 }, d);
    const [system, user] = d.rewriteLlm.calls[0]!.messages;
    expect(user!.content).toContain('[[T1]]');
    expect(user!.content).not.toContain('{{firstName}}');
    expect(system!.content).toContain('Dana Ruiz');
    expect(system!.content).toContain('They don\'t, usually.');
    expect(system!.content).toContain('Saw you\'re opening a Dallas office');
    expect(system!.content).not.toContain('Hi Priya'); // holdout sample
    expect(d.rewriteLlm.calls[0]!.json).toBe(true);
  });

  it('retries a candidate that dropped a marker and ships the fixed one', async () => {
    const dropMarker = respond((d) => ({ ...d, body: d.body.replace('[[T4]]', 'your team') }));
    const d = deps(dropMarker, echo);
    const { report } = await humanize({ draft: INPUT, profile, n: 2 }, d);
    expect(report.status).toBe('ok');
    for (const v of report.variants) {
      expect(v.retries).toBe(1);
      expect(v.attempts[0]!.failedChecks).toContain('tokens');
      expect(v.attempts[0]!.feedback).toMatch(/\[\[T4\]\] was missing/);
      expect(v.body).toBe(INPUT.body);
    }
    expect(d.retryLlm.calls[0]!.messages[1]!.content).toContain('[[T4]] was missing');
  });

  it('blocks when a candidate keeps inventing a stat, and never ships it as OK', async () => {
    const invent = respond((d) => ({ ...d, body: d.body.replace('last quarter.', 'last quarter, and 3 more teams since.') }));
    const { report } = await humanize({ draft: INPUT, profile, n: 3 }, deps(invent));
    expect(report.status).toBe('blocked');
    expect(report.variants).toHaveLength(1);
    const v = report.variants[0]!;
    expect(v.status).toBe('blocked');
    expect(v.retries).toBe(config.pipeline.maxRetries);
    expect(v.blockedReasons.join(' ')).toMatch(/New numbers/);
    expect(report.droppedCount).toBe(2);
  });

  it('drops blocked candidates when at least one passes', async () => {
    const mixed = respond((d, k) => (k === 0 ? { ...d, body: `${d.body}\n\nP.S. We delve into data.` } : d));
    const { report } = await humanize({ draft: INPUT, profile, n: 3 }, deps(mixed, mixed));
    expect(report.status).toBe('ok');
    expect(report.variants.every((v) => v.status === 'ok')).toBe(true);
  });

  it('auto-fixes em dashes and filler without a retry', async () => {
    const dashy = respond((d) => ({ ...d, body: d.body.replace('is hiring dispatchers.', 'is hiring dispatchers — in order to grow.') }));
    const { report } = await humanize({ draft: INPUT, profile, n: 1 }, deps(dashy));
    const v = report.variants[0]!;
    expect(v.status).toBe('ok');
    expect(v.body).toContain('hiring dispatchers, to grow.');
    expect(v.autofixes.map((f) => f.ruleId)).toEqual(expect.arrayContaining(['sub-in-order-to', 'em-dash']));
  });

  it('retries soft failures, then ships with a warning instead of blocking', async () => {
    const sloppy = respond((d) => ({ ...d, body: d.body.replace('Saw', 'Truly robust. Seamless. Pivotal. Saw') }));
    const { report } = await humanize({ draft: INPUT, profile, n: 1 }, deps(sloppy));
    const v = report.variants[0]!;
    expect(v.retries).toBe(config.pipeline.maxRetries);
    expect(v.status).toBe('ok');
    expect(v.checks.find((c) => c.id === 'watchlist')!.passed).toBe(false);
    expect(report.warnings.join(' ')).toContain('soft warnings: watchlist');
  });

  it('recovers from invalid JSON with a parse retry', async () => {
    const flaky: MockResponder = (req, i) => (i === 0 ? 'Sure! Here you go: {not json' : echo(req, i));
    const { report } = await humanize({ draft: INPUT, profile, n: 1 }, deps(flaky));
    expect(report.status).toBe('ok');
    expect(report.usage.calls).toBeGreaterThanOrEqual(2);
  });

  it('returns BLOCKED with a reason when the model never returns valid JSON', async () => {
    const { report } = await humanize({ draft: INPUT, profile, n: 1 }, deps(() => 'nope'));
    expect(report.status).toBe('blocked');
    expect(report.variants).toEqual([]);
    expect(report.warnings.join(' ')).toMatch(/could not be parsed/);
  });

  it('records sanitize changes and strips invisible characters before protecting', async () => {
    const dirty = { subject: INPUT.subject, body: INPUT.body.replace('dispatchers', 'dispa\u200Btchers') };
    const { report } = await humanize({ draft: dirty, profile, n: 1 }, deps(echo));
    expect(report.sanitizeChanges.map((c) => c.kind)).toContain('invisible_chars');
    expect(report.variants[0]!.body).toBe(INPUT.body);
  });

  it('runs a sequence with earlier steps as context', async () => {
    const d = deps(echo);
    const steps: Draft[] = [
      INPUT,
      { subject: 'Re: Dispatch idea', body: 'Hi {{firstName}},\n\nOne more thought: most teams I talk to start with one lane. Open to a short call?\n\nDana' },
    ];
    const outs = await humanizeSequence(steps, { profile, n: 1 }, d);
    expect(outs.map((o) => o.report.status)).toEqual(['ok', 'ok']);
    const secondUser = d.rewriteLlm.calls[1]!.messages[1]!.content;
    expect(secondUser).toContain('This is step 2 of a sequence');
    expect(secondUser).toContain('Saw {{companyName}} is hiring dispatchers');
  });
});
