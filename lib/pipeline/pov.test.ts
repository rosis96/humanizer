import { describe, expect, it } from 'vitest';
import type { StepModel } from '../config';
import type { CompletionRequest, CompletionResult, LlmProvider } from '../llm/types';
import { extractPov, loadPovTemplate, parsePov, type PovTemplate } from './pov';
import { LlmOutputParseError } from './types';

const step: StepModel = { provider: 'stub', model: 'stub', temperature: 0.2 };

const template: PovTemplate = {
  system: 'Extract POV for <<sender_name>>. Max <<max>>.',
  user: 'Transcripts:\n<<transcripts>>',
  version: 'extract-pov.test',
};

/** LLM stub that returns queued responses in order. */
class StubLlm implements LlmProvider {
  readonly name = 'stub';
  readonly requests: CompletionRequest[] = [];
  constructor(private readonly responses: string[]) {}
  async complete(req: CompletionRequest): Promise<CompletionResult> {
    this.requests.push(req);
    const text = this.responses.shift() ?? '';
    return { text, provider: this.name, model: req.model, inputTokens: 10, outputTokens: 5, latencyMs: 1 };
  }
}

describe('parsePov', () => {
  it('parses, trims, dedupes and clamps', () => {
    const raw = JSON.stringify({ quotes: ['  "Usually it just works"  ', 'Usually it just works', 'I could be wrong', ''] });
    expect(parsePov(raw, 10)).toEqual(['Usually it just works', 'I could be wrong']);
  });

  it('strips code fences', () => {
    expect(parsePov('```json\n{"quotes":["hi there"]}\n```')).toEqual(['hi there']);
  });

  it('respects max', () => {
    expect(parsePov(JSON.stringify({ quotes: ['a', 'b', 'c'] }), 2)).toEqual(['a', 'b']);
  });

  it('throws a retryable error on invalid JSON', () => {
    expect(() => parsePov('not json')).toThrow(LlmOutputParseError);
  });

  it('throws on wrong shape', () => {
    expect(() => parsePov(JSON.stringify({ lines: ['x'] }))).not.toThrow(); // quotes defaults to []
    expect(parsePov(JSON.stringify({ lines: ['x'] }))).toEqual([]);
    expect(() => parsePov(JSON.stringify({ quotes: 'nope' }))).toThrow(LlmOutputParseError);
  });
});

describe('extractPov', () => {
  it('returns no quotes and makes no call when there are no transcripts', async () => {
    const llm = new StubLlm([]);
    const r = await extractPov(llm, step, template, { senderName: 'Dana', transcripts: ['', '   '] });
    expect(r.quotes).toEqual([]);
    expect(r.calls).toHaveLength(0);
  });

  it('extracts quotes from a transcript', async () => {
    const llm = new StubLlm([JSON.stringify({ quotes: ['The real problem is follow-up', 'Usually I just call them'] })]);
    const r = await extractPov(llm, step, template, { senderName: 'Dana', transcripts: ['um so yeah the real problem is follow-up, usually I just call them'] });
    expect(r.quotes).toEqual(['The real problem is follow-up', 'Usually I just call them']);
    expect(r.calls).toHaveLength(1);
    expect(llm.requests[0]?.json).toBe(true);
    expect(llm.requests[0]?.temperature).toBe(0.2);
    expect(llm.requests[0]?.messages[0]?.content).toContain('Dana');
  });

  it('retries once on an unparseable response, then succeeds', async () => {
    const llm = new StubLlm(['garbage', JSON.stringify({ quotes: ['It depends on the team'] })]);
    const r = await extractPov(llm, step, template, { senderName: 'Dana', transcripts: ['it depends on the team honestly'] }, 2);
    expect(r.quotes).toEqual(['It depends on the team']);
    expect(r.calls).toHaveLength(2);
  });

  it('gives up after parseRetries and throws', async () => {
    const llm = new StubLlm(['nope', 'still nope']);
    await expect(extractPov(llm, step, template, { senderName: 'Dana', transcripts: ['x'] }, 1)).rejects.toThrow(LlmOutputParseError);
  });
});

describe('loadPovTemplate', () => {
  it('loads the shipped v1 template with both sections', () => {
    const t = loadPovTemplate();
    expect(t.version).toBe('extract-pov.v1');
    expect(t.system).toContain('point of view');
    expect(t.user).toContain('<<transcripts>>');
  });
});
