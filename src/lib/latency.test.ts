import { describe, it, expect } from 'vitest';
import {
  percentile, durationMin, stageStats, inferAlertedAt, itemsFromTriage, mergeItems, firstLiveAt,
  leadVsTier12, trustedPublishedAt, keepItem, inWindow, REAL_PUBLISHED_AT_SINCE,
  type LatencyItem, type TriageLike,
} from './latency';
import { topicKeyOf, sameTopic } from '../../scripts/hourly-light-scan';

const item = (over: Partial<LatencyItem> = {}): LatencyItem => ({
  url: 'https://a.example/x', title: 'Strike hits port in Hodeidah', tracker: 'yemen', source: 'bbc', sourceTier: 2,
  feedOrigin: 'rss', decision: 'update', publishedAt: null, firstSeenAt: '2026-12-10T10:00:00.000Z',
  alertedAt: null, committedAt: null, liveAt: null, ...over,
});

const entry = (over: Partial<TriageLike> & { cand?: Partial<TriageLike['candidate']> } = {}): TriageLike => {
  const { cand, ...rest } = over;
  return {
    timestamp: '2026-12-10T10:00:00.000Z', decision: 'update', scanType: 'light',
    candidate: {
      title: 'Strike hits port in Hodeidah', url: 'https://a.example/x', source: 'bbc',
      timestamp: '2026-12-10T09:30:00.000Z', matchedTracker: 'yemen', feedOrigin: 'rss', sourceTier: 2, ...cand,
    },
    ...rest,
  };
};

describe('percentile', () => {
  it('nearest rank, null on empty', () => {
    expect(percentile([], 50)).toBeNull();
    expect(percentile([5], 90)).toBe(5);
    expect(percentile([1, 2, 3, 4, 5, 6, 7, 8, 9, 10], 50)).toBe(5);
    expect(percentile([1, 2, 3, 4, 5, 6, 7, 8, 9, 10], 90)).toBe(9);
  });
});

describe('durationMin', () => {
  it('clamps clock skew but keeps real negatives', () => {
    expect(durationMin('2026-12-10T10:00:00Z', '2026-12-10T10:30:00Z')).toBe(30);
    expect(durationMin('2026-12-10T10:01:00Z', '2026-12-10T10:00:00Z')).toBe(0);
    expect(durationMin('2026-12-10T11:00:00Z', '2026-12-10T10:00:00Z')).toBe(-60);
    expect(durationMin(null, '2026-12-10T10:00:00Z')).toBeNull();
  });
});

describe('stageStats', () => {
  it('computes p50/p90 per stage and carries the SLO', () => {
    const items = [10, 20, 30, 40].map((m) => item({
      publishedAt: '2026-12-10T09:00:00.000Z',
      firstSeenAt: new Date(Date.parse('2026-12-10T09:00:00Z') + m * 60_000).toISOString(),
      alertedAt: new Date(Date.parse('2026-12-10T09:00:00Z') + (m + 1) * 60_000).toISOString(),
    }));
    const s = stageStats(items);
    const det = s.find((x) => x.id === 'publish_to_detect')!;
    expect(det).toMatchObject({ n: 4, p50Min: 20, p90Min: 40 });
    const alert = s.find((x) => x.id === 'publish_to_alert')!;
    expect(alert).toMatchObject({ n: 4, p50Min: 21, sloP50Min: 20, sloP90Min: 45 });
    expect(s.find((x) => x.id === 'publish_to_live')).toMatchObject({ n: 0, p50Min: null, sloP90Min: 180 });
  });

  it('counts negatives apart instead of averaging them in', () => {
    const s = stageStats([item({ firstSeenAt: '2026-12-10T10:00:00Z', committedAt: '2026-12-09T10:00:00Z' })]);
    expect(s.find((x) => x.id === 'detect_to_commit')).toMatchObject({ n: 0, negative: 1 });
  });
});

describe('trustedPublishedAt', () => {
  it('distrusts scan-time stamps written before #401', () => {
    const before = entry({ timestamp: '2026-12-07T10:00:00.000Z' });
    expect(trustedPublishedAt(before)).toBeNull();
    expect(trustedPublishedAt(entry({ timestamp: REAL_PUBLISHED_AT_SINCE }))).toBe('2026-12-10T09:30:00.000Z');
    // Bluesky always carried createdAt.
    expect(trustedPublishedAt(entry({ timestamp: '2026-12-07T10:00:00.000Z', cand: { feedOrigin: 'bluesky' } }))).toBe('2026-12-10T09:30:00.000Z');
  });
});

