import { describe, expect, it } from 'vitest';
import { loadProfileFile } from '../pipeline/profile';
import { assembleProfile, toRows, type AssembleInput } from './assemble';

function baseInput(): AssembleInput {
  return {
    client: { name: 'Northbeam', lockedPhrases: ['Northbeam', 'FreightPilot'], maxWords: 125, defaultMode: 'full', notes: null },
    profile: {
      id: 'dana',
      senderName: 'Dana',
      warmAuthoritative: 2,
      formalConversational: 4,
      straightforwardPolite: 2,
      playfulSerious: 4,
      readingLevelMin: 6,
      readingLevelMax: 8,
      sentenceLength: 'mixed',
      firstPerson: true,
      contractions: true,
      signOff: 'Dana',
      usesPhrases: ['honestly'],
      neverUses: ['synergy'],
      facts: ['We cut call volume 40%.'],
      maxWords: null,
      maxWordsFollowUp: null,
      defaultMode: null,
      notes: null,
    },
    samples: [
      { type: 'email', text: 'a real email', isHoldout: false, embedding: [0.1, 0.2] },
      { type: 'transcript', text: 'a call', isHoldout: false, embedding: [] },
      { type: 'linkedin_post', text: 'held out', isHoldout: true, embedding: [] },
    ],
    povQuotes: ['Usually I just call them'],
  };
}

describe('assembleProfile', () => {
  it('merges client and profile rows into a valid VoiceProfile', () => {
    const p = assembleProfile(baseInput());
    expect(p.id).toBe('dana');
    expect(p.clientName).toBe('Northbeam');
    expect(p.lockedPhrases).toContain('FreightPilot');
    expect(p.tone.playfulSerious).toBe(4);
    expect(p.povQuotes).toEqual(['Usually I just call them']);
  });

  it('falls back from profile to client for maxWords and defaultMode', () => {
    expect(assembleProfile(baseInput()).maxWords).toBe(125);
    expect(assembleProfile(baseInput()).defaultMode).toBe('full');
    const overridden = baseInput();
    overridden.profile.maxWords = 90;
    overridden.profile.defaultMode = 'light';
    const p = assembleProfile(overridden);
    expect(p.maxWords).toBe(90);
    expect(p.defaultMode).toBe('light');
  });

  it('keeps embeddings only when present', () => {
    const p = assembleProfile(baseInput());
    expect(p.samples[0]?.embedding).toEqual([0.1, 0.2]);
    expect(p.samples[1]?.embedding).toBeUndefined();
  });

  it('round-trips a JSON profile through toRows and back', () => {
    const original = loadProfileFile('sample');
    const rows = toRows(original);
    const rebuilt = assembleProfile(rows);
    expect(rebuilt.senderName).toBe(original.senderName);
    expect(rebuilt.tone).toEqual(original.tone);
    expect(rebuilt.neverUses).toEqual(original.neverUses);
    expect(rebuilt.samples.length).toBe(original.samples.length);
    expect(rebuilt.povQuotes).toEqual(original.povQuotes);
  });
});
