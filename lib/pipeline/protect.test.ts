import { describe, expect, it } from 'vitest';
import {
  checkMarkers,
  protect,
  protectDraft,
  restore,
  restoreDraft,
  TokenIntegrityError,
  type MarkerIssue,
} from './protect';
import { InputError } from './types';

function values(text: string, locked: string[] = []) {
  return protect(text, { lockedPhrases: locked }).tokens.map((t) => t.value);
}

function issuesOf(fn: () => unknown): MarkerIssue[] {
  try {
    fn();
  } catch (e) {
    if (e instanceof TokenIntegrityError) return e.issues;
    throw e;
  }
  throw new Error('expected TokenIntegrityError');
}

describe('protect: detection', () => {
  it('protects Instantly merge tags', () => {
    const r = protect('Hi {{firstName}}, saw {{companyName}} is hiring. - {{sendingAccountFirstName}}');
    expect(r.text).toBe('Hi [[T1]], saw [[T2]] is hiring. - [[T3]]');
    expect(r.tokens.map((t) => t.kind)).toEqual(['merge_tag', 'merge_tag', 'merge_tag']);
  });

  it('protects custom variables with spaces and odd characters', () => {
    expect(values('Re: {{custom_pain point}} and {{ lastName }}')).toEqual(['{{custom_pain point}}', '{{ lastName }}']);
  });

  it('treats simple spintax as one token', () => {
    const r = protect('{Hi|Hey|Hello} there');
    expect(r.text).toBe('[[T1]] there');
    expect(r.tokens[0]).toMatchObject({ value: '{Hi|Hey|Hello}', kind: 'spintax' });
  });

  it('treats nested spintax as one outer token', () => {
    expect(values('{Hi|Hey {there|friend}|Hello} you')).toEqual(['{Hi|Hey {there|friend}|Hello}']);
  });

  it('keeps tags inside spintax inside the one spintax token', () => {
    const r = protect('{Hi {{firstName}}|Hey {{firstName}}|Hello}, quick note');
    expect(r.tokens).toHaveLength(1);
    expect(r.tokens[0]!.value).toBe('{Hi {{firstName}}|Hey {{firstName}}|Hello}');
  });

  it('protects Instantly RANDOM spintax as one token', () => {
    const r = protect('{{RANDOM | Hi | Hey | Hello}} {{firstName}}');
    expect(r.text).toBe('[[T1]] [[T2]]');
    expect(r.tokens[0]!.kind).toBe('spintax');
  });

  it('handles back-to-back tokens', () => {
    const r = protect('{{firstName}}{{lastName}} at {{companyName}}.');
    expect(r.text).toBe('[[T1]][[T2]] at [[T3]].');
  });

  it('handles tokens at the start and end of lines', () => {
    const r = protect('{{firstName}},\nwe can help\nbook here: https://cal.com/dan/15min\n{{signature}}');
    expect(r.text).toBe('[[T1]],\nwe can help\nbook here: [[T2]]\n[[T3]]');
  });

  it('leaves plain braces without a pipe alone and warns on unbalanced braces', () => {
    const r = protect('use {this} and {{broken');
    expect(r.tokens).toHaveLength(0);
    expect(r.warnings.length).toBeGreaterThan(0);
  });

  it('protects URLs without trailing punctuation', () => {
    expect(values('See https://revcadence.com/case-study. Or www.acme.io/demo, thanks')).toEqual([
      'https://revcadence.com/case-study',
      'www.acme.io/demo',
    ]);
  });

  it('protects bare domains and calendar links', () => {
    expect(values('Grab time at calendly.com/dan-r/20min or revcadence.com')).toEqual([
      'calendly.com/dan-r/20min',
      'revcadence.com',
    ]);
  });

  it('protects emails before domains', () => {
    const r = protect('Email dan@revcadence.com today');
    expect(r.tokens).toEqual([{ marker: '[[T1]]', id: 1, value: 'dan@revcadence.com', kind: 'email' }]);
  });

  it('protects currency, percentages, units, quarters, dates and ranges', () => {
    expect(
      values(
        'We booked 14 meetings for $1,500 in Q1. Reply rates went up 30%. Cost was $2.5M, 3-5 demos a week, by March 3rd, 2025, 10x faster, 6/15 at 2pm, 500+ reps.',
      ),
    ).toEqual([
      '14 meetings',
      '$1,500',
      'Q1',
      '30%',
      '$2.5M',
      '3-5 demos',
      'March 3rd, 2025',
      '10x',
      '6/15',
      '2pm',
      '500+ reps',
    ]);
  });

  it('protects locked phrases case-insensitively, longest first, keeping original case', () => {
    const r = protect('RevCadence Pipeline Sprint is how revcadence books calls', {
      lockedPhrases: ['RevCadence', 'RevCadence Pipeline Sprint'],
    });
    expect(r.tokens.map((t) => t.value)).toEqual(['RevCadence Pipeline Sprint', 'revcadence']);
    expect(r.text).toBe('[[T1]] is how [[T2]] books calls');
  });

  it('does not protect locked phrases inside longer words', () => {
    expect(values('Acme and Acmeify', ['Acme'])).toEqual(['Acme']);
  });

  it('does not let a number inside a URL or tag become its own token', () => {
    expect(values('{{step2_line}} at https://x.com/p/123')).toEqual(['{{step2_line}}', 'https://x.com/p/123']);
  });

  it('rejects input that already contains a marker', () => {
    expect(() => protect('hello [[T1]]')).toThrow(InputError);
  });

  it('numbers subject and body as one sequence', () => {
    const r = protectDraft({ subject: '{{firstName}}, idea', body: 'Hi {{firstName}}, 20 mins?' });
    expect(r.draft).toEqual({ subject: '[[T1]], idea', body: 'Hi [[T2]], [[T3]]?' });
    expect(restoreDraft(r.draft, r.tokens)).toEqual({ subject: '{{firstName}}, idea', body: 'Hi {{firstName}}, 20 mins?' });
  });
});

