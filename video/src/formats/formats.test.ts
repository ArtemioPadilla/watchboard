import { describe, it, expect } from 'vitest';
import { createHash } from 'node:crypto';
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { FeatureCollection } from 'geojson';
import { camBox, clipRing, DETAIL_SCALE, orient, regionsFor, simplify } from './geo-crop';
import { BRIEF_TIMING, briefTimeline, CAPTION_RULES, captionChunks, captionWindows, DEEP_TIMING, deepTimeline, estimateSegment, framesOf, FPS, SILENT_CPS, spreadWords, VOICE_SPEED } from './timing';
import { dateWords, dropOutletAttribution, placeOfEvent, publishedHeadline, shortHeadline, styleProblem, toKpi, trimTo, ungrounded } from './judge';
import { COUNTRY_FRAME_MAX_DEG, countryAt, featureByName, isWater, MIN_SCALE, POINT_CONTEXT_DEG, scaleForRadius, storyCam, worldName } from './places';
import { labelBox, layoutLabels } from './labels';
import { BEAT, beatTime, camAt, contextCam, detailCover, keysThrough, regionUnder } from './camera';
import { colorProblems, DELIVERY_COLOR } from './delivery';
import { changedShare, paceReport, paceSamples } from './pace';
import { photoGate } from './photos';
import { ensurePinned, type Pinned } from './pinned';
import { dayNumber, fmtDay, shortDate } from './dates';
import { pickBrief, shownSets, type BriefCandidate } from './select';
import { toEvent, type TrackerEvent, type TrackerInfo } from './data';
import { elsewhereOf, type DeepContext } from './context';
import { cardTiming } from './beats';
import type { Gazetteer } from '../../../src/lib/gazetteer';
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
    const levant = [{ lon: 35, lat: 31, scale: 8000 }, { lon: 35.5, lat: 32.5, scale: 9000 }];
    const korea = { lon: 127, lat: 37.5, scale: 6000 };
    const globe = { lon: 0, lat: 0, scale: 470 };
    const r = regionsFor([...levant, korea, globe]);
    expect(r).toHaveLength(2);
    expect(r[0].scale).toBe(9000);
    expect(r[0].bbox[2]).toBeLessThan(r[1].bbox[0]);
  });

  it('regionsFor never writes a wide area at the detail of a close-up inside it', () => {
    const country = { lon: 45, lat: 24, scale: 1500 };
    const city = { lon: 44, lat: 15, scale: 12000 };
    const r = regionsFor([country, city]);
    expect(r.map((x) => x.scale)).toEqual([1500, 12000]);
    // The camera over the city draws the fine crop; the wide one, the coarse.
    expect(regionUnder(city, r)!.region.scale).toBe(12000);
    expect(regionUnder(country, r)!.region.scale).toBe(1500);
    expect(regionUnder({ lon: -100, lat: 40, scale: 5000 }, r)).toBeNull();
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

  it('estimateSegment times silent text at the measured pace, scaled by the voice speed', () => {
    const text = 'x'.repeat(140);
    expect(estimateSegment(text).duration).toBeCloseTo(140 / (SILENT_CPS * VOICE_SPEED), 2);
    expect(estimateSegment(text, 1).duration).toBeCloseTo(140 / SILENT_CPS);
    expect(estimateSegment('Hi').duration).toBe(1.2);
  });
});

