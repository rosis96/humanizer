// Loads rules/*.yaml plus the per-model file, validates them and compiles patterns.
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parse } from 'yaml';
import { CATEGORIES, ModelRuleFileSchema, RuleFileSchema, type Category, type Rule } from './schema';

export interface CompiledRule extends Rule {
  category: Category;
  source: string;
  re: RegExp;
}

export interface RuleSet {
  /** Content hash of every loaded file: logged with each run. */
  version: string;
  files: string[];
  rules: CompiledRule[];
}

export class RuleConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'RuleConfigError';
  }
}

function escapeRegex(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export function compilePattern(rule: Pick<Rule, 'type' | 'pattern' | 'flags'>): RegExp {
  if (rule.type === 'regex') {
    const flags = new Set(`${rule.flags ?? ''}g`);
    return new RegExp(rule.pattern, [...flags].join(''));
  }
  const parts = rule.pattern.trim().split('[X]').map((p) => escapeRegex(p).replace(/\s+/g, '\\s+'));
  let src = parts.join("[\\w'-]+(?:\\s+[\\w'-]+){0,2}");
  if (/^\w/.test(rule.pattern.trim())) src = `\\b${src}`;
  if (/\w$/.test(rule.pattern.trim())) src = `${src}\\b`;
  return new RegExp(src, 'gi');
}

/** All matches of a rule in text, honoring min_count. */
export function findMatches(rule: CompiledRule, text: string): string[] {
  rule.re.lastIndex = 0;
  const found = [...text.matchAll(rule.re)].map((m) => m[0]).filter((m) => m.length > 0);
  if (rule.min_count && found.length < rule.min_count) return [];
  return found;
}

export function modelRuleFileName(provider: string, model: string): string {
  return `${provider}-${model}`.toLowerCase().replace(/[^a-z0-9.-]+/g, '_') + '.yaml';
}

export interface LoadRulesOptions {
  dir?: string;
  provider?: string;
  model?: string;
}

export function loadRules(opts: LoadRulesOptions = {}): RuleSet {
  const dir = opts.dir ?? join(process.cwd(), 'rules');
  const rules: CompiledRule[] = [];
  const hash = createHash('sha256');
  const files: string[] = [];

  const add = (rule: Rule, category: Category, source: string) => {
    let re: RegExp;
    try {
      re = compilePattern(rule);
    } catch (e) {
      throw new RuleConfigError(`${source}: rule "${rule.id}" has an invalid pattern: ${(e as Error).message}`);
    }
    if (category === 'substitutions' && rule.replacement === undefined) {
      throw new RuleConfigError(`${source}: substitution "${rule.id}" needs a replacement`);
    }
    rules.push({ ...rule, category, source, re });
  };

  for (const category of CATEGORIES) {
    const file = join(dir, `${category}.yaml`);
    if (!existsSync(file)) throw new RuleConfigError(`Missing rules file: ${file}`);
    const raw = readFileSync(file, 'utf8');
    hash.update(raw);
    files.push(`${category}.yaml`);
    const parsed = RuleFileSchema.safeParse(parse(raw));
    if (!parsed.success) throw new RuleConfigError(`${category}.yaml: ${parsed.error.message}`);
    for (const r of parsed.data.rules) add(r, category, `${category}.yaml`);
  }

  if (opts.provider && opts.model) {
    const name = modelRuleFileName(opts.provider, opts.model);
    const file = join(dir, 'models', name);
    if (existsSync(file)) {
      const raw = readFileSync(file, 'utf8');
      hash.update(raw);
      files.push(`models/${name}`);
      const parsed = ModelRuleFileSchema.safeParse(parse(raw));
      if (!parsed.success) throw new RuleConfigError(`models/${name}: ${parsed.error.message}`);
      for (const category of CATEGORIES) {
        for (const r of parsed.data[category] ?? []) add(r, category, `models/${name}`);
      }
    }
  }

  const seen = new Map<string, string>();
  for (const r of rules) {
    const prev = seen.get(r.id);
    if (prev) throw new RuleConfigError(`Duplicate rule id "${r.id}" in ${prev} and ${r.source}`);
    seen.set(r.id, r.source);
  }

  return { version: `rules-${hash.digest('hex').slice(0, 10)}`, files, rules };
}

export function rulesIn(set: RuleSet, category: Category): CompiledRule[] {
  return set.rules.filter((r) => r.category === category);
}

/** Checks every rule's own examples. Returns a list of problems (empty = OK). */
export function lintExamples(set: RuleSet): string[] {
  const problems: string[] = [];
  for (const r of set.rules) {
    for (const ex of r.examples.match) {
      if (findMatches(r, ex).length === 0) problems.push(`${r.source} ${r.id}: should match "${ex}" but does not`);
    }
    for (const ex of r.examples.nomatch) {
      if (findMatches(r, ex).length > 0) problems.push(`${r.source} ${r.id}: should NOT match "${ex}" but does`);
    }
  }
  return problems;
}
