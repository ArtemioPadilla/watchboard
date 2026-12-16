import { describe, it, expect } from 'vitest';
import { createHash } from 'node:crypto';
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { FeatureCollection } from 'geojson';
import { camBox, clipRing, DETAIL_SCALE, orient, regionsFor, simplify } from './geo-crop';
import { BRIEF_TIMING, briefTimeline, DEEP_TIMING, deepTimeline, estimateSegment, framesOf, FPS, SILENT_CPS, spreadWords } from './timing';
import { dateWords, shortHeadline, styleProblem, toKpi, ungrounded } from './judge';
import { worldName } from './places';
import { ensurePinned, type Pinned } from './pinned';
import { dayNumber, fmtDay, shortDate } from './dates';
import { pickBrief, shownSets, type BriefCandidate } from './select';
import type { TrackerEvent, TrackerInfo } from './data';
import { BriefPlanSchema, DeepPlanSchema } from './types';

const fixture = (name: string) => JSON.parse(readFileSync(join(__dirname, 'fixtures', name), 'utf8'));

describe('geo-crop', () => {
  // A closed ring starts and ends on one point. Douglas–Peucker measured every
  // vertex against that zero-length "line", found distance 0 everywhere and
  // reduced each ring to its two end points, so the crop kept almost no countries.
  it('simplify keeps the shape of a closed ring', () => {
    const square: [number, number][] = [[0, 0], [0, 1], [0.5, 1.0001], [1, 1], [1, 0], [0, 0]];
    const out = simplify(square, 0.01);
    expect(out).toEqual([[0, 0], [0, 1], [1, 1], [1, 0], [0, 0]]);
  });

  it('simplify drops points closer to the line than the tolerance, keeps the rest', () => {
    const line: [number, number][] = [[0, 0], [1, 0.001], [2, 0], [3, 1], [4, 0], [5, 0], [6, 0]];
    expect(simplify(line, 0.01)).toEqual([[0, 0], [2, 0], [3, 1], [4, 0], [6, 0]]);
  });

  it('clipRing cuts a ring to the box and closes it; a ring outside gives null', () => {
    const ring: [number, number][] = [[-1, -1], [-1, 2], [2, 2], [2, -1], [-1, -1]];
    const c = clipRing(ring, [0, 0, 1, 1])!;
    expect(c[0]).toEqual(c[c.length - 1]);
    for (const [x, y] of c) {
      expect(x).toBeGreaterThanOrEqual(0);
      expect(x).toBeLessThanOrEqual(1);
      expect(y).toBeGreaterThanOrEqual(0);
      expect(y).toBeLessThanOrEqual(1);
    }
    expect(clipRing([[5, 5], [5, 6], [6, 6], [6, 5], [5, 5]], [0, 0, 1, 1])).toBeNull();
  });

  it('orient makes exterior rings clockwise and holes counter-clockwise, as d3-geo reads them', () => {
    const ccw: [number, number][] = [[0, 0], [1, 0], [1, 1], [0, 1], [0, 0]];
    expect(orient(ccw, true)).toEqual([...ccw].reverse());
    expect(orient(ccw, false)).toBe(ccw);
  });

  it('camBox is null at globe zoom, and a box around the camera when zoomed in', () => {
    expect(camBox({ lon: 35, lat: 31, scale: DETAIL_SCALE - 1 })).toBeNull();
    const b = camBox({ lon: 35, lat: 31, scale: 8000 })!;
    expect(b[0]).toBeLessThan(35);
    expect(b[2]).toBeGreaterThan(35);
    expect(b[1]).toBeLessThan(31);
    expect(b[3]).toBeGreaterThan(31);
  });

  it('regionsFor merges nearby cameras and keeps far-apart stories as separate small regions', () => {
    const levant = [{ lon: 35, lat: 31, scale: 8000 }, { lon: 35.5, lat: 33.5, scale: 9000 }];
    const korea = { lon: 127, lat: 37.5, scale: 6000 };
    const globe = { lon: 0, lat: 0, scale: 470 };
    const r = regionsFor([...levant, korea, globe]);
    expect(r).toHaveLength(2);
    expect(r[0].scale).toBe(9000);
    expect(r[0].bbox[2]).toBeLessThan(r[1].bbox[0]);
  });
});

