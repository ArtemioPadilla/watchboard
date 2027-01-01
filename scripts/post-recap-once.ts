/** Sends the 2026 recap to Instagram again, whole. Used once from a branch and removed. */
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { buildIgCaption, metaConfigFromEnv, publishInstagramReel } from './lib/meta-publish.js';
import { disclosureLine } from '../src/lib/ai-disclosure.js';

const path = 'recap-once/recap-2026-en.mp4';
const file = new Uint8Array(readFileSync(path));
if (createHash('sha256').update(file).digest('hex') !== 'b028d90ec76a82bcde3d3ac4103af2bd7617539fe147ed7d94058d596e03d9cd') throw new Error('not the checked file');
const plan = JSON.parse(readFileSync('video/recaps/2026/plan.en.json', 'utf8')) as { stories: { text: string }[] };
const caption = buildIgCaption(`2026 in 17 stories — the Watchboard recap\n\n${plan.stories.map((s) => `• ${s.text}`).join('\n')}\n\nEach story names its source in the video. More at https://watchboard.dev\n\n${disclosureLine({ locale: 'en' })}`, ['#2026recap', '#yearinreview', '#worldnews', '#Watchboard']);
const seconds = (f: string) => Number(execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', f], { encoding: 'utf8', timeout: 60_000 }));
console.log(caption, '\n', file.byteLength, 'bytes', seconds(path), 's');
if (process.argv.includes('--dry-run')) process.exit(0);
const cfg = metaConfigFromEnv();
if (!cfg) throw new Error('Meta is not configured');
const r = await publishInstagramReel(cfg, { file, caption }, { fetch: fetch as never, sleep: (ms) => new Promise((ok) => setTimeout(ok, ms)), log: console.log });
console.log('POSTED', r.url, new Date().toISOString());
console.log('SHOWN', r.mediaUrl ? `${seconds(r.mediaUrl)} s` : 'no address given');
