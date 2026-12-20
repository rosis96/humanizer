// Stage 3: build the rewrite prompt from versioned templates in prompts/.
// Layer A = hard rules (from rules/), Layer B = voice spec, Layer C = exemplars, plus the POV block.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { ChatMessage } from '../llm/types';
import { rulesIn, type RuleSet } from '../rules/loader';
import type { Draft, Mode, TokenMap, ToneSliders, VoiceProfile, VoiceSample } from './types';

export interface PromptTemplates {
  version: string;
  rewrite: Record<Mode, { system: string; user: string; version: string }>;
  retry: { user: string; version: string };
}

function splitTemplate(raw: string): { system: string; user: string } {
  const sys = /=== SYSTEM ===\n([\s\S]*?)(?==== USER ===|$)/.exec(raw)?.[1] ?? '';
  const user = /=== USER ===\n([\s\S]*)$/.exec(raw)?.[1] ?? '';
  return { system: sys.trim(), user: user.trim() };
}

export function loadPromptTemplates(dir = join(process.cwd(), 'prompts'), version = 'v1'): PromptTemplates {
  const read = (name: string) => splitTemplate(readFileSync(join(dir, `${name}.${version}.md`), 'utf8'));
  return {
    version: `prompts-${version}`,
    rewrite: {
      full: { ...read('rewrite-full'), version: `rewrite-full.${version}` },
      light: { ...read('rewrite-light'), version: `rewrite-light.${version}` },
    },
    retry: { user: read('retry').user, version: `retry.${version}` },
  };
}

export function fill(template: string, vars: Record<string, string>): string {
  return template.replace(/<<(\w+)>>/g, (m, k: string) => {
    if (!(k in vars)) throw new Error(`Prompt template variable <<${k}>> has no value`);
    return vars[k]!;
  });
}

// ---------- Layer A: hard rules ----------

export function hardRulesText(rules: RuleSet, profile: VoiceProfile, tokens: TokenMap): string {
  const banned = rulesIn(rules, 'hard_banned').map((r) => `"${r.examples.match[0]}"`);
  const watch = rulesIn(rules, 'watchlist').map((r) => `"${r.examples.match[0]}"`);
  const structures = rulesIn(rules, 'structures').map((r) => `- ${r.fix_hint} (not: "${r.examples.match[0]}")`);
  const cold = rulesIn(rules, 'cold_email').map((r) => `"${r.examples.match[0]}"`);
  const markers = tokens.length
    ? `Text like [[T1]] is a placeholder for a merge tag, link, number or fixed phrase (this email has ${tokens.length}: [[T1]] to [[T${tokens.length}]]). Copy each one exactly once, exactly as written, where it fits the sentence. Never change, split, merge, translate or add placeholders.`
    : 'This email has no placeholders. Do not add any [[...]] text.';
  return [
    `- ${markers}`,
    '- Use only facts in the email or the profile. Add no numbers, statistics, percentages, dollar amounts, names, companies, case studies or stories.',
    '- Keep the call to action. If the original asks a question or asks for a next step, yours does too.',
    '- Keep the sender\'s certainty. "Usually" stays "usually" (or "most of the time"), "I think" stays hedged. Never upgrade to "always", "never" or "guaranteed".',
    '- Use periods, commas or parentheses. Never use em dashes (—) or double hyphens (--).',
    `- Say "is", "has" and "use", not "serves as", "boasts" and "utilize".`,
    `- Never write: ${banned.join(', ')}.`,
    `- Plain words beat fancy ones. Use at most one of these, once: ${watch.join(', ')}.`,
    `- No worn-out cold email lines: ${cold.join(', ')}.`,
    '- Sentence shapes to avoid:',
    ...structures,
    ...(profile.neverUses.length ? [`- ${profile.senderName} never says: ${profile.neverUses.map((p) => `"${p}"`).join(', ')}.`] : []),
  ].join('\n');
}

// ---------- Layer B: voice spec ----------

const SLIDERS: Array<[keyof ToneSliders, string, string]> = [
  ['warmAuthoritative', 'warm', 'authoritative'],
  ['formalConversational', 'formal', 'conversational'],
  ['straightforwardPolite', 'straightforward', 'polite'],
  ['playfulSerious', 'playful', 'serious'],
];

function sliderText(v: number, left: string, right: string): string {
  if (v === 3) return `balanced between ${left} and ${right}`;
  const side = v < 3 ? left : right;
  return `${v === 1 || v === 5 ? 'clearly' : 'leaning'} ${side}`;
}