describe('timing', () => {
  it('brief: a lead-in, later stories wait for the hop, the last one holds the tail', () => {
    const t = briefTimeline([{ duration: 10 }, { duration: 8 }, { duration: 5 }]);
    expect(t.voice[0]).toBeCloseTo(BRIEF_TIMING.lead);
    expect(t.voice[1]).toBeCloseTo(t.starts[1] + BRIEF_TIMING.later);
    expect(t.starts).toHaveLength(4);
    expect(t.total).toBeCloseTo(BRIEF_TIMING.lead + 10 + BRIEF_TIMING.pad + BRIEF_TIMING.later + 8 + BRIEF_TIMING.pad + BRIEF_TIMING.later + 5 + BRIEF_TIMING.tail);
    expect(t.starts[3]).toBe(t.total);
  });

  it('deep dive: scenes back to back with a breath, the voice never before its scene', () => {
    const t = deepTimeline([{ duration: 6 }, { duration: 9 }]);
    expect(t.voice).toEqual([DEEP_TIMING.lead, t.starts[1]]);
    expect(t.total).toBeCloseTo(DEEP_TIMING.lead + 6 + DEEP_TIMING.pad + 9 + DEEP_TIMING.tail);
  });

  it('the composition length covers the last frame of the timeline', () => {
    expect(framesOf(10)).toBe(10 * FPS);
    expect(framesOf(10.01)).toBe(10 * FPS + 1);
    expect(framesOf(0)).toBe(1);
  });

  it('spreadWords covers the stretch exactly, in order, and gives a comma its pause', () => {
    const w = spreadWords('Talks resume, officials say', 2, 4);
    expect(w.map((x) => x.w)).toEqual(['Talks', 'resume,', 'officials', 'say']);
    expect(w[0].s).toBe(2);
    expect(w[w.length - 1].e).toBe(6);
    for (let i = 1; i < w.length; i++) expect(w[i].s).toBe(w[i - 1].e);
    expect(w[1].e - w[1].s).toBeGreaterThan(w[0].e - w[0].s);
  });

  it('estimateSegment times silent text at the measured pace', () => {
    const text = 'x'.repeat(140);
    expect(estimateSegment(text).duration).toBeCloseTo(140 / SILENT_CPS);
    expect(estimateSegment('Hi').duration).toBe(1.2);
  });
});

describe('dates', () => {
  it('formats and counts days in UTC', () => {
    expect(shortDate('2026-12-14')).toBe('DEC 14');
    expect(dayNumber('2026-12-10') - dayNumber('2026-12-06')).toBe(4);
    expect(fmtDay(dayNumber('2026-12-06'))).toBe('DEC 6');
  });
});

describe('judge helpers', () => {
  it('shortHeadline cuts a long title at its last clause break, never mid-clause', () => {
    const t = "Netanyahu mobilises supporters against Eisenkot's new government after violent weekend protests in Tel Aviv";
    expect(shortHeadline(t)).toBe("Netanyahu mobilises supporters against Eisenkot's new government");
    expect(shortHeadline('Short title stays')).toBe('Short title stays');
    const noBreak = 'A'.repeat(90);
    expect(shortHeadline(noBreak)).toBe(noBreak);
  });

  it('ungrounded reports a figure the data does not contain, and accepts one it does', () => {
    const grounding = `Police detained 12 protesters on ${dateWords('2026-12-14')}.`;
    expect(ungrounded('Police detained 12 protesters on December 14.', grounding)).toEqual([]);
    expect(ungrounded('Police detained 400 protesters.', grounding).length).toBeGreaterThan(0);
  });

  it('dateWords writes the date the ways a script may say it', () => {
    expect(dateWords('2026-12-06')).toBe('December 6, 2026 6 Dec 2026');
    expect(dateWords('Dec 6')).toBe('');
  });

  it('styleProblem refuses clickbait, hashtags, links and emoji', () => {
    expect(styleProblem('Talks resume in Doha.')).toBeNull();
    for (const bad of ['SHOCKING twist in Doha', 'Talks resume #news', 'See https://x.y', 'Talks resume 🔥', 'Talks resume!']) {
      expect(styleProblem(bad)).not.toBeNull();
    }
  });

  it('toKpi counts up only a plain figure and keeps the display value verbatim', () => {
    expect(toKpi({ id: 'a', label: 'Warheads', value: '~50' })).toMatchObject({ value: '~50', num: 50, prefix: '~', suffix: '', decimals: 0 });
    expect(toKpi({ id: 'b', label: 'Deaths', value: '4,386' })).toMatchObject({ num: 4386 });
    expect(toKpi({ id: 'c', label: 'GDP', value: '-6.4%' })).toMatchObject({ num: -6.4, suffix: '%', decimals: 1 });
    expect(toKpi({ id: 'd', label: 'Aid', value: '$1.2 billion' })).toMatchObject({ num: 1.2, prefix: '$', suffix: ' billion' });
    const status = toKpi({ id: 'e', label: 'Status', value: '3 of 5' });
    expect(status.value).toBe('3 of 5');
    expect(status.num).toBeUndefined();
  });
});

describe('worldName', () => {
  const world: FeatureCollection = {
    type: 'FeatureCollection',
    features: ['Israel', 'United States of America', 'Dem. Rep. Congo'].map((name) => ({ type: 'Feature', properties: { name }, geometry: { type: 'Point', coordinates: [0, 0] } })),
  };
  it("maps a country name to the map's own name, or null", () => {
    expect(worldName('Israel', world)).toBe('Israel');
    expect(worldName('United States', world)).toBe('United States of America');
    expect(worldName('DR Congo', world)).toBe('Dem. Rep. Congo');
    expect(worldName('Atlantis', world)).toBeNull();
  });
});

