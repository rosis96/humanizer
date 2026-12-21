import { describe, expect, it } from 'vitest';
import { MockEmbeddings } from '../embeddings';
import { selectDiverseExemplars, selectExemplars, selectExemplarsRoundRobin } from './exemplars';
import type { SampleType, VoiceSample } from './types';

const emb = new MockEmbeddings();

function sample(type: SampleType, text: string, opts: Partial<VoiceSample> = {}): VoiceSample {
  return { type, text, embedding: emb.vector(text), ...opts };
}

describe('exemplar pool filtering', () => {
  it('excludes transcripts and holdouts', () => {
    const samples: VoiceSample[] = [
      sample('email', 'a real email about pricing'),
      sample('transcript', 'a call recording we never show the model'),
      sample('linkedin_post', 'held out post', { isHoldout: true }),
      sample('linkedin_post', 'a post about hiring'),
    ];
    const picked = selectExemplars(samples, 4);
    expect(picked.map((s) => s.text)).toEqual(expect.arrayContaining(['a real email about pricing', 'a post about hiring']));
    expect(picked.some((s) => s.type === 'transcript')).toBe(false);
    expect(picked.some((s) => s.isHoldout)).toBe(false);
  });
});

describe('selectDiverseExemplars (max-min embedding distance)', () => {
  it('prefers samples that are far apart over near-duplicates', () => {
    const samples: VoiceSample[] = [
      sample('email', 'pricing pricing pricing discount discount quote invoice'),
      sample('email', 'pricing pricing pricing discount discount quote invoices'), // near-duplicate of #1
      sample('email', 'hiring team culture remote onboarding people growth'),
      sample('email', 'logistics shipping freight carriers routes warehouse'),
    ];
    const picked = selectDiverseExemplars(samples, 3);
    const texts = picked.map((s) => s.text);
    // The two pricing near-duplicates should not both be chosen when diverse topics are available.
    const pricingCount = texts.filter((t) => t.startsWith('pricing')).length;
    expect(pricingCount).toBe(1);
    expect(texts).toContain('hiring team culture remote onboarding people growth');
    expect(texts).toContain('logistics shipping freight carriers routes warehouse');
  });

  it('is deterministic for the same input', () => {
    const samples: VoiceSample[] = [
      sample('email', 'alpha beta gamma delta'),
      sample('linkedin_post', 'the quick brown fox jumps'),
      sample('other', 'numbers and revenue and growth figures'),
      sample('email', 'weather today is sunny and warm'),
    ];
    const a = selectDiverseExemplars(samples, 3).map((s) => s.text);
    const b = selectDiverseExemplars(samples, 3).map((s) => s.text);
    expect(a).toEqual(b);
  });

  it('returns everything when fewer samples than requested', () => {
    const samples = [sample('email', 'one'), sample('email', 'two')];
    expect(selectDiverseExemplars(samples, 4)).toHaveLength(2);
  });
});

describe('selectExemplars dispatch', () => {
  it('falls back to round-robin when samples have no embeddings', () => {
    const plain: VoiceSample[] = [
      { type: 'email', text: 'short one' },
      { type: 'linkedin_post', text: 'a longer linkedin post about something entirely' },
      { type: 'email', text: 'another email here with more words than the first' },
    ];
    const viaDispatch = selectExemplars(plain, 2);
    const viaRoundRobin = selectExemplarsRoundRobin(plain, 2);
    expect(viaDispatch.map((s) => s.text)).toEqual(viaRoundRobin.map((s) => s.text));
  });

  it('uses diversity selection when embeddings are present', () => {
    const samples: VoiceSample[] = [
      sample('email', 'cats cats cats whiskers paws'),
      sample('email', 'dogs dogs dogs bark leash walk'),
      sample('email', 'cats cats cats whiskers paw'),
    ];
    const picked = selectExemplars(samples, 2).map((s) => s.text);
    expect(picked).toContain('dogs dogs dogs bark leash walk');
  });
});
