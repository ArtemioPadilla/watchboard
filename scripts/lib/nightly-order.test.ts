import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { NEVER_RAN, NIGHTLY_MAX_TRACKERS_DEFAULT, capDue, orderDue, overdueTier, parseDueList } from './nightly-order';
import { recentEventCount } from '../nightly-order';

describe('nightly cap order', () => {
  it('counts whole intervals overdue; due through the slack is one', () => {
    expect(overdueTier(979)).toBe(1);
    expect(overdueTier(1041)).toBe(1);
    expect(overdueTier(1999)).toBe(1);
    expect(overdueTier(2000)).toBe(2);
    expect(overdueTier(7900)).toBe(7);
    expect(overdueTier(NEVER_RAN)).toBeGreaterThan(overdueTier(50_000));
  });

  it('several intervals overdue goes before merely due, whatever the activity', () => {
    const order = orderDue(
      [{ slug: 'busy-due', overdue: 1041 }, { slug: 'quiet-overdue', overdue: 3700 }, { slug: 'new', overdue: NEVER_RAN }],
      { 'busy-due': { events: 40, daysSinceNightly: 1 }, 'quiet-overdue': { events: 0, daysSinceNightly: 25 } },
    );
    expect(order.map((d) => d.slug)).toEqual(['new', 'quiet-overdue', 'busy-due']);
  });

  it('among the merely due the most active run, not the first of the alphabet (2026-12-20)', () => {
    // Every one of these sat at ratio ≈ 1.0; the slug tie-break ran the
    // quiet ones and deferred ukraine, yemen-conflict and north-korea.
    const due = [
      { slug: 'bts', overdue: 1041 },
      { slug: 'colombia-earthquake-2026', overdue: 1041 },
      { slug: 'papua-riots-2026', overdue: 1041 },
      { slug: 'ukraine', overdue: 1041 },
      { slug: 'yemen-conflict', overdue: 1041 },
      { slug: 'north-korea', overdue: 1013 },
      { slug: 'sheinbaum-presidency', overdue: 979 },
    ];
    const activity = {
      bts: { events: 2, daysSinceNightly: 1 },
      'colombia-earthquake-2026': { events: 0, daysSinceNightly: 1 },
      'papua-riots-2026': { events: 0, daysSinceNightly: 1 },
      ukraine: { events: 9, daysSinceNightly: 1 },
      'yemen-conflict': { events: 6, daysSinceNightly: 1 },
      'north-korea': { events: 4, daysSinceNightly: 3 },
      'sheinbaum-presidency': { events: 2, daysSinceNightly: 13.7 },
    };
    const cut = capDue(due, activity, 5);
    expect(cut.run).toEqual(['ukraine', 'yemen-conflict', 'north-korea', 'sheinbaum-presidency', 'bts']);
    expect(cut.deferred).toEqual(['colombia-earthquake-2026', 'papua-riots-2026']);
  });

  it('among quiet ones with the same events, the one people read', () => {
    const due = ['a-quiet', 'b-read'].map((slug) => ({ slug, overdue: 1010 }));
    expect(orderDue(due, { 'a-quiet': { events: 1, readers: 0 }, 'b-read': { events: 1, readers: 12 } })[0].slug).toBe('b-read');
    expect(orderDue(due, { 'a-quiet': { events: 2, readers: 0 }, 'b-read': { events: 1, readers: 12 } })[0].slug).toBe('a-quiet');
  });

  it('equal activity: the longest since its nightly, then the exact ratio, then the slug', () => {
    const due = [
      { slug: 'b', overdue: 1005 },
      { slug: 'a', overdue: 1005 },
      { slug: 'c', overdue: 1005 },
      { slug: 'd', overdue: 1300 },
    ];
    const act = { a: { events: 1, daysSinceNightly: 7 }, b: { events: 1, daysSinceNightly: 7 }, c: { events: 1, daysSinceNightly: 14 }, d: { events: 1, daysSinceNightly: 7 } };
    expect(orderDue(due, act).map((x) => x.slug)).toEqual(['c', 'd', 'a', 'b']);
    // No activity data at all (the CLI failed to read it): still total and deterministic.
    expect(orderDue(due).map((x) => x.slug)).toEqual(['d', 'a', 'b', 'c']);
  });

  it('caps at the default when the cap is not a positive integer, and never loses a tracker', () => {
    const due = Array.from({ length: 70 }, (_, i) => ({ slug: `t${String(i).padStart(2, '0')}`, overdue: 1000 + i }));
    for (const cap of [Number.NaN, 0, -3, 2.5]) {
      const cut = capDue(due, {}, cap);
      expect(cut.run).toHaveLength(NIGHTLY_MAX_TRACKERS_DEFAULT);
      expect([...cut.run, ...cut.deferred].sort()).toEqual(due.map((d) => d.slug).sort());
    }
    expect(NIGHTLY_MAX_TRACKERS_DEFAULT).toBe(45);
    expect(capDue(due, {}, 100).deferred).toEqual([]);
  });

  it('parses the resolve step\'s lines and drops anything that is not `OVERDUE slug`', () => {
    expect(parseDueList('1200 a\n999999 b-2\n\njunk\n12 $(rm -rf)\n1300 a\n')).toEqual([
      { slug: 'a', overdue: 1200 },
      { slug: 'b-2', overdue: 999999 },
    ]);
  });
});

describe('recentEventCount', () => {
  let root: string;
  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'nightly-order-'));
    mkdirSync(join(root, 'trackers', 'x', 'data', 'events'), { recursive: true });
  });
  afterEach(() => rmSync(root, { recursive: true, force: true }));

  it('counts the events of the last 7 days of partitions and nothing else', () => {
    const ev = join(root, 'trackers', 'x', 'data', 'events');
    writeFileSync(join(ev, '2026-12-20.json'), JSON.stringify([{ id: 'a' }, { id: 'b' }]));
    writeFileSync(join(ev, '2026-12-13.json'), JSON.stringify([{ id: 'c' }]));
    writeFileSync(join(ev, '2026-12-12.json'), JSON.stringify([{ id: 'old' }]));
    writeFileSync(join(ev, '2026-12-19.json'), '{not json');
    writeFileSync(join(ev, 'notes.json'), JSON.stringify([{ id: 'stray' }]));
    const now = new Date('2026-12-20T16:00:00Z');
    expect(recentEventCount(root, 'x', now)).toBe(3);
    expect(recentEventCount(root, 'missing', now)).toBe(0);
  });
});
