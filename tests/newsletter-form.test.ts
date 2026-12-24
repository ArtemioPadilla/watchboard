/** The /newsletter/ form's logic (src/lib/newsletter-form.ts), without the DOM. */
import { describe, it, expect } from 'vitest';
import { isOpen, signupPayload, submitOutcome } from '../src/lib/newsletter-form';

describe('newsletter form', () => {
  it('opens only on an explicit configured: true', () => {
    expect(isOpen({ configured: true })).toBe(true);
    for (const s of [null, undefined, {}, { configured: 'true' }, { configured: false }, 'ok']) expect(isOpen(s)).toBe(false);
  });

  it('builds the payload the Worker expects, dropping unknown topics', () => {
    const r = signupPayload({ email: ' a@b.co ', locale: 'es', topics: ['science', 'nope', 'overview'], consent: true, website: '' });
    expect(r.payload).toEqual({ email: 'a@b.co', locale: 'es', topics: ['overview', 'science'], consent: true, website: '' });
  });

  // Plan 4.3: with three topics followed, the form could not ask for just Colombia.
  it('sends single stories, alone or beside the fields, up to the limit', () => {
    const base = { email: 'a@b.co', locale: 'en' as const, topics: [], consent: true, website: '' };
    expect(signupPayload({ ...base, stories: ['colombia'] }).payload).toMatchObject({ topics: [], stories: ['colombia'] });
    expect(signupPayload({ ...base, stories: Array.from({ length: 11 }, (_, i) => `t${i}`) }).problem).toBe('stories');
  });

  it('says what is missing', () => {
    const base = { email: 'a@b.co', locale: 'en' as const, topics: ['overview'], consent: true, website: '' };
    expect(signupPayload({ ...base, email: 'nope' }).problem).toBe('email');
    expect(signupPayload({ ...base, topics: [] }).problem).toBe('topics');
    expect(signupPayload({ ...base, consent: false }).problem).toBe('consent');
  });

  it('reads the Worker answers: 202 sent, 503 not_configured stays coming soon', () => {
    expect(submitOutcome(202, { ok: true })).toBe('sent');
    expect(submitOutcome(503, { error: 'not_configured' })).toBe('soon');
    expect(submitOutcome(503, { error: 'daily_limit' })).toBe('limit');
    expect(submitOutcome(400, { error: 'invalid_email' })).toBe('invalid');
    expect(submitOutcome(410, { error: 'gone' })).toBe('error');
    expect(submitOutcome(502, null)).toBe('error');
  });
});