describe('ensurePinned', () => {
  const body = Buffer.from('pinned bytes');
  const pin = (sha256: string): Pinned => ({ file: 'f.bin', url: 'https://example.invalid/f.bin', sha256 });
  const good = createHash('sha256').update(body).digest('hex');
  const fetchOf = (bytes: Buffer, status = 200) => (async () => new Response(status === 200 ? new Uint8Array(bytes) : null, { status })) as unknown as typeof fetch;

  it('downloads, checks the hash, then keeps the file without fetching again', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'pinned-'));
    try {
      expect(await ensurePinned(pin(good), dir, fetchOf(body))).toBe('downloaded');
      expect(readFileSync(join(dir, 'f.bin')).equals(body)).toBe(true);
      const never = (async () => { throw new Error('fetched again'); }) as unknown as typeof fetch;
      expect(await ensurePinned(pin(good), dir, never)).toBe('kept');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('refuses a download whose hash differs and leaves nothing behind', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'pinned-'));
    try {
      await expect(ensurePinned(pin(good), dir, fetchOf(Buffer.from('tampered')))).rejects.toThrow(/sha256/);
      expect(readdirSync(dir)).toEqual([]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('replaces a stale local copy, and fails on an HTTP error', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'pinned-'));
    try {
      writeFileSync(join(dir, 'f.bin'), 'old');
      await expect(ensurePinned(pin(good), dir, fetchOf(body, 404))).rejects.toThrow(/HTTP 404/);
      expect(await ensurePinned(pin(good), dir, fetchOf(body))).toBe('downloaded');
      expect(existsSync(join(dir, 'f.bin.part'))).toBe(false);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe('pickBrief', () => {
  const today = '2026-12-16';
  const tracker = (slug: string, over: Partial<TrackerInfo> = {}): TrackerInfo => ({
    slug, name: slug, shortName: slug, icon: '', mapEnabled: true, breaking: false, frozen: false, activity: 50, domain: slug, ...over,
  });
  const event = (slug: string, id: string, over: Partial<TrackerEvent> = {}): TrackerEvent => ({
    slug, id, title: `A sufficiently long title about ${id}`, detail: '', date: today, pageDate: today,
    sources: [{ name: 'Reuters', tier: 2 }], ...over,
  });

  it('skips unverified, tier 3+, stale and already-shown events, and records why', () => {
    const trackers = [tracker('a'), tracker('b'), tracker('c'), tracker('d'), tracker('e')];
    const events = new Map([
      ['a', [event('a', 'ok-a')]],
      ['b', [event('b', 'unv', { status: 'unverified' })]],
      ['c', [event('c', 'weak', { sources: [{ name: 'Blog', tier: 3 }] })]],
      ['d', [event('d', 'old', { date: '2026-12-10', pageDate: '2026-12-10' })]],
      ['e', [event('e', 'shown')]],
    ]);
    const videos = [{ date: '2026-12-15', format: 'brief' as const, slugs: ['e'], eventIds: ['shown'], headlines: [] }];
    const { picks, excluded } = pickBrief(trackers, events, videos, today);
    expect(picks.map((p: BriefCandidate) => p.event.id)).toEqual(['ok-a']);
    const why = Object.fromEntries(excluded.map((x) => [x.eventId, x.reason]));
    expect(why.unv).toBe('marked unverified');
    expect(why.weak).toBe('no tier 1-2 source');
    expect(why.shown).toMatch(/shown in the last/);
    expect(why.old).toBeUndefined(); // outside the window: not even listed
  });

  it('takes at most two stories from one domain and never the same story twice', () => {
    const trackers = [tracker('a', { domain: 'conflict' }), tracker('b', { domain: 'conflict' }), tracker('c', { domain: 'conflict' }), tracker('d', { domain: 'science' })];
    const events = new Map([
      ['a', [event('a', 'a1', { title: 'Missile strikes hit the port city overnight' })]],
      ['b', [event('b', 'b1', { title: 'Missile strikes hit the port city overnight again' })]],
      ['c', [event('c', 'c1', { title: 'Ceasefire talks open in Doha with mediators' })]],
      ['d', [event('d', 'd1', { title: 'Fusion reactor holds plasma for a record time' })]],
    ]);
    const { picks } = pickBrief(trackers, events, [], today);
    const ids = picks.map((p) => p.event.id);
    expect(ids).toHaveLength(3);
    expect(ids).toContain('d1');
    expect(ids.filter((x) => x === 'a1' || x === 'b1')).toHaveLength(1);
  });

  it('a deep dive does not put its tracker on the brief cooldown', () => {
    const s = shownSets([{ date: '2026-12-15', format: 'deepdive', slugs: ['a'], eventIds: ['x'], headlines: ['h'] }], today);
    expect(s.lastShownBySlug.has('a')).toBe(false);
    expect(s.eventIds.has('x')).toBe(true);
  });
});

describe('fixtures (Studio default props) still parse', () => {
  it('brief and deep dive', () => {
    expect(() => BriefPlanSchema.parse(fixture('brief.json'))).not.toThrow();
    expect(() => DeepPlanSchema.parse(fixture('deepdive.json'))).not.toThrow();
  });
});