describe('restore', () => {
  const src = 'Hi {{firstName}}, {Quick|Short} idea for {{companyName}}: https://acme.io';
  const { text, tokens } = protect(src);

  it('round-trips exactly', () => {
    expect(text).toBe('Hi [[T1]], [[T2]] idea for [[T3]]: [[T4]]');
    expect(restore(text, tokens)).toBe(src);
  });

  it('allows markers to move around', () => {
    expect(restore('[[T2]] idea, [[T1]]. For [[T3]] ([[T4]])', tokens)).toBe(
      '{Quick|Short} idea, {{firstName}}. For {{companyName}} (https://acme.io)',
    );
  });

  it('does not interpret $ patterns in token values', () => {
    const p = protect('Costs $1,500 or $& more');
    expect(restore(p.text, p.tokens)).toBe('Costs $1,500 or $& more');
  });

  it('throws on a missing marker', () => {
    expect(issuesOf(() => restore('Hi [[T1]], [[T2]] idea', tokens))).toEqual([
      { kind: 'missing', marker: '[[T3]]' },
      { kind: 'missing', marker: '[[T4]]' },
    ]);
  });

  it('throws on a duplicated marker', () => {
    expect(issuesOf(() => restore('[[T1]] [[T1]] [[T2]] [[T3]] [[T4]]', tokens))).toEqual([
      { kind: 'duplicated', marker: '[[T1]]', count: 2 },
    ]);
  });

  it.each([['[T1]'], ['[[ T1 ]]'], ['[[t1]]'], ['[[T1]'], ['T1]]'], ['[[T 1]]'], ['【T1】']])(
    'throws on malformed marker %s',
    (bad) => {
      const issues = issuesOf(() => restore(`${bad} [[T2]] [[T3]] [[T4]]`, tokens));
      expect(issues).toEqual([{ kind: 'malformed', marker: '[[T1]]', found: bad }]);
    },
  );

  it('throws on an invented marker', () => {
    expect(issuesOf(() => restore('[[T1]] [[T2]] [[T3]] [[T4]] [[T9]]', tokens))).toEqual([
      { kind: 'invented', marker: '[[T9]]' },
    ]);
  });

  it('reports several problems at once', () => {
    const issues = issuesOf(() => restore('[[T1]] [[T1]] [t3] [[T7]]', tokens));
    expect(issues.map((i) => i.kind).sort()).toEqual(['duplicated', 'invented', 'malformed', 'missing', 'missing']);
  });

  it('checkMarkers returns no issues for a valid text', () => {
    expect(checkMarkers(text, tokens)).toEqual([]);
  });

  it('works with zero tokens', () => {
    const p = protect('plain text only');
    expect(restore(p.text, p.tokens)).toBe('plain text only');
    expect(checkMarkers('plain [[T1]]', p.tokens)).toEqual([{ kind: 'invented', marker: '[[T1]]' }]);
  });
});
