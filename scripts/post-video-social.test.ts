import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { disclosureLine, shortDisclosureLine } from '../src/lib/ai-disclosure';
import { buildCaseLexicon } from './lib/video-caption';

/**
 * Casing evidence, as loadCaseLexicon would read it from the trackers' prose:
 * common words appear lowercase mid-sentence, names capitalised.
 */
const lexicon = buildCaseLexicon([
  'The strikes hit two towers in Riyadh on Sunday as the Saudi-led coalition said the war escalates.',
  'Officials in Riyadh said a meeting would stress the need for continued efforts; the minister says more.',
  'The regulator approves a vaccine for children, and another vaccine for adults.',
]);
import {
  buildCaptionEn,
  narratedName,
  spanishLines,
  buildCaptionEs,
  buildBlueskyPostText,
  parseVideoArgs,
  platformNamesFor,
  withLinkFacet,
  type VideoMeta,
} from './post-video-social';

/**
 * The post record's `narrationFile`.
 *
 * The workflow passes the narrated cut as the video to publish, and this
 * derivation appended the suffix a second time — every record written since
 * the narrated cut became the default names a file that has never existed:
 *
 *   "narrationFile": "watchboard-2026-10-19-narrated-en-narrated-en.mp4"
 *
 * Nothing reads the field yet. /videos could.
 */
describe('narratedName', () => {
  it('derives the narrated cut from a base render', () => {
    expect(narratedName('watchboard-2026-10-19.mp4')).toBe('watchboard-2026-10-19-narrated-en.mp4');
    expect(narratedName('watchboard-2026-10-19-progress.mp4')).toBe('watchboard-2026-10-19-progress-narrated-en.mp4');
  });

  it('leaves an already-narrated name alone, in any language', () => {
    expect(narratedName('watchboard-2026-10-19-narrated-en.mp4')).toBe('watchboard-2026-10-19-narrated-en.mp4');
    expect(narratedName('watchboard-2026-10-19-narrated-es.mp4')).toBe('watchboard-2026-10-19-narrated-es.mp4');
    expect(narratedName('watchboard-2026-10-19-progress-narrated-en.mp4')).toBe('watchboard-2026-10-19-progress-narrated-en.mp4');
  });

  it('is idempotent, which is the property that was missing', () => {
    const once = narratedName('watchboard-2026-10-19.mp4');
    expect(narratedName(once)).toBe(once);
  });
});

/**
 * Owner decision 2026-12-14: the social channels stay in English. The Spanish
 * cut was posted to Bluesky as its own post (review 2026-12, V-04); it no
 * longer is, and the script says so instead of posting it.
 */
describe('one language per run', () => {
  it('takes the video path and --dry-run; en by default, es for the Spanish account only, nothing else', () => {
    expect(parseVideoArgs(['v.mp4', '--dry-run'])).toEqual({ videoPath: 'v.mp4', dryRun: true, lang: 'en' });
    expect(parseVideoArgs(['--lang', 'en', 'v.mp4'])).toEqual({ videoPath: 'v.mp4', dryRun: false, lang: 'en' });
    expect(parseVideoArgs(['v-es.mp4', '--lang', 'es'])).toEqual({ videoPath: 'v-es.mp4', dryRun: false, lang: 'es' });
    expect(() => parseVideoArgs(['--lang', 'fr', 'v.mp4'])).toThrow(/--lang fr/);
  });

  it('a Spanish run posts only to the Spanish Bluesky account; an English run never to it', () => {
    expect(platformNamesFor('es')).toEqual(['bluesky-es']);
    expect(platformNamesFor('en')).not.toContain('bluesky-es');
  });

  it('keeps the Spanish caption in the record only, from real Spanish headlines', () => {
    const meta: VideoMeta = {
      date: '2026-12-07',
      duration: 23,
      videoPath: 'watchboard-2026-12-07-narrated-en.mp4',
      trackers: [
        { slug: 'ukraine-war', name: 'Ukraine', headline: 'Russia Hammers Kyiv', headlineEs: 'Rusia castiga Kiev' },
        { slug: 'israel-palestine', name: 'Israel', headline: 'Herzog Taps Eisenkot' },
      ],
    };
    expect(spanishLines(meta)).toEqual([{ name: 'Ukraine', headline: 'Rusia castiga Kiev' }]);
    expect(buildCaptionEs(meta, 'conflict')).toBe(`Resumen Diario Watchboard — 2026-12-07\n\nRusia castiga Kiev\n\nhttps://watchboard.dev\n\n${disclosureLine({ locale: 'es' })}`);
  });

  it('writes no Spanish caption for a brief with no Spanish headline (brief format since #628; records of 2026-12-17/19 had an empty one)', () => {
    // The 2026-12-19 brief (video-post-2026-12-19.json): event headlines, none in Spanish.
    const dec19: VideoMeta = {
      date: '2026-12-19', duration: 30, videoPath: 'watchboard-brief-2026-12-19.mp4',
      trackers: [
        { slug: 'ukraine-war', name: 'Ukraine War', headline: 'Ukraine strikes Kerch rail bridge linking Crimea to Russia' },
        { slug: 'gaza-war', name: 'Gaza War', headline: 'Board of Peace and Egypt sign deal to train new Gaza police' },
      ],
    };
    expect(buildCaptionEs(dec19, 'conflict')).toBeNull();
    expect(buildCaptionEs(dec19, 'progress')).toBeNull();
  });
});

