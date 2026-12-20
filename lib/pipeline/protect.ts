// Stage 2 (protect) and Stage 10 (restore). Every merge tag, spintax block, link, email,
// number and locked phrase is swapped for an opaque marker [[T1]], [[T2]], … so the LLM
// cannot change it. restore() refuses to run if any marker is missing, duplicated,
// malformed or invented.
import { InputError, PipelineError, type Draft, type TokenEntry, type TokenKind, type TokenMap } from './types';

export interface ProtectOptions {
  lockedPhrases?: string[];
  /** First marker number (used to give subject and body one shared numbering). */
  startAt?: number;
}

export interface ProtectResult {
  text: string;
  tokens: TokenMap;
  warnings: string[];
}

interface Span {
  start: number;
  end: number; // exclusive
  kind: TokenKind;
}

const MARKER_IN_INPUT = /\[\[\s*T\s*\d+\s*\]\]/i;

// ---------- detectors ----------

/** Index of the brace that closes the one at `open`, or -1 if unbalanced. */
function matchBrace(text: string, open: number): number {
  let depth = 0;
  for (let j = open; j < text.length; j++) {
    const c = text[j];
    if (c === '{') depth++;
    else if (c === '}') {
      depth--;
      if (depth === 0) return j;
    }
  }
  return -1;
}

function braceSpans(text: string, warnings: string[]): Span[] {
  const spans: Span[] = [];
  let i = 0;
  while (i < text.length) {
    if (text[i] !== '{') {
      i++;
      continue;
    }
    const end = matchBrace(text, i);
    if (end === -1) {
      warnings.push(`Unbalanced "{" at position ${i}: check merge tags and spintax.`);
      i++;
      continue;
    }
    const block = text.slice(i, end + 1);
    if (block.startsWith('{{') && block.endsWith('}}')) {
      // {{firstName}}, {{RANDOM | a | b}}, custom variables. The whole block is one token.
      spans.push({ start: i, end: end + 1, kind: block.includes('|') ? 'spintax' : 'merge_tag' });
      i = end + 1;
    } else if (block.includes('|')) {
      // {a|b|c}, nested allowed. The whole outer block is one token in v1.
      spans.push({ start: i, end: end + 1, kind: 'spintax' });
      i = end + 1;
    } else {
      i++;
    }
  }
  return spans;
}

function regexSpans(text: string, re: RegExp, kind: TokenKind, trimTrailing?: RegExp): Span[] {
  const spans: Span[] = [];
  for (const m of text.matchAll(re)) {
    let value = m[0];
    if (trimTrailing) value = value.replace(trimTrailing, '');
    if (!value) continue;
    const start = m.index ?? 0;
    spans.push({ start, end: start + value.length, kind });
  }
  return spans;
}

