import { describe, it, expect } from 'vitest';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import type { ShadowFile } from '../../../../scripts/lib/decider-shadow';
import {
  percent, formatPercent, formatMs, totals, splitTransitions, deciderGate, rescuedList, safeHref,
  DeciderShadowPanel, type ShadowDay,
} from './DeciderShadowPanel';

const day = (over: Partial<ShadowDay> = {}): ShadowDay => ({
  runs: 1, candidates: 10, asked: 8,
  transitions: { 'discard→discard': 6, 'discard→queue': 2, 'queue→discard': 1, 'queue→queue': 1 },
  vsHeavy: { n: 10, kwRight: 2, bRight: 5, droppedHeavyAgreed: 5, droppedHeavyDisagreed: 0 },
  latencyMs: [4000, 5000], latencyP50: 5000, rescued: [],
  ...over,
});

const file = (days: Record<string, ShadowDay>): ShadowFile => ({
  version: 1, model: 'org/model', revision: 'eca68159a790d1e7', lastWindowEnd: '2026-12-12T22:29:41.908Z', days,
});

/** n consecutive December days, all like `d`. */
const daysOf = (n: number, d: ShadowDay) => Object.fromEntries(Array.from({ length: n }, (_, i) => [`2026-12-${String(i + 1).padStart(2, '0')}`, d]));

describe('helpers', () => {
  it('percent and its formatting', () => {
    expect(percent(1, 4)).toBe(25);
    expect(percent(3, 0)).toBeNull();
    expect(formatPercent(null)).toBe('—');
    expect(formatPercent(33.333)).toBe('33%');
    expect(formatMs(null)).toBe('—');
    expect(formatMs(850)).toBe('850 ms');
    expect(formatMs(4129)).toBe('4.1 s');
  });

  it('totals sum every day, and splitTransitions separates the two moves B makes', () => {
    const t = totals(file({ '2026-12-11': day(), '2026-12-12': day({ candidates: 0, asked: 0, transitions: {}, vsHeavy: { n: 0, kwRight: 0, bRight: 0, droppedHeavyAgreed: 0, droppedHeavyDisagreed: 0 } }) }));
    expect(t.days).toBe(2);
    expect(t.daysWithData).toBe(1);
    expect(t.candidates).toBe(10);
    expect(t.vsHeavy).toEqual({ n: 10, kwRight: 2, bRight: 5, droppedHeavyAgreed: 5, droppedHeavyDisagreed: 0 });
    expect(splitTransitions(t.transitions)).toEqual({ unchanged: 7, rescued: 2, dropped: 1, other: 0 });
    expect(splitTransitions({ 'alert→discard': 1 })).toEqual({ unchanged: 0, rescued: 0, dropped: 0, other: 1 });
  });

  it('rescuedList is newest day first and one entry per URL', () => {
    const r = { title: 'Eisenkot set to oust Netanyahu', url: 'https://www.reuters.com/a', tracker: 'israel-politics' };
    const list = rescuedList(file({
      '2026-12-10': day({ rescued: [r, { title: 'old', url: 'https://x/old', tracker: 't' }] }),
      '2026-12-11': day({ rescued: [r] }),
    }));
    expect(list.map((x) => [x.day, x.url])).toEqual([['2026-12-11', 'https://www.reuters.com/a'], ['2026-12-10', 'https://x/old']]);
  });

  it('safeHref keeps only http(s) links', () => {
    expect(safeHref('https://a.b/c')).toBe('https://a.b/c');
    expect(safeHref('javascript:alert(1)')).toBeNull();
    expect(safeHref('')).toBeNull();
  });
});

