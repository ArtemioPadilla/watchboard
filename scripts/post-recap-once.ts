/**
 * Posts the finished 2026 recap once. Used from a branch and removed after it ran.
 *   npx tsx scripts/post-recap-once.ts <en|es> <mp4> --record <path> [--dry-run]
 * Bluesky (and, in English, Instagram and Facebook). Telegram goes through
 * telegram-video-post.ts with the caption this writes to --telegram-caption.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { BskyAgent } from '@atproto/api';
import { createBlueskyPost, uploadAndProcessVideo } from './post-video-social.js';
import { buildIgCaption, metaConfigFromEnv, publishFacebookVideo, publishInstagramReel } from './lib/meta-publish.js';
import { spanishBlueskyProblem, spanishChannels } from './lib/spanish-channels.js';
import { disclosureLine, shortDisclosureLine } from '../src/lib/ai-disclosure.js';

const SHA = {
  en: '11e519d08e57ef41f3598d470332cf50ecf64557f497a90418d4d3f6d644c0f3',
  es: 'd409de87624597d2747d5fddd0ef0aee799e9ac5d708b615f1fc1784da75f207',
};
const argv = process.argv.slice(2);
const lang = argv[0] as 'en' | 'es';
const video = argv[1];
const flag = (n: string) => { const i = argv.indexOf(n); return i < 0 ? undefined : argv[i + 1]; };
const dry = argv.includes('--dry-run');
const recordPath = flag('--record')!;
if ((lang !== 'en' && lang !== 'es') || !video || !recordPath) throw new Error('usage: post-recap-once.ts <en|es> <mp4> --record <path>');
const got = createHash('sha256').update(readFileSync(video)).digest('hex');
if (got !== SHA[lang]) throw new Error(`${video}: sha256 ${got} is not the approved ${lang} recap`);

const plan = JSON.parse(readFileSync(`video/recaps/2026/good.${lang}.json`, 'utf8')) as { stories: { text: string }[] };
const list = plan.stories.map((s) => `• ${s.text}`).join('\n');
const text = {
  en: {
    bsky: `🌱 Of all the good things that happened in 2026, these are our top fourteen: from giant tortoises back in the Galápagos to measles deaths at a historic low.\n\nEach story names its source.\n\nwatchboard.dev\n${shortDisclosureLine({ locale: 'en' })}`,
    full: `The good news of 2026: our top fourteen\n\n${list}\n\nEach story names its source in the video. More at https://watchboard.dev\n\n${disclosureLine({ locale: 'en' })}`,
    telegram: `🌱 <b>The good news of 2026: our top fourteen</b>\n\nFrom giant tortoises back in the Galápagos to measles deaths at a historic low. Each story names its source.\n\n<a href="https://watchboard.dev/">watchboard.dev</a>\n\n#GoodNews #Recap2026 #Watchboard`,
    alt: 'Watchboard recap of the good news of 2026, narrated in English: 14 stories, each on a map with a photo, its date, one figure and its source.',
  },
  es: {
    bsky: `🌱 De todo lo bueno que pasó en 2026, estas son nuestras catorce favoritas: de las tortugas gigantes que volvieron a una isla de Galápagos al mínimo histórico de muertes por sarampión.\n\nCada noticia lleva su fuente.\n\nwatchboard.dev/es\n${shortDisclosureLine({ locale: 'es' })}`,
    full: '',
    telegram: `🌱 <b>Las buenas noticias del 2026: nuestras catorce favoritas</b>\n\nDe las tortugas gigantes que volvieron a una isla de Galápagos al mínimo histórico de muertes por sarampión. Cada noticia lleva su fuente.\n\n<a href="https://watchboard.dev/es/">watchboard.dev/es</a>\n\n#BuenasNoticias #Resumen2026 #Watchboard`,
    alt: 'Resumen de las buenas noticias del 2026 de Watchboard, narrado en español: 14 noticias, cada una sobre un mapa con una foto, su fecha, una cifra y su fuente.',
  },
}[lang];
const tgFile = flag('--telegram-caption');
if (tgFile) writeFileSync(tgFile, text.telegram);

type Rec = { date: string; format: string; posted: Record<string, { url: string; postedAt: string }> };
const load = (): Rec => (existsSync(recordPath) ? JSON.parse(readFileSync(recordPath, 'utf8')) : { date: new Date().toISOString().slice(0, 10), format: 'recap-good', posted: {} });
const save = (r: Rec) => { mkdirSync(dirname(recordPath), { recursive: true }); writeFileSync(recordPath, JSON.stringify(r, null, 2)); };
const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
const hashtags = ['#goodnews', '#2026recap', '#yearinreview', '#Watchboard'];

const bsky = (handle?: string, password?: string) => async () => {
  if (!handle || !password) throw new Error('no credentials');
  const agent = new BskyAgent({ service: 'https://bsky.social' });
  await agent.login({ identifier: handle, password });
  const embed = await uploadAndProcessVideo(agent, video, text.alt);
  if (!embed) throw new Error('the video was not accepted: nothing posted');
  const r = await createBlueskyPost(agent, handle, text.bsky, embed, null, lang);
  if (!r) throw new Error('the post was not created');
  return r.url;
};
const meta = () => { const c = metaConfigFromEnv(); if (!c?.videoUrl) throw new Error('Meta is not configured or the video has no public URL'); return { ...c, videoUrl: c.videoUrl }; };
const seconds = (f: string) => Number(execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', f], { encoding: 'utf8', timeout: 60_000 }));
const caption = buildIgCaption(text.full, hashtags);
const steps: [string, () => Promise<string>][] = lang === 'en'
  ? [
      ['bluesky', bsky(process.env.BLUESKY_HANDLE, process.env.BLUESKY_PASSWORD)],
      ['instagram', async () => {
        const c = meta();
        const hosted = seconds(c.videoUrl);
        if (Math.abs(hosted - seconds('recap-once/good-news-2026-en-reel.mp4')) > 0.1) throw new Error(`the public copy lasts ${hosted} s`);
        const r = await publishInstagramReel(c, { videoUrl: c.videoUrl, caption }, { fetch: fetch as never, sleep, log: console.log });
        try { console.log('SHOWN', r.mediaUrl ? `${seconds(r.mediaUrl)} s` : 'no address given'); } catch { console.log('SHOWN could not be measured'); }
        return r.url;
      }],
      ['facebook', async () => { const c = meta(); return (await publishFacebookVideo(c, { videoUrl: c.videoUrl, description: caption, title: 'The good news of 2026: our top fourteen' }, { fetch: fetch as never, log: console.log })).url; }],
    ]
  : [['bluesky-es', async () => {
      const problem = spanishBlueskyProblem(process.env);
      if (problem) throw new Error(problem);
      const es = spanishChannels(process.env).bluesky;
      return bsky(es?.handle, es?.password)();
    }]];

console.log(`--- Bluesky (${[...new Intl.Segmenter().segment(text.bsky)].length} graphemes)\n${text.bsky}\n--- Telegram\n${text.telegram}${lang === 'en' ? `\n--- Instagram and Facebook (${caption.length})\n${caption}` : ''}`);
const rec = load();
let failed = 0;
for (const [name, post] of steps) {
  if (rec.posted[name]) { console.log(`${name}: already posted → ${rec.posted[name].url}`); continue; }
  if (dry) { console.log(`${name}: would post`); continue; }
  try {
    rec.posted[name] = { url: await post(), postedAt: new Date().toISOString() };
    save(rec);
    console.log(`${name}: ${rec.posted[name].url}`);
  } catch (e) {
    failed++;
    console.log(`::error::${name}: ${e instanceof Error ? e.message : String(e)}`);
  }
}
process.exit(failed ? 2 : 0);
