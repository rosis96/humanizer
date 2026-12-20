import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { loadConfig } from '../../config';
import { loadRules } from '../../rules/loader';
import { loadProfileFile } from '../profile';
import { burstiness } from './burstiness';
import type { ScoreContext } from './context';
import { score } from './humanScore';
import { scoreOpenersClosers } from './openersClosers';
import { fleschKincaid, scoreReadability } from './readability';
import { scoreEmDash, scoreStructures } from './structures';
import { scoreWatchlist } from './watchlist';

const base = {
  rules: loadRules({ dir: join(process.cwd(), 'rules') }),
  profile: loadProfileFile(join(process.cwd(), 'profiles', 'sample.json')),
  settings: loadConfig().pipeline,
  emDashUnsure: 0,
};
const ctx = (body: string, subject = 'idea for [[T1]]'): ScoreContext => ({ ...base, candidate: { subject, body } });

const GOOD =
  'Hi [[T2]],\n\nSaw [[T3]] is hiring dispatchers. Congrats.\n\nMost brokers we talk to lose whole afternoons to carrier calls, and honestly, that part is fixable. [[T4]] matches loads before anyone picks up the phone.\n\nWorth a look next week?\n\nDana';

describe('humanScore', () => {
  it('scores clean human-style copy at or near 100 with every check passing', () => {
    const r = score(ctx(GOOD));
    expect(r.checks.filter((c) => !c.passed)).toEqual([]);
    expect(r.humanScore).toBeGreaterThanOrEqual(95);
  });

  it('scores AI-sounding copy much lower', () => {
    const slop =
      'Hi [[T2]],\n\nI wanted to reach out because [[T3]] is truly pivotal. Our robust platform serves as a seamless solution, ensuring your team stays productive. Moreover, it is crucial to streamline operations. Additionally, we foster growth.\n\nThoughts?';
    const r = score(ctx(slop));
    expect(r.humanScore).toBeLessThan(40);
    const failed = r.checks.filter((c) => !c.passed).map((c) => c.id);
    expect(failed).toEqual(expect.arrayContaining(['watchlist', 'structures', 'openersClosers']));
  });

  it('stays within 0–100', () => {
    const r = score(ctx('robust robust robust seamless seamless pivotal crucial — — — The result? It serves as proof, ensuring growth.'));
    expect(r.humanScore).toBeGreaterThanOrEqual(0);
  });
});

describe('watchlist', () => {
  it('allows one word once', () => {
    expect(scoreWatchlist(ctx('A robust plan.')).check.passed).toBe(true);
  });
  it('fails on a repeat', () => {
    expect(scoreWatchlist(ctx('A robust plan. Robust results.')).check.passed).toBe(false);
  });
  it('fails on 3 different words', () => {
    expect(scoreWatchlist(ctx('A robust, seamless and pivotal plan.')).check.passed).toBe(false);
  });
});

describe('burstiness', () => {
  it('is low for uniform sentences and high for mixed ones', () => {
    expect(burstiness('We book calls for you. We find good leads fast. We write every email well.').cv).toBeLessThan(0.1);
    expect(burstiness('Congrats. Most brokers we talk to lose whole afternoons to carrier calls every week. Fixable.').cv).toBeGreaterThan(0.5);
  });
  it('ignores greeting and sign-off lines', () => {
    expect(burstiness('Hi Sam,\n\nOne. Two words here.\n\nDana').lengths).toEqual([1, 3]);
  });
});

describe('structures and em dashes', () => {
  it('flags contrastive reframing with a fix hint', () => {
    const r = scoreStructures(ctx("It's not about volume, it's about fit."));
    expect(r.check.passed).toBe(false);
    expect(r.check.feedback).toContain('State Y directly');
  });
  it('flags leftover em dashes', () => {
    expect(scoreEmDash(ctx('One — two')).check.passed).toBe(false);
    expect(scoreEmDash({ ...ctx('fine'), emDashUnsure: 1 }).check.passed).toBe(false);
  });
});

describe('readability', () => {
  it('computes a sensible grade', () => {
    expect(fleschKincaid('We book calls. You close deals.')).toBeLessThan(4);
    expect(
      fleschKincaid('Organizational transformation necessitates comprehensive operational infrastructure modernization initiatives.'),
    ).toBeGreaterThan(14);
  });
  it('fails copy far above the target grade', () => {
    expect(scoreReadability(ctx('Organizational transformation necessitates comprehensive operational infrastructure modernization.')).check.passed).toBe(false);
  });
});

describe('openers and closers', () => {
  it('flags opener tells only in the opener position', () => {
    expect(scoreOpenersClosers(ctx('Hi [[T2]],\n\nQuick question for you.\n\nDana')).check.passed).toBe(false);
    expect(scoreOpenersClosers(ctx('Hi [[T2]],\n\nLine one.\nLine two.\nLine three.\nLine four.\nQuick question for you.\nLine six.\nLine seven.\nLine eight.')).check.passed).toBe(true);
  });
  it('flags a "Thoughts?" closer before the sign-off', () => {
    expect(scoreOpenersClosers(ctx('Hi [[T2]],\n\nWe fix carrier calls.\n\nThoughts?\n\nDana')).check.passed).toBe(false);
  });
});
