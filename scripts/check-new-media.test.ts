import { describe, expect, it } from 'vitest';
import { homepageCandidates, measureUntilChosen, newMediaOf, runGate, summarise, RETRY_GAP_MS } from './check-new-media';
import { parseMediaDoc, renderDoc } from './lib/media-docs';
import type { ImageVerdict } from './lib/image-probe';

const FILE = 'trackers/t/data/events/2026-12-20.json';
const ev = (id: string, media: object[], tier = 2) => ({ id, title: id, year: 'Dec 20, 2026', sources: [{ name: 'X', tier, url: `https://x.com/${id}` }], media });
const img = (n: string, extra: object = {}) => ({ type: 'image', url: `https://x.com/${n}`, thumbnail: `https://img.x.com/${n}.jpg`, ...extra });

function fakeProbe(table: Record<string, ImageVerdict | ImageVerdict[]>) {
  const calls: string[] = [];
  const probe = async (url: string): Promise<ImageVerdict> => {
    calls.push(url);
    const v = table[url];
    if (Array.isArray(v)) return v[calls.filter((c) => c === url).length - 1] ?? v[v.length - 1];
    return v ?? { ok: true, status: 200, width: 1200, height: 630, format: 'jpeg' };
  };
  return { probe, calls };
}

describe('newMediaOf', () => {
  it('returns only pictures absent from the same event at the base', () => {
    const base = JSON.stringify([ev('e1', [img('a')])], null, 2);
    const doc = parseMediaDoc(FILE, JSON.stringify([ev('e1', [img('a'), img('b')]), ev('e2', [img('a')])], null, 2));
    expect(newMediaOf(doc, base).map((m) => `${m.ev.id}:${m.item.url}`)).toEqual(['e1:https://x.com/b', 'e2:https://x.com/a']);
    expect(newMediaOf(doc, null)).toHaveLength(3);
  });
});

describe('runGate', () => {
  it('measures photos, marks non-photos and writes nothing for a 403', async () => {
    const doc = parseMediaDoc(FILE, JSON.stringify([ev('e1', [img('photo'), img('page'), img('bbc'), { type: 'image', url: 'https://bsky.app/profile/x/post/1', thumbnail: 'https://cdn.bsky.app/img/avatar_thumbnail/plain/did:plc:x/y@jpeg' }])], null, 2));
    const { probe, calls } = fakeProbe({
      'https://img.x.com/page.jpg': { ok: false, status: 200, reason: 'content_type:text/html' },
      'https://img.x.com/bbc.jpg': { ok: false, status: 403, reason: 'http_403' },
    });
    const targets = newMediaOf(doc, null);
    const r = await runGate(targets, { budgetMs: 60_000, concurrency: 2, probe, sleep: async () => {} });
    expect(r.rows.map((x) => x.verdict)).toEqual(['ok', 'suspect', 'unknown', 'suspect']);
    // The avatar needed no request.
    expect(calls).not.toContain('https://cdn.bsky.app/img/avatar_thumbnail/plain/did:plc:x/y@jpeg');
    const media = JSON.parse(renderDoc(doc)!.text)[0].media;
    expect(media[0]).toMatchObject({ width: 1200, height: 630, format: 'jpeg' });
    expect(media[1]).toMatchObject({ suspect: true, suspectReason: 'not an image (content_type:text/html)' });
    expect(media[2]).not.toHaveProperty('suspect');
    expect(media[2]).not.toHaveProperty('width');
    expect(media[3]).toMatchObject({ suspect: true, suspectReason: 'logo (url)' });
    expect(media).toHaveLength(4); // nothing deleted
  });

  it('marks an HTTP error only when the second probe, RETRY_GAP_MS later, fails too', async () => {
    const doc = parseMediaDoc(FILE, JSON.stringify([ev('e1', [img('gone'), img('blip')])], null, 2));
    const e404 = { ok: false, status: 404, reason: 'http_404' };
    const { probe } = fakeProbe({ 'https://img.x.com/gone.jpg': [e404, e404], 'https://img.x.com/blip.jpg': [{ ok: false, status: 502, reason: 'http_502' }, { ok: true, status: 200, width: 800, height: 450 }] });
    let clock = 0;
    const waits: number[] = [];
    const r = await runGate(newMediaOf(doc, null), { budgetMs: 120_000, concurrency: 1, probe, now: () => clock, sleep: async (ms) => { waits.push(ms); clock += ms; } });
    expect(waits).toEqual([RETRY_GAP_MS]);
    expect(r.rows.map((x) => `${x.verdict}:${x.detail}`)).toEqual(['suspect:http 404 twice', 'ok:800×450']);
  });

  it('reports what it could not probe in its budget', async () => {
    const doc = parseMediaDoc(FILE, JSON.stringify([ev('e1', [img('a')])], null, 2));
    const r = await runGate(newMediaOf(doc, null), { budgetMs: -1, concurrency: 1, probe: fakeProbe({}).probe });
    expect(r.skippedForBudget).toBe(1);
    expect(renderDoc(doc)).toBeNull();
    expect(summarise(r.rows, 'test', [])).toContain('1 unknown');
  });
});

describe('homepage mode', () => {
  it('walks tier 1-2 events newest first and stops at the first large-enough picture', async () => {
    const older = parseMediaDoc('trackers/t/data/events/2026-12-18.json', JSON.stringify([ev('old', [img('old')])], null, 2));
    const newer = parseMediaDoc('trackers/t/data/events/2026-12-20.json', JSON.stringify([ev('t3', [img('t3')], 3), ev('small', [img('small')]), ev('big', [img('big')])], null, 2));
    const cands = homepageCandidates([older, newer], 10);
    expect(cands.map((c) => c.ev.id)).toEqual(['big', 'small', 'old']);
    const { probe, calls } = fakeProbe({ 'https://img.x.com/big.jpg': { ok: true, status: 200, width: 480, height: 270, format: 'jpeg' } });
    const r = await measureUntilChosen(cands, probe, async () => {}, Date.now() + 60_000);
    expect(r.chosen?.ev.id).toBe('small');
    expect(calls).toEqual(['https://img.x.com/big.jpg', 'https://img.x.com/small.jpg']);
    expect(JSON.parse(renderDoc(newer)!.text)[2].media[0]).toMatchObject({ width: 480 });
  });
});
