import { describe, expect, it } from 'vitest';
import { dashboardDescription, dashboardFaqAnswers } from './dashboard-seo';

const LONG = 'A tracker of the war between Israel and Hamas in Gaza, with daily events, casualty figures, humanitarian access, ceasefire talks and the regional spillover across Lebanon, Yemen and the Red Sea.';

describe('dashboardDescription', () => {
  it('English pages use the config description, cut at a word near 160 characters', () => {
    const d = dashboardDescription({ locale: 'en', configDescription: LONG, heroSubtitle: 'x', metaIsEnglish: false });
    expect(d.length).toBeLessThanOrEqual(160);
    expect(d.endsWith('…')).toBe(true);
  });
  it('a localized page with a translated meta uses its hero subtitle', () => {
    expect(dashboardDescription({ locale: 'es', configDescription: LONG, heroSubtitle: 'La guerra en Gaza, día a día.', metaIsEnglish: false }))
      .toBe('La guerra en Gaza, día a día.');
  });
  it('falls back to the English description when meta.json is English or the subtitle is empty', () => {
    expect(dashboardDescription({ locale: 'es', configDescription: 'Short.', heroSubtitle: 'Hero', metaIsEnglish: true })).toBe('Short.');
    expect(dashboardDescription({ locale: 'fr', configDescription: 'Short.', heroSubtitle: '  ', metaIsEnglish: false })).toBe('Short.');
  });
});

describe('dashboardFaqAnswers', () => {
  const base = { name: 'X', description: 'About X.', startDate: '2026-01-01', eventCount: 42, status: 'active' };
  it('never promises daily updates for archived, historical or paused trackers', () => {
    for (const t of [
      { ...base, status: 'archived' },
      { ...base, temporal: 'historical' },
      { ...base, pausedNote: 'Paused since Dec 1: no new events in 45 days.' },
    ]) {
      const a = dashboardFaqAnswers(t);
      expect(a.howOften).not.toMatch(/every 1 day|daily updates/);
      expect(a.howMany).toBe('42 events have been tracked since 2026-01-01.');
    }
    expect(dashboardFaqAnswers({ ...base, pausedNote: 'Paused.' }).howOften).toBe('Paused.');
  });
  it('describes the live pipeline for a live tracker', () => {
    const a = dashboardFaqAnswers({ ...base, temporal: 'live' });
    expect(a.howOften).toMatch(/15 minutes/);
    expect(a.howMany).toMatch(/new developments are added/);
  });
});
