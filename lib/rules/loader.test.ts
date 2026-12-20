import { mkdtempSync, writeFileSync, mkdirSync, cpSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { compilePattern, findMatches, lintExamples, loadRules, modelRuleFileName, RuleConfigError, rulesIn } from './loader';

const RULES_DIR = join(process.cwd(), 'rules');

describe('rules loader', () => {
  const base = loadRules({ dir: RULES_DIR });

  it('loads all categories with a stable version hash', () => {
    for (const c of ['hard_banned', 'watchlist', 'substitutions', 'structures', 'cold_email'] as const) {
      expect(rulesIn(base, c).length).toBeGreaterThan(0);
    }
    expect(base.version).toMatch(/^rules-[0-9a-f]{10}$/);
    expect(loadRules({ dir: RULES_DIR }).version).toBe(base.version);
  });

  it('keeps the hard-banned list lean', () => {
    expect(rulesIn(base, 'hard_banned').length).toBeLessThanOrEqual(30);
  });

  it('every rule matches its own examples (base)', () => {
    expect(lintExamples(base)).toEqual([]);
  });

  it('merges per-model rules and changes the version', () => {
    const withModel = loadRules({ dir: RULES_DIR, provider: 'openai', model: 'gpt-4.1' });
    expect(withModel.files).toContain('models/openai-gpt-4.1.yaml');
    expect(withModel.rules.length).toBeGreaterThan(base.rules.length);
    expect(withModel.version).not.toBe(base.version);
    expect(lintExamples(withModel)).toEqual([]);
  });

  it('ignores a model with no rules file', () => {
    expect(loadRules({ dir: RULES_DIR, provider: 'openai', model: 'gpt-unknown' }).files).not.toContain('models/');
  });

  it('builds model file names safely', () => {
    expect(modelRuleFileName('openrouter', 'meta-llama/llama-3.1-70b')).toBe('openrouter-meta-llama_llama-3.1-70b.yaml');
  });

  it('rejects duplicate ids and bad schema', () => {
    const dir = mkdtempSync(join(tmpdir(), 'rules-'));
    cpSync(RULES_DIR, dir, { recursive: true });
    mkdirSync(join(dir, 'models'), { recursive: true });
    writeFileSync(
      join(dir, 'models', 'x-y.yaml'),
      'version: 1\nmodel: x/y\nwatchlist:\n  - id: wl-very\n    pattern: very\n    severity: warn\n    reason: r\n    fix_hint: f\n    examples: { match: [very], nomatch: [no] }\n',
    );
    expect(() => loadRules({ dir, provider: 'x', model: 'y' })).toThrow(/Duplicate rule id "wl-very"/);
    writeFileSync(join(dir, 'models', 'x-y.yaml'), 'version: 1\nmodel: x/y\nwatchlist:\n  - id: Bad Id\n');
    expect(() => loadRules({ dir, provider: 'x', model: 'y' })).toThrow(RuleConfigError);
  });
});

describe('compilePattern', () => {
  it('phrases are case-insensitive and word-bounded', () => {
    const re = compilePattern({ type: 'phrase', pattern: 'very' });
    expect('Very good'.match(re)).toHaveLength(1);
    expect('every'.match(re)).toBeNull();
  });

  it('[X] is a 1-3 word wildcard', () => {
    const re = compilePattern({ type: 'phrase', pattern: 'the [X] landscape' });
    expect(re.test('the B2B sales landscape')).toBe(true);
  });

  it('min_count only counts repeated hits', () => {
    const set = loadRules({ dir: RULES_DIR });
    const triplet = set.rules.find((r) => r.id === 'st-triplet-padding')!;
    expect(findMatches(triplet, 'calls, demos, and deals')).toEqual([]);
    expect(findMatches(triplet, 'calls, demos, and deals. fast, cheap, and good')).toHaveLength(2);
  });
});
