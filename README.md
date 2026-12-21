# RevCadence Copy Humanizer

Rewrites AI-drafted cold emails so they read like a specific real person wrote them, while every merge tag, spintax block, link, number, locked phrase and claim comes through byte-identical.

**The LLM writes, the code enforces.** Every candidate goes through deterministic auto-fixes, hard gates and a soft `humanScore`, with up to 3 targeted retries. Anything that still fails a hard gate is dropped or shown as **BLOCKED**, never shipped quietly.

> Status: **Phase 1 (core pipeline, CLI)** and **Phase 2 (Postgres, voice profiles, diverse exemplars, POV extraction)** are done. Phase 3 (web UI, Railway) and Phase 4 (eval loop) come next. Providers are OpenAI-only for now (the interface is ready for Anthropic/Gemini/OpenRouter).

## Setup (Windows, PowerShell)

Requires Node.js 20.12+ (24 recommended).

```powershell
cd "C:\path\to\ai humanizer"
npm install
Copy-Item .env.example .env
notepad .env        # set OPENAI_API_KEY=sk-...
```

Without a key you can still run everything with the `offline` preset, which uses a mock model and costs nothing.

## Humanize an email

```powershell
# Real model (needs OPENAI_API_KEY)
npm run humanize -- --file examples/email.txt --profile sample

# Offline, no key, no cost (mock model just echoes and shuffles, so it shows the checks, not real rewrites)
npm run humanize -- --file examples/email.txt --profile sample --preset offline

# A sequence: steps separated by a line containing only ---
npm run humanize -- --file examples/sequence.txt --profile sample

# Options
npm run humanize -- --file email.txt --profile sample --mode light --n 5 --preset cheap --json
```

Input file format:

```
Subject: {{firstName}}, idea for {{companyName}}

Hi {{firstName}},
...
```

Output: ranked variants with subject, body, `humanScore`, every check (✓ passed, ✗ failed gate, ! soft warning), auto-fixes applied, retries, model, prompt and rules versions, tokens and cost. Exit code is `0` when all steps are OK and `2` when anything is BLOCKED.

Each run writes a log (prompt, raw model output, report) to `runs/` (gitignored). Logs older than `RUN_LOG_RETENTION_DAYS` (default 90) are deleted on the next run, or with `npm run runs:cleanup`.

## Database and voice profiles (Phase 2)

Voice profiles, samples and POV caches live in Postgres. Locally that's Docker; on Railway it's the managed Postgres.

```powershell
npm run db:up          # start Postgres (docker compose)
npm run db:generate    # generate the Prisma client
npm run db:migrate     # create the schema
npm run db:seed        # import profiles/*.json into the DB (and embed samples)
# offline, no key: npm run db:seed -- --preset offline

# Humanize using a DB profile instead of a JSON file:
npm run humanize -- --file examples/email.txt --profile-id <id>
```

`db:seed` prints each profile's id. `--profile` (JSON file) and `--profile-id` (DB) are interchangeable; both validate through the same schema.

**Diverse exemplars.** When samples carry embeddings, the prompt builder picks the 2–4 most *different* samples by embedding distance (farthest-first), so the model copies the voice, not one topic. Without embeddings it falls back to the Phase 1 round-robin.

**POV extraction.** Pull a person's opinions, hedges and stories from their transcript samples and cache them:

```powershell
npm run extract-pov -- --profile-id <id>          # uses the OpenAI extract model
npm run extract-pov -- --profile-id <id> --force  # ignore the cache and re-extract
```

The cached quotes are then fed into every rewrite for that profile, with an instruction to preserve their certainty ("usually" never becomes "always"). Hand-written `povQuotes` in a JSON profile still work as a fallback.

> The Prisma-backed `lib/db/` layer needs a generated client, so `npm run typecheck` (base) skips it; run `npm run typecheck:db` (or `npm run ci:db`) after `npm run db:generate` to check it. The pure row↔profile mapping in `lib/db/assemble.ts` is covered by the normal tests.

## Environment variables

