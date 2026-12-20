// npm run eval:integrity [-- --preset offline|default] [--profile sample]
// Runs every golden case through the full pipeline and checks token integrity (target: 100%).
// Default preset is "offline" (mock shuffle LLM), so it is deterministic and free. Pass
// --preset default to check the live model too (costs money).
import { existsSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { checkIntegrity, loadGolden } from '../lib/eval/golden';
import { createDeps } from '../lib/pipeline/deps';
import { loadProfileFile } from '../lib/pipeline/profile';

if (existsSync('.env')) process.loadEnvFile('.env');

async function main(): Promise<number> {
  const { values } = parseArgs({ options: { preset: { type: 'string', default: 'offline' }, profile: { type: 'string', default: 'sample' } } });
  const deps = createDeps(values.preset);
  const profile = loadProfileFile(values.profile!);
  const cases = loadGolden();
  let passed = 0;
  let variants = 0;
  let blocked = 0;
  let cost = 0;
  for (const c of cases) {
    const r = await checkIntegrity(c, profile, deps);
    variants += r.variants;
    blocked += r.blockedVariants;
    cost += r.costUsd;
    if (r.passed) passed++;
    console.log(`${r.passed ? '✓' : '✗'} ${c.file.padEnd(36)} steps ${r.steps}  variants ${r.variants}  blocked ${r.blockedVariants}`);
    for (const p of r.problems) console.log(`    - ${p}`);
  }
  const rate = (passed / cases.length) * 100;
  console.log(`\nToken integrity: ${passed}/${cases.length} cases (${rate.toFixed(1)}%) · ${variants} variants checked · ${blocked} blocked · preset ${deps.presetName} · $${cost.toFixed(4)}`);
  return passed === cases.length ? 0 : 1;
}

main().then(
  (code) => {
    process.exitCode = code;
  },
  (e: unknown) => {
    console.error(`Error: ${e instanceof Error ? e.message : String(e)}`);
    process.exitCode = 1;
  },
);
