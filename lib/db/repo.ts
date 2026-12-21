// Phase 2 repositories: the thin Prisma queries for clients, voice profiles, samples and POV
// caches. All row-to-domain mapping is delegated to the pure ./assemble module. This file imports
// the generated @prisma/client, so it is excluded from the base tsconfig (see tsconfig.db.json).
import { createHash } from 'node:crypto';
import type { EmbeddingProvider } from '../embeddings';
import type { VoiceProfile } from '../pipeline/types';
import { assembleProfile, toRows, type ClientRow, type ProfileRow, type SampleRow } from './assemble';
import { prisma } from './client';

export class ProfileNotFoundError extends Error {
  constructor(id: string) {
    super(`No voice profile with id "${id}"`);
    this.name = 'ProfileNotFoundError';
  }
}

/** Stable hash of a profile's transcript text, used as the POV cache key. */
export function transcriptHash(transcripts: string[]): string {
  return createHash('sha256').update(transcripts.map((t) => t.trim()).join('\n---\n')).digest('hex').slice(0, 16);
}

/** Load a full VoiceProfile (client + profile + samples + newest POV quotes) by profile id. */
export async function loadProfile(profileId: string): Promise<VoiceProfile> {
  const row = await prisma.voiceProfile.findUnique({
    where: { id: profileId },
    include: { client: true, samples: { orderBy: { createdAt: 'asc' } }, povExtracts: { orderBy: { createdAt: 'desc' }, take: 1 } },
  });
  if (!row) throw new ProfileNotFoundError(profileId);

  const client: ClientRow = {
    name: row.client.name,
    lockedPhrases: row.client.lockedPhrases,
    maxWords: row.client.maxWords,
    defaultMode: row.client.defaultMode,
    notes: row.client.notes,
  };
  const profile: ProfileRow = {
    id: row.id,
    senderName: row.senderName,
    warmAuthoritative: row.warmAuthoritative,
    formalConversational: row.formalConversational,
    straightforwardPolite: row.straightforwardPolite,
    playfulSerious: row.playfulSerious,
    readingLevelMin: row.readingLevelMin,
    readingLevelMax: row.readingLevelMax,
    sentenceLength: row.sentenceLength,
    firstPerson: row.firstPerson,
    contractions: row.contractions,
    signOff: row.signOff,
    usesPhrases: row.usesPhrases,
    neverUses: row.neverUses,
    facts: row.facts,
    maxWords: row.maxWords,
    maxWordsFollowUp: row.maxWordsFollowUp,
    defaultMode: row.defaultMode,
    notes: row.notes,
  };
  const samples: SampleRow[] = row.samples.map((s) => ({ type: s.type, text: s.text, isHoldout: s.isHoldout, embedding: s.embedding }));
  const povQuotes = row.povExtracts[0]?.quotes ?? [];
  return assembleProfile({ client, profile, samples, povQuotes });
}

/**
 * Upsert a client + voice profile + samples from a JSON VoiceProfile (used by the seed/import path).
 * The profile id is preserved so JSON files and DB rows share ids. Existing samples are replaced.
 */
export async function upsertProfileFromJson(p: VoiceProfile): Promise<string> {
  const rows = toRows(p);
  const client = await prisma.client.upsert({
    where: { name: rows.client.name },
    create: { name: rows.client.name, lockedPhrases: rows.client.lockedPhrases, maxWords: rows.client.maxWords ?? undefined, defaultMode: (rows.client.defaultMode as 'light' | 'full' | null) ?? undefined, notes: rows.client.notes ?? undefined },
    update: { lockedPhrases: rows.client.lockedPhrases, maxWords: rows.client.maxWords ?? undefined, defaultMode: (rows.client.defaultMode as 'light' | 'full' | null) ?? undefined, notes: rows.client.notes ?? undefined },
  });

  const data = {
    clientId: client.id,
    senderName: rows.profile.senderName,
    warmAuthoritative: rows.profile.warmAuthoritative,
    formalConversational: rows.profile.formalConversational,
    straightforwardPolite: rows.profile.straightforwardPolite,
    playfulSerious: rows.profile.playfulSerious,
    readingLevelMin: rows.profile.readingLevelMin,
    readingLevelMax: rows.profile.readingLevelMax,
    sentenceLength: rows.profile.sentenceLength,
    firstPerson: rows.profile.firstPerson,
    contractions: rows.profile.contractions,
    signOff: rows.profile.signOff ?? undefined,
    usesPhrases: rows.profile.usesPhrases,
    neverUses: rows.profile.neverUses,
    facts: rows.profile.facts,
    maxWords: rows.profile.maxWords ?? undefined,
    maxWordsFollowUp: rows.profile.maxWordsFollowUp ?? undefined,
    defaultMode: (rows.profile.defaultMode as 'light' | 'full' | null) ?? undefined,
    notes: rows.profile.notes ?? undefined,
  };
  await prisma.voiceProfile.upsert({ where: { id: rows.profile.id }, create: { id: rows.profile.id, ...data }, update: data });
  await prisma.voiceSample.deleteMany({ where: { profileId: rows.profile.id } });
  if (rows.samples.length) {
    await prisma.voiceSample.createMany({
      data: rows.samples.map((s) => ({ profileId: rows.profile.id, type: s.type as 'transcript' | 'email' | 'linkedin_post' | 'other', text: s.text, isHoldout: s.isHoldout, embedding: s.embedding })),
    });
  }
  return rows.profile.id;
}

/** Compute and store embeddings for any sample that has none. Returns how many were updated. */
export async function backfillSampleEmbeddings(profileId: string, embeddings: EmbeddingProvider): Promise<number> {
  const samples = await prisma.voiceSample.findMany({ where: { profileId } });
  const todo = samples.filter((s) => !s.embedding || s.embedding.length === 0);
  if (!todo.length) return 0;
  const res = await embeddings.embed(todo.map((s) => s.text));
  for (let i = 0; i < todo.length; i++) {
    await prisma.voiceSample.update({ where: { id: todo[i]!.id }, data: { embedding: res.vectors[i]! } });
  }
  return todo.length;
}

/** Return a cached POV extraction for these transcripts, or null if none is stored. */
export async function getCachedPov(profileId: string, transcripts: string[]): Promise<string[] | null> {
  const hit = await prisma.povExtract.findUnique({ where: { profileId_sourceHash: { profileId, sourceHash: transcriptHash(transcripts) } } });
  return hit ? hit.quotes : null;
}

/** Store a POV extraction keyed by the transcript hash (idempotent via upsert). */
export async function savePov(profileId: string, transcripts: string[], quotes: string[], model: string): Promise<void> {
  const sourceHash = transcriptHash(transcripts);
  await prisma.povExtract.upsert({
    where: { profileId_sourceHash: { profileId, sourceHash } },
    create: { profileId, sourceHash, quotes, model },
    update: { quotes, model },
  });
}

/** Collect a profile's transcript sample texts (the POV extraction source). */
export async function profileTranscripts(profileId: string): Promise<string[]> {
  const samples = await prisma.voiceSample.findMany({ where: { profileId, type: 'transcript' }, orderBy: { createdAt: 'asc' } });
  return samples.map((s) => s.text);
}
