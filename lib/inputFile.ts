// Parses the plain-text input format used by the CLI and the golden set:
//   Subject: <subject line>        (optional first line)
//   <blank line>
//   <body>
// A sequence is several emails separated by a line containing only "---".
import type { Draft } from './pipeline/types';

export function parseEmail(text: string): Draft {
  const t = text.replace(/\r\n?/g, '\n').replace(/^\uFEFF/, '').trim();
  const m = /^subject:[ \t]*(.*)\n+/i.exec(t);
  if (m) return { subject: m[1]!.trim(), body: t.slice(m[0].length).trim() };
  return { subject: '', body: t };
}

export function parseEmailFile(text: string): Draft[] {
  return text
    .replace(/\r\n?/g, '\n')
    .split(/\n-{3,}\n/)
    .map((s) => s.trim())
    .filter(Boolean)
    .map(parseEmail);
}
