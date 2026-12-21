// Point-of-view extraction (spec §3.3 POV block). Given a person's transcripts (call recordings,
// voice memos, Loom), pull the 5–10 lines that carry their opinions, doubts, hedges and stories,
// so the rewrite step can echo what they actually think and how certain they are. Runs at a low
// temperature. The output is strict JSON, validated with zod; a parse failure is retryable.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { z } from 'zod';
import type { StepModel } from '../config';
import type { ChatMessage, CompletionResult, LlmProvider } from '../llm/types';
import { fill } from './promptBuilder';
import { LlmOutputParseError } from './types';

const DEFAULT_MAX_QUOTES = 10;

const PovSchema = z.object({
  quotes: z.array(z.string()).default([]),
});

export interface PovTemplate {
  system: string;
  user: string;
  version: string;
}

/** Split a `=== SYSTEM === / === USER ===` prompt file, same format as the rewrite templates. */
export function loadPovTemplate(dir = join(process.cwd(), 'prompts'), version = 'v1'): PovTemplate {
  const raw = readFileSync(join(dir, `extract-pov.${version}.md`), 'utf8');
  const system = (/=== SYSTEM ===\n([\s\S]*?)(?==== USER ===|$)/.exec(raw)?.[1] ?? '').trim();
  const user = (/=== USER ===\n([\s\S]*)$/.exec(raw)?.[1] ?? '').trim();
  return { system, user, version: `extract-pov.${version}` };
}

export function parsePov(text: string, max = DEFAULT_MAX_QUOTES): string[] {
  const cleaned = text.trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '');
  let json: unknown;
  try {
    json = JSON.parse(cleaned);
  } catch (e) {
    throw new LlmOutputParseError(`POV response is not valid JSON: ${(e as Error).message}`);
  }
  const r = PovSchema.safeParse(json);
  if (!r.success) throw new LlmOutputParseError(`POV response has the wrong shape: ${r.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ')}`);
  // Collapse internal whitespace, drop empties, dedupe (case-insensitive), clamp to max.
  const seen = new Set<string>();
  const out: string[] = [];
  for (const q of r.data.quotes) {
    const clean = q.replace(/\s+/g, ' ').trim().replace(/^["']|["']$/g, '').trim();
    const key = clean.toLowerCase();
    if (!clean || seen.has(key)) continue;
    seen.add(key);
    out.push(clean);
    if (out.length >= max) break;
  }
  return out;
}

export interface ExtractPovInput {
  senderName: string;
  /** Raw transcript text; several are joined with a separator. */
  transcripts: string[];
  max?: number;
}

export interface ExtractPovResult {
  quotes: string[];
  calls: CompletionResult[];
}

function buildPovMessages(template: PovTemplate, input: Required<ExtractPovInput>): ChatMessage[] {
  const transcripts = input.transcripts
    .map((t, i) => `<transcript ${i + 1}>\n${t.trim()}\n</transcript>`)
    .join('\n\n');
  const vars = { sender_name: input.senderName, transcripts, max: String(input.max) };
  return [
    { role: 'system', content: fill(template.system, vars) },
    { role: 'user', content: fill(template.user, vars) },
  ];
}

/** Call the LLM to extract POV quotes, retrying on an unparseable response. */
export async function extractPov(
  llm: LlmProvider,
  step: StepModel,
  template: PovTemplate,
  input: ExtractPovInput,
  parseRetries = 2,
): Promise<ExtractPovResult> {
  const max = input.max ?? DEFAULT_MAX_QUOTES;
  const transcripts = input.transcripts.map((t) => t.trim()).filter(Boolean);
  if (transcripts.length === 0) return { quotes: [], calls: [] };

  const base = buildPovMessages(template, { senderName: input.senderName, transcripts, max });
  const calls: CompletionResult[] = [];
  let convo = [...base];
  let lastError: LlmOutputParseError | undefined;
  for (let attempt = 0; attempt <= parseRetries; attempt++) {
    const res = await llm.complete({ model: step.model, messages: convo, temperature: step.temperature, json: true });
    calls.push(res);
    try {
      return { quotes: parsePov(res.text, max), calls };
    } catch (e) {
      if (!(e instanceof LlmOutputParseError)) throw e;
      lastError = e;
      convo = [
        ...base,
        { role: 'assistant', content: res.text.slice(0, 4000) },
        { role: 'user', content: `${e.message}. Return only a JSON object of the form {"quotes": ["..."]}.` },
      ];
    }
  }
  throw lastError ?? new LlmOutputParseError('No POV response');
}
