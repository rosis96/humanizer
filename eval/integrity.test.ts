// Golden-set token integrity must be 100% (Phase 1 acceptance criterion). Runs offline.
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { checkIntegrity, loadGolden } from '../lib/eval/golden';
import { createDeps } from '../lib/pipeline/deps';
import { loadProfileFile } from '../lib/pipeline/profile';

const cases = loadGolden();
const deps = createDeps('offline');
const profile = loadProfileFile(join(process.cwd(), 'profiles', 'sample.json'));

describe('golden set', () => {
  it('has 30+ cases including sequences', () => {
    expect(cases.length).toBeGreaterThanOrEqual(30);
    expect(cases.filter((c) => c.steps.length > 1).length).toBeGreaterThanOrEqual(3);
  });

  it.each(cases.map((c) => [c.file, c] as const))('%s keeps every token intact', async (_f, c) => {
    const r = await checkIntegrity(c, profile, deps);
    expect(r.problems).toEqual([]);
  });
});
