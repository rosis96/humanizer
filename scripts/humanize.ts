// CLI: npm run humanize -- --file email.txt --profile sample [--mode full|light] [--n 3]
//                          [--preset default|cheap|gpt5|offline] [--json] [--no-log]
//      npm run humanize -- --file email.txt --profile-id <dbId>   (load the profile from Postgres)
// A file with several emails separated by "---" lines runs as a sequence.
import { existsSync, readFileSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { parseEmailFile } from '../lib/inputFile';
import { createDeps } from '../lib/pipeline/deps';
import { humanize, humanizeSequence, type HumanizeOutput } from '../lib/pipeline/orchestrator';
import { loadProfileFile } from '../lib/pipeline/profile';
import type { Mode, RunReport, VoiceProfile } from '../lib/pipeline/types';
import { cleanupRunLogs, writeRunLog } from '../lib/runLog';

// The DB repo imports the generated @prisma/client and is excluded from the base tsconfig, so it is
// loaded at runtime only (and only when --profile-id is used). The variable specifier keeps tsc from
// resolving it during `npm run typecheck`; `npm run typecheck:db` checks it after `prisma generate`.
async function loadProfileFromDb(id: string): Promise<VoiceProfile> {
  const repoPath = '../lib/db/repo.ts';
  const repo = (await import(repoPath)) as { loadProfile(profileId: string): Promise<VoiceProfile> };
  return repo.loadProfile(id);
}

if (existsSync('.env')) process.loadEnvFile('.env');

const HELP = `Usage: npm run humanize -- --file <email.txt> (--profile <name|path.json> | --profile-id <dbId>) [options]

Options:
  --profile <name>    voice profile JSON from profiles/ (or a path to a .json file)
  --profile-id <id>   load the voice profile from Postgres instead (needs DATABASE_URL + prisma generate)
  --mode full|light   full = rewrite in voice (default from profile), light = fix tells, keep structure
  --n <number>        variants to generate (default from config, 3)
  --preset <name>     model preset from config/models.yaml (default, cheap, gpt5, offline)
  --json              print the full JSON report
  --no-log            don't write a run log to runs/
  -h, --help          show this help

Input file: optional "Subject: ..." first line, a blank line, then the body.
Separate sequence steps with a line containing only ---`;

const C = process.stdout.isTTY ? { g: '\x1b[32m', r: '\x1b[31m', y: '\x1b[33m', d: '\x1b[2m', b: '\x1b[1m', x: '\x1b[0m' } : { g: '', r: '', y: '', d: '', b: '', x: '' };

function printReport(report: RunReport, label: string) {
  console.log(`\n${C.b}══ ${label} ══${C.x}  status: ${report.status === 'ok' ? `${C.g}OK` : `${C.r}BLOCKED`}${C.x}`);
  if (report.sanitizeChanges.length) {
    console.log(`${C.d}Sanitized input: ${report.sanitizeChanges.map((c) => `${c.kind}×${c.count}`).join(', ')}${C.x}`);
  }
  for (const v of report.variants) {
    const tag = v.status === 'ok' ? `${C.g}OK${C.x}` : `${C.r}BLOCKED${C.x}`;
    console.log(`\n${C.b}#${v.rank}${C.x} ${tag}  humanScore ${C.b}${v.humanScore}${C.x}  retries ${v.retries}`);
    console.log(`${C.d}────────────────────────────────────────${C.x}`);
    if (v.subject) console.log(`Subject: ${v.subject}\n`);
    console.log(v.body);
    console.log(`${C.d}────────────────────────────────────────${C.x}`);
    for (const c of v.checks) {
      const mark = c.passed ? `${C.g}✓${C.x}` : c.kind === 'gate' ? `${C.r}✗${C.x}` : `${C.y}!${C.x}`;
      console.log(`  ${mark} ${c.kind === 'gate' ? 'gate' : 'soft'} ${c.id.padEnd(15)} ${C.d}${c.message}${C.x}`);
    }
    if (v.autofixes.length) {
      console.log(`  ${C.d}auto-fixes: ${v.autofixes.map((f) => f.ruleId).join(', ')}${C.x}`);
    }
    if (v.status === 'blocked') console.log(`  ${C.r}Blocked: ${v.blockedReasons.join(' | ')}${C.x}`);
  }
  const u = report.usage;
  console.log(
    `\n${C.d}model ${report.provider}/${report.model} · ${report.promptVersion} · ${report.rulesVersion} · ${report.tokenCount} tokens protected · ` +
      `${u.calls} calls · ${u.inputTokens}+${u.outputTokens} tok · $${u.costUsd.toFixed(4)} · ${(report.latencyMs / 1000).toFixed(1)}s` +
      (report.droppedCount ? ` · ${report.droppedCount} dropped` : '') +
      C.x,
  );
  for (const w of report.warnings) console.log(`${C.y}warning: ${w}${C.x}`);
}

async function main(): Promise<number> {
  const { values } = parseArgs({
    options: {
      file: { type: 'string', short: 'f' },
      profile: { type: 'string', short: 'p' },
      'profile-id': { type: 'string' },
      mode: { type: 'string', short: 'm' },
      n: { type: 'string' },
      preset: { type: 'string' },
      json: { type: 'boolean', default: false },
      'no-log': { type: 'boolean', default: false },
      help: { type: 'boolean', short: 'h', default: false },
    },
  });
  if (values.help || !values.file || (!values.profile && !values['profile-id'])) {
    console.log(HELP);
    return values.help ? 0 : 1;
  }
  if (values.mode && values.mode !== 'full' && values.mode !== 'light') throw new Error('--mode must be full or light');
  const n = values.n ? Number(values.n) : undefined;
  if (n !== undefined && (!Number.isInteger(n) || n < 1 || n > 10)) throw new Error('--n must be 1–10');

  const steps = parseEmailFile(readFileSync(values.file, 'utf8'));
  if (steps.length === 0) throw new Error(`${values.file} is empty`);
  const profile = values['profile-id'] ? await loadProfileFromDb(values['profile-id']) : loadProfileFile(values.profile!);
  const deps = createDeps(values.preset);
  const req = { profile, mode: values.mode as Mode | undefined, n };

  const outputs: HumanizeOutput[] =
    steps.length === 1 ? [await humanize({ ...req, draft: steps[0]! }, deps)] : await humanizeSequence(steps, req, deps);

  if (values.json) {
    console.log(JSON.stringify(outputs.length === 1 ? outputs[0]!.report : outputs.map((o) => o.report), null, 2));
  } else {
    outputs.forEach((o, i) => printReport(o.report, outputs.length === 1 ? `${profile.senderName} · ${deps.presetName}` : `Step ${i + 1} of ${outputs.length}`));
  }

  if (!values['no-log']) {
    cleanupRunLogs();
    const file = writeRunLog({
      source: 'cli',
      preset: deps.presetName,
      profileId: profile.id,
      input: steps,
      steps: outputs.map((o) => ({ report: o.report, prompt: o.prompt.messages, rawOutputs: o.rawOutputs })),
    });
    if (!values.json) console.log(`${C.d}run log: ${file}${C.x}`);
  }
  return outputs.every((o) => o.report.status === 'ok') ? 0 : 2;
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
