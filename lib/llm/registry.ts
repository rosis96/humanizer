// Picks an adapter by provider name from config. Anthropic, Gemini and OpenRouter adapters
// arrive in Phase 2; the interface is the same.
import { MockLlm } from './mock';
import { OpenAiProvider } from './openai';
import { LlmConfigError, type LlmProvider } from './types';

const cache = new Map<string, LlmProvider>();

export function getLlm(provider: string, model: string): LlmProvider {
  if (provider === 'mock') return MockLlm.forModel(model);
  const hit = cache.get(provider);
  if (hit) return hit;
  let p: LlmProvider;
  switch (provider) {
    case 'openai':
      p = new OpenAiProvider();
      break;
    case 'anthropic':
    case 'gemini':
    case 'openrouter':
      throw new LlmConfigError(`The ${provider} adapter is planned for Phase 2. Use an openai or mock preset for now.`);
    default:
      throw new LlmConfigError(`Unknown LLM provider "${provider}"`);
  }
  cache.set(provider, p);
  return p;
}