describe('inferAlertedAt', () => {
  const key = topicKeyOf('Strike hits port in Hodeidah');
  it('matches the alert sent in the same scan iteration', () => {
    const at = inferAlertedAt(entry(), [{ tracker: 'yemen', topicKey: key, ts: '2026-12-10T09:59:58.000Z' }], topicKeyOf);
    expect(at).toBe('2026-12-10T09:59:58.000Z');
  });
  it('a "posted" decision whose send was skipped (cooldown, cap) has no alert', () => {
    expect(inferAlertedAt(entry(), [{ tracker: 'yemen', topicKey: key, ts: '2026-12-10T05:00:00.000Z' }], topicKeyOf)).toBeNull();
    expect(inferAlertedAt(entry(), [{ tracker: 'gaza', topicKey: key, ts: '2026-12-10T09:59:58.000Z' }], topicKeyOf)).toBeNull();
    expect(inferAlertedAt(entry({ decision: 'defer' }), [{ tracker: 'yemen', topicKey: key, ts: '2026-12-10T09:59:58.000Z' }], topicKeyOf)).toBeNull();
  });
  it('prefers an explicit stamp on the entry', () => {
    expect(inferAlertedAt(entry({ alertedAt: '2026-12-10T09:59:00.000Z' }), [], topicKeyOf)).toBe('2026-12-10T09:59:00.000Z');
  });
});

describe('itemsFromTriage + mergeItems', () => {
  it('one item per URL with the earliest sighting and strongest decision', () => {
    const m = itemsFromTriage([
      entry({ timestamp: '2026-12-10T11:00:00.000Z', decision: 'update' }),
      entry({ timestamp: '2026-12-10T10:00:00.000Z', decision: 'defer', cand: { url: 'https://www.a.example/x?utm_source=rss' } }),
    ], [], topicKeyOf, (u) => u.replace('www.', '').replace(/\?.*$/, ''));
    expect(m.size).toBe(1);
    const it0 = [...m.values()][0];
    expect(it0.firstSeenAt).toBe('2026-12-10T10:00:00.000Z');
    expect(it0.decision).toBe('update');
  });

  it('keeps a stamp only an earlier run could see (alerts leave state.json after 48 h)', () => {
    const prev = [item({ alertedAt: '2026-12-10T10:00:01.000Z', committedAt: '2026-12-10T10:20:00.000Z' })];
    const cur = new Map([['https://a.example/x', item()]]);
    const merged = mergeItems(prev, cur, (u) => u);
    expect(merged.get('https://a.example/x')).toMatchObject({ alertedAt: '2026-12-10T10:00:01.000Z', committedAt: '2026-12-10T10:20:00.000Z' });
  });
});

describe('firstLiveAt', () => {
  it('first successful deploy that started after the commit', () => {
    const deploys = [
      { startedAt: '2026-12-10T10:10:00Z', finishedAt: '2026-12-10T10:30:00Z' }, // before the commit
      { startedAt: '2026-12-10T12:00:00Z', finishedAt: '2026-12-10T12:25:00Z' },
      { startedAt: '2026-12-10T11:00:00Z', finishedAt: '2026-12-10T11:26:00Z' },
    ];
    expect(firstLiveAt('2026-12-10T10:20:00Z', deploys)).toBe('2026-12-10T11:26:00Z');
    expect(firstLiveAt('2026-12-10T13:00:00Z', deploys)).toBeNull();
    expect(firstLiveAt(null, deploys)).toBeNull();
  });
});

describe('leadVsTier12', () => {
  it('positive when a tier 3–4 source put the story in front of us before any tier 1–2 published', () => {
    const lead = leadVsTier12([
      item({ url: 'tg:1', title: 'Explosion reported at Hodeidah port', source: 'tg:osint', sourceTier: 3, firstSeenAt: '2026-12-10T09:00:00.000Z' }),
      item({ url: 'bbc:1', title: 'Explosion at Hodeidah port, officials say', sourceTier: 2, publishedAt: '2026-12-10T09:40:00.000Z', firstSeenAt: '2026-12-10T10:00:00.000Z' }),
      // Another story where the major outlet was first.
      item({ url: 'ap:2', title: 'Cabinet resigns in Sanaa government crisis', sourceTier: 2, publishedAt: '2026-12-10T08:00:00.000Z', firstSeenAt: '2026-12-10T08:30:00.000Z' }),
    ], topicKeyOf, sameTopic);
    expect(lead.n).toBe(2);
    expect(lead.ahead).toBe(1);
    expect(lead.p90Min).toBe(40);
  });
});

describe('window and retention', () => {
  it('drops discards from the persisted ledger and anything older than the window', () => {
    expect(keepItem(item({ decision: 'discard' }))).toBe(false);
    expect(keepItem(item({ decision: 'discard', alertedAt: '2026-12-10T10:00:00Z' }))).toBe(true);
    const now = new Date('2026-12-17T10:00:00Z');
    expect(inWindow(item({ firstSeenAt: '2026-12-10T10:00:01Z' }), now)).toBe(true);
    expect(inWindow(item({ firstSeenAt: '2026-12-10T09:00:00Z' }), now)).toBe(false);
  });
});
