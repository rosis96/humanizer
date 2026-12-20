// Stage 4: call the LLM and parse { variants: [{ subject, body }] } with zod.
// A parse failure is retryable: the model is told what was wrong and asked again.
import { z } from 'zod';
import type { StepModel } from '../config';
import type { ChatMessage, CompletionResult, LlmProvider } from '../llm/types';
import { LlmOutputParseError, type Draft } from './types';

const OutputSchema = z.object({
  variants: z
    .array(
      z.object({
        subject: z.string(),
        body: z.string().min(1),
      }),
    )
    .min(1),
});

export function parseVariants(text: string): Draft[] {
  const cleaned = text.trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '');
  let json: unknown;
  try {
    json = JSON.parse(cleaned);
  } catch (e) {
    throw new LlmOutputParseError(`Response is not valid JSON: ${(e as Error).message}`);
  }
  const r = OutputSchema.safeParse(json);
  if (!r.success) throw new LlmOutputParseError(`Response JSON has the wrong shape: ${r.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ')}`);
  return r.data.variants.map((v) => ({ subject: v.subject.replace(/\s*\n\s*/g, ' ').trim(), body: v.body.replace(/\r\n?/g, '\n').trim() }));
}

export interface GenerateResult {
  drafts: Draft[];
  calls: CompletionResult[];
}

export async function generate(
  llm: LlmProvider,
  step: StepModel,
  messages: ChatMessage[],
  parseRetries: number,
): Promise<GenerateResult> {
  const calls: CompletionResult[] = [];
  let convo = [...messages];
  let lastError: LlmOutputParseError | undefined;
  for (let attempt = 0; attempt <= parseRetries; attempt++) {
    const res = await llm.complete({ model: step.model, messages: convo, temperature: step.temperature, json: true });
    calls.push(res);
    try {
      return { drafts: parseVariants(res.text), calls };
    } catch (e) {
      if (!(e instanceof LlmOutputParseError)) throw e;
      lastError = e;
      convo = [
        ...messages,
        { role: 'assistant', content: res.text.slice(0, 4000) },
        { role: 'user', content: `${e.message}. Return only a JSON object of the form {"variants": [{"subject": "...", "body": "..."}]}.` },
      ];
    }
  }
  throw lastError ?? new LlmOutputParseError('No response');
}
