// Seed Postgres from the JSON voice profiles in profiles/ and backfill sample embeddings.
//   npm run db:seed                 # embeds with the default preset (OpenAI; needs a key)
//   npm run db:seed -- --preset offline   # embeds with the mock provider (no key, not semantic)
//   npm run db:seed -- --profile sample   # seed only one profile file
// Requires DATABASE_URL and a generated Prisma client (npm run db:up && npm run db:migrate first).
import { existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { getPreset, loadConfig } from '../lib/config';
import { getEmbeddings } from '../lib/embeddings';
import { loadProfileFile } from '../lib/pipeline/profile';
import { backfillSampleEmbeddings, upsertProfileFromJson } from '../lib/db/repo';

if (existsSync('.env')) process.loadEnvFile('.env');

async function main(): Promise<void> {
  const { values } = parseArgs({ options: { preset: { type: 'string' }, profile: { type: 'string' } } });
  const config = loadConfig();
  const { preset } = getPreset(config, values.preset);
  const embeddings = getEmbeddings(preset.embeddings.provider, preset.embeddings.model);

  const dir = join(process.cwd(), 'profiles');
  const names = values.profile ? [values.profile] : readdirSync(dir).filter((f) => f.endsWith('.json')).map((f) => f.replace(/\.json$/, ''));
  if (names.length === 0) {
    console.log('No profiles to seed.');
    return;
  }

  for (const name of names) {
    const profile = loadProfileFile(name);
    const id = await upsertProfileFromJson(profile);
    const embedded = await backfillSampleEmbeddings(id, embeddings);
    console.log(`✓ ${name} → profile ${id} (${profile.samples.length} samples, ${embedded} embedded with ${embeddings.name}/${embeddings.model})`);
  }
  console.log(`\nSeeded ${names.length} profile(s). Run with:  npm run humanize -- --file examples/email.txt --profile-id <id>`);
}

main().then(
  () => process.exit(0),
  (e: unknown) => {
    console.error(`Seed failed: ${e instanceof Error ? e.message : String(e)}`);
    process.exit(1);
  },
);
