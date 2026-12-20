import { z } from 'zod';

export const CATEGORIES = ['hard_banned', 'watchlist', 'substitutions', 'structures', 'cold_email'] as const;
export type Category = (typeof CATEGORIES)[number];

export const RuleSchema = z
  .object({
    id: z.string().regex(/^[a-z0-9][a-z0-9-]*$/, 'id must be kebab-case'),
    /** phrase: literal text, case-insensitive, word-bounded. "[X]" is a 1–3 word wildcard. regex: JS regex source. */
    type: z.enum(['phrase', 'regex']).default('phrase'),
    pattern: z.string().min(1),
    /** Extra regex flags (i, m, s, u). "g" is always added. Phrases are always case-insensitive. */
    flags: z
      .string()
      .regex(/^[imsu]*$/)
      .optional(),
    severity: z.enum(['block', 'warn']),
    reason: z.string().min(1),
    fix_hint: z.string().min(1),
    /** substitutions only: replacement text ("" deletes). Supports $1-style groups. */
    replacement: z.string().optional(),
    /** cold_email only: where in the email the rule applies. */
    position: z.enum(['opener', 'closer', 'any']).optional(),
    /** Only counts as a hit when it matches at least this many times (e.g. repeated triplets). */
    min_count: z.number().int().min(1).optional(),
    examples: z.object({
      match: z.array(z.string()).min(1),
      nomatch: z.array(z.string()).min(1),
    }),
  })
  .strict();

export type Rule = z.infer<typeof RuleSchema>;

export const RuleFileSchema = z
  .object({
    version: z.number().int().min(1),
    description: z.string().optional(),
    rules: z.array(RuleSchema),
  })
  .strict();

/** rules/models/<provider>-<model>.yaml: extra per-model tells, grouped by category. */
export const ModelRuleFileSchema = z
  .object({
    version: z.number().int().min(1),
    model: z.string(),
    description: z.string().optional(),
    hard_banned: z.array(RuleSchema).optional(),
    watchlist: z.array(RuleSchema).optional(),
    substitutions: z.array(RuleSchema).optional(),
    structures: z.array(RuleSchema).optional(),
    cold_email: z.array(RuleSchema).optional(),
  })
  .strict();
