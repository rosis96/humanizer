// Embeddings for the meaning-preserved gate (and exemplar diversity in Phase 2).
import { createHash } from 'node:crypto';
import { openAiClient } from '../llm/openai';
import { LlmConfigError } from '../llm/types';

export interface EmbeddingResult {
  vectors: number[][];
  inputTokens: number;
  provider: string;
  model: string;
}

export interface EmbeddingProvider {
  readonly name: string;
  readonly model: string;
  embed(texts: string[]): Promise<EmbeddingResult>;
}

export function cosine(a: number[], b: number[]): number {
  if (a.length !== b.length || a.length === 0) throw new Error('cosine: vectors must be the same non-zero length');
  let dot = 0;
  let na = 0;
  let nb = 0;
  for (let i = 0; i < a.length; i++) {
    dot += a[i]! * b[i]!;
    na += a[i]! ** 2;
    nb += b[i]! ** 2;
  }
  return na && nb ? dot / Math.sqrt(na * nb) : 0;
}

export class OpenAiEmbeddings implements EmbeddingProvider {
  readonly name = 'openai';
  constructor(readonly model = 'text-embedding-3-small') {}

  async embed(texts: string[]): Promise<EmbeddingResult> {
    const res = await openAiClient().embeddings.create({ model: this.model, input: texts });
    return {
      vectors: res.data.sort((x, y) => x.index - y.index).map((d) => d.embedding),
      inputTokens: res.usage?.prompt_tokens ?? 0,
      provider: this.name,
      model: this.model,
    };
  }
}

/** Deterministic hashed bag-of-words (unigrams + bigrams). Offline stand-in, not semantic. */
export class MockEmbeddings implements EmbeddingProvider {
  readonly name = 'mock';
  constructor(
    readonly model = 'hash',
    private readonly dims = 512,
  ) {}

  vector(text: string): number[] {
    const v = new Array<number>(this.dims).fill(0);
    const w = text.toLowerCase().match(/[a-z0-9']+/g) ?? [];
    const feats = [...w, ...w.slice(1).map((x, i) => `${w[i]} ${x}`)];
    for (const f of feats) {
      const h = createHash('md5').update(f).digest();
      v[h.readUInt32LE(0) % this.dims]! += h[4]! % 2 ? 1 : -1;
    }
    return v;
  }

  async embed(texts: string[]): Promise<EmbeddingResult> {
    return { vectors: texts.map((t) => this.vector(t)), inputTokens: 0, provider: this.name, model: this.model };
  }
}

export function getEmbeddings(provider: string, model: string): EmbeddingProvider {
  if (provider === 'mock') return new MockEmbeddings(model);
  if (provider === 'openai') return new OpenAiEmbeddings(model);
  throw new LlmConfigError(`Unknown embeddings provider "${provider}"`);
}