describe('captions', () => {
  // The rules of the captions skill in fahniazz/claude-shorts-skills (MIT),
  // checked on a sentence like the ones that broke on 2026-12-18.
  const sentence = 'The ceasefire was brokered by Egypt, Turkey and Qatar in October, and the UN Security Council endorsed it.';
  const words = spreadWords(sentence, 0, 7);
  const chunks = captionChunks(words);
  const text = (c: { w: string }[]) => c.map((w) => w.w).join(' ');
  const GLUE = /^(a|an|the|of|to|in|on|at|for|by|and|or|its|is|was)$/i;

  it('keeps every word once, in order', () => {
    expect(chunks.flat().map((w) => w.w)).toEqual(words.map((w) => w.w));
  });

  it('never ends a chunk on a glue word and never runs past a comma or full stop', () => {
    for (const c of chunks.slice(0, -1)) {
      const last = c[c.length - 1].w;
      expect(GLUE.test(last.replace(/[^\w]/g, '')) && !/[,.]$/.test(last), text(c)).toBe(false);
    }
    for (const c of chunks) for (const w of c.slice(0, -1)) expect(/[,.;:]$/.test(w.w), text(c)).toBe(false);
  });

  it('keeps a name together and otherwise stays within the word and character limits', () => {
    expect(chunks.some((c) => text(c).includes('UN Security Council'))).toBe(true);
    for (const c of chunks) {
      const isName = c.filter((w) => /^[A-Z]/.test(w.w)).length >= 2;
      if (!isName) {
        expect(c.length, text(c)).toBeLessThanOrEqual(CAPTION_RULES.maxWords);
        expect(text(c).length, text(c)).toBeLessThanOrEqual(CAPTION_RULES.maxChars);
      }
    }
  });

  it('cuts at a silence, and the windows never overlap', () => {
    const w = [
      { w: 'Talks', s: 0, e: 0.4 },
      { w: 'resumed', s: 0.4, e: 0.9 },
      { w: 'today', s: 1.4, e: 1.8 },
    ];
    expect(captionChunks(w).map(text)).toEqual(['Talks resumed', 'today']);
    const win = captionWindows(chunks);
    for (let i = 1; i < win.length; i++) expect(win[i].from).toBeGreaterThanOrEqual(win[i - 1].to);
  });
});

describe('map framing', () => {
  const world = JSON.parse(readFileSync(join(__dirname, 'geo', 'world-110m.json'), 'utf8')) as FeatureCollection;
  const country = (n: string) => featureByName(n, world);
  const closeUp = scaleForRadius(POINT_CONTEXT_DEG);

  it('never frames a city story closer than its region (Tehran, Jeddah filled the frame on 2026-12-21)', () => {
    for (const [name, lon, lat] of [['Iran', 51.39, 35.69], ['Saudi Arabia', 39.19, 21.49]] as const) {
      const cam = storyCam({ lon, lat, kind: 'point' }, country(name));
      expect(cam.scale, name).toBeLessThanOrEqual(closeUp);
      expect(cam.scale, name).toBeGreaterThanOrEqual(scaleForRadius(COUNTRY_FRAME_MAX_DEG + 2));
    }
  });

  it("frames a country or a tracker's centre whole", () => {
    const drc = storyCam({ lon: 24, lat: 0, kind: 'center' }, country('Dem. Rep. Congo'));
    expect(drc.scale).toBeLessThan(scaleForRadius(8));
    const israel = storyCam({ lon: 34.9, lat: 31, kind: 'country' }, country('Israel'));
    expect(israel.scale).toBeGreaterThan(scaleForRadius(5));
  });

  it('frames a country across the antimeridian wide, not as a close-up of its centroid', () => {
    for (const name of ['United States of America', 'Russia']) {
      const cam = storyCam({ lon: 0, lat: 0, kind: 'center' }, country(name));
      expect(cam.scale, name).toBeLessThan(scaleForRadius(15));
      expect(cam.scale, name).toBeGreaterThanOrEqual(MIN_SCALE);
    }
  });

  it('with no country, frames the region around the point', () => {
    expect(storyCam({ lon: 10, lat: 10, kind: 'point' }, null).scale).toBe(closeUp);
  });
});

