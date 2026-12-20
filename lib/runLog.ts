// Run logs: prompts and outputs saved for debugging, deleted after RUN_LOG_RETENTION_DAYS.
// Phase 2 moves these into the Run/Variant tables; the retention rule stays.
import { mkdirSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { randomBytes } from 'node:crypto';

export function runLogDir(): string {
  return process.env.RUN_LOG_DIR || join(process.cwd(), 'runs');
}

export function retentionDays(): number {
  const n = Number(process.env.RUN_LOG_RETENTION_DAYS ?? 90);
  return Number.isFinite(n) && n > 0 ? n : 90;
}

export function writeRunLog(entry: Record<string, unknown>, dir = runLogDir()): string {
  mkdirSync(dir, { recursive: true });
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const file = join(dir, `${stamp}-${randomBytes(3).toString('hex')}.json`);
  writeFileSync(file, JSON.stringify({ loggedAt: new Date().toISOString(), ...entry }, null, 2));
  return file;
}

/** Deletes run logs older than the retention window. Returns how many were removed. */
export function cleanupRunLogs(dir = runLogDir(), days = retentionDays(), now = Date.now()): number {
  let removed = 0;
  let files: string[];
  try {
    files = readdirSync(dir);
  } catch {
    return 0;
  }
  const cutoff = now - days * 86_400_000;
  for (const f of files) {
    if (!f.endsWith('.json')) continue;
    const p = join(dir, f);
    if (statSync(p).mtimeMs < cutoff) {
      rmSync(p);
      removed++;
    }
  }
  return removed;
}
