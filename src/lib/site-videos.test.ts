import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { playOneAtATime } from './site-videos-client';
import { duration, SITE_VIDEO_DIR, VIDEO_FILE, videoOfTopic, videosIn, videosOfEdition, videoStem, videoTitle, type SiteVideo } from './site-videos';
import { loadSiteVideos } from './site-videos-node';

const video = (format: SiteVideo['format'], date: string, lang: SiteVideo['lang'], ...slugs: string[]): SiteVideo => ({
  version: 1, format, date, lang, seconds: 51.3, ...(format === 'deepdive' ? { title: `About ${slugs[0]}` } : {}),
  stories: slugs.map((slug) => ({ slug, name: slug, headline: `News of ${slug}` })), script: ['One.', 'Two.'],
});
const ALL = [
  video('brief', '2026-12-22', 'en', 'mexico', 'gaza-war'), video('deepdive', '2026-12-23', 'en', 'gaza-war'), video('brief', '2026-12-23', 'en', 'mexico'),
  video('brief', '2026-12-24', 'en', 'gaza-war'), video('brief', '2026-12-24', 'es', 'mexico'),
];

describe('which video goes where', () => {
  it('lists the newest first, in one language', () => {
    expect(videosIn(ALL, 'en').map(videoStem)).toEqual(['brief-2026-12-24.en', 'brief-2026-12-23.en', 'deepdive-2026-12-23.en', 'brief-2026-12-22.en']);
    expect(videosIn(ALL, 'es').map(videoStem)).toEqual(['brief-2026-12-24.es']);
  });
  it('gives an edition the videos of its own day', () => {
    expect(videosOfEdition(ALL, '2026-12-23', 'en')).toHaveLength(2);
    expect(videosOfEdition(ALL, '2026-12-23', 'es')).toEqual([]);
  });
  it('gives a topic its explainer, else its newest brief, else nothing', () => {
    expect(videoOfTopic(ALL, 'gaza-war', 'en')?.format).toBe('deepdive');
    expect(videoOfTopic(ALL, 'mexico', 'en')?.date).toBe('2026-12-23');
    expect(videoOfTopic(ALL, 'gaza-war', 'es')).toBeUndefined();
  });
  it('not a brief that only mentions it: its cover is of another story', () => {
    expect(videoOfTopic([video('brief', '2026-12-29', 'es', 'cuba-crises', 'iran-conflict')], 'iran-conflict', 'es')).toBeUndefined();
  });
  it('starting one stops the others', () => {
    let hear: (e: unknown) => void = () => {};
    const made = [0, 1].map(() => ({ pause: vi.fn() }));
    playOneAtATime({ addEventListener: (_: string, f: typeof hear) => { hear = f; }, querySelectorAll: () => made } as unknown as Document);
    hear({ target: made[1] });
    expect(made.map((v) => v.pause.mock.calls.length)).toEqual([1, 0]);
  });
  it('says its length and its name', () => {
    expect(duration(51.3)).toBe('0:51');
    expect(duration(119.7)).toBe('2:00');
    expect(videoTitle(ALL[4], 'es')).toBe('Las noticias en breve');
    expect(videoTitle(ALL[1], 'en')).toBe('About gaza-war');
    expect(videoTitle(video('progress', '2026-12-24', 'es', 'mexico'), 'es')).toBe('Lo que salió bien');
    expect(VIDEO_FILE.test(`${videoStem(video('progress', '2026-12-24', 'es', 'mexico'))}.mp4`)).toBe(true);
  });
});

describe('loadSiteVideos', () => {
  let root = '';
  afterEach(() => { rmSync(root, { recursive: true, force: true }); vi.restoreAllMocks(); });
  it('reads whole videos and leaves out, with a warning, what could not be played', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    root = mkdtempSync(join(tmpdir(), 'videos-'));
    expect(loadSiteVideos(root, { fresh: true })).toEqual([]);
    const dir = join(root, SITE_VIDEO_DIR);
    mkdirSync(dir, { recursive: true });
    const put = (v: SiteVideo, exts: string[], name = videoStem(v)) => {
      writeFileSync(join(dir, `${name}.json`), JSON.stringify(v));
      for (const e of exts) writeFileSync(join(dir, `${name}.${e}`), 'x');
    };
    put(ALL[3], ['mp4', 'jpg']);
    put(ALL[0], ['jpg']);
    put(ALL[1], ['mp4', 'jpg'], 'deepdive-2026-01-01.en');
    writeFileSync(join(dir, 'brief-2026-12-20.en.json'), '{');
    expect(loadSiteVideos(root, { fresh: true }).map(videoStem)).toEqual(['brief-2026-12-24.en']);
    expect(warn).toHaveBeenCalledTimes(3);
  });
});