/**
 * Audit 2026-12-14, item 2: the Bluesky text listed every headline in full
 * and cut the last one at 300 graphemes — "• Iran His…", "Hegseth Impeachm…".
 */
describe('the Bluesky video post', () => {
  // The 2026-12-14 brief, as breaking.json had it.
  const dec14: VideoMeta = {
    date: '2026-12-14',
    duration: 23,
    videoPath: 'watchboard-2026-12-14-narrated-en.mp4',
    trackers: [
      { slug: 'saudi-arabia', name: 'Saudi Arabia', headline: "Houthi Strikes Hit Riyadh's Faisaliah and Kingdom Towers as Saudi-Led Coalition Escalates" },
      { slug: 'mecca-defense-pact', name: 'Mecca Pact', headline: 'Mecca Alliance Meeting Stresses Need for Continued Joint Efforts, Saudi Minister Says' },
      { slug: 'iran', name: 'Iran', headline: 'Iran Sets Red Lines for US Talks: Sanctions Relief First, Enriched Uranium Stays' },
    ],
  };
  const graphemes = (s: string) => [...new Intl.Segmenter('en', { granularity: 'grapheme' }).segment(s)].length;

  it('is one sentence with the lead headline, the others by name, and no cut word', () => {
    const text = buildBlueskyPostText(dec14, 'conflict', lexicon);
    expect(text.split('\n')[0]).toBe("\uD83D\uDCCA Today's brief: Houthi strikes hit Riyadh's Faisaliah and Kingdom towers as Saudi-led coalition escalates. Also: Mecca Pact and Iran.");
    expect(text).not.toContain('\u2026');
    expect(text).toContain('watchboard.dev/saudi-arabia/');
    expect(text.endsWith(shortDisclosureLine({ locale: 'en' }))).toBe(true);
    expect(graphemes(text)).toBeLessThanOrEqual(300);
  });

  it('says progress in the progress brief', () => {
    expect(buildBlueskyPostText(dec14, 'progress')).toMatch(/^\uD83C\uDF31 Today's progress brief: /);
  });

  it('keeps the short AI label and the 300-grapheme limit on a long day', () => {
    const meta: VideoMeta = {
      ...dec14,
      trackers: Array.from({ length: 6 }, (_, i) => ({
        slug: `t${i}`, name: `Tracker number ${i}`, headline: `A long headline about something that happened today in a place far away, number ${i}`,
      })),
    };
    const text = buildBlueskyPostText(meta, 'conflict');
    expect(text.endsWith(shortDisclosureLine({ locale: 'en' }))).toBe(true);
    expect(graphemes(text)).toBeLessThanOrEqual(300);
    expect(text).not.toContain('\u2026');
  });
});

/** E6-01: every video caption says the headlines are AI-written. */
describe('the AI label on the video captions', () => {
  const meta: VideoMeta = {
    date: '2026-12-08',
    duration: 23,
    videoPath: 'watchboard-2026-12-08-narrated-en.mp4',
    trackers: [{ slug: 't0', name: 'Tracker', headline: 'FDA Approves New Vaccine For Children' }],
  };

  it('ends both captions (record, Instagram, Facebook, YouTube) with the label and methodology link', () => {
    for (const type of ['conflict', 'progress'] as const) {
      expect(buildCaptionEn(meta, type).endsWith(disclosureLine({ locale: 'en' }))).toBe(true);
      expect(buildCaptionEs({ ...meta, trackers: [{ ...meta.trackers[0], headlineEs: 'La FDA aprueba una vacuna infantil' }] }, type)!.endsWith(disclosureLine({ locale: 'es' }))).toBe(true);
    }
    expect(buildCaptionEn(meta, 'conflict')).toContain('https://watchboard.dev/methodology/');
  });

  it('puts the headlines in sentence case', () => {
    expect(buildCaptionEn(meta, 'conflict', lexicon)).toContain('FDA approves new vaccine for children');
  });
});

describe('withLinkFacet', () => {
  const text = 'Brief.\n\nwatchboard.dev/iran/events/\u2026\nAI label';
  const link = { display: 'watchboard.dev/iran/events/\u2026', url: 'https://watchboard.dev/iran/events/2026-12-14-x/' };
  const at = new TextEncoder().encode('Brief.\n\n').length;
  const end = at + new TextEncoder().encode(link.display).length;

  it('replaces the facet detection put over the shown link and keeps the others', () => {
    const detected = [
      { index: { byteStart: 0, byteEnd: 5 }, features: [{ $type: 'app.bsky.richtext.facet#tag', tag: 'x' }] },
      { index: { byteStart: at, byteEnd: end - 3 }, features: [{ $type: 'app.bsky.richtext.facet#link', uri: 'https://watchboard.dev/iran/events/' }] },
    ] as never;
    const out = withLinkFacet(text, detected, link)!;
    expect(out).toHaveLength(2);
    expect(out[1]).toEqual({ index: { byteStart: at, byteEnd: end }, features: [{ $type: 'app.bsky.richtext.facet#link', uri: link.url }] });
  });

  it('leaves the facets alone when there is no link to place', () => {
    expect(withLinkFacet(text, undefined, null)).toBeUndefined();
  });
});

describe('Bluesky video aspect ratio (audit round 3, social #7)', () => {
  it('declares the vertical size every composition renders at', async () => {
    const { BLUESKY_VIDEO_ASPECT_RATIO } = await import('./post-video-social');
    const theme = readFileSync(new URL('../video/src/formats/theme.ts', import.meta.url), 'utf8');
    const W = Number(/export const W = (\d+)/.exec(theme)?.[1]);
    const H = Number(/export const H = (\d+)/.exec(theme)?.[1]);
    expect({ ...BLUESKY_VIDEO_ASPECT_RATIO }).toEqual({ width: W, height: H });
    expect(BLUESKY_VIDEO_ASPECT_RATIO.height).toBeGreaterThan(BLUESKY_VIDEO_ASPECT_RATIO.width);
    const root = readFileSync(new URL('../video/src/Root.tsx', import.meta.url), 'utf8');
    for (const m of root.matchAll(/width=\{(\d+)\}\s*height=\{(\d+)\}/g)) {
      expect([Number(m[1]), Number(m[2])]).toEqual([W, H]);
    }
  });
});

describe('shownShort', () => {
  it('names a copy that lost its end, and nothing else', async () => {
    const { shownShort } = await import('./post-video-social');
    expect(shownShort(84, 6)).toBe('6 of 84 seconds');
    expect(shownShort(50, 50)).toBeNull();
    expect(shownShort(84, 83)).toBeNull();
    expect(shownShort(84, 0)).toBeNull();
  });
});
