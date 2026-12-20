// Stage 11: OK variants first by humanScore, then blocked ones by fewest failed gates.
export interface Rankable {
  status: 'ok' | 'blocked';
  humanScore: number;
  failedGates: number;
}

export function rankOrder<T extends Rankable>(items: T[]): T[] {
  return [...items].sort((a, b) => {
    if (a.status !== b.status) return a.status === 'ok' ? -1 : 1;
    if (a.status === 'blocked' && a.failedGates !== b.failedGates) return a.failedGates - b.failedGates;
    return b.humanScore - a.humanScore;
  });
}
