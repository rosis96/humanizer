import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { loadRules, rulesIn } from '../rules/loader';
import { autofix } from './autofix';

const subs = rulesIn(loadRules({ dir: join(process.cwd(), 'rules') }), 'substitutions');
const fix = (t: string) => autofix(t, subs);

describe('autofix substitutions', () => {
  it('replaces filler phrases and keeps capitalization', () => {
    const r = fix('In order to help, we utilize data due to the fact that it has the ability to scale.');
    expect(r.text).toBe('To help, we use data because it can scale.');
    expect(r.fixes.map((f) => f.ruleId)).toEqual([
      'sub-in-order-to',
      'sub-due-to-the-fact-that',
      'sub-utilize',
      'sub-has-the-ability-to',
    ]);
  });

  it('keeps verb forms for utilize', () => {
    expect(fix('We utilized it. Utilizing it now.').text).toBe('We used it. Using it now.');
  });

  it('strips chatbot artifacts and tidies spacing', () => {
    const r = fix("Certainly! Hi [[T1]],\n\nWorth a chat? I hope this helps! Let me know if you'd like me to tweak it.");
    expect(r.text).toBe('Hi [[T1]],\n\nWorth a chat?');
  });

  it('removes a chatbot preamble line', () => {
    expect(fix("Here's a revised version of your email:\nHi [[T1]],").text).toBe('Hi [[T1]],');
  });

  it('straightens curly quotes', () => {
    const r = fix('It\u2019s \u201Cfine\u201D');
    expect(r.text).toBe('It\'s "fine"');
    expect(r.fixes[0]!.ruleId).toBe('curly-quotes');
  });

  it('never touches markers', () => {
    const t = 'Hi [[T1]], [[T2]] and [[T3]] in order to [[T4]].';
    expect(fix(t).text).toBe('Hi [[T1]], [[T2]] and [[T3]] to [[T4]].');
  });
});

describe('autofix em dashes', () => {
  it('turns a short trailing aside into a comma', () => {
    const r = fix('We book the calls — fast.');
    expect(r.text).toBe('We book the calls, fast.');
    expect(r.emDashUnsure).toBe(0);
  });

  it('turns a dash before an independent clause into a period', () => {
    expect(fix('We tried three agencies — none of them knew our buyers. ').text).toBe(
      'We tried three agencies, none of them knew our buyers.',
    );
    expect(fix('We tried three agencies — they never learned our buyers.').text).toBe(
      'We tried three agencies. They never learned our buyers.',
    );
  });

  it('turns a dash pair into commas', () => {
    expect(fix('Our team — about a dozen people — runs it.').text).toBe('Our team, about a dozen people, runs it.');
  });

  it('handles double hyphens and spaced en dashes', () => {
    expect(fix('Quick one -- worth it.').text).toBe('Quick one, worth it.');
    expect(fix('Quick one – worth it.').text).toBe('Quick one, worth it.');
  });

  it('leaves en dashes in ranges alone', () => {
    expect(fix('Mon–Fri works.').emDashUnsure).toBe(0);
    expect(fix('Mon–Fri works.').text).toBe('Mon–Fri works.');
  });

  it('flags dashes it cannot place safely', () => {
    const r = fix('— a list item\nend with a dash —');
    expect(r.emDashUnsure).toBe(2);
  });

  it('flags three or more dashes in one sentence', () => {
    expect(fix('A — B — C — D.').emDashUnsure).toBe(3);
  });
});
