// npm run rules:lint: validates every rules YAML file (schema, regex, duplicate ids) and
// checks that each rule matches its own `examples.match` and not its `examples.nomatch`.
import { readdirSync } from 'node:fs';
import { join } from 'node:path';
import { lintExamples, loadRules, RuleConfigError } from '../lib/rules/loader';

function main(): number {
  const dir = join(process.cwd(), 'rules');
  const modelFiles = readdirSync(join(dir, 'models')).filter((f) => f.endsWith('.yaml'));
  let failed = false;
  // Base rules alone, then base + each model file (catches id clashes per model).
  const targets: Array<{ label: string; provider?: string; model?: string }> = [{ label: 'base' }];
  for (const f of modelFiles) {
    const name = f.replace(/\.yaml$/, '');
    const dash = name.indexOf('-');
    targets.push({ label: `models/${f}`, provider: name.slice(0, dash), model: name.slice(dash + 1) });
  }
  for (const t of targets) {
    try {
      const set = loadRules({ dir, provider: t.provider, model: t.model });
      if (t.model && !set.files.some((f) => f.startsWith('models/'))) {
        console.error(`✗ ${t.label}: file name does not round-trip to provider/model`);
        failed = true;
        continue;
      }
      const problems = lintExamples(set);
      if (problems.length) {
        failed = true;
        console.error(`✗ ${t.label}:`);
        for (const p of problems) console.error(`  - ${p}`);
      } else {
        console.log(`✓ ${t.label}: ${set.rules.length} rules OK (${set.version})`);
      }
    } catch (e) {
      failed = true;
      console.error(`✗ ${t.label}: ${e instanceof RuleConfigError ? e.message : String(e)}`);
    }
  }
  return failed ? 1 : 0;
}

process.exitCode = main();
