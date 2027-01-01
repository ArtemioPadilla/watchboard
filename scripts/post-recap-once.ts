/**
 * Posts the finished 2026 recap once. Used from a branch and removed after it ran.
 *   npx tsx scripts/post-recap-once.ts <en|es> <mp4> --record <path> [--dry-run]
 * Bluesky (and, in English, Instagram and Facebook). Telegram goes through
 * telegram-video-post.ts with the caption this writes to --telegram-caption.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { createHash } from 'node:crypto';
import { BskyAgent } from '@atproto/api';
import { createBlueskyPost, uploadAndProcessVideo } from './post-video-social.js';
import { buildIgCaption, metaConfigFromEnv, publishFacebookVideo, publishInstagramReel } from './lib/meta-publish.js';
import { spanishBlueskyProblem, spanishChannels } from './lib/spanish-channels.js';
import { disclosureLine, shortDisclosureLine } from '../src/lib/ai-disclosure.js';

const SHA = {
  en: '338eb18917ac97e7deb71f9561837ca0b3d85d609178ce77be0afc5cee02e876',
  es: 'aa101230d1dee80ddd8c20ea15785ba319d0a83206902e4cfd54cbaa66624bc9',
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

const plan = JSON.parse(readFileSync(`video/recaps/2026/plan.${lang}.json`, 'utf8')) as { stories: { text: string }[] };
const list = plan.stories.map((s) => `• ${s.text}`).join('\n');
const text = {
  en: {
    bsky: `🌍 2026 in 17 stories, from Maduro’s capture in Caracas to the US strike on Havana’s port. One didn’t happen on Earth.\n\nEach story names its source.\n\nwatchboard.dev\n${shortDisclosureLine({ locale: 'en' })}`,
    full: `2026 in 17 stories — the Watchboard recap\n\n${list}\n\nEach story names its source in the video. More at https://watchboard.dev\n\n${disclosureLine({ locale: 'en' })}`,
    telegram: `🌍 <b>2026 in 17 stories</b>\n\nFrom Maduro’s capture in Caracas to the US strike on Havana’s port. One didn’t happen on Earth. Each story names its source.\n\nStill open as the year ends: Iran, Ukraine, Gaza, Sudan and Cuba.\n\n<a href="https://watchboard.dev/">watchboard.dev</a>\n\n#Recap2026 #Watchboard`,
    alt: 'Watchboard recap of 2026, narrated in English: 17 stories of the year, each on a map or a photo with its date, one figure and its source.',
  },
  es: {
    bsky: `🌍 El 2026 en 17 noticias: de la captura de Maduro en Caracas al bombardeo de Estados Unidos al puerto de La Habana. Una pasó lejos de la Tierra.\n\nCada noticia lleva su fuente.\n\nwatchboard.dev/es\n${shortDisclosureLine({ locale: 'es' })}`,
    full: '',
    telegram: `🌍 <b>El 2026 en 17 noticias</b>\n\nDe la captura de Maduro en Caracas al bombardeo de Estados Unidos al puerto de La Habana. Una pasó lejos de la Tierra. Cada noticia lleva su fuente.\n\nSiguen abiertos los conflictos en Irán, Ucrania, Gaza, Sudán y Cuba.\n\n<a href="https://watchboard.dev/es/">watchboard.dev/es</a>\n\n#Resumen2026 #Watchboard`,
    alt: 'Resumen del 2026 de Watchboard, narrado en español: 17 noticias del año, cada una sobre un mapa o una foto, con su fecha, una cifra y su fuente.',
  },
}[lang];
const tgFile = flag('--telegram-caption');
if (tgFile) writeFileSync(tgFile, text.telegram);

type Rec = { date: string; format: string; posted: Record<string, { url: string; postedAt: string }> };
const load = (): Rec => (existsSync(recordPath) ? JSON.parse(readFileSync(recordPath, 'utf8')) : { date: new Date().toISOString().slice(0, 10), format: 'recap', posted: {} });
const save = (r: Rec) => { mkdirSync(dirname(recordPath), { recursive: true }); writeFileSync(recordPath, JSON.stringify(r, null, 2)); };
const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
const hashtags = ['#2026recap', '#yearinreview', '#worldnews', '#Watchboard'];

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
const caption = buildIgCaption(text.full, hashtags);
const steps: [string, () => Promise<string>][] = lang === 'en'
  ? [
      ['bluesky', bsky(process.env.BLUESKY_HANDLE, process.env.BLUESKY_PASSWORD)],
      ['instagram', async () => { const c = meta(); return (await publishInstagramReel(c, { videoUrl: c.videoUrl, caption }, { fetch: fetch as never, sleep, log: console.log })).url; }],
      ['facebook', async () => { const c = meta(); return (await publishFacebookVideo(c, { videoUrl: c.videoUrl, description: caption, title: '2026 in 17 stories — Watchboard recap' }, { fetch: fetch as never, log: console.log })).url; }],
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
