import { describe, it, expect } from 'vitest';
import {
  narratedName,
  spanishLines,
  buildCaptionEs,
  buildBlueskyPostText,
  blueskyPlatformName,
  parseVideoArgs,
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
 * The Spanish cut (review 2026-12, V-04 + accesibilidad-traducciones.md T10):
 * the Spanish narration was synthesised every night and posted nowhere, and
 * the record's Spanish caption was the title and a link.
 */
describe('the Spanish post', () => {
  const meta: VideoMeta = {
    date: '2026-12-07',
    duration: 23,
    videoPath: 'watchboard-2026-12-07-narrated-es.mp4',
    trackers: [
      { slug: 'ukraine-war', name: 'Ukraine', headline: 'Russia Hammers Kyiv', headlineEs: 'Rusia castiga Kiev' },
      { slug: 'israel-palestine', name: 'Israel', headline: 'Herzog Taps Eisenkot' },
      { slug: 'measles', name: 'Measles', headline: 'CDC counts 6,943 cases', headlineEs: '   ' },
    ],
  };

  it('uses only real Spanish headlines, never the English fallback', () => {
    expect(spanishLines(meta)).toEqual([{ name: 'Ukraine', headline: 'Rusia castiga Kiev' }]);
  });

  it('the Spanish caption carries the Spanish headlines', () => {
    const cap = buildCaptionEs(meta, 'conflict');
    expect(cap).toContain('Rusia castiga Kiev');
    expect(cap).not.toContain('Herzog');
    expect(cap).toMatch(/^Resumen Diario Watchboard — 2026-12-07\n\nRusia castiga Kiev\n\nhttps:\/\/watchboard\.dev$/);
    expect(buildCaptionEs({ ...meta, trackers: [] }, 'progress')).toBe('\uD83C\uDF31 Resumen de Progreso Watchboard — 2026-12-07\n\nhttps://watchboard.dev');
  });

  it('the Bluesky text is Spanish in the Spanish post and unchanged in the English one', () => {
    const es = buildBlueskyPostText(meta, 'es');
    expect(es).toContain('• Ukraine: Rusia castiga Kiev');
    expect(es).not.toContain('Russia Hammers Kyiv');
    expect(es).not.toContain('Herzog');
    const en = buildBlueskyPostText(meta);
    expect(en).toContain('• Ukraine: Russia Hammers Kyiv');
    expect(en).toContain('• Israel: Herzog Taps Eisenkot');
  });

  it('records the Spanish post under its own key, so a re-run skips only what went out', () => {
    expect(blueskyPlatformName('en')).toBe('bluesky');
    expect(blueskyPlatformName('es')).toBe('bluesky-es');
  });

  it('takes --lang without mistaking its value for the video path', () => {
    expect(parseVideoArgs(['--lang', 'es', 'v.mp4'])).toEqual({ videoPath: 'v.mp4', dryRun: false, lang: 'es' });
    expect(parseVideoArgs(['v.mp4', '--dry-run'])).toEqual({ videoPath: 'v.mp4', dryRun: true, lang: 'en' });
    expect(() => parseVideoArgs(['v.mp4', '--lang', 'pt'])).toThrow(/en\|es/);
  });
});