export function voiceSpecText(p: VoiceProfile): string {
  const lenText = { short: 'mostly short, punchy sentences', mixed: 'a mix of very short and longer sentences', long: 'longer, flowing sentences' }[p.sentenceLength];
  return [
    `- Name: ${p.senderName}${p.clientName ? `, at ${p.clientName}` : ''}.`,
    `- Tone: ${SLIDERS.map(([k, l, r]) => sliderText(p.tone[k], l, r)).join('; ')}.`,
    `- Reading level: grade ${p.readingLevel.min}–${p.readingLevel.max}. Short common words.`,
    `- Sentences: ${lenText}.`,
    `- ${p.firstPerson ? 'Writes in first person ("I", "we").' : 'Avoids first person.'} ${p.contractions ? 'Uses contractions (it\'s, we\'re, don\'t).' : 'Does not use contractions.'}`,
    ...(p.signOff ? [`- Signs off as: "${p.signOff}".`] : []),
    ...(p.usesPhrases.length ? [`- Phrases they actually use (use one only if it fits naturally): ${p.usesPhrases.map((x) => `"${x}"`).join(', ')}.`] : []),
    ...(p.facts.length ? [`- Facts they may state: ${p.facts.join(' ')}`] : []),
  ].join('\n');
}

// ---------- Layer C: exemplars ----------

/**
 * Phase 1 selector: non-holdout, non-transcript samples, picking a spread of types and lengths
 * so the model copies the voice, not one format. Phase 2 replaces this with max-min embedding distance.
 */
export function selectExemplars(samples: VoiceSample[], max = 4): VoiceSample[] {
  const pool = samples.filter((s) => !s.isHoldout && s.type !== 'transcript');
  const byType = new Map<string, VoiceSample[]>();
  for (const s of pool) byType.set(s.type, [...(byType.get(s.type) ?? []), s]);
  for (const list of byType.values()) list.sort((a, b) => a.text.length - b.text.length);
  const picked: VoiceSample[] = [];
  // Round-robin across types, alternating shortest/longest within a type.
  let round = 0;
  while (picked.length < max && picked.length < pool.length) {
    for (const list of byType.values()) {
      if (picked.length >= max) break;
      const idx = round % 2 === 0 ? Math.floor(round / 2) : list.length - 1 - Math.floor(round / 2);
      const s = list[idx];
      if (s && !picked.includes(s)) picked.push(s);
    }
    round++;
    if (round > pool.length * 2) break;
  }
  return picked;
}

export function exemplarsText(samples: VoiceSample[]): string {
  if (samples.length === 0) return '(No samples yet. Follow the voice description above.)';
  return samples.map((s, i) => `<sample ${i + 1} type="${s.type}">\n${s.text.trim()}\n</sample>`).join('\n\n');
}

// ---------- POV block ----------

export function povText(p: VoiceProfile): string {
  if (p.povQuotes.length === 0) return '';
  return [
    `# What ${p.senderName} actually thinks, in their own words`,
    'Pulled from their calls and posts. Let these opinions and this way of talking shape the email. Keep their hedges and doubts: if they say "usually" or "I could be wrong", do not make them sound more certain than this.',
    ...p.povQuotes.map((q) => `- "${q}"`),
  ].join('\n');
}

// ---------- assembly ----------

export interface BuildPromptInput {
  mode: Mode;
  draft: Draft; // protected
  tokens: TokenMap;
  profile: VoiceProfile;
  rules: RuleSet;
  n: number;
  wordRange: { min: number; max: number };
  /** Already-rewritten earlier steps of a sequence, restored to plain text. */
  previousSteps?: Draft[];
}

export interface BuiltPrompt {
  messages: ChatMessage[];
  version: string;
}

function sequenceText(prev?: Draft[]): string {
  if (!prev || prev.length === 0) return '';
  const steps = prev.map((d, i) => `<step ${i + 1}>\nSubject: ${d.subject}\n${d.body}\n</step>`).join('\n');
  return `This is step ${prev.length + 1} of a sequence. Earlier steps, already sent by the same person:\n${steps}\nWrite this one so it clearly comes from the same person, without repeating their lines.\n\n`;
}

export function buildRewritePrompt(t: PromptTemplates, input: BuildPromptInput): BuiltPrompt {
  const tpl = t.rewrite[input.mode];
  const vars = {
    sender_name: input.profile.senderName,
    hard_rules: hardRulesText(input.rules, input.profile, input.tokens),
    voice_spec: voiceSpecText(input.profile),
    pov_block: povText(input.profile),
    exemplars: exemplarsText(selectExemplars(input.profile.samples)),
    sequence_context: sequenceText(input.previousSteps),
    subject: input.draft.subject,
    body: input.draft.body,
    n: String(input.n),
    word_range: `${input.wordRange.min}–${input.wordRange.max} words`,
  };
  return {
    version: tpl.version,
    messages: [
      { role: 'system', content: fill(tpl.system, vars).replace(/\n{3,}/g, '\n\n') },
      { role: 'user', content: fill(tpl.user, vars) },
    ],
  };
}

export function buildRetryPrompt(
  t: PromptTemplates,
  base: BuiltPrompt,
  input: { original: Draft; previous: Draft; feedback: string; wordRange: { min: number; max: number } },
): ChatMessage[] {
  const user = fill(t.retry.user, {
    feedback: input.feedback,
    previous_subject: input.previous.subject,
    previous_body: input.previous.body,
    subject: input.original.subject,
    body: input.original.body,
    word_range: `${input.wordRange.min}–${input.wordRange.max} words`,
  });
  return [base.messages[0]!, { role: 'user', content: user }];
}