describe('map labels', () => {
  const boxes = (pins: { x: number; y: number; label: string }[]) => {
    const spots = layoutLabels(pins);
    return spots.flatMap((s, i) => (s.show ? [labelBox(pins[i].x, pins[i].y, pins[i].label, s.align, s.dy)] : []));
  };

  it('moves a label that would cover another (GAZA CITY and RAFAH on 2026-12-18)', () => {
    const pins = [
      { x: 420, y: 700, label: 'GAZA CITY' },
      { x: 405, y: 722, label: 'RAFAH' },
    ];
    // Both on the right, as before: the boxes overlap.
    const naive = pins.map((p) => labelBox(p.x, p.y, p.label, 'right', 0));
    expect(naive[0].y1 > naive[1].y0 && naive[0].x1 > naive[1].x0).toBe(true);
    const b = boxes(pins);
    expect(b).toHaveLength(2);
    expect(b[0].x0 < b[1].x1 && b[1].x0 < b[0].x1 && b[0].y0 < b[1].y1 && b[1].y0 < b[0].y1).toBe(false);
  });

  it('puts a label near the right edge on the left, and drops one with no free spot', () => {
    expect(layoutLabels([{ x: 1000, y: 800, label: 'TEHRAN' }])[0]).toMatchObject({ show: true, align: 'left' });
    const crowd = Array.from({ length: 12 }, (_, k) => ({ x: 540 + (k % 3), y: 900 + (k % 2), label: `PLACE ${k}` }));
    const spots = layoutLabels(crowd);
    expect(spots.filter((s) => s.show).length).toBeLessThan(crowd.length);
    expect(spots.filter((s) => s.show).length).toBeGreaterThan(0);
  });
});

describe('camera beats', () => {
  const tehran = { lon: 51.4, lat: 35.7, scale: 1456 };
  const congo = { lon: 23.6, lat: -2.9, scale: 1297 };
  const outro = { lon: 23.6, lat: -9, scale: 470 };
  const starts = [0, 9, 18, 22];

  it('opens a slot wide and pushes into its own framing at the beat', () => {
    const keys = keysThrough([tehran, congo, outro], starts, { hopDur: 1.3, beats: [3.5, 13, null] });
    expect(keys.every((k, i) => i === 0 || k.t >= keys[i - 1].t)).toBe(true);
    // Before the beat: the place among its neighbours, half the scale.
    expect(camAt(keys, 3).scale).toBeGreaterThanOrEqual(tehran.scale * BEAT.wide);
    expect(camAt(keys, 3).scale).toBeLessThan(tehran.scale * BEAT.wide * 1.05);
    expect(camAt(keys, 12.5).scale).toBeLessThan(congo.scale * 0.6);
    // After the push: its own framing (with the slow hold push on top).
    expect(camAt(keys, 3.5 + BEAT.dur + 0.05).scale).toBeGreaterThanOrEqual(tehran.scale);
    expect(camAt(keys, 13 + BEAT.dur + 0.05).scale).toBeGreaterThanOrEqual(congo.scale);
  });

  it('shows a detailed crop only while the view stays inside it (no crop edge in the wide frame)', () => {
    const israel = { lon: 35, lat: 31.4, scale: 8535 };
    const box = camBox(israel)!;
    expect(detailCover(israel, box)).toBe(1);
    expect(detailCover(contextCam(israel), box)).toBe(0);
    // Just past the box's margin: fading, not gone.
    const mid = detailCover({ ...israel, scale: israel.scale * 0.79 }, box);
    expect(mid).toBeGreaterThan(0);
    expect(mid).toBeLessThan(1);
  });

  it('moves a beat into the window where it fits, skips it in a short slot, and changes nothing without beats', () => {
    // Asked too early (the arrival not yet seen) or too late (no hold after the push): moved to the nearest fitting time.
    expect(beatTime(9.5, 9, 18, 1.3)).toBeCloseTo(9 + 1.3 + BEAT.before, 5);
    expect(beatTime(17, 9, 18, 1.3)).toBeCloseTo(18 - BEAT.dur - BEAT.after, 5);
    expect(beatTime(12, 9, 18, 1.3)).toBe(12);
    expect(beatTime(null, 9, 18, 1.3)).toBeNull();
    expect(beatTime(10, 9, 13, 1.3)).toBeNull();
    const plain = keysThrough([tehran, congo, outro], starts, { hopDur: 1.3 });
    expect(keysThrough([tehran, congo, outro], [0, 9, 13, 22], { hopDur: 1.3, beats: [null, 10, null] })).toEqual(keysThrough([tehran, congo, outro], [0, 9, 13, 22], { hopDur: 1.3 }));
    expect(camAt(plain, 3).scale).toBeGreaterThanOrEqual(tehran.scale);
  });
});

