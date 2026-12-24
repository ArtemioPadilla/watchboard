import { describe, expect, it } from 'vitest';
import { outletName } from './outlet-name';

describe('outletName', () => {
  it.each([
    ['Reuters', 'Reuters'],
    ['Al-Monitor', 'Al-Monitor'],
    ['Kyiv Independent (Bluesky)', 'Kyiv Independent'],
    ['Reuters (Bluesky post)', 'Reuters'],
    ['Google News (relaying Times of India)', 'Times of India'],
    ['BBC (liveblog)', 'BBC'],
    ['Infobae (EFE)', 'Infobae (EFE)'],
    ['Milenio — Marcha CNTE CdMx HOY 26 mayo: avenidas cerradas EN VIVO', 'Milenio'],
    ['House Science, Space & Technology Committee: Chairman Babin applauds Artemis II splashdown', 'House Science, Space & Technology Committee'],
    ['Washington Times (AFP) — Mali separatists release 82 soldiers', 'Washington Times (AFP)'],
    ['BBC News - Live', 'BBC News'],
    ['CSIS: Iran', 'CSIS: Iran'],
    ['New England Journal of Medicine (RUBY Trial — endometrial cancer)', 'New England Journal of Medicine'],
    ["Mexico News Daily, 'Maya Settlement Found in Quintana Roo'", 'Mexico News Daily'],
  ])('%s', (name, want) => expect(outletName(name)).toBe(want));

  it('leaves a name it cannot read whole', () => {
    const long = `${'A very long report title without any outlet in front of it '.repeat(2)}— Reuters`;
    expect(outletName(long)).toBe(long);
    expect(outletName('(Bluesky)')).toBe('(Bluesky)');
  });
  it('names the outlet behind a Google News link', () => {
    expect(outletName('Google News (Arab News listing)')).toBe('Arab News');
    expect(outletName('Haaretz (via Google News)')).toBe('Haaretz');
    expect(outletName('Google News (aggregated headline)')).toBe('Google News');
  });
});
