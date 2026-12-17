import { describe, it, expect } from 'vitest';
import { composeXPost, graphemes, withBlueskyLabel, withXLabel, xLength, X_MAX_CHARS } from './social-disclosure';
import { shortDisclosureLabel, shortDisclosureLine } from '../../src/lib/ai-disclosure';

const LINK = 'https://watchboard.dev/gaza-war/?utm_source=x&utm_medium=digest&utm_campaign=2026-12-08';

describe('xLength', () => {
  it('weighs every http link 23 and a bare domain at least 23', () => {
    expect(xLength(LINK)).toBe(23);
    expect(xLength(`ab ${LINK} cd`)).toBe(29);
    expect(xLength('watchboard.dev/methodology')).toBe('watchboard.dev/methodology'.length);
    expect(xLength('x.com')).toBe(23);
  });
});

describe('composeXPost (E6-01, where length allows)', () => {
  it('adds the label line between the body and the link when it fits', () => {
    const post = composeXPost({ text: 'Ceasefire talks resume in Cairo.', link: LINK, tags: '#Gaza #Watchboard', lang: 'en' });
    expect(post).toBe(`Ceasefire talks resume in Cairo.\n${shortDisclosureLabel()}\n\n${LINK}\n\n#Gaza #Watchboard`);
    expect(post.split('\n\n')[1]).toBe(LINK);
    expect(xLength(post)).toBeLessThanOrEqual(X_MAX_CHARS);
  });

  it('uses the Spanish label for Spanish posts', () => {
    expect(composeXPost({ text: 'Se reanudan las negociaciones.', link: LINK, tags: '#Gaza', lang: 'es' }))
      .toContain(shortDisclosureLabel('ai', 'es'));
  });

  it('leaves a post written to the limit exactly as it was', () => {
    const text = 'x'.repeat(X_MAX_CHARS - 23 - 4 - 17 - 10);
    const post = composeXPost({ text, link: LINK, tags: '#Gaza #Watchboard' });
    expect(post).toBe(`${text}\n\n${LINK}\n\n#Gaza #Watchboard`);
  });

  it('labels the last post of a thread only when it fits', () => {
    expect(withXLabel(`Last part.\n\n${LINK}`)).toContain(shortDisclosureLabel());
    const full = 'y'.repeat(X_MAX_CHARS - 10);
    expect(withXLabel(full)).toBe(full);
  });
});

describe('withBlueskyLabel', () => {
  it('appends when the post stays within 300 graphemes', () => {
    expect(withBlueskyLabel('Short post', 'es')).toBe(`Short post\n${shortDisclosureLine({ locale: 'es' })}`);
    const full = 'z'.repeat(290);
    expect(withBlueskyLabel(full)).toBe(full);
    expect(graphemes(withBlueskyLabel('Short post'))).toBeLessThanOrEqual(300);
  });
});