describe('delivery colour', () => {
  it("flags Remotion's old default (full-range BT.601, no transfer or primaries) and passes BT.709", () => {
    const old = { pix_fmt: 'yuvj420p', color_range: 'pc', color_space: 'bt470bg', color_transfer: 'unknown' };
    expect(colorProblems(old)).toHaveLength(5);
    expect(colorProblems(old).join(' ')).toContain('color_primaries=unset');
    expect(colorProblems({ ...DELIVERY_COLOR })).toEqual([]);
  });
});

describe('pace report', () => {
  const frame = (v: number, n = 100) => new Uint8Array(n * 3).fill(v);
  const lit = (k: number, n = 100) => {
    const f = frame(10, n);
    for (let i = 0; i < k * 3; i++) f[i] = 200;
    return f;
  };

  it('counts a pixel as changed only past the grain threshold', () => {
    expect(changedShare(frame(10), frame(20))).toBe(0);
    expect(changedShare(frame(10), lit(25))).toBe(0.25);
  });

  it('finds a long still passage and leaves the closing card out', () => {
    // 10 samples a second: 2 s of movement, 4 s still, 2 s of movement, then a 2 s still card.
    const frames: Uint8Array[] = [];
    for (let i = 0; i < 100; i++) {
      const moving = i < 20 || (i >= 60 && i < 80);
      // Alternates every 200 ms, so each sample (against 200 ms before) sees a change.
      frames.push(moving ? lit(i % 4 < 2 ? 30 : 60) : frame(10));
    }
    const r = paceReport(paceSamples(frames), 10);
    expect(r.runs).toHaveLength(1);
    expect(r.runs[0].from).toBeCloseTo(2, 0);
    expect(r.runs[0].to).toBeCloseTo(6.1, 0);
    expect(r.seconds).toBeLessThanOrEqual(8.5);
    expect(r.quietShare).toBeGreaterThan(0.4);
    expect(r.quietShare).toBeLessThan(0.6);
  });
});

