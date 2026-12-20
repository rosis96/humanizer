import { mkdtempSync, utimesSync, writeFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { parseEmail, parseEmailFile } from './inputFile';
import { costFor } from './llm/pricing';
import { parseVariants } from './pipeline/rewrite';
import { LlmOutputParseError } from './pipeline/types';
import { cleanupRunLogs, writeRunLog } from './runLog';

describe('input file parsing', () => {
  it('reads an optional Subject line', () => {
    expect(parseEmail('Subject: hi {{firstName}}\n\nBody here')).toEqual({ subject: 'hi {{firstName}}', body: 'Body here' });
    expect(parseEmail('Just a body')).toEqual({ subject: '', body: 'Just a body' });
  });
  it('splits sequences on --- lines and handles CRLF', () => {
    const steps = parseEmailFile('Subject: a\r\n\r\none\r\n---\r\nSubject: b\r\n\r\ntwo\r\n');
    expect(steps).toEqual([
      { subject: 'a', body: 'one' },
      { subject: 'b', body: 'two' },
    ]);
  });
});

describe('parseVariants', () => {
  it('parses valid JSON and strips code fences', () => {
    expect(parseVariants('```json\n{"variants":[{"subject":"s","body":"b\\nc"}]}\n```')).toEqual([{ subject: 's', body: 'b\nc' }]);
  });
  it('throws a retryable parse error on bad output', () => {
    expect(() => parseVariants('nope')).toThrow(LlmOutputParseError);
    expect(() => parseVariants('{"variants":[]}')).toThrow(LlmOutputParseError);
  });
});

describe('pricing', () => {
  it('computes cost per 1M tokens and handles dated model names', () => {
    const table = { 'openai/gpt-4.1': { input: 2, output: 8 } };
    expect(costFor(table, 'openai', 'gpt-4.1', 1_000_000, 500_000).costUsd).toBe(6);
    expect(costFor(table, 'openai', 'gpt-4.1-2025-04-14', 1_000_000, 0).known).toBe(true);
    expect(costFor(table, 'openai', 'gpt-x', 1, 1)).toEqual({ costUsd: 0, known: false });
  });
});

describe('run logs', () => {
  it('writes logs and removes ones past retention', () => {
    const dir = mkdtempSync(join(tmpdir(), 'runs-'));
    const fresh = writeRunLog({ a: 1 }, dir);
    const old = join(dir, 'old.json');
    writeFileSync(old, '{}');
    const past = (Date.now() - 100 * 86_400_000) / 1000;
    utimesSync(old, past, past);
    expect(cleanupRunLogs(dir, 90)).toBe(1);
    expect(existsSync(old)).toBe(false);
    expect(existsSync(fresh)).toBe(true);
  });
});