const EMAIL_RE = /\b[\w.+-]+@[\w-]+(?:\.[\w-]+)+\b/g;
const URL_RE = /\b(?:https?:\/\/|www\.)[^\s<>"'{}]+/gi;
const DOMAIN_RE =
  /\b(?:[a-z0-9-]+\.)+(?:com|io|co|ai|net|org|us|app|dev|so|me|ly|biz|info|tech|agency|xyz|cal\.com)\b(?:\/[^\s<>"'{}]*)?/gi;
const URL_TRAILING = /[.,;:!?)\]'"]+$/;

const UNIT =
  '(?:meetings?|calls?|demos?|leads?|days?|weeks?|months?|years?|yrs?|hours?|hrs?|minutes?|mins?|seconds?|' +
  'clients?|customers?|companies|accounts?|reps?|people|employees|deals?|appointments?|percent|users?|' +
  'locations?|emails?|replies|opportunities|million|billion|thousand|hundred|k|m|mm|b|bn|x)';
const NUM = String.raw`\d[\d,]*(?:\.\d+)?`;
const MONTH =
  '(?:Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|June?|July?|Aug(?:ust)?|Sep(?:t(?:ember)?)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)';
const NUMBER_RE = new RegExp(
  [
    String.raw`[$€£]\s?${NUM}(?:\s?(?:k|m|mm|b|bn|million|billion|thousand)\b)?\+?(?:\s?(?:-|–|to)\s?[$€£]?${NUM}(?:\s?(?:k|m|mm|b|bn)\b)?)?`,
    String.raw`\bQ[1-4](?:\s?'?\d{2,4}\b)?`,
    String.raw`\b${MONTH}\.?\s+\d{1,2}(?:st|nd|rd|th)?\b(?:,?\s+\d{4}\b)?`,
    String.raw`\b\d{1,2}\/\d{1,2}(?:\/\d{2,4})?\b`,
    String.raw`\b\d{1,2}(?::\d{2})?\s?(?:am|pm)\b`,
    String.raw`\b${NUM}(?:\s?(?:-|–|to)\s?${NUM})?(?:\s?%|\+|(?:x|k|mm|m|b|bn)\b)?(?:[\s-]${UNIT}\b)?`,
  ].join('|'),
  'gi',
);

function escapeRegex(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function lockedSpans(text: string, phrases: string[]): Span[] {
  const sorted = [...new Set(phrases.map((p) => p.trim()).filter(Boolean))].sort((a, b) => b.length - a.length);
  const spans: Span[] = [];
  for (const p of sorted) {
    const pre = /^\w/.test(p) ? '\\b' : '';
    const post = /\w$/.test(p) ? '\\b' : '';
    spans.push(...regexSpans(text, new RegExp(pre + escapeRegex(p) + post, 'gi'), 'locked_phrase'));
  }
  return spans;
}

function overlaps(a: Span, list: Span[]): boolean {
  return list.some((b) => a.start < b.end && b.start < a.end);
}

// ---------- protect ----------

export function protect(text: string, options: ProtectOptions = {}): ProtectResult {
  if (MARKER_IN_INPUT.test(text)) {
    throw new InputError('Input already contains a [[T#]] marker. Remove it before humanizing.');
  }
  const warnings: string[] = [];
  const accepted: Span[] = [];
  // Priority order: earlier detectors win any overlap.
  const groups: Span[][] = [
    braceSpans(text, warnings),
    regexSpans(text, EMAIL_RE, 'email'),
    regexSpans(text, URL_RE, 'url', URL_TRAILING),
    regexSpans(text, DOMAIN_RE, 'url', URL_TRAILING),
    lockedSpans(text, options.lockedPhrases ?? []),
    regexSpans(text, NUMBER_RE, 'number'),
  ];
  for (const group of groups) {
    for (const s of group) if (!overlaps(s, accepted)) accepted.push(s);
  }
  accepted.sort((a, b) => a.start - b.start);

  let id = options.startAt ?? 1;
  const tokens: TokenMap = [];
  let out = '';
  let cursor = 0;
  for (const s of accepted) {
    const marker = `[[T${id}]]`;
    tokens.push({ marker, id, value: text.slice(s.start, s.end), kind: s.kind });
    out += text.slice(cursor, s.start) + marker;
    cursor = s.end;
    id++;
  }
  out += text.slice(cursor);
  return { text: out, tokens, warnings };
}

// ---------- integrity check and restore ----------

export type MarkerIssueKind = 'missing' | 'duplicated' | 'malformed' | 'invented';

export interface MarkerIssue {
  kind: MarkerIssueKind;
  marker: string;
  found?: string;
  count?: number;
}

export class TokenIntegrityError extends PipelineError {
  constructor(public readonly issues: MarkerIssue[]) {
    super(`Token integrity failed: ${describeIssues(issues)}`, 'TOKEN_INTEGRITY', true);
    this.name = 'TokenIntegrityError';
  }
}

export function describeIssues(issues: MarkerIssue[]): string {
  return issues
    .map((i) => {
      switch (i.kind) {
        case 'missing':
          return `marker ${i.marker} was missing`;
        case 'duplicated':
          return `marker ${i.marker} appeared ${i.count} times (must be exactly once)`;
        case 'malformed':
          return `"${i.found}" is malformed (write it exactly as ${i.marker})`;
        case 'invented':
          return `marker ${i.marker} does not exist (do not add markers)`;
      }
    })
    .join('; ');
}

const VALID_MARKER = /^\[\[T(\d+)\]\]$/;
// Anything that looks like an attempt at a marker: [T1], [[ T1 ]], [[t1]], [[T1], T1]], 【T1】.
const MARKERISH = /\[{1,3}\s*[Tt]\s*\d+\s*\]{1,3}|(?<![[\w])[Tt]\d+\]{1,2}|【\s*[Tt]\s*\d+\s*】/g;

export function checkMarkers(text: string, tokens: TokenMap): MarkerIssue[] {
  const issues: MarkerIssue[] = [];
  const known = new Map(tokens.map((t) => [t.id, t]));
  const counts = new Map<number, number>();
  for (const m of text.matchAll(MARKERISH)) {
    const found = m[0];
    const valid = VALID_MARKER.exec(found);
    const num = Number((found.match(/\d+/) ?? ['0'])[0]);
    if (!valid) {
      issues.push({ kind: 'malformed', marker: known.has(num) ? `[[T${num}]]` : '[[T#]]', found });
      continue;
    }
    if (!known.has(num)) {
      issues.push({ kind: 'invented', marker: found });
      continue;
    }
    counts.set(num, (counts.get(num) ?? 0) + 1);
  }
  for (const t of tokens) {
    const c = counts.get(t.id) ?? 0;
    if (c > 1) issues.push({ kind: 'duplicated', marker: t.marker, count: c });
    else if (c === 0 && !issues.some((i) => i.kind === 'malformed' && i.marker === t.marker)) {
      issues.push({ kind: 'missing', marker: t.marker });
    }
  }
  return issues;
}

function replaceMarkers(text: string, tokens: TokenMap): string {
  const byId = new Map<number, TokenEntry>(tokens.map((t) => [t.id, t]));
  return text.replace(/\[\[T(\d+)\]\]/g, (m, n: string) => byId.get(Number(n))?.value ?? m);
}

/** Strict restore. Throws TokenIntegrityError on any problem. */
export function restore(text: string, tokens: TokenMap): string {
  const issues = checkMarkers(text, tokens);
  if (issues.length) throw new TokenIntegrityError(issues);
  return replaceMarkers(text, tokens);
}

/** Best-effort restore for scoring a candidate that already failed the token gate. Never ships. */
export function restoreLenient(text: string, tokens: TokenMap): string {
  return replaceMarkers(text, tokens);
}

// ---------- draft helpers (subject + body share one numbering) ----------

export function protectDraft(draft: Draft, options: ProtectOptions = {}): { draft: Draft; tokens: TokenMap; warnings: string[] } {
  const s = protect(draft.subject, options);
  const b = protect(draft.body, { ...options, startAt: (options.startAt ?? 1) + s.tokens.length });
  return { draft: { subject: s.text, body: b.text }, tokens: [...s.tokens, ...b.tokens], warnings: [...s.warnings, ...b.warnings] };
}

export function checkDraftMarkers(draft: Draft, tokens: TokenMap): MarkerIssue[] {
  return checkMarkers(`${draft.subject}\n${draft.body}`, tokens);
}

export function restoreDraft(draft: Draft, tokens: TokenMap): Draft {
  const issues = checkDraftMarkers(draft, tokens);
  if (issues.length) throw new TokenIntegrityError(issues);
  return { subject: replaceMarkers(draft.subject, tokens), body: replaceMarkers(draft.body, tokens) };
}

export function restoreDraftLenient(draft: Draft, tokens: TokenMap): Draft {
  return { subject: restoreLenient(draft.subject, tokens), body: restoreLenient(draft.body, tokens) };
}

/** Text with every marker removed: used by checks that must ignore protected content. */
export function stripMarkers(text: string): string {
  return text.replace(/\[\[T\d+\]\]/g, ' ');
}
