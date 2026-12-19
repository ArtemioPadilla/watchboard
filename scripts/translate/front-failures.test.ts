import { describe, it, expect } from 'vitest';
import { emptyFrontFailures, frontAlertText, recordFrontRun } from './front-failures';
import { sha256, type TableItem } from './string-table';
import { TIERS } from './priority';

const DAY = 86_400_000;
const T0 = Date.parse('2026-12-14T22:00:00Z');
const item = (id: string, text: string, tier: number = TIERS.front): TableItem => ({ id, hash: sha256(text), f: 'meta.json footerNote', text, tier, src: 'sheinbaum-presidency/meta.json' });

describe('recordFrontRun', () => {
  const footer = item('s1', 'Data sourced from Diario Oficial, INEGI');
  const event = item('s2', 'Negotiators meet', TIERS.recentEvents);
  const rejected = { accepted: [], rejected: [{ id: 's1.2', reason: 'identical to the English', text: '' }, { id: 's2', reason: 'empty', text: '' }] };

  it('counts front rejections only, alerts on the second, then at most weekly, and forgets an accepted string', () => {
    const st = emptyFrontFailures('es');
    let r = recordFrontRun(st, [[footer, event]], [rejected], T0);
    expect(r).toMatchObject({ changed: true, alerts: [] });
    expect(Object.keys(st.items)).toEqual([footer.hash]);
    r = recordFrontRun(st, [[footer, event]], [rejected], T0 + 3 * DAY);
    expect(r.alerts.map((a) => a.count)).toEqual([2]);
    expect(frontAlertText('es', r.alerts)).toContain('sheinbaum-presidency/meta.json footerNote: identical to the English ×2');
    expect(recordFrontRun(st, [[footer]], [rejected], T0 + 4 * DAY).alerts).toEqual([]);
    expect(recordFrontRun(st, [[footer]], [rejected], T0 + 11 * DAY).alerts.map((a) => a.count)).toEqual([4]);
    // Left out by the model: not counted, nothing changes.
    expect(recordFrontRun(st, [[footer]], [{ accepted: [], rejected: [] }], T0 + 12 * DAY).changed).toBe(false);
    r = recordFrontRun(st, [[footer]], [{ accepted: [{ item: footer, translation: 'Datos de …' }], rejected: [] }], T0 + 13 * DAY);
    expect(r.changed).toBe(true);
    expect(st.items).toEqual({});
  });

  it('forgets a record not seen for 30 days', () => {
    const st = emptyFrontFailures('es');
    recordFrontRun(st, [[footer]], [rejected], T0);
    recordFrontRun(st, [], [], T0 + 31 * DAY);
    expect(st.items).toEqual({});
  });
});
