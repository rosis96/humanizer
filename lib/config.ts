// Loads config/models.yaml: model presets per pipeline step, thresholds and pricing.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parse } from 'yaml';
import { z } from 'zod';

const StepSchema = z.object({
  provider: z.string(),
  model: z.string(),
  temperature: z.number().min(0).max(2).nullable().default(null),
  enabled: z.boolean().optional(),
});
export type StepModel = z.infer<typeof StepSchema>;

const PresetSchema = z.object({
  description: z.string().optional(),
  rewrite: StepSchema,
  retry: StepSchema,
  extract: StepSchema,
  critique: StepSchema,
  embeddings: z.object({ provider: z.string(), model: z.string() }),
});
export type Preset = z.infer<typeof PresetSchema>;

const PipelineSchema = z.object({
  n: z.number().int().min(1).max(10),
  maxRetries: z.number().int().min(0).max(5),
  parseRetries: z.number().int().min(0).max(5),
  similarityMin: z.number().min(0).max(1),
  lengthTolerance: z.number().min(0).max(1),
  defaultMaxWordsStep1: z.number().int().positive(),
  burstinessMin: z.number().min(0),
  readabilitySlack: z.number().min(0),
});
export type PipelineSettings = z.infer<typeof PipelineSchema>;

const ConfigSchema = z.object({
  defaultPreset: z.string(),
  presets: z.record(z.string(), PresetSchema),
  pipeline: PipelineSchema,
  pricing: z.record(z.string(), z.object({ input: z.number(), output: z.number() })),
});
export type AppConfig = z.infer<typeof ConfigSchema>;

export function loadConfig(path = join(process.cwd(), 'config', 'models.yaml')): AppConfig {
  const parsed = ConfigSchema.safeParse(parse(readFileSync(path, 'utf8')));
  if (!parsed.success) throw new Error(`config/models.yaml is invalid: ${parsed.error.message}`);
  if (!parsed.data.presets[parsed.data.defaultPreset]) {
    throw new Error(`defaultPreset "${parsed.data.defaultPreset}" is not defined`);
  }
  return parsed.data;
}

export function getPreset(config: AppConfig, name?: string): { name: string; preset: Preset } {
  const key = name ?? process.env.HUMANIZER_PRESET ?? config.defaultPreset;
  const preset = config.presets[key];
  if (!preset) throw new Error(`Unknown preset "${key}". Available: ${Object.keys(config.presets).join(', ')}`);
  return { name: key, preset };
}
