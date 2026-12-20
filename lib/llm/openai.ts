// OpenAI adapter (Chat Completions). store:false keeps prompts and outputs out of OpenAI's
// stored-completions log; API data is not used for training by default (see DECISIONS.md).
import OpenAI from 'openai';
import { LlmConfigError, type CompletionRequest, type CompletionResult, type LlmProvider } from './types';

export function requireOpenAiKey(apiKey = process.env.OPENAI_API_KEY): string {
  if (!apiKey) {
    throw new LlmConfigError('OPENAI_API_KEY is not set. Add it to .env, or run with --preset offline to use the mock model.');
  }
  return apiKey;
}

export function openAiClient(apiKey?: string): OpenAI {
  return new OpenAI({ apiKey: requireOpenAiKey(apiKey), maxRetries: 2, timeout: 90_000 });
}

function isTemperatureRejection(e: unknown): boolean {
  const err = e as { status?: number; message?: string };
  return err?.status === 400 && /temperature/i.test(err.message ?? '');
}

export class OpenAiProvider implements LlmProvider {
  readonly name = 'openai';
  private readonly client: OpenAI;

  constructor(client?: OpenAI) {
    this.client = client ?? openAiClient();
  }

  async complete(req: CompletionRequest): Promise<CompletionResult> {
    const t0 = Date.now();
    const params: OpenAI.Chat.ChatCompletionCreateParamsNonStreaming = {
      model: req.model,
      messages: req.messages,
      store: false,
      ...(req.json ? { response_format: { type: 'json_object' as const } } : {}),
      ...(req.maxTokens ? { max_completion_tokens: req.maxTokens } : {}),
      ...(req.temperature != null ? { temperature: req.temperature } : {}),
    };
    let res: OpenAI.Chat.ChatCompletion;
    try {
      res = await this.client.chat.completions.create(params);
    } catch (e) {
      // Reasoning models (gpt-5 family) reject custom temperature: retry once without it.
      if (params.temperature === undefined || !isTemperatureRejection(e)) throw e;
      const { temperature: _t, ...rest } = params;
      res = await this.client.chat.completions.create(rest);
    }
    return {
      text: res.choices[0]?.message?.content ?? '',
      provider: this.name,
      model: res.model ?? req.model,
      inputTokens: res.usage?.prompt_tokens ?? 0,
      outputTokens: res.usage?.completion_tokens ?? 0,
      latencyMs: Date.now() - t0,
    };
  }
}
