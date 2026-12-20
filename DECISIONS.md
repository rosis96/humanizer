# Decisions

Choices made where the spec left room. Each is cheap to change unless noted.

## Confirmed with the user (2026-12-20)

1. **Provider: OpenAI.** First adapter is OpenAI (`gpt-4.1` default for writing, `gpt-4.1-mini` for extraction and critique). Embeddings: OpenAI `text-embedding-3-small`. Anthropic, Gemini and OpenRouter adapters come in Phase 2 behind the same `LlmProvider` interface.

## Defaults proposed in the plan and adopted

2. **Soft failures retry, they don't block.** Watchlist density, structure tells, low burstiness, readability, opener/closer tells and leftover em dashes trigger a targeted retry. If a candidate still fails them after 3 retries it ships with a lower `humanScore` and a warning. Only the §6 hard gates block. *This drives the block rate: revisit after real runs.*
3. **Word cap beats ±20%.** When the per-client cap (125 words for step 1 by default) is below input × 1.2, the max becomes the cap and the min becomes `min(input × 0.8, cap × 0.8)`, so long inputs get cut down instead of blocked. Follow-up steps have no cap unless the profile sets `maxWordsFollowUp`.
4. **Spintax.** Both `{a|b|c}` (nested allowed) and Instantly `{{RANDOM | a | b}}` are protected as one whole token. Text inside spintax options is frozen in v1 (not humanized). Plain `{braces}` without a `|` are left alone. Unbalanced braces produce a warning.
5. **Code location.** Git repo initialized locally on `main`; CI is GitHub Actions (`.github/workflows/ci.yml`) and runs once the repo is pushed to GitHub.

## Other choices

- **Default model `gpt-4.1`, not `gpt-5.x`.** The spec wants temperature 0.8–1.0 for rewrites; gpt-5 reasoning models reject custom temperature. A `gpt5` preset exists, and the adapter retries without temperature if a model rejects it.
- **OpenAI data handling.** Every chat call sends `store: false`. OpenAI does not train on API data by default. For zero data retention, the org must request it from OpenAI (an account setting, not an API flag).
- **Markers are `[[T1]]`.** Subject and body share one numbering. Input that already contains a `[[T#]]` marker is rejected. Every *occurrence* of a tag gets its own marker (two `{{firstName}}` → two markers), so "present exactly once" is checkable.
- **What gets protected:** merge tags, spintax, URLs (including bare domains and calendar links), emails, locked phrases, and numbers (digits with currency/units, `%`, `x`, quarters, dates, times, ranges). Spelled-out numbers are not protected; the numbers gate blocks new ones instead.
- **Numbers gate:** digit groups and spelled-out quantities (two… billion, dozen, percent, twice…) outside markers must appear in the input or profile facts. "one" is ignored (too common: "no one", "one thing").
- **Entities gate:** capitalized multi-word sequences on one line, minus greeting/sentence-start common words, must exist in the input or profile facts. Profile *samples* are deliberately excluded, so names from old emails can't leak into new copy.
- **Certainty gate:** hedges are grouped into families (frequency / possibility / opinion). A hedge may change within its family ("usually" → "most of the time"), but a family present in the input must be present in the output. Absolutes ("always", "never", "guaranteed"…) can't increase.
- **Hard-banned gate** covers every `severity: block` rule in any rules file, not only `hard_banned.yaml`.
- **Similarity** compares the sanitized input body with the restored candidate body.
- **Mock embeddings** are hashed bag-of-words, not semantic. Offline runs test the plumbing, not meaning drift.
- **Exemplar selection (Phase 1):** non-holdout, non-transcript samples, round-robin across sample types and alternating short/long. Phase 2 replaces it with max-min embedding distance. Transcripts feed the POV block, not exemplars.
- **POV quotes (Phase 1)** come from `povQuotes` in the profile JSON; automatic extraction from transcripts is Phase 2.
- **Sequence mode** was pulled into Phase 1 because it was a small addition to the orchestrator: each step gets the earlier *OK* rewritten steps as context (a blocked step contributes its original text).
- **Blocked handling:** if any candidate passes all gates, failed ones are dropped (`droppedCount` in the report). If none pass, the single best one (fewest failed gates, then score) is returned marked BLOCKED with reasons.
- **Prompt templates** use `<<var>>` placeholders so they never clash with `{{merge tags}}`. Version = file name (`rewrite-full.v1`), logged with every run.
- **Rules version** = short SHA-256 of all loaded rule files, logged with every run.
- **Run logs (Phase 1)** are JSON files in `runs/` with 90-day retention; Phase 2 moves them into the `Run`/`Variant` tables.
- **Phase 1 profiles are JSON** in `profiles/`, validated by the same zod schema that Phase 2's DB layer will use.
