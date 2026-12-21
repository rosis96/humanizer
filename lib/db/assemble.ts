// Pure assembly of a VoiceProfile (the shape the pipeline consumes) from database rows.
// Kept free of any @prisma/client import so it type-checks and unit-tests without a generated
// client or a live database. The thin Prisma queries live in ./repo and hand their rows here.
import { parseProfile } from '../pipeline/profile';
import type { Mode, SampleType, VoiceProfile } from '../pipeline/types';

export interface ClientRow {
  name: string;
  lockedPhrases: string[];
  maxWords: number | null;
  defaultMode: string | null;
  notes: string | null;
}

export interface ProfileRow {
  id: string;
  senderName: string;
  warmAuthoritative: number;
  formalConversational: number;
  straightforwardPolite: number;
  playfulSerious: number;
  readingLevelMin: number;
  readingLevelMax: number;
  sentenceLength: string;
  firstPerson: boolean;
  contractions: boolean;
  signOff: string | null;
  usesPhrases: string[];
  neverUses: string[];
  facts: string[];
  maxWords: number | null;
  maxWordsFollowUp: number | null;
  defaultMode: string | null;
  notes: string | null;
}

export interface SampleRow {
  type: string;
  text: string;
  isHoldout: boolean;
  embedding: number[];
}

export interface AssembleInput {
  client: ClientRow;
  profile: ProfileRow;
  samples: SampleRow[];
  /** Cached POV quotes for this profile (newest extraction). */
  povQuotes: string[];
}

function mode(v: string | null): Mode | undefined {
  return v === 'light' || v === 'full' ? v : undefined;
}

/**
 * Build the pipeline's VoiceProfile from client/profile/sample/POV rows and validate it with the
 * same zod schema the JSON loader uses, so DB-backed and file-backed profiles are identical in shape.
 * Client-level fields (locked phrases, max words, default mode) fall back from profile to client.
 */
export function assembleProfile(input: AssembleInput): VoiceProfile {
  const { client, profile, samples, povQuotes } = input;
  const data = {
    id: profile.id,
    clientName: client.name,
    senderName: profile.senderName,
    lockedPhrases: client.lockedPhrases,
    maxWords: profile.maxWords ?? client.maxWords ?? undefined,
    maxWordsFollowUp: profile.maxWordsFollowUp ?? undefined,
    defaultMode: mode(profile.defaultMode) ?? mode(client.defaultMode),
    tone: {
      warmAuthoritative: profile.warmAuthoritative,
      formalConversational: profile.formalConversational,
      straightforwardPolite: profile.straightforwardPolite,
      playfulSerious: profile.playfulSerious,
    },
    readingLevel: { min: profile.readingLevelMin, max: profile.readingLevelMax },
    sentenceLength: profile.sentenceLength,
    firstPerson: profile.firstPerson,
    contractions: profile.contractions,
    signOff: profile.signOff ?? undefined,
    usesPhrases: profile.usesPhrases,
    neverUses: profile.neverUses,
    facts: profile.facts,
    samples: samples.map((s) => ({
      type: s.type as SampleType,
      text: s.text,
      isHoldout: s.isHoldout,
      ...(s.embedding.length ? { embedding: s.embedding } : {}),
    })),
    povQuotes,
    notes: profile.notes ?? client.notes ?? undefined,
  };
  return parseProfile(data);
}

/**
 * Inverse of assembleProfile: split a JSON VoiceProfile into the rows the seed/import path writes.
 * Client-level fields are copied onto the client; everything else onto the profile.
 */
export function toRows(p: VoiceProfile): { client: ClientRow; profile: ProfileRow; samples: SampleRow[]; povQuotes: string[] } {
  return {
    client: {
      name: p.clientName,
      lockedPhrases: p.lockedPhrases,
      maxWords: p.maxWords ?? null,
      defaultMode: p.defaultMode ?? null,
      notes: p.notes ?? null,
    },
    profile: {
      id: p.id,
      senderName: p.senderName,
      warmAuthoritative: p.tone.warmAuthoritative,
      formalConversational: p.tone.formalConversational,
      straightforwardPolite: p.tone.straightforwardPolite,
      playfulSerious: p.tone.playfulSerious,
      readingLevelMin: p.readingLevel.min,
      readingLevelMax: p.readingLevel.max,
      sentenceLength: p.sentenceLength,
      firstPerson: p.firstPerson,
      contractions: p.contractions,
      signOff: p.signOff ?? null,
      usesPhrases: p.usesPhrases,
      neverUses: p.neverUses,
      facts: p.facts,
      maxWords: p.maxWords ?? null,
      maxWordsFollowUp: p.maxWordsFollowUp ?? null,
      defaultMode: p.defaultMode ?? null,
      notes: p.notes ?? null,
    },
    samples: p.samples.map((s) => ({ type: s.type, text: s.text, isHoldout: s.isHoldout ?? false, embedding: s.embedding ?? [] })),
    povQuotes: p.povQuotes,
  };
}
