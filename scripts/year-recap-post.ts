/**
 * The year recap's messages (year-recap.yml).
 *
 *   npx tsx scripts/year-recap-post.ts preview --dir DIR [--stop URL --publishes TEXT]
 *       both videos to the PRIVATE chat, with what they tell and how to stop them
 *   npx tsx scripts/year-recap-post.ts post <en|es> --dir DIR --record FILE --telegram-caption FILE [--dry-run]
 *       Bluesky, Instagram and Facebook in English, the Spanish Bluesky in Spanish. Telegram's
 *       channels go through telegram-video-post.ts with the caption this writes
 *
 * DIR holds en.mp4, es.mp4, en.json and es.json (the plans). A platform already
 * in the record is not posted to again. Exit 2: something did not go out.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { BskyAgent } from '@atproto/api';
import { createBlueskyPost, uploadAndProcessVideo } from './post-video-social.js';
import { buildIgCaption, metaConfigFromEnv, publishFacebookVideo, publishInstagramReel } from './lib/meta-publish.js';
import { previewText, recapCaptions, recapTitle, type RecapForPost } from './lib/recap-caption.js';
import { spanishBlueskyProblem, spanishChannels } from './lib/spanish-channels.js';

const argv = process.argv.slice(2);
const flag = (n: string) => { const i = argv.indexOf(`--${n}`); return i < 0 ? undefined : argv[i + 1]; };
const dir = flag('dir');
if (!dir) throw new Error('--dir is required');
const planOf = (lang: 'en' | 'es') => JSON.parse(readFileSync(join(dir, `${lang}.json`), 'utf8')) as RecapForPost;
const say = (e: unknown) => (e instanceof Error ? e.message : String(e)).replaceAll(process.env.TELEGRAM_BOT_TOKEN || '\0', '…');

async function preview(): Promise<number> {
  const token = process.env.TELEGRAM_BOT_TOKEN;
  const chat = process.env.TELEGRAM_ALERT_CHAT_ID;
  if (!token || !chat) { console.log('::error::no private chat configured: the preview was not sent'); return 2; }
  // The same rule as ops-alert.sh: this is never the public channel.
  if (chat === process.env.TELEGRAM_CHANNEL_ID || chat === process.env.TELEGRAM_CHANNEL_ID_ES) { console.log('::error::the private chat is a public channel: nothing sent'); return 2; }
  let failed = 0;
  for (const lang of ['es', 'en'] as const) {
    const form = new FormData();
    form.set('chat_id', chat);
    form.set('caption', lang === 'es' ? previewText(planOf('es'), flag('stop') ?? null, flag('publishes') ?? '31 de diciembre') : `${recapTitle(planOf('en'))} (en inglés)`);
    form.set('supports_streaming', 'true');
    form.set('width', '1080');
    form.set('height', '1920');
    form.set('video', new Blob([readFileSync(join(dir!, `${lang}.mp4`))], { type: 'video/mp4' }), `${lang}.mp4`);
    try {
      const res = await fetch(`${process.env.TELEGRAM_API_BASE || 'https://api.telegram.org'}/bot${token}/sendVideo`, { method: 'POST', body: form, signal: AbortSignal.timeout(180_000) });
      const body = (await res.json()) as { ok?: boolean; description?: string };
      if (!body.ok) throw new Error(body.description ?? `HTTP ${res.status}`);
      console.log(`[preview] ${lang}: sent`);
    } catch (e) {
      failed++;
      console.log(`::error::preview ${lang}: ${say(e)}`);
    }
  }
  return failed ? 2 : 0;
}

type Rec = { date: string; format: string; posted: Record<string, { url: string; postedAt: string }> };

async function post(lang: 'en' | 'es'): Promise<number> {
  const plan = planOf(lang);
  const video = join(dir!, `${lang}.mp4`);
  const recordPath = flag('record')!;
  const text = recapCaptions(plan);
  const hashtagged = buildIgCaption(text.full, text.hashtags);
  writeFileSync(flag('telegram-caption')!, text.telegram);
  const bluesky = (handle?: string, password?: string) => async () => {
    if (!handle || !password) throw new Error('no credentials');
    const agent = new BskyAgent({ service: 'https://bsky.social' });
    await agent.login({ identifier: handle, password });
    const embed = await uploadAndProcessVideo(agent, video, text.alt);
    if (!embed) throw new Error('the video was not accepted: nothing posted');
    const r = await createBlueskyPost(agent, handle, text.bluesky, embed, null, lang);
    if (!r) throw new Error('the post was not created');
    return r.url;
  };
  const meta = () => { const c = metaConfigFromEnv(); if (!c?.videoUrl) throw new Error('Meta is not configured or the video has no public URL'); return { ...c, videoUrl: c.videoUrl }; };
  const wait = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
  const steps: [string, () => Promise<string>][] = lang === 'en'
    ? [
        ['bluesky', bluesky(process.env.BLUESKY_HANDLE, process.env.BLUESKY_PASSWORD)],
        ['instagram', async () => { const c = meta(); return (await publishInstagramReel(c, { videoUrl: c.videoUrl, caption: hashtagged }, { fetch: fetch as never, sleep: wait, log: console.log })).url; }],
        ['facebook', async () => { const c = meta(); return (await publishFacebookVideo(c, { videoUrl: c.videoUrl, description: hashtagged, title: recapTitle(plan) }, { fetch: fetch as never, log: console.log })).url; }],
      ]
    : [['bluesky-es', async () => {
        const problem = spanishBlueskyProblem(process.env);
        if (problem) throw new Error(problem);
        const es = spanishChannels(process.env).bluesky;
        return bluesky(es?.handle, es?.password)();
      }]];
  console.log(`--- Bluesky (${[...new Intl.Segmenter().segment(text.bluesky)].length} characters)\n${text.bluesky}\n--- Telegram (${text.telegram.length})\n${text.telegram}${lang === 'en' ? `\n--- Instagram and Facebook (${hashtagged.length})\n${hashtagged}` : ''}`);
  const rec: Rec = existsSync(recordPath) ? JSON.parse(readFileSync(recordPath, 'utf8')) : { date: new Date().toISOString().slice(0, 10), format: plan.edition === 'good' ? 'recap-good' : 'recap', posted: {} };
  let failed = 0;
  for (const [name, run] of steps) {
    if (rec.posted[name]) { console.log(`${name}: already posted → ${rec.posted[name].url}`); continue; }
    if (argv.includes('--dry-run')) { console.log(`${name}: would post`); continue; }
    try {
      rec.posted[name] = { url: await run(), postedAt: new Date().toISOString() };
      mkdirSync(dirname(recordPath), { recursive: true });
      writeFileSync(recordPath, JSON.stringify(rec, null, 2));
      console.log(`${name}: ${rec.posted[name].url}`);
    } catch (e) {
      failed++;
      console.log(`::error::${name}: ${say(e)}`);
    }
  }
  return failed ? 2 : 0;
}

const [command, lang] = argv;
if (command === 'preview') process.exit(await preview());
if (command === 'post' && (lang === 'en' || lang === 'es') && flag('record') && flag('telegram-caption')) process.exit(await post(lang));
throw new Error('usage: year-recap-post.ts preview|post <en|es> --dir DIR …');
