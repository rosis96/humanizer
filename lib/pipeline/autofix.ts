// Stage 5: deterministic fixes code can make without the LLM. Runs on protected text, so
// [[T#]] markers are never touched (no rule pattern can match them). Every fix is logged.
import { findMatches, type CompiledRule } from '../rules/loader';
import type { AutoFixEntry } from './types';

export interface AutoFixResult {
  text: string;
  fixes: AutoFixEntry[];
  /** Dashes the heuristics could not place safely. They stay in and the em-dash check flags a retry. */
  emDashUnsure: number;
}

const DASH = /\s*(?:—|--|(?<=\s)–(?=\s))\s*/g;
const CLAUSE_START = /^(?:I|we|you|they|it|that|this|he|she|there|our|your|my|most|no|nobody|everyone|which|so)\b/i;

function matchCase(replacement: string, original: string): string {
  if (!replacement) return replacement;
  const first = original[0] ?? '';
  if (first === first.toUpperCase() && first !== first.toLowerCase()) {
    return replacement[0]!.toUpperCase() + replacement.slice(1);
  }
  return replacement;
}

function capitalize(s: string): string {
  const i = s.search(/\p{L}/u);
  if (i < 0) return s;
  return s.slice(0, i) + s[i]!.toUpperCase() + s.slice(i + 1);
}

function fixSentenceDashes(sentence: string, fixes: AutoFixEntry[]): { text: string; unsure: number } {
  const dashes = [...sentence.matchAll(DASH)];
  if (dashes.length === 0) return { text: sentence, unsure: 0 };

  // A pair in one sentence is a parenthetical: "Our team — about a dozen people — runs it."
  if (dashes.length === 2) {
    const out = sentence.replace(DASH, ', ');
    fixes.push({ ruleId: 'em-dash-pair', before: sentence, after: out });
    return { text: out, unsure: 0 };
  }
  if (dashes.length > 2) return { text: sentence, unsure: dashes.length };

  const m = dashes[0]!;
  const start = m.index ?? 0;
  const before = sentence.slice(0, start);
  const after = sentence.slice(start + m[0].length);
  // Leading bullet or trailing dash: no safe rewrite.
  if (!before.trim() || !after.trim() || /^[.!?,;:]/.test(after)) return { text: sentence, unsure: 1 };

  const afterWords = after.trim().split(/\s+/).length;
  let out: string;
  if (CLAUSE_START.test(after) && afterWords > 3) {
    const end = /[.!?]$/.test(before.trim()) ? '' : '.';
    out = `${before.trimEnd()}${end} ${capitalize(after)}`;
  } else {
    out = `${before.trimEnd()}, ${after}`;
  }
  fixes.push({ ruleId: 'em-dash', before: sentence, after: out });
  return { text: out, unsure: 0 };
}

function fixDashes(text: string, fixes: AutoFixEntry[]): { text: string; unsure: number } {
  let unsure = 0;
  const lines = text.split('\n').map((line) => {
    if (!DASH.test(line)) return line;
    DASH.lastIndex = 0;
    const parts = line.split(/(?<=[.!?])\s+/);
    return parts
      .map((p) => {
        const r = fixSentenceDashes(p, fixes);
        unsure += r.unsure;
        return r.text;
      })
      .join(' ');
  });
  return { text: lines.join('\n'), unsure };
}

function tidy(text: string): string {
  return text
    .split('\n')
    .map((l) =>
      l
        .replace(/ {2,}/g, ' ')
        .replace(/ +([,.;:!?])/g, '$1')
        .replace(/,\s*([,.!?])/g, '$1')
        .replace(/^\s*[,;]\s*/, '')
        .trim(),
    )
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

export function autofix(text: string, substitutions: CompiledRule[]): AutoFixResult {
  const fixes: AutoFixEntry[] = [];
  let t = text;

  const straight = t.replace(/[\u2018\u2019\u201A\u201B]/g, "'").replace(/[\u201C\u201D\u201E\u201F]/g, '"');
  if (straight !== t) {
    fixes.push({ ruleId: 'curly-quotes', before: '“ ” ‘ ’', after: `" '` });
    t = straight;
  }

  for (const rule of substitutions) {
    if (findMatches(rule, t).length === 0) continue;
    rule.re.lastIndex = 0;
    t = t.replace(rule.re, (...args: unknown[]) => {
      const match = args[0] as string;
      const groups = args.slice(1, -2) as Array<string | undefined>;
      const rep = (rule.replacement ?? '').replace(/\$(\d)/g, (_, n: string) => groups[Number(n) - 1] ?? '');
      const after = matchCase(rep, match);
      fixes.push({ ruleId: rule.id, before: match, after });
      return after;
    });
  }

  const dash = fixDashes(t, fixes);
  t = tidy(dash.text);
  return { text: t, fixes, emDashUnsure: (t.match(DASH) ?? []).length };
}
