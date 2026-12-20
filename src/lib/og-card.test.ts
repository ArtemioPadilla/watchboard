import { describe, expect, it } from 'vitest';
import { OG_LEFT_OPACITY, OG_RIGHT_OPACITY, OG_RIGHT_OVERLAY_START, ogCardKpis, ogDayBadge, ogDescription, ogGradientStrips } from './og-card';

describe('tracker OG card (audit round 3, SEO #10)', () => {
  it('skips KPI values too long for their box', () => {
    const kpis = [
      { value: '23 (Pentagon tally, per Oct 30 reports)' },
      { value: '7,039' },
      { value: '' },
      { value: '1.2M' },
      { value: '$4.1B' },
    ];
    expect(ogCardKpis(kpis).map((k) => k.value)).toEqual(['7,039', '1.2M', '$4.1B']);
  });

  it('shows no DAY badge for historical trackers or a country-history count', () => {
    expect(ogDayBadge('live', 295)).toBe('DAY 295');
    expect(ogDayBadge('historical', 295)).toBeNull();
    expect(ogDayBadge('live', 256317)).toBeNull();
    expect(ogDayBadge('live', 78696)).toBeNull();
    expect(ogDayBadge('live', null)).toBeNull();
  });

  it('cuts the description at a word', () => {
    const d = ogDescription('A tracker of the Israel–Hamas conflict. Operations, casualties and diplomacy across Gaza.');
    expect(d.length).toBeLessThanOrEqual(70);
    expect(d).toMatch(/\w…$/);
    expect(d).not.toMatch(/ O…$/);
  });

  it('the transition ends where the right overlay begins, at its opacity, without overlapping it', () => {
    const strips = ogGradientStrips();
    const last = strips[strips.length - 1];
    expect(last.left + last.width).toBe(OG_RIGHT_OVERLAY_START);
    for (let i = 1; i < strips.length; i++) expect(strips[i].opacity).toBeLessThan(strips[i - 1].opacity);
    expect(strips[0].opacity).toBeLessThan(OG_LEFT_OPACITY);
    expect(last.opacity).toBeGreaterThan(OG_RIGHT_OPACITY);
    // No step bigger than ~3 % opacity: no visible band.
    for (let i = 1; i < strips.length; i++) expect(strips[i - 1].opacity - strips[i].opacity).toBeLessThan(0.03);
  });
});
