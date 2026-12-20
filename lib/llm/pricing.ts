export type PriceTable = Record<string, { input: number; output: number }>;

/** USD cost for one call. Unknown models cost 0 and return a warning so they get added. */
export function costFor(
  pricing: PriceTable,
  provider: string,
  model: string,
  inputTokens: number,
  outputTokens: number,
): { costUsd: number; known: boolean } {
  const p = pricing[`${provider}/${model}`] ?? pricing[`${provider}/${model.replace(/-\d{4}-\d{2}-\d{2}$/, '')}`];
  if (!p) return { costUsd: 0, known: false };
  return { costUsd: (inputTokens * p.input + outputTokens * p.output) / 1_000_000, known: true };
}
