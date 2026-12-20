// Sentence and word helpers shared by validators and scorers.

const GREETING = /^(hi|hey|hello|dear|good (morning|afternoon|evening))\b[^.!?]{0,60}[,!]?$/i;

export function words(text: string): string[] {
  return text.split(/\s+/).filter((w) => /[\p{L}\p{N}\]]/u.test(w));
}

export function wordCount(text: string): number {
  return words(text).length;
}

/** Non-empty trimmed lines. */
export function lines(text: string): string[] {
  return text
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l.length > 0);
}

/** True for lines like "Hi {{firstName}}," or a short sign-off like "Best, Dan". */
export function isFrameLine(line: string): boolean {
  if (GREETING.test(line)) return true;
  const w = wordCount(line);
  return w <= 3 && !/[.!?]$/.test(line);
}

/**
 * Split body text into sentences. Each line break ends a sentence. Greeting and
 * sign-off lines are dropped when `skipFrame` is set (used by burstiness).
 */
export function sentences(text: string, skipFrame = false): string[] {
  const out: string[] = [];
  for (const line of lines(text)) {
    if (skipFrame && isFrameLine(line)) continue;
    const parts = line.split(/(?<=[.!?])\s+(?=["'(\[]?[\p{Lu}\p{N}[])/u);
    for (const p of parts) {
      const s = p.trim();
      if (s) out.push(s);
    }
  }
  return out;
}