| Variable | Required | Default | Purpose |
|---|---|---|---|
| `OPENAI_API_KEY` | for real runs | | OpenAI key for rewrites and embeddings. Never logged. |
| `HUMANIZER_PRESET` | no | `default` | Preset used when `--preset` is not given |
| `RUN_LOG_DIR` | no | `runs` | Where run logs are written |
| `RUN_LOG_RETENTION_DAYS` | no | `90` | Days to keep run logs |
| `DATABASE_URL` | for DB profiles | | Postgres connection (matches `docker-compose.yml`; the managed URL on Railway) |

## Model presets

Defined in `config/models.yaml`, with a model per step (rewrite, retry, extract, critique, embeddings):

| Preset | Rewrite model | Notes |
|---|---|---|
| `default` | `gpt-4.1` (temp 0.9) | Recommended |
| `cheap` | `gpt-4.1-mini` | Bulk drafts |
| `gpt5` | `gpt-5.2` | Reasoning model, so no temperature control |
| `offline` | mock | Tests, demos and CI |

Thresholds (similarity 0.85, ±20% length, 125-word step-1 cap, burstiness, retries) and per-model prices are in the same file. **Check the prices against OpenAI's pricing page** and update them when they change.

## Tests and evals

```powershell
npm test                 # unit + integration tests (offline, mock LLM)
npm run typecheck
npm run lint
npm run rules:lint       # validates rule YAML and checks every rule's examples
npm run eval:integrity   # golden set through the full pipeline; token integrity must be 100%
npm run eval:integrity -- --preset default   # same against the live model (costs money)
npm run ci               # everything CI runs
```

The golden set is in `eval/golden/*.json`: 33 realistic fake emails and sequences covering merge tags, nested spintax, Instantly `{{RANDOM}}`, links, numbers, locked phrases, hedges, sanitize cases and sequences. Replace them with real anonymized emails over time. The full metrics eval (`npm run eval -- --model X --prompt vN`) comes in Phase 4.

## How to add a rule

1. Pick the file in `rules/`:
   - `hard_banned.yaml`: zero tolerance; any hit fails a hard gate
   - `watchlist.yaml`: OK once; fails when one word repeats or 3+ different ones appear
   - `substitutions.yaml`: deterministic auto-fix (needs `replacement`)
   - `structures.yaml`: regex for sentence-shape tells (soft, triggers a retry)
   - `cold_email.yaml`: opener/closer tells (`position: opener | closer | any`)
   - `models/<provider>-<model>.yaml`: extra tells for one model (e.g. `openai-gpt-4.1.yaml`)
2. Add an entry:

   ```yaml
   - id: wl-my-word               # kebab-case, unique across all files
     type: regex                  # or phrase (literal, case-insensitive, "[X]" = 1-3 word wildcard)
     pattern: '\bmy-word(?:s)?\b'
     flags: i
     severity: warn               # block | warn
     reason: 'Why it reads as AI.'
     fix_hint: 'What to write instead (used in retry feedback).'
     examples:
       match: ['a sentence with my-word']
       nomatch: ['a sentence without it']
   ```

3. Run `npm run rules:lint` and `npm test`. Commit the YAML. The rules version hash in every run report changes automatically.

## Project layout

```
lib/pipeline/   sanitize, protect (+restore), promptBuilder, exemplars (diverse selection),
                pov (transcript extraction), rewrite, autofix, validators/ (hard gates),
                scorer/ (soft metrics), retryFeedback, rank, orchestrator (the only module
                that wires stages), deps, profile
lib/db/         Prisma client, repo (clients/profiles/samples/POV), assemble (pure row↔profile)
lib/llm/        provider interface, OpenAI adapter, mock, registry, pricing
lib/embeddings/ OpenAI + mock embeddings, cosine
lib/rules/      zod schema and loader
lib/eval/       golden set and integrity check
prisma/         schema.prisma (Client, VoiceProfile, VoiceSample, PovExtract, Run, Variant, …)
config/         models.yaml (presets, thresholds, prices)
prompts/        versioned prompt templates (rewrite-full, rewrite-light, retry, extract-pov)
rules/          YAML rule sets
profiles/       voice profiles (JSON; imported into the DB by db:seed)
eval/golden/    golden set
scripts/        humanize, extract-pov, db-seed, rules-lint, eval-integrity, runs-cleanup
examples/       sample inputs
docker-compose.yml  local Postgres
```

See `DECISIONS.md` for the choices made where the spec left room.
