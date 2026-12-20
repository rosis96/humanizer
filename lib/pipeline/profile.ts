// Voice profile schema. Phase 1 reads JSON files from profiles/; Phase 2 moves them to the DB
// without changing this shape.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { z } from 'zod';
import type { VoiceProfile } from './types';

const slider = z.number().int().min(1).max(5);

export const VoiceProfileSchema = z.object({
  id: z.string().min(1),
  clientName: z.string().min(1),
  senderName: z.string().min(1),
  lockedPhrases: z.array(z.string()).default([]),
  maxWords: z.number().int().positive().optional(),
  maxWordsFollowUp: z.number().int().positive().optional(),
  defaultMode: z.enum(['light', 'full']).optional(),
  tone: z.object({
    warmAuthoritative: slider,
    formalConversational: slider,
    straightforwardPolite: slider,
    playfulSerious: slider,
  }),
  readingLevel: z.object({ min: z.number(), max: z.number() }).default({ min: 6, max: 8 }),
  sentenceLength: z.enum(['short', 'mixed', 'long']).default('mixed'),
  firstPerson: z.boolean().default(true),
  contractions: z.boolean().default(true),
  signOff: z.string().optional(),
  usesPhrases: z.array(z.string()).default([]),
  neverUses: z.array(z.string()).default([]),
  facts: z.array(z.string()).default([]),
  samples: z
    .array(
      z.object({
        type: z.enum(['transcript', 'email', 'linkedin_post', 'other']),
        text: z.string().min(1),
        isHoldout: z.boolean().optional(),
        embedding: z.array(z.number()).optional(),
      }),
    )
    .default([]),
  povQuotes: z.array(z.string()).default([]),
  notes: z.string().optional(),
});

export function parseProfile(data: unknown): VoiceProfile {
  const r = VoiceProfileSchema.safeParse(data);
  if (!r.success) throw new Error(`Invalid voice profile: ${r.error.message}`);
  return r.data;
}

export function loadProfileFile(nameOrPath: string): VoiceProfile {
  const path = /[\\/]|\.json$/.test(nameOrPath) ? nameOrPath : join(process.cwd(), 'profiles', `${nameOrPath}.json`);
  return parseProfile(JSON.parse(readFileSync(path, 'utf8')));
}
