// Phase 2 acceptance (spec §10): the same input with two different voice profiles must produce
// materially different prompts (so the model writes in two different voices), and a hedged profile's
// certainty must be carried into the prompt. We assert this at the prompt-construction layer so it
// is deterministic and offline; the mock model cannot itself demonstrate voice.
import { describe, expect, it } from 'vitest';
import { MockEmbeddings } from '../embeddings';
import { loadRules } from '../rules/loader';
import { buildRewritePrompt, loadPromptTemplates } from './promptBuilder';
import { parseProfile } from './profile';
import type { Draft, VoiceProfile } from './types';

const templates = loadPromptTemplates();
const rules = loadRules({ provider: 'openai', model: 'gpt-4.1' });
const emb = new MockEmbeddings();

const draft: Draft = { subject: 'quick idea', body: 'We help brokers cut manual calls. Open to a chat?' };

function profile(over: Partial<VoiceProfile>): VoiceProfile {
  return parseProfile({
    id: over.id ?? 'p',
    clientName: 'Acme',
    senderName: over.senderName ?? 'Sam',
    tone: over.tone ?? { warmAuthoritative: 3, formalConversational: 3, straightforwardPolite: 3, playfulSerious: 3 },
    ...over,
  });
}

function systemPrompt(p: VoiceProfile): string {
  return buildRewritePrompt(templates, { mode: 'full', draft, tokens: [], profile: p, rules, n: 3, wordRange: { min: 40, max: 120 } }).messages[0]!.content;
}

function withEmb(type: 'email' | 'linkedin_post', text: string) {
  return { type, text, embedding: emb.vector(text) };
}

describe('two profiles, one input', () => {
  const warmPlayful = profile({
    id: 'dana',
    senderName: 'Dana',
    tone: { warmAuthoritative: 1, formalConversational: 5, straightforwardPolite: 1, playfulSerious: 1 },
    contractions: true,
    usesPhrases: ['honestly', 'no pressure'],
    povQuotes: ['Usually the problem is follow-up, not leads'],
    samples: [withEmb('email', 'hey! loved what you shared about dispatch, made me grin'), withEmb('linkedin_post', 'remote teams win on trust and tiny async wins daily')],
  });

  const formalAuthoritative = profile({
    id: 'victor',
    senderName: 'Victor',
    tone: { warmAuthoritative: 5, formalConversational: 1, straightforwardPolite: 5, playfulSerious: 5 },
    contractions: false,
    usesPhrases: ['to be direct', 'the data shows'],
    povQuotes: ['Operators always underestimate switching costs'],
    samples: [withEmb('email', 'Per our analysis, carrier utilization improved materially last quarter'), withEmb('linkedin_post', 'Discipline in pipeline review separates the top decile of firms')],
  });

  it('produces noticeably different system prompts', () => {
    const a = systemPrompt(warmPlayful);
    const b = systemPrompt(formalAuthoritative);
    expect(a).not.toEqual(b);
    // Each prompt reflects its own voice spec and exemplars.
    expect(a).toContain('Dana');
    expect(a).toContain('honestly');
    expect(a).toContain('clearly warm');
    expect(b).toContain('Victor');
    expect(b).toContain('the data shows');
    expect(b).toContain('clearly authoritative');
    expect(b).toContain('Does not use contractions');
  });

  it('carries each profile hedged POV, instructing certainty be preserved', () => {
    const a = systemPrompt(warmPlayful);
    expect(a).toContain('Usually the problem is follow-up');
    expect(a).toMatch(/Keep their hedges/i);
    expect(a).not.toContain('Operators always underestimate'); // the other profile's POV must not leak
  });
});
