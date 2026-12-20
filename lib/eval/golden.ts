// Golden set loader and the token-integrity check used by eval:integrity and CI.
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { z } from 'zod';
import { humanizeSequence, type HumanizeDeps } from '../pipeline/orchestrator';
import { protectDraft, restoreDraft } from '../pipeline/protect';
import { sanitize, sanitizeSubject } from '../pipeline/sanitize';
import type { Draft, VoiceProfile } from '../pipeline/types';

const GoldenSchema = z.object({
  id: z.string(),
  description: z.string(),
  tags: z.array(z.string()),
  lockedPhrases: z.array(z.string()).optional(),
  steps: z.array(z.object({ subject: z.string(), body: z.string().min(1) })).min(1),
});
export type GoldenCase = z.infer<typeof GoldenSchema> & { file: string };

export function loadGolden(dir = join(process.cwd(), 'eval', 'golden')): GoldenCase[] {
  return readdirSync(dir)
    .filter((f) => f.endsWith('.json'))
    .sort()
    .map((f) => {
      const r = GoldenSchema.safeParse(JSON.parse(readFileSync(join(dir, f), 'utf8')));
      if (!r.success) throw new Error(`eval/golden/${f}: ${r.error.message}`);
      return { ...r.data, file: f };
    });
}

function occurrences(haystack: string, needle: string): number {
  let n = 0;
  for (let i = haystack.indexOf(needle); i !== -1; i = haystack.indexOf(needle, i + needle.length)) n++;
  return n;
}

export interface IntegrityResult {
  id: string;
  passed: boolean;
  steps: number;
  variants: number;
  blockedVariants: number;
  problems: string[];
  costUsd: number;
}

/**
 * For one golden case: (1) protect→restore round-trips byte-identical, (2) every variant the
 * pipeline returns (OK or BLOCKED) contains each token value exactly as often as the input, and
 * (3) no OK variant has a failed token gate.
 */
export async function checkIntegrity(c: GoldenCase, baseProfile: VoiceProfile, deps: HumanizeDeps): Promise<IntegrityResult> {
  const problems: string[] = [];
  const profile: VoiceProfile = { ...baseProfile, lockedPhrases: [...baseProfile.lockedPhrases, ...(c.lockedPhrases ?? [])] };
  const sanitized: Draft[] = c.steps.map((s) => ({ subject: sanitizeSubject(s.subject).text, body: sanitize(s.body).text }));

  sanitized.forEach((d, i) => {
    const p = protectDraft(d, { lockedPhrases: profile.lockedPhrases });
    const back = restoreDraft(p.draft, p.tokens);
    if (back.subject !== d.subject || back.body !== d.body) problems.push(`step ${i + 1}: protect/restore is not byte-identical`);
  });

  const outputs = await humanizeSequence(c.steps, { profile }, deps);
  let variants = 0;
  let blocked = 0;
  let cost = 0;
  outputs.forEach((o, i) => {
    cost += o.report.usage.costUsd;
    const input = sanitized[i]!;
    const { tokens } = protectDraft(input, { lockedPhrases: profile.lockedPhrases });
    const inputText = `${input.subject}\n${input.body}`;
    if (o.report.variants.length === 0) problems.push(`step ${i + 1}: no variants returned (${o.report.warnings.join('; ')})`);
    for (const v of o.report.variants) {
      variants++;
      if (v.status === 'blocked') blocked++;
      const outText = `${v.subject}\n${v.body}`;
      for (const value of new Set(tokens.map((t) => t.value))) {
        const want = occurrences(inputText, value);
        const got = occurrences(outText, value);
        if (want !== got) problems.push(`step ${i + 1} variant ${v.rank}: "${value}" appears ${got}× (expected ${want}×)`);
      }
      if (/\[\[\s*T\s*\d+\s*\]\]/i.test(outText)) problems.push(`step ${i + 1} variant ${v.rank}: unrestored marker in output`);
      const tokenGate = v.checks.find((ch) => ch.id === 'tokens');
      if (v.status === 'ok' && !tokenGate?.passed) problems.push(`step ${i + 1} variant ${v.rank}: shipped OK with a failed token gate`);
    }
  });

  return { id: c.id, passed: problems.length === 0, steps: c.steps.length, variants, blockedVariants: blocked, problems, costUsd: cost };
}