describe('photoGate', () => {
  it('refuses a live blog picture, a social-network image and a page URL; keeps an article photo', () => {
    expect(photoGate('https://www.aljazeera.com/wp-content/uploads/2026/12/tanker.jpg', ['https://www.aljazeera.com/news/liveblog/2026/12/15/iran-war-live-rezaei'])).toEqual({ ok: false, reason: 'live-blog' });
    expect(photoGate('https://cdn.bsky.app/img/feed_thumbnail/plain/did:plc:x/bafkre', ['https://bsky.app/profile/reuters.com/post/3n53'])).toEqual({ ok: false, reason: 'social-network image' });
    expect(photoGate('https://www.reuters.com/world/some-story/', ['https://www.reuters.com/world/some-story/']).ok).toBe(false);
    expect(photoGate('https://www.aljazeera.com/wp-content/uploads/2026/12/protest.jpg', ['https://www.aljazeera.com/news/2026/12/15/netanyahu-protests'])).toEqual({ ok: true });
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

  it('shortHeadline takes a time off with the clause it belongs to', () => {
    // The brief of 2026-12-26 went out as "…missiles at Kyiv an hour".
    expect(shortHeadline('Russia fires ballistic missiles at Kyiv an hour after the Christmas truce ends')).toBe('Russia fires ballistic missiles at Kyiv');
    expect(publishedHeadline('Russia fires ballistic missiles at Kyiv an hour', 'Russia fires ballistic missiles at Kyiv an hour after the Christmas truce ends')).toBe('Russia fires ballistic missiles at Kyiv an hour after the Christmas truce ends');
    expect(shortHeadline('Missiles hit a power station in Kharkiv just two days after the ceasefire was announced')).toBe('Missiles hit a power station in Kharkiv');
    expect(shortHeadline('Parliament votes out the prime minister shortly after the budget talks collapse in chaos')).toBe('Parliament votes out the prime minister');
    expect(shortHeadline('Truce holds on most of the front for two days after mediators announced the deal in Doha')).toBe('Truce holds on most of the front for two days');
  });

  it("dropOutletAttribution takes off a closing credit to the event's own outlet, never a claim's attribution", () => {
    const src = [{ name: 'Infobae' }, { name: 'The Hindu' }, { name: 'Reuters (Bluesky)' }];
    expect(dropOutletAttribution("EU condemns Iran's attacks on merchant ships, Infobae reports", src)).toBe("EU condemns Iran's attacks on merchant ships");
    expect(dropOutletAttribution('Israeli forces kill 11 in Gaza, The Hindu reports', src)).toBe('Israeli forces kill 11 in Gaza');
    expect(dropOutletAttribution('Drone hits gas plant in Jeddah, according to Reuters', src)).toBe('Drone hits gas plant in Jeddah');
    expect(dropOutletAttribution('Rail traffic over Crimean Bridge suspended, Russia says', src)).toBe('Rail traffic over Crimean Bridge suspended, Russia says');
    expect(dropOutletAttribution('Strike kills 7 in Gaza, Hamas reports', src)).toBe('Strike kills 7 in Gaza, Hamas reports');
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

describe('trimTo', () => {
  const scenes = [['hook', 170], ['where', 170], ['timeline', 244], ['numbers', 156], ['quote', 167], ['caveat', 194], ['next', 58]].map(([kind, n]) => ({ kind: kind as string, say: 'x'.repeat(n as number) }));
  it('takes out the quote of the 2026-12-22 script (1,159 characters) and nothing else', () => {
    expect(trimTo(scenes, 1150).map(([i]) => scenes[i].kind)).toEqual(['quote']);
    expect(trimTo(scenes, 1200)).toEqual([]);
  });
  it('never takes the hook, the map, the timeline or the caveat', () => {
    const left = [...scenes];
    for (const [i] of trimTo(scenes, 10)) left.splice(i, 1);
    expect(left.map((s) => s.kind)).toEqual(['hook', 'where', 'timeline', 'caveat']);
  });
});

describe('placeOfEvent', () => {
  const world = JSON.parse(readFileSync(join(__dirname, 'geo', 'world-110m.json'), 'utf8')) as FeatureCollection;
  const at = (title: string, detail = '') => {
    const places = [
      { id: 'p1', name: 'Gaza City', lon: 34.47, lat: 31.5, kind: 'point', own: true },
      { id: 'p2', name: 'Jerusalem', lon: 35.23, lat: 31.77, kind: 'point', own: false },
      { id: 'p3', name: 'Israel', lon: 34.78, lat: 32.07, kind: 'point', own: false },
      { id: 'p4', name: 'Iraq', lon: 44, lat: 33, kind: 'country', own: false },
    ];
    const ctx = { events: [{ id: 'e', date: '2026-12-21', title, detail, sources: [] }], places } as unknown as DeepContext;
    return placeOfEvent(ctx, 'e', world)?.name;
  };
  it('pins the place, not the country that acted (the Gaza deep dive of 2026-12-22)', () => {
    const filler = 'The out-of-service building was sheltering displaced Palestinians when it was hit. '.repeat(4);
    expect(at('Israeli shells hit UN warehouse in Gaza', `${filler}The dead were in a closed office in Gaza City.`)).toBe('Gaza City');
    expect(at('Israeli troops will stay for a very long time', "Israel's deployment would last.")).toBeUndefined();
    expect(at('Israel strikes a warehouse')).toBeUndefined();
  });
  it('takes a country only after a locative, and the title before the detail', () => {
    expect(at('US drone strike on a car in southern Iraq')).toBe('Iraq');
    expect(at('Talks held in Jerusalem', 'Shelling in Gaza City continued.')).toBe('Jerusalem');
  });
});

describe('countryAt', () => {
  const world = JSON.parse(readFileSync(join(__dirname, 'geo', 'world-110m.json'), 'utf8')) as FeatureCollection;
  it('puts Gaza in Palestine and Crimea in Ukraine, which the 1:110m shapes do not', () => {
    expect(countryAt(34.42, 31.42, world)).toBe('Palestine');
    expect(countryAt(34.1, 45.0, world)).toBe('Ukraine');
    expect(countryAt(34.6, 31.67, world)).toBe('Israel');
    expect(countryAt(37.6, 55.7, world)).toBe('Russia');
  });
  it('a sea or a strait has no country to tint', () => {
    expect(isWater('Red Sea')).toBe(true);
    expect(isWater('Strait of Hormuz')).toBe(true);
    expect(isWater('Seattle')).toBe(false);
  });
});

describe('elsewhere (the second fact of a story without a photo)', () => {
  const world = JSON.parse(readFileSync(join(__dirname, 'geo', 'world-110m.json'), 'utf8')) as FeatureCollection;
  const entry = (name: string, lon: number, lat: number) => ({ name, normalized: name.toLowerCase(), lon, lat, trackers: ['y'], kind: 'point', aliases: [] });
  const gz = { entries: [entry('Sanaa', 44.2, 15.35), entry('Taiz', 44.02, 13.58), entry('Jeddah', 39.2, 21.5)] } as unknown as Gazetteer;
  const ev = (id: string, title: string, date: string, over: Partial<TrackerEvent> = {}): TrackerEvent => ({ slug: 'y', id, title, detail: '', date, sources: [{ name: 'Reuters', tier: 2 }], ...over });
  const main = ev('main', 'Strikes kill ten in Sanaa, Houthis say', '2026-12-19');
  const pick = { tracker: { slug: 'y' }, event: main } as unknown as BriefCandidate;
  const run = (events: TrackerEvent[]) => elsewhereOf(pick, { lon: 44.2, lat: 15.35 }, [main, ...events], '2026-12-19', gz, world).map((x) => x.eventId);
  it('takes verified events of the week at other places, newest first', () => {
    expect(run([ev('a', 'Shelling kills two in Taiz', '2026-12-17'), ev('b', 'Drone hits gas plant in Jeddah', '2026-12-18')])).toEqual(['b', 'a']);
  });
  it('leaves out the unverified, the weakly sourced, the old, the same place and the same story', () => {
    expect(run([
      ev('u', 'Shelling kills two in Taiz', '2026-12-18', { status: 'unverified' }),
      ev('t', 'Shelling kills two in Taiz', '2026-12-18', { sources: [{ name: 'Blog', tier: 4 }] }),
      ev('o', 'Shelling kills two in Taiz', '2026-12-10'),
      ev('p', 'Airport reopens at Sanaa', '2026-12-18'),
      ev('s', 'Strikes kill ten, Houthis say, as Taiz waits', '2026-12-18'),
    ])).toEqual([]);
  });
  it('shows only the rows there is time to read', () => {
    const two = ['Shelling kills two in Taiz', 'Drone hits gas plant in Jeddah']; // 5 and 6 words: 2.2 and 2.5 s
    expect(cardTiming(two, 5, 13)!.at.map((x) => Math.round(x * 10) / 10)).toEqual([6.4, 8.6]);
    expect(cardTiming(two, 5, 10.5)!.at).toHaveLength(1);
    expect(cardTiming(two, 5, 8)).toBeNull();
    expect(cardTiming([], 5, 20)).toBeNull();
  });
});

describe('source tiers on screen', () => {
  it("shows a listed outlet at the table's tier, and leaves other sources as filed", () => {
    const e = toEvent('x', { id: 'a', title: 'T', sources: [
      { name: 'BBC News', tier: 3, url: 'https://www.bbc.co.uk/news/articles/x' },
      { name: 'Some site', tier: 4, url: 'https://example.com/x' },
    ] }, '2026-12-21')!;
    expect(e.sources.map((s) => s.tier)).toEqual([2, 4]);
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
