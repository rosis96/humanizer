// Builds pipeline dependencies from config/models.yaml for a named preset.
import { getPreset, loadConfig, type AppConfig } from '../config';
import { getEmbeddings } from '../embeddings';
import { getLlm } from '../llm/registry';
import { loadRules } from '../rules/loader';
import type { HumanizeDeps } from './orchestrator';
import { loadPromptTemplates } from './promptBuilder';

export function createDeps(presetName?: string, config: AppConfig = loadConfig(), promptVersion = 'v1'): HumanizeDeps & { presetName: string } {
  const { name, preset } = getPreset(config, presetName);
  return {
    presetName: name,
    config,
    preset,
    rewriteLlm: getLlm(preset.rewrite.provider, preset.rewrite.model),
    retryLlm: getLlm(preset.retry.provider, preset.retry.model),
    embeddings: getEmbeddings(preset.embeddings.provider, preset.embeddings.model),
    rules: loadRules({ provider: preset.rewrite.provider, model: preset.rewrite.model }),
    templates: loadPromptTemplates(undefined, promptVersion),
  };
}
