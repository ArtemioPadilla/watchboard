/**
 * Renders a year recap from its hand-checked plan (recap.ts). By hand, from
 * video/, once a year; nothing schedules it and it publishes nothing.
 *
 *   npx tsx src/formats/recap-make.ts --plan FILE --out FILE.mp4 [--geo-dir DIR]
 *       [--stills 1,5.5,12]   PNGs at those seconds beside --out, no video
 *       [--silent]            no voice, timed by an estimate
 *       [--audio DIR]         a voice made elsewhere: timing.json and its files, as tts_kokoro.py writes them,
 *                             from the texts `--texts FILE` writes
 *
 * Voice: KOKORO_PYTHON and KOKORO_DIR, as in cli.ts. Photos are read from
 * video/public (the plan's `photo.src`). Finish it with `cli.ts finish`.
 */
import { spawnSync } from 'node:child_process';
import { cpSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { cropForCams, loadGeoSources } from './geo-crop.js';
import { REEL_MAX, RecapPlanSchema, recapNarration, recapTimeline } from './recap.js';
import { SFX, passSamples, tickSamples, wav } from './sfx.js';
import { FPS, VOICE_SPEED, estimateSegment } from './timing.js';
import type { Segment } from './types.js';

const VIDEO_DIR = resolve(import.meta.dirname ?? '.', '../..');
const args = process.argv.slice(2);
const opt = (name: string) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? args[i + 1] : undefined;
};

const plan = RecapPlanSchema.parse(JSON.parse(readFileSync(resolve(opt('plan')!), 'utf8')));
const out = resolve(opt('out')!);
const props = `${out}.props.json`;
mkdirSync(dirname(out), { recursive: true });

plan.geo = cropForCams(plan.stories.map((s) => s.cam), loadGeoSources(opt('geo-dir') ?? process.env.NATURAL_EARTH_DIR));
const sfxDir = join(VIDEO_DIR, 'public', 'formats', 'run');
mkdirSync(sfxDir, { recursive: true });
writeFileSync(join(sfxDir, SFX.tick), wav(tickSamples()));
writeFileSync(join(sfxDir, SFX.pass), wav(passSamples()));
plan.sfx = true;

const texts = recapNarration(plan);
if (opt('texts')) writeFileSync(resolve(opt('texts')!), JSON.stringify(texts, null, 1));
if (args.includes('--silent')) {
  plan.segments = texts.map((x) => estimateSegment(x));
} else {
  const run = `formats/recap-${plan.year}-${plan.lang}`;
  const dir = join(VIDEO_DIR, 'public', run);
  mkdirSync(dir, { recursive: true });
  const audio = opt('audio');
  if (audio) cpSync(resolve(audio), dir, { recursive: true });
  const spec = join(dir, 'tts.json');
  const voice = process.env.KOKORO_VOICE || (plan.lang === 'es' ? 'ef_dora' : 'af_heart');
  writeFileSync(spec, JSON.stringify({ voice, speed: Number(process.env.KOKORO_SPEED || VOICE_SPEED), lang: plan.lang === 'es' ? 'es-419' : 'en-us', segments: texts }));
  const r = audio ? { status: 0 } : spawnSync(process.env.KOKORO_PYTHON || 'python3', ['-I', join(VIDEO_DIR, 'src', 'formats', 'tts_kokoro.py'), spec, dir], { stdio: 'inherit' });
  if (r.status !== 0) throw new Error(`Kokoro narration failed (exit ${r.status})`);
  const timing = JSON.parse(readFileSync(join(dir, 'timing.json'), 'utf8')) as { segments: { file: string; duration: number; words: Segment['words'] }[] };
  if (timing.segments.length !== texts.length) throw new Error(`${timing.segments.length} narration segments for ${texts.length} texts`);
  plan.segments = timing.segments.map((s) => ({ ...s, file: `${run}/${s.file}` }));
}
writeFileSync(props, JSON.stringify(plan));

const { total, starts } = recapTimeline(plan.segments);
console.log(`[recap] ${total.toFixed(1)} s, ${plan.stories.length} stories; starts ${starts.map((s) => s.toFixed(1)).join(' ')}`);
if (total > REEL_MAX) console.warn(`::warning::${total.toFixed(1)} s: over the ${REEL_MAX} s Instagram takes`);

const remotion = (extra: string[]) => {
  const r = spawnSync('npx', ['remotion', ...extra, `--props=${props}`, '--log=error', ...(process.env.REMOTION_BROWSER_EXECUTABLE ? [`--browser-executable=${process.env.REMOTION_BROWSER_EXECUTABLE}`] : [])], { cwd: VIDEO_DIR, stdio: 'inherit' });
  if (r.status !== 0) process.exit(r.status ?? 1);
};
const stills = opt('stills');
if (stills) {
  // One bundle and one browser for all of them.
  const { bundle } = await import('@remotion/bundler');
  const { openBrowser, renderStill, selectComposition } = await import('@remotion/renderer');
  const browserExecutable = process.env.REMOTION_BROWSER_EXECUTABLE ?? null;
  const serveUrl = await bundle({ entryPoint: join(VIDEO_DIR, 'src', 'formats', 'index.ts') });
  const puppeteerInstance = await openBrowser('chrome', { browserExecutable });
  const inputProps = JSON.parse(readFileSync(props, 'utf8')) as Record<string, unknown>;
  const composition = await selectComposition({ serveUrl, id: 'Recap', inputProps, puppeteerInstance, browserExecutable });
  const times = stills.split(',').map(Number);
  await Promise.all([0, 1, 2, 3].map(async (lane) => {
    for (const s of times.filter((_, k) => k % 4 === lane)) {
      await renderStill({ composition, serveUrl, inputProps, puppeteerInstance, browserExecutable, frame: Math.min(composition.durationInFrames - 1, Math.round(s * FPS)), scale: 0.5, output: out.replace(/\.\w+$/, `-${s}.png`) });
    }
  }));
  await puppeteerInstance.close({ silent: true });
} else {
  remotion(['render', 'src/formats/index.ts', 'Recap', out, '--concurrency=100%', '--crf=18', '--color-space=bt709', '--image-format=png']);
}