describe('promotion gate', () => {
  it('no data at all: nothing is met, nothing is claimed', () => {
    const g = deciderGate(null);
    expect(g.met).toBe(false);
    expect(g.checks.map((c) => c.status)).toEqual(['not-enough-data', 'not-enough-data', 'not-enough-data']);
  });

  it('is met with 7 days, +15 points and < 5% contradicted out of ≥ 30 drops', () => {
    // 7 × (B 5/10 vs keywords 2/10) = +30 points; 35 drops, none contradicted.
    const g = deciderGate(file(daysOf(7, day())));
    expect(g.checks.map((c) => [c.id, c.status])).toEqual([['days', 'met'], ['agreement', 'met'], ['drops', 'met']]);
    expect(g.met).toBe(true);
  });

  it('six days is not enough, whatever the other numbers', () => {
    const g = deciderGate(file(daysOf(6, day())));
    expect(g.checks[0].status).toBe('not-enough-data');
    expect(g.met).toBe(false);
  });

  it('agreement: exactly +15 points passes, +14 does not', () => {
    const at = (kw: number, b: number) => deciderGate(file(daysOf(7, day({ vsHeavy: { n: 100, kwRight: kw, bRight: b, droppedHeavyAgreed: 5, droppedHeavyDisagreed: 0 } })))).checks[1];
    expect(at(20, 35).status).toBe('met');
    expect(at(20, 34).status).toBe('not-met');
    expect(at(20, 34).detail).toContain('B 34% vs keywords 20% of 700');
  });

  it('drops: fewer than 30 is not enough data; 5% contradicted fails, under 5% passes', () => {
    const at = (agreed: number, contradicted: number) =>
      deciderGate(file({ '2026-12-01': day({ vsHeavy: { n: 10, kwRight: 2, bRight: 5, droppedHeavyAgreed: agreed, droppedHeavyDisagreed: contradicted } }) })).checks[2];
    expect(at(29, 0).status).toBe('not-enough-data');
    expect(at(38, 2).status).toBe('not-met'); // 2 / 40 = 5%
    expect(at(39, 1).status).toBe('met'); // 1 / 40 = 2.5%
    expect(at(39, 1).detail).toBe('1 of 40 drop(s) contradicted (3%)');
  });
});

describe('panel', () => {
  it('a missing or empty file shows "no shadow runs yet", never a table of zeros', () => {
    for (const data of [null, file({})]) {
      const html = renderToStaticMarkup(createElement(DeciderShadowPanel, { data }));
      expect(html).toContain('No shadow runs yet');
      expect(html).not.toContain('<table');
    }
  });

  it('renders per-day rows, totals, agreement percentages, the gate and the rescued links', () => {
    const html = renderToStaticMarkup(createElement(DeciderShadowPanel, {
      data: file({
        '2026-12-11': day({ rescued: [{ title: 'Eisenkot set to oust Netanyahu', url: 'https://www.reuters.com/a', tracker: 'israel-politics' }] }),
        '2026-12-12': day({ vsHeavy: { n: 0, kwRight: 0, bRight: 0, droppedHeavyAgreed: 0, droppedHeavyDisagreed: 0 } }),
      }),
      now: new Date('2026-12-13T06:00:00Z'),
    }));
    expect(html).toContain('data-day="2026-12-12"');
    expect(html).toContain('data-day="total"');
    // Day 2026-12-11: keywords 2/10, B 5/10.
    expect(html).toMatch(/data-day="2026-12-11".*?>20%<.*?>50%</s);
    // A day the heavy scan has not triaged shows dashes, not 0%.
    expect(html).toMatch(/data-day="2026-12-12".*?>0<\/td><td[^>]*>—<\/td><td[^>]*>—</s);
    expect(html).toContain('5.0 s');
    expect(html).toContain('Promotion gate: not met yet');
    expect(html).toContain('≥ 7 days with data');
    expect(html).toContain('keywords + 15 points');
    expect(html).toContain('&lt; 5% with ≥ 30 drops');
    expect(html).toContain('data-gate="days" data-status="not-enough-data"');
    expect(html).toContain('href="https://www.reuters.com/a"');
    expect(html).toContain('israel-politics');
    expect(html).not.toContain('stale');
  });

  it('flags a file whose writer stopped', () => {
    const html = renderToStaticMarkup(createElement(DeciderShadowPanel, { data: file({ '2026-12-11': day() }), now: new Date('2026-12-20T00:00:00Z') }));
    expect(html).toContain('— stale');
  });
});
