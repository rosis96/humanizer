import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { loadConfig } from '../../config';
import { loadRules } from '../../rules/loader';
import { loadProfileFile } from '../profile';
import { protectDraft, restoreDraftLenient } from '../protect';
import type { Draft } from '../types';
import { validateCertainty } from './certainty';
import type { ValidationContext } from './context';
import { hasCta, validateCta } from './cta';
import { validateEntities } from './entities';
import { validateHardBanned } from './hardBanned';
import { lengthBounds, validateLength } from './length';
import { validateNumbers } from './numbers';
import { validateSimilarity } from './similarity';
import { validateTokens } from './tokens';
import { runValidators } from './index';

const profile = loadProfileFile(join(process.cwd(), 'profiles', 'sample.json'));
const rules = loadRules({ dir: join(process.cwd(), 'rules') });
const settings = loadConfig().pipeline;

const INPUT: Draft = {
  subject: 'Idea for {{companyName}}',
  body:
    'Hi {{firstName}},\n\nI saw {{companyName}} is hiring dispatchers. Most brokers we work with usually spend hours on carrier calls every day. FreightPilot cuts 40% of that, and we booked 12 demos last month for teams like yours.\n\nWorth a 15-minute call next week? Here is my calendar: https://cal.com/dana/15\n\nDana',
};

/** Build a context. `write` receives the protected input and returns the protected candidate. */
function ctx(write: (p: Draft) => Draft, over: Partial<ValidationContext> = {}): ValidationContext {
  const p = protectDraft(INPUT, { lockedPhrases: profile.lockedPhrases });
  const candidate = write(p.draft);
  return {
    input: INPUT,
    candidate,
    restored: restoreDraftLenient(candidate, p.tokens),
    tokens: p.tokens,
    profile,
    rules,
    settings,
    similarity: 0.93,
    step: 1,
    ...over,
  };
}

const same = (d: Draft) => d;
const edit = (f: (b: string) => string) => (d: Draft) => ({ ...d, body: f(d.body) });

describe('all validators on an unchanged draft', () => {
  it('pass', () => {
    const failed = runValidators(ctx(same)).filter((c) => !c.passed);
    expect(failed).toEqual([]);
  });
});

describe('tokens', () => {
  it('fails on a dropped marker with useful feedback', () => {
    const r = validateTokens(ctx(edit((b) => b.replace('[[T3]]', 'them'))));
    expect(r.passed).toBe(false);
    expect(r.feedback).toContain('[[T3]] was missing');
  });
  it('fails on invented markers', () => {
    expect(validateTokens(ctx(edit((b) => `${b} [[T99]]`))).passed).toBe(false);
  });
});

describe('numbers', () => {
  it('fails on an invented stat', () => {
    const r = validateNumbers(ctx(edit((b) => b.replace('every day.', 'every day, about 3 hours.'))));
    expect(r.passed).toBe(false);
    expect(r.details).toEqual(['3']);
  });
  it('fails on a spelled-out quantity not in the input', () => {
    const r = validateNumbers(ctx(edit((b) => b.replace('teams like yours', 'five teams like yours'))));
    expect(r.passed).toBe(false);
    expect(r.details).toEqual(['five']);
  });
  it('allows numbers from profile facts and the input', () => {
    // "2" appears in the locked phrase "free 2-week pilot" in the profile.
    expect(validateNumbers(ctx(edit((b) => `${b} 2`))).passed).toBe(true);
  });
});

describe('entities', () => {
  it('flags an invented company name', () => {
    const r = validateEntities(ctx(edit((b) => b.replace('teams like yours', 'teams like Acme Freight'))));
    expect(r.passed).toBe(false);
    expect(r.details).toEqual(['Acme Freight']);
  });
  it('does not flag sentence-start words, greetings or known names', () => {
    const r = validateEntities(ctx(edit((b) => `${b}\n\nBest, Dana Ruiz\nNorthbeam Logistics`)));
    expect(r.passed).toBe(true);
  });
  it('does not join words across a marker', () => {
    expect(validateEntities(ctx(edit((b) => b.replace('Hi [[T2]],', 'Hi [[T2]] Thanks')))).passed).toBe(true);
  });
});

describe('similarity', () => {
  it('passes above and fails below the threshold', () => {
    expect(validateSimilarity(ctx(same, { similarity: 0.9 })).passed).toBe(true);
    const r = validateSimilarity(ctx(same, { similarity: 0.7 }));
    expect(r.passed).toBe(false);
    expect(r.feedback).toContain('0.7');
  });
  it('fails when similarity was not computed', () => {
    expect(validateSimilarity(ctx(same, { similarity: undefined })).passed).toBe(false);
  });
});

describe('cta', () => {
  it('detects questions and asks', () => {
    expect(hasCta('Worth a chat?')).toBe(true);
    expect(hasCta('Let me know if Tuesday works.')).toBe(true);
    expect(hasCta('We help brokers.')).toBe(false);
  });
  it('fails when the ask is dropped', () => {
    const r = validateCta(ctx(edit((b) => b.replace(/Worth a [^\n]*\n?/, 'We help brokers.\n'))));
    expect(r.passed).toBe(false);
  });
});

describe('length', () => {
  it('fails when too long', () => {
    const r = validateLength(ctx(edit((b) => `${b} ${'more words here '.repeat(10)}`)));
    expect(r.passed).toBe(false);
    expect(r.message).toContain('too long');
  });
  it('fails when too short', () => {
    expect(validateLength(ctx(edit(() => 'Hi [[T2]], [[T13]]?'))).passed).toBe(false);
  });
  it('lets the word cap win over ±20% and lowers the floor', () => {
    const long: Draft = { subject: 's', body: 'word '.repeat(180).trim() };
    const b = lengthBounds({ input: long, profile, settings, step: 1 });
    expect(b).toMatchObject({ inputWords: 180, max: 125, min: 100 });
  });
  it('has no cap for follow-up steps unless set', () => {
    const long: Draft = { subject: 's', body: 'word '.repeat(180).trim() };
    expect(lengthBounds({ input: long, profile, settings, step: 2 }).max).toBe(216);
  });
});

describe('hardBanned', () => {
  it('fails on a banned phrase with the fix hint in feedback', () => {
    const r = validateHardBanned(ctx(edit((b) => b.replace('Hi [[T2]],', 'Hi [[T2]], I hope this email finds you well.'))));
    expect(r.passed).toBe(false);
    expect(r.feedback).toContain('I hope this email finds you well');
  });
  it('checks the subject too', () => {
    expect(validateHardBanned(ctx((d) => ({ ...d, subject: 'A game-changer for [[T1]]' }))).passed).toBe(false);
  });
});

describe('certainty', () => {
  it('fails when a hedge disappears', () => {
    const r = validateCertainty(ctx(edit((b) => b.replace('Most brokers we work with usually spend', 'Brokers spend'))));
    expect(r.passed).toBe(false);
    expect(r.message).toContain('hedges dropped');
  });
  it('accepts a hedge from the same family', () => {
    const r = validateCertainty(ctx(edit((b) => b.replace('Most brokers we work with usually spend', 'Brokers often spend'))));
    expect(r.passed).toBe(true);
  });
  it('fails when an absolute is added', () => {
    const r = validateCertainty(ctx(edit((b) => b.replace(' cuts ', ' always cuts '))));
    expect(r.passed).toBe(false);
    expect(r.message).toContain('always');
  });
});
