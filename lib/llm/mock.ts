// Offline LLM for tests, demos and the integrity eval. Deterministic, free, no network.
//   echo    → returns the protected input unchanged, N times
//   shuffle → rotates sentence order inside each paragraph (variant k rotates by k), so markers
//             move around but must all survive the round trip
// Tests can also pass a custom responder.
import type { CompletionRequest, CompletionResult, LlmProvider } from './types';

export type MockResponder = (req: CompletionRequest, callIndex: number) => string;

/** Pulls the protected draft out of the user prompt (between <subject>/<body> tags). */
export function extractDraftFromPrompt(req: CompletionRequest): { subject: string; body: string; n: number } {
  const user = [...req.messages].reverse().find((m) => m.role === 'user' && m.content.includes('<body>'))?.content ?? '';
  const subject = /<subject>\n?([\s\S]*?)\n?<\/subject>/.exec(user)?.[1] ?? '';
  const body = /<body>\n?([\s\S]*?)\n?<\/body>/.exec(user)?.[1] ?? '';
  const n = Number(/exactly (\d+) variant/i.exec(user)?.[1] ?? '1');
  return { subject, body, n };
}

function rotateSentences(paragraph: string, k: number): string {
  const parts = paragraph.split(/(?<=[.!?])\s+/);
  if (parts.length < 2) return paragraph;
  const r = k % parts.length;
  return [...parts.slice(r), ...parts.slice(0, r)].join(' ');
}

export function shuffleBody(body: string, k: number): string {
  return body
    .split('\n\n')
    .map((p) => (p.includes('\n') ? p : rotateSentences(p, k)))
    .join('\n\n');
}

export const echoResponder: MockResponder = (req) => {
  const { subject, body, n } = extractDraftFromPrompt(req);
  return JSON.stringify({ variants: Array.from({ length: n }, () => ({ subject, body })) });
};

export const shuffleResponder: MockResponder = (req) => {
  const { subject, body, n } = extractDraftFromPrompt(req);
  return JSON.stringify({ variants: Array.from({ length: n }, (_, k) => ({ subject, body: shuffleBody(body, k) })) });
};

export class MockLlm implements LlmProvider {
  readonly name = 'mock';
  calls: CompletionRequest[] = [];

  constructor(private readonly responder: MockResponder = echoResponder) {}

  static forModel(model: string): MockLlm {
    return new MockLlm(model === 'shuffle' ? shuffleResponder : echoResponder);
  }

  async complete(req: CompletionRequest): Promise<CompletionResult> {
    const text = this.responder(req, this.calls.length);
    this.calls.push(req);
    const chars = req.messages.reduce((n, m) => n + m.content.length, 0);
    return { text, provider: 'mock', model: req.model, inputTokens: Math.ceil(chars / 4), outputTokens: Math.ceil(text.length / 4), latencyMs: 0 };
  }
}
