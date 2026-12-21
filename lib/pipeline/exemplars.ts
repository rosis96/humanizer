// Layer C exemplar selection. Phase 1 shipped a round-robin spread across sample types.
// Phase 2 adds max-min embedding-distance (farthest-first) selection so the model copies the
// voice, not the topic or structure, by preferring samples that are as different from each
// other as possible. Falls back to round-robin when samples carry no embeddings (e.g. JSON
// profiles that were never embedded), so offline runs keep working unchanged.
import { cosine } from '../embeddings';
import type { VoiceSample } from './types';

/** Samples eligible to appear in a prompt: real writing, not transcripts, not held out. */
export function exemplarPool(samples: VoiceSample[]): VoiceSample[] {
  return samples.filter((s) => !s.isHoldout && s.type !== 'transcript');
}

function hasEmbedding(s: VoiceSample): s is VoiceSample & { embedding: number[] } {
  return Array.isArray(s.embedding) && s.embedding.length > 0;
}

/** Cosine distance in [0, 2]; 0 = identical direction, 1 = orthogonal, 2 = opposite. */
function distance(a: number[], b: number[]): number {
  return 1 - cosine(a, b);
}

/**
 * Round-robin across sample types, alternating shortest/longest within a type. Deterministic,
 * needs no embeddings. This was the Phase 1 selector; it is now the fallback.
 */
export function selectExemplarsRoundRobin(samples: VoiceSample[], max = 4): VoiceSample[] {
  const pool = exemplarPool(samples);
  const byType = new Map<string, VoiceSample[]>();
  for (const s of pool) byType.set(s.type, [...(byType.get(s.type) ?? []), s]);
  for (const list of byType.values()) list.sort((a, b) => a.text.length - b.text.length);
  const picked: VoiceSample[] = [];
  let round = 0;
  while (picked.length < max && picked.length < pool.length) {
    for (const list of byType.values()) {
      if (picked.length >= max) break;
      const idx = round % 2 === 0 ? Math.floor(round / 2) : list.length - 1 - Math.floor(round / 2);
      const s = list[idx];
      if (s && !picked.includes(s)) picked.push(s);
    }
    round++;
    if (round > pool.length * 2) break;
  }
  return picked;
}

/**
 * Farthest-first traversal over sample embeddings (a.k.a. max-min / greedy k-center seeding).
 * Seed with the most distinctive sample (greatest average distance to the rest), then each step
 * add the sample whose nearest already-picked neighbour is farthest away. Ties are broken toward
 * longer text, then original order, so the result is stable for a given set of samples.
 */
export function selectDiverseExemplars(samples: VoiceSample[], max = 4): VoiceSample[] {
  const pool = exemplarPool(samples).filter(hasEmbedding);
  if (pool.length <= 1 || max <= 0) return pool.slice(0, Math.max(0, max));
  if (pool.length <= max) return pool;

  const dist: number[][] = pool.map((a) => pool.map((b) => distance(a.embedding, b.embedding)));
  const better = (i: number, j: number, score: number[]): boolean => {
    if (score[i]! !== score[j]!) return score[i]! > score[j]!;
    if (pool[i]!.text.length !== pool[j]!.text.length) return pool[i]!.text.length > pool[j]!.text.length;
    return i < j;
  };

  // Seed: most distinctive sample by average distance to all others.
  const avg = dist.map((row) => row.reduce((s, d) => s + d, 0) / (row.length - 1 || 1));
  let seed = 0;
  for (let i = 1; i < pool.length; i++) if (better(i, seed, avg)) seed = i;

  const pickedIdx = [seed];
  const nearest = dist[seed]!.slice(); // min distance from each sample to the picked set
  nearest[seed] = -Infinity;
  while (pickedIdx.length < max) {
    let next = -1;
    for (let i = 0; i < pool.length; i++) {
      if (pickedIdx.includes(i)) continue;
      if (next === -1 || better(i, next, nearest)) next = i;
    }
    if (next === -1) break;
    pickedIdx.push(next);
    nearest[next] = -Infinity;
    for (let i = 0; i < pool.length; i++) {
      if (nearest[i] === -Infinity) continue;
      nearest[i] = Math.min(nearest[i]!, dist[next]![i]!);
    }
  }
  return pickedIdx.map((i) => pool[i]!);
}

/**
 * Pick up to `max` exemplars, preferring embedding-distance diversity when enough samples carry
 * embeddings, and falling back to the round-robin spread otherwise.
 */
export function selectExemplars(samples: VoiceSample[], max = 4): VoiceSample[] {
  const embedded = exemplarPool(samples).filter(hasEmbedding);
  if (embedded.length >= 2) return selectDiverseExemplars(samples, max);
  return selectExemplarsRoundRobin(samples, max);
}

export function exemplarsText(samples: VoiceSample[]): string {
  if (samples.length === 0) return '(No samples yet. Follow the voice description above.)';
  return samples.map((s, i) => `<sample ${i + 1} type="${s.type}">\n${s.text.trim()}\n</sample>`).join('\n\n');
}
