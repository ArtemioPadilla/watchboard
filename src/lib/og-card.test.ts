import { describe, expect, it } from 'vitest';
import { OG_LEFT_OPACITY, OG_RIGHT_OPACITY, OG_RIGHT_OVERLAY_START, ogCardKpis, ogDayBadge, ogDescription, ogGradientStrips, ogKpiLabel, OG_HEIGHT, OG_MAP_VIEW, ogMapWindow, type MapBounds } from './og-card';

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

  it('a figure is not called current, and carries its day when nobody checked it lately', () => {
    const now = new Date('2026-12-24T00:00:00Z');
    expect(ogKpiLabel('Current Detention Population', { lastUpdated: '2026-07-10' }, now, 'live', 'en')).toBe('Detention Population, as of Jul 10, 2026');
    expect(ogKpiLabel('Población detenida actual', { lastUpdated: '2026-07-10' }, now, 'live', 'es')).toMatch(/^Población detenida, al 10 jul\.? 2026$/);
    expect(ogKpiLabel('Current Detention Population', { lastUpdated: '2026-12-22' }, now, 'live', 'en')).toBe('Detention Population');
    expect(ogDayBadge('live', 295, 'es')).toBe('DÍA 295');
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

describe('ogMapWindow', () => {
  const at = (b: MapBounds) => {
    const w = ogMapWindow(b);
    return { w, x: (lon: number) => (lon - w.lonLeft) / w.degPerPx, y: (lat: number) => (w.latTop - lat) / w.degPerPx };
  };
  const mid = { x: (OG_MAP_VIEW.left + OG_MAP_VIEW.right) / 2, y: (OG_MAP_VIEW.top + OG_MAP_VIEW.bottom) / 2 };
  const REGIONS: Record<string, MapBounds> = {
    iraq: { lonMin: 38, lonMax: 51, latMin: 28, latMax: 38 },
    india: { lonMin: 60, lonMax: 98, latMin: 5, latMax: 40 },
    mexico: { lonMin: -119, lonMax: -87, latMin: 14, latMax: 33 },
    pacific: { lonMin: 150, lonMax: 180, latMin: -20, latMax: 10 },
  };
  it.each(Object.entries(REGIONS))('%s is whole and centred in what the panel leaves free', (_, b) => {
    const { x, y } = at(b);
    expect(x((b.lonMin + b.lonMax) / 2)).toBeCloseTo(mid.x, 5);
    expect(y((b.latMin + b.latMax) / 2)).toBeCloseTo(mid.y, 5);
    expect(x(b.lonMin)).toBeGreaterThan(OG_MAP_VIEW.left);
    expect(x(b.lonMax)).toBeLessThan(OG_MAP_VIEW.right);
    expect(y(b.latMax)).toBeGreaterThan(OG_MAP_VIEW.top);
    expect(y(b.latMin)).toBeLessThan(OG_MAP_VIEW.bottom);
  });
  it('never shows past a pole, worldwide topics and polar ones included', () => {
    for (const b of [{ lonMin: -180, lonMax: 180, latMin: -90, latMax: 90 }, { lonMin: -60, lonMax: 0, latMin: 70, latMax: 85 }, { lonMin: 0, lonMax: 90, latMin: -90, latMax: -70 }]) {
      const w = ogMapWindow(b);
      expect(w.latTop).toBeLessThanOrEqual(90);
      expect(w.latTop - OG_HEIGHT * w.degPerPx).toBeGreaterThanOrEqual(-90 - 1e-9);
    }
  });
});
