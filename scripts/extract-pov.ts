// Run POV extraction for a profile's transcripts and cache the quotes in Postgres.
//   npm run extract-pov -- --profile-id <id>            # OpenAI extract model (needs a key)
//   npm run extract-pov -- --profile-id <id> --preset offline
//   npm run extract-pov -- --profile-id <id> --force    # ignore the cache and re-extract
// The cached quotes are then used automatically the next time that profile is humanized.
import { existsSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { getPreset, loadConfig } from '../lib/config';
import { getLlm } from '../lib/llm/registry';
import { extractPov, loadPovTemplate } from '../lib/pipeline/pov';
import { getCachedPov, profileTranscripts, savePov } from '../lib/db/repo';
import { loadProfile } from '../lib/db/repo';

if (existsSync('.env')) process.loadEnvFile('.env');

async function main(): Promise<void> {
  const { values } = parseArgs({ options: { 'profile-id': { type: 'string' }, preset: { type: 'string' }, force: { type: 'boolean', default: false }, max: { type: 'string' } } });
  const id = values['profile-id'];
  if (!id) {
    console.error('Usage: npm run extract-pov -- --profile-id <id> [--preset <name>] [--force] [--max <n>]');
    process.exit(1);
    return;
  }

  const profile = await loadProfile(id);
  const transcripts = await profileTranscripts(id);
  if (transcripts.length === 0) {
    console.log(`Profile ${id} (${profile.senderName}) has no transcript samples. Nothing to extract.`);
    return;
  }

  if (!values.force) {
    const cached = await getCachedPov(id, transcripts);
    if (cached) {
      console.log(`Cached POV for these transcripts (${cached.length} quotes). Use --force to re-extract.`);
      cached.forEach((q) => console.log(`  - ${q}`));
      return;
    }
  }

  const { preset } = getPreset(loadConfig(), values.preset);
  const llm = getLlm(preset.extract.provider, preset.extract.model);
  const template = loadPovTemplate();
  const max = values.max ? Number(values.max) : undefined;

  const { quotes, calls } = await extractPov(llm, preset.extract, template, { senderName: profile.senderName, transcripts, max });
  await savePov(id, transcripts, quotes, `${preset.extract.provider}/${preset.extract.model}`);

  const inTok = calls.reduce((s, c) => s + c.inputTokens, 0);
  const outTok = calls.reduce((s, c) => s + c.outputTokens, 0);
  console.log(`✓ Extracted ${quotes.length} POV quote(s) for ${profile.senderName} (${calls.length} call(s), ${inTok}+${outTok} tok):`);
  quotes.forEach((q) => console.log(`  - ${q}`));
}

main().then(
  () => process.exit(0),
  (e: unknown) => {
    console.error(`Extraction failed: ${e instanceof Error ? e.message : String(e)}`);
    process.exit(1);
  },
);
