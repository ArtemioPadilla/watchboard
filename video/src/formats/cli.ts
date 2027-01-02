/**
 * The video formats, step by step (docs/proposals/video-formats.md). Run from
 * the video/ directory; each step reads and writes files under --dir
 * (default output/formats), so the workflow can put the model between them.
 *
 *   plan     --format brief|progress|deepdive [--date D] [--slug S]
 *            progress: the brief's good-news edition (types.ts EDITIONS)
 *            → context.json, model-context.json, prompt.txt, selection.md
 *              exit 78: nothing good enough to make today (a skipped day)
 *   judge    → plan.json, judge.md from context.json + script.json (if any)
 *              brief: a story whose text fails uses its deterministic version
 *              progress: the same; exit 1 when fewer than two good-news stories are left
 *              deepdive: exit 1 when the script is rejected
 *   assets   [--geo-dir DIR] → detailed coastlines + article photos into the plan
 *   voice    [--silent] → narration into public/formats/run/, word times into the plan:
 *            Kokoro, and for a Spanish plan the narrator of tts_qwen.py when QWEN_PYTHON is set
 *   es-request → es-request.json, es-prompt.txt: the judged plan's strings to translate
 *   localize --out DIR → the Spanish plan from es-strings.json (localize.ts); run after
 *            assets. exit 78: no Spanish cut. Its voice, render… steps take --dir DIR
 *   render   --out FILE → Remotion render of the plan (Brief | DeepDive)
 *   finish   --in FILE --out FILE [--name N] → loudness to -14 LUFS, BT.709 tags,
 *            faststart, checked; a pace report (where the picture stands still)
 *   check    --in FILE [--name N] → qa.md, qa.json: text cut off, overlapping,
 *            outside the safe area or unreadable on sample frames; black
 *            stretches, loudness, silent or cut voice. Exit 1: do not publish
 *   publish-data --out FILE → the post scripts' input (breaking.json shape)
 *   site     --in FILE --out DIR → the site's copy (720p), its cover and its record
 *            (src/lib/site-videos.ts), named by format, day and language
 *   log      --video FILE [--run-id ID] → append to video/state/daily-log.json
 *   fetch-assets [--geo-dir DIR] [--kokoro-dir DIR] [--qwen-dir DIR] → the pinned
 *            Natural Earth, Kokoro and Qwen files (pinned.ts), checked by sha256
 */
import { execFileSync, spawnSync } from 'node:child_process';
import { appendFileSync, existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import type { FeatureCollection } from 'geojson';
import { buildGazetteer } from '../../../src/lib/gazetteer.js';
import { SiteVideoSchema, videoStem, type SiteVideo } from '../../../src/lib/site-videos.js';
import { briefContext, deepContext, modelView, type BriefContext, type DeepContext } from './context.js';
import { categoryColors, gazetteerInputs, gazetteerReader, loadEvents, loadKpis, loadMapPoints, loadShownVideos, loadTrackers, placeWorld, type TrackerEvent } from './data.js';
import { cropForCams, loadGeoSources } from './geo-crop.js';
import { judgeBrief, judgeDeep } from './judge.js';
import { fetchPhoto, photoGate } from './photos.js';
import { GEO, KOKORO, QWEN, WHISPER, ensurePinned } from './pinned.js';
import { buildPrompt } from './prompt.js';
import { BT709_TAGS, colorProblems } from './delivery.js';
import { PACE, paceLines, paceReport, paceSamples } from './pace.js';
import { coverProblems, layoutProblems, readingProblems, mediaProblems, qaLines, parseLoudness, sampleTimes, PROBE, type Problem, type TextBox } from './qa.js';
import { RECAP_TIMING, REEL_MAX, RecapPlanSchema, recapNarration, recapTimeline, type RecapPlan } from './recap.js';
import { SFX, passSamples, tickSamples, wav } from './sfx.js';
import { ES_PROMPT, localizePlan, slotsOf } from './localize.js';
import { pickBrief, pickDeepDive, pickProgress, progressEvents, BRIEF_MIN } from './select.js';
import { cardTiming, secondBeat } from './beats.js';
import { VOICE_SPEED, briefTimeline, deepTimeline, estimateSegment, milestoneTimes, saidTimes } from './timing.js';
import { BriefPlanSchema, DeepPlanSchema, publishedAs, type Cam, type Plan, type Segment } from './types.js';

export const SKIP = 78;
const VIDEO_DIR = resolve(import.meta.dirname ?? '.', '../..');
const PUBLIC_RUN = 'formats/run';
const world = JSON.parse(readFileSync(join(VIDEO_DIR, 'src', 'formats', 'geo', 'world-110m.json'), 'utf8')) as FeatureCollection;

const args = process.argv.slice(2);
const cmd = args[0];
const opt = (name: string, fallback?: string) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 && args[i + 1] && !args[i + 1].startsWith('--') ? args[i + 1] : fallback;
};
const flag = (name: string) => args.includes(`--${name}`);
const dir = resolve(opt('dir', 'output/formats')!);
const file = (name: string) => join(dir, name);
const readJson = <T>(p: string): T => JSON.parse(readFileSync(p, 'utf8')) as T;
const writeJson = (p: string, v: unknown, pretty = true) => {
  mkdirSync(dirname(p), { recursive: true });
  writeFileSync(p, JSON.stringify(v, null, pretty ? 1 : 0) + '\n');
};
const today = () => opt('date') ?? new Date().toISOString().slice(0, 10);

/** voice, render, finish and check also make the year recap, which recap-cli.ts plans. */
type AnyPlan = Plan | RecapPlan;
function loadAny(): AnyPlan {
  const raw = readJson<{ format?: string }>(file('plan.json'));
  return raw.format === 'recap' ? RecapPlanSchema.parse(raw) : loadPlan();
}

function loadPlan(): Plan {
  const raw = readJson<{ format?: string }>(file('plan.json'));
  return raw.format === 'deepdive' ? DeepPlanSchema.parse(raw) : BriefPlanSchema.parse(raw);
}

// ── plan ─────────────────────────────────────────────────────────────────────

function cmdPlan(): number {
  const format = opt('format');
  if (format !== 'brief' && format !== 'progress' && format !== 'deepdive') throw new Error('--format brief|progress|deepdive');
  const date = today();
  const now = new Date(`${date}T23:59:00Z`) < new Date() ? new Date(`${date}T23:59:00Z`) : new Date();
  mkdirSync(dir, { recursive: true });
  const trackers = loadTrackers(now);
  const eventsBySlug = new Map<string, TrackerEvent[]>();
  for (const t of trackers) {
    const events = loadEvents(t.slug, format === 'brief' ? 10 : 50);
    eventsBySlug.set(t.slug, format === 'progress' && t.tone !== 'progress' ? [] : events);
  }
  const videos = loadShownVideos();
  const places = placeWorld();
  const gzOf = gazetteerReader(buildGazetteer(gazetteerInputs()), places);
  const md: string[] = [];
  let ctx: BriefContext | DeepContext;

  if (format !== 'deepdive') {
    const progress = format === 'progress';
    const { picks, ranked, excluded } = (progress ? pickProgress : pickBrief)(trackers, eventsBySlug, videos, date);
    md.push(`### ${progress ? 'Progress brief' : 'Brief'} ${date}`, '', `${progress ? trackers.filter((t) => t.tone === 'progress').length : trackers.length} active trackers · ${ranked.length} with a usable event · ${excluded.length} recent events excluded`, '');
    md.push('| | tracker | event | score | why |', '|---|---|---|---|---|');
    ranked.slice(0, 10).forEach((c) => md.push(`| ${picks.includes(c) ? '✅' : ''} | ${c.tracker.slug} | ${c.event.title.replace(/\|/g, '/')} | ${c.score} | ${c.why.join('; ')} |`));
    const reasons = new Map<string, number>();
    for (const x of excluded) reasons.set(x.reason, (reasons.get(x.reason) ?? 0) + 1);
    md.push('', 'Excluded: ' + ([...reasons].map(([r, n]) => `${r} (${n})`).join(', ') || 'none'));
    writeFileSync(file('selection.md'), md.join('\n') + '\n');
    if (picks.length < BRIEF_MIN) {
      console.log(`[skip] ${picks.length} usable stor${picks.length === 1 ? 'y' : 'ies'} (< ${BRIEF_MIN}) — no ${progress ? 'progress ' : ''}brief today`);
      return SKIP;
    }
    const kpis = new Map(picks.map((p) => [p.tracker.slug, loadKpis(p.tracker.slug)]));
    const rows = progress ? new Map([...eventsBySlug].map(([slug, events]) => [slug, progressEvents(events)])) : eventsBySlug;
    ctx = briefContext(date, picks, kpis, gzOf, world, trackers.length, rows, progress ? { known: places.known } : undefined);
  } else {
    const kpiCount = new Map(trackers.map((t) => [t.slug, loadKpis(t.slug).length]));
    const { pick, ranked, excluded } = pickDeepDive(trackers, eventsBySlug, kpiCount, videos, date, opt('slug') || undefined);
    md.push(`### Deep dive ${date}`, '', '| tracker | anchor | score | verified events |', '|---|---|---|---|');
    ranked.slice(0, 8).forEach((c) => md.push(`| ${c === pick ? '✅ ' : ''}${c.tracker.slug} | ${c.anchor.title.replace(/\|/g, '/')} | ${c.score} | ${c.verifiedEvents} |`));
    if (opt('slug')) md.push('', `Asked for: ${opt('slug')} — ${excluded.find((x) => x.slug === opt('slug'))?.reason ?? (pick ? 'chosen' : 'not an active tracker')}`);
    writeFileSync(file('selection.md'), md.join('\n') + '\n');
    if (!pick) {
      console.log('[skip] no tracker qualifies for a deep dive today');
      return SKIP;
    }
    const slug = pick.tracker.slug;
    ctx = deepContext(date, pick, eventsBySlug.get(slug) ?? [], loadKpis(slug), loadMapPoints(slug), categoryColors(slug), gzOf(pick.tracker), world);
  }
  writeJson(file('context.json'), ctx);
  writeJson(file('model-context.json'), modelView(ctx));
  writeFileSync(file('prompt.txt'), buildPrompt(format));
  rmSync(file('script.json'), { force: true });
  console.log(md.join('\n'));
  return 0;
}

// ── judge ────────────────────────────────────────────────────────────────────

function cmdJudge(): number {
  const ctx = readJson<BriefContext | DeepContext>(file('context.json'));
  const scriptPath = opt('script', file('script.json'))!;
  let raw: unknown;
  let readProblem: string | null = null;
  if (existsSync(scriptPath)) {
    try {
      raw = readJson(scriptPath);
    } catch (err) {
      readProblem = `script.json is not JSON: ${(err as Error).message}`;
    }
  } else readProblem = 'no script.json (the model step wrote nothing)';
  const md: string[] = [`### Judge (${ctx.format})`, ''];
  if (readProblem) md.push(`- ⚠️ ${readProblem}`);
  if (ctx.format === 'brief') {
    const v = judgeBrief(ctx, raw, world);
    for (const p of v.problems) md.push(`- ${p}`);
    const told = v.plan?.stories.length ?? 0;
    md.push('', `${told - v.fallbacks.length}/${told} stories use the model's text; ${v.fallbacks.length} the deterministic version.`);
    if (!v.plan) md.push('', 'Rejected: nothing is published.');
    writeFileSync(file('judge.md'), md.join('\n') + '\n');
    console.log(md.join('\n'));
    if (!v.plan) return 1;
    writeJson(file('plan.json'), v.plan, false);
    return 0;
  }
  if (readProblem) {
    writeFileSync(file('judge.md'), md.join('\n') + '\n');
    console.log(md.join('\n'));
    return 1;
  }
  const v = judgeDeep(ctx, raw, world);
  for (const p of v.problems) md.push(`- ❌ ${p}`);
  for (const d of v.dropped) md.push(`- dropped ${d}`);
  md.push('', v.plan ? `Accepted: ${v.plan.scenes.length} scenes.` : 'Rejected: nothing is published.');
  writeFileSync(file('judge.md'), md.join('\n') + '\n');
  console.log(md.join('\n'));
  if (!v.plan) return 1;
  writeJson(file('plan.json'), v.plan, false);
  return 0;
}

// ── assets ───────────────────────────────────────────────────────────────────

// Every framing the camera holds. A slot's context frame (camera.ts contextCam) is always below DETAIL_SCALE: no crop needed.
const camsOf = (plan: Plan): Cam[] =>
  plan.format === 'brief' ? plan.stories.map((s) => s.cam) : [plan.home, ...plan.scenes.flatMap((s) => (s.cam ? [s.cam] : []))];

async function cmdAssets(): Promise<number> {
  const plan = loadPlan();
  const src = loadGeoSources(opt('geo-dir', process.env.NATURAL_EARTH_DIR));
  if (!src.countries) console.warn('::warning::Natural Earth 10m files not found — close-ups use the 110m outlines');
  plan.geo = cropForCams(camsOf(plan), src);
  const runDir = join(VIDEO_DIR, 'public', PUBLIC_RUN);
  rmSync(runDir, { recursive: true, force: true });
  mkdirSync(runDir, { recursive: true });
  writeFileSync(join(runDir, SFX.tick), wav(tickSamples()));
  writeFileSync(join(runDir, SFX.pass), wav(passSamples()));
  plan.sfx = true;
  if (plan.format === 'brief') {
    const ctx = readJson<BriefContext>(file('context.json'));
    for (const [i, s] of plan.stories.entries()) {
      const c = ctx.stories.find((x) => x.eventId === s.eventId);
      if (!c?.thumbnail) continue;
      const gate = photoGate(c.thumbnail, c.sources.map((x) => x.url));
      if (!gate.ok) {
        console.log(`[photo] ${s.slug}: not used — ${gate.reason}`);
        continue;
      }
      const got = await fetchPhoto(c.thumbnail, runDir, `photo-${i}`);
      if ('problem' in got) {
        console.log(`[photo] ${s.slug}: not used — ${got.problem}`);
        continue;
      }
      s.photo = { src: `${PUBLIC_RUN}/${got.file}`, credit: `Photo: ${c.thumbnailSource ?? s.source.name}`, aspect: got.width / got.height, mode: 'band' };
      console.log(`[photo] ${s.slug}: ${got.width}×${got.height}`);
    }
  }
  writeJson(file('plan.json'), plan, false);
  const kb = Math.round(statSync(file('plan.json')).size / 1024);
  console.log(`[assets] ${plan.geo.length} detailed region(s); plan.json ${kb} KB`);
  return 0;
}

// ── voice ────────────────────────────────────────────────────────────────────

export function narrationOf(plan: AnyPlan): string[] {
  if (plan.format === 'recap') return recapNarration(plan);
  return plan.format === 'brief' ? [...plan.stories.map((s) => s.say), plan.outro.say] : plan.scenes.map((s) => s.say);
}

/** Kokoro voices per language and format. The Spanish one stands in for the narrator below: a man's voice too. */
const VOICES = { en: { brief: 'af_heart', deepdive: 'am_michael', recap: 'af_heart' }, es: { brief: 'em_alex', deepdive: 'em_alex', recap: 'em_alex' } } as const;

/**
 * The Spanish narrator (tts_qwen.py), when QWEN_PYTHON says where his
 * packages are. False when he could not read it all, or not in time: the cut
 * then goes out with Kokoro, and `voice-fallback.txt` says so to the workflow.
 */
function narrate(texts: string[], runDir: string, minutes: number): boolean {
  const py = process.env.QWEN_PYTHON;
  rmSync(file('voice-fallback.txt'), { force: true });
  if (!py) return false;
  // His own pace: the 1.1 of VOICE_SPEED is for Kokoro's.
  writeJson(file('tts.json'), { voice: 'es-narrator', speed: 1, lang: 'es-419', segments: texts });
  const r = spawnSync(py, ['-I', join(VIDEO_DIR, 'src', 'formats', 'tts_qwen.py'), file('tts.json'), runDir], { stdio: 'inherit', timeout: minutes * 60_000, killSignal: 'SIGKILL' });
  if (r.status === 0) return true;
  const why = r.signal ? `not done in ${minutes} minutes` : `exit ${r.status ?? r.error?.message}`;
  console.log(`::warning::The Spanish narrator failed (${why}): this cut is read by Kokoro`);
  writeFileSync(file('voice-fallback.txt'), `${why}\n`);
  return false;
}

function cmdVoice(): number {
  const plan = loadAny();
  const texts = narrationOf(plan);
  if (flag('silent')) {
    plan.segments = texts.map((x) => estimateSegment(x));
    writeJson(file('plan.json'), plan, false);
    console.log(`[voice] silent: ${texts.length} estimated segments`);
    return 0;
  }
  // The Spanish narration in its own folder: the English cut may still be rendering from the other.
  const run = plan.format === 'recap' ? `formats/recap-${plan.year}-${plan.edition}/${plan.lang}` : plan.lang === 'es' ? `${PUBLIC_RUN}/es` : PUBLIC_RUN;
  const runDir = join(VIDEO_DIR, 'public', run);
  mkdirSync(runDir, { recursive: true });
  const narrated = plan.lang === 'es' && narrate(texts, runDir, plan.format === 'recap' ? 28 : 16);
  const voice = process.env.KOKORO_VOICE || VOICES[plan.lang][plan.format];
  if (!narrated) writeJson(file('tts.json'), { voice, speed: Number(process.env.KOKORO_SPEED || VOICE_SPEED), lang: plan.lang === 'es' ? 'es-419' : 'en-us', segments: texts });
  const py = process.env.KOKORO_PYTHON || 'python3';
  const r = narrated ? { status: 0 } : spawnSync(py, ['-I', join(VIDEO_DIR, 'src', 'formats', 'tts_kokoro.py'), file('tts.json'), runDir], { stdio: 'inherit' });
  if (r.status !== 0) {
    console.error(`::error::Kokoro narration failed (exit ${r.status})`);
    return 1;
  }
  const timing = readJson<{ segments: { file: string; duration: number; words: Segment['words'] }[] }>(join(runDir, 'timing.json'));
  if (timing.segments.length !== texts.length) {
    console.error(`::error::${timing.segments.length} narration segments for ${texts.length} texts`);
    return 1;
  }
  plan.segments = timing.segments.map((s) => ({ file: `${run}/${s.file}`, duration: s.duration, words: s.words }));
  writeJson(file('plan.json'), plan, false);
  return 0;
}

// ── Spanish cut ──────────────────────────────────────────────────────────────

/** es-request: what the translation session reads, and its prompt. */
function cmdEsRequest(): number {
  writeJson(file('es-request.json'), { strings: slotsOf(loadPlan()).map(({ id, text, max, note }) => ({ id, text, max, ...(note ? { note } : {}) })) });
  writeFileSync(file('es-prompt.txt'), ES_PROMPT + '\n');
  return 0;
}

/** localize --out DIR: the Spanish plan of a finished English one; exit 78 when there is none. */
function cmdLocalize(): number {
  const out = resolve(opt('out')!);
  let raw: unknown = null;
  const md = ['### Spanish cut', ''];
  try {
    raw = readJson(file('es-strings.json'));
  } catch (e) {
    md.push(`- ⚠️ no translation: ${(e as Error).message}`);
  }
  const { plan, problems } = localizePlan(loadPlan(), raw);
  if (raw) md.push(...problems.map((p) => `- ${p}`));
  md.push('', plan ? `Made: ${plan.format === 'brief' ? `${plan.stories.length} stories` : `${plan.scenes.length} scenes`}.` : 'No Spanish cut today: too little of it can be said in Spanish.');
  mkdirSync(out, { recursive: true });
  writeFileSync(join(out, 'localize.md'), md.join('\n') + '\n');
  console.log(md.join('\n'));
  if (!plan) return SKIP;
  writeJson(join(out, 'plan.json'), plan, false);
  writeJson(join(out, 'context.json'), readJson(file('context.json')));
  return 0;
}

// ── render / finish ──────────────────────────────────────────────────────────

const TIMELINE = { brief: briefTimeline, deepdive: deepTimeline, recap: recapTimeline } as const;
const timelineOf = (plan: AnyPlan) => TIMELINE[plan.format](plan.segments ?? narrationOf(plan).map((x) => estimateSegment(x)));

export function durationOf(plan: AnyPlan): number {
  return timelineOf(plan).total;
}

const COMPOSITION = { brief: 'Brief', deepdive: 'DeepDive', recap: 'Recap' } as const;

function cmdRender(): number {
  const plan = loadAny();
  const out = resolve(opt('out', join(dir, `${plan.format}.mp4`))!);
  if (!plan.segments) {
    console.error('::error::the plan has no narration segments — run the voice step (or voice --silent) first');
    return 1;
  }
  const comp = COMPOSITION[plan.format];
  const cli = [
    'remotion', 'render', 'src/formats/index.ts', comp, out,
    `--props=${file('plan.json')}`,
    `--concurrency=${process.env.RENDER_CONCURRENCY || '50%'}`,
    // The recap is twice as long, all photographs: at 18 it passes what Telegram takes.
    `--crf=${plan.format === 'recap' ? 23 : 18}`, '--log=error',
    // Limited-range BT.709, converted from PNG frames (delivery.ts): Remotion's
    // default was full-range BT.601 (yuvj420p) with no transfer or primaries.
    // `finish` adds the transfer and primaries tags and checks all of them.
    '--color-space=bt709', '--image-format=png',
  ];
  if (process.env.REMOTION_BROWSER_EXECUTABLE) cli.push(`--browser-executable=${process.env.REMOTION_BROWSER_EXECUTABLE}`);
  console.log(`[render] ${comp}: ${durationOf(plan).toFixed(1)} s → ${out}`);
  const r = spawnSync('npx', cli, { cwd: VIDEO_DIR, stdio: 'inherit' });
  return r.status ?? 1;
}

const probe = (f: string) =>
  JSON.parse(execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'format=duration:stream=codec_type,pix_fmt,color_range,color_space,color_transfer,color_primaries', '-of', 'json', f], { encoding: 'utf8' })) as {
    format: { duration: string };
    streams: { codec_type: string; pix_fmt?: string; color_range?: string; color_space?: string; color_transfer?: string; color_primaries?: string }[];
  };

/** Small RGB frames, 10 a second, for the pace report. */
function previewFrames(f: string): Uint8Array[] {
  const raw = execFileSync('ffmpeg', ['-nostdin', '-v', 'error', '-i', f, '-vf', `fps=${PACE.fps},scale=${PACE.width}:${PACE.height}`, '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-'], { maxBuffer: 1 << 30 });
  const size = PACE.width * PACE.height * 3;
  const frames: Uint8Array[] = [];
  for (let o = 0; o + size <= raw.length; o += size) frames.push(new Uint8Array(raw.buffer, raw.byteOffset + o, size));
  return frames;
}

function cmdFinish(): number {
  const input = resolve(opt('in')!);
  const out = resolve(opt('out')!);
  execFileSync('ffmpeg', [
    '-y', '-v', 'error', '-i', input,
    '-af', 'loudnorm=I=-14:TP=-1.5:LRA=11',
    // The picture is copied, only its VUI is rewritten: BT.709 primaries, transfer and matrix, limited range.
    '-c:v', 'copy', '-bsf:v', BT709_TAGS,
    // Instagram's rules for a Reel: audio at 128 kbps at most, no edit list, the index in front.
    '-c:a', 'aac', '-b:a', '128k', '-ar', '48000', '-use_editlist', '0',
    '-movflags', '+faststart+negative_cts_offsets', out,
  ], { stdio: 'inherit' });
  const a = probe(input);
  const b = probe(out);
  const types = b.streams.map((s) => s.codec_type);
  const da = Number(a.format.duration);
  const db = Number(b.format.duration);
  if (!types.includes('video') || !types.includes('audio')) {
    console.error(`::error::${out} has streams [${types.join(', ')}], expected video and audio`);
    return 1;
  }
  if (!(Math.abs(da - db) < 0.5)) {
    console.error(`::error::${out} lasts ${db}s, the render ${da}s`);
    return 1;
  }
  const colour = colorProblems(b.streams.find((s) => s.codec_type === 'video') ?? {});
  if (colour.length) {
    console.error(`::error::${out} is not tagged as limited-range BT.709: ${colour.join(', ')}`);
    return 1;
  }
  console.log(`[finish] ${out}: ${db.toFixed(1)} s, ${(statSync(out).size / 1e6).toFixed(1)} MB, BT.709 limited range`);
  // Where the picture stands still — for whoever edits the formats next; never fails the step.
  try {
    const report = paceReport(paceSamples(previewFrames(out)), db);
    const lines = paceLines(opt('name', 'video')!, report);
    console.log(lines.join('\n'));
    if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, lines.join('\n') + '\n\n');
  } catch (e) {
    console.log(`[finish] pace report skipped: ${(e as Error).message}`);
  }
  return 0;
}

/** The frame (theme.ts W, H: not imported, that module loads browser fonts). */
const W = 1080;
const H = 1920;

// ── check ────────────────────────────────────────────────────────────────────

/** The frames of a plan worth measuring: the first one, then three per story or scene. */
export function checkTimes(plan: AnyPlan): number[] {
  const { starts } = timelineOf(plan);
  return [0, ...starts.slice(1).flatMap((end, k) => sampleTimes(starts[k], end))];
}

/** What a plan puts on screen to be read, and from when to when. */
export function readTimes(plan: AnyPlan): { text: string; from: number; to: number }[] {
  if (plan.format === 'recap') {
    const { starts } = timelineOf(plan);
    // The sentence is what the voice says; the figure is only read, once the map has arrived.
    return plan.stories.flatMap((s, k) => (s.figure ? [{ text: `${s.figure.value} ${s.figure.label}`, from: starts[k + 1] + RECAP_TIMING.hop * 0.75 + 0.35, to: starts[k + 2] }] : []));
  }
  const segs = plan.segments ?? narrationOf(plan).map((x) => estimateSegment(x));
  if (plan.format === 'brief') {
    const { starts, voice } = briefTimeline(segs);
    return plan.stories.flatMap((s, k) => {
      const end = starts[k + 1];
      const second = voice[k] + secondBeat(segs[k]);
      const rows = (s.photo ? [] : s.elsewhere.length ? s.elsewhere : s.earlier).map((x) => x.text);
      const card = cardTiming(rows, second, end);
      return [
        { text: s.headline, from: starts[k], to: end },
        ...(s.context ? [{ text: s.context, from: second, to: end }] : []),
        ...(card ? card.at.map((from, r) => ({ text: rows[r], from, to: end - 0.55 })) : []),
      ];
    });
  }
  const { starts, voice } = deepTimeline(segs);
  return plan.scenes.flatMap((s, k) => {
    const [start, end] = [starts[k], starts[k + 1]];
    if (s.kind === 'hook') return [{ text: s.headline, from: start, to: end }];
    if (s.kind === 'list') return [{ text: [s.title, ...s.items].join(' '), from: start, to: end }];
    if (s.kind === 'caveat') return [{ text: [...s.known, ...s.unknown].join(' '), from: start, to: end }];
    if (s.kind !== 'timeline') return [];
    const at = milestoneTimes(saidTimes(segs[k].words, s.items), 0.2, segs[k].duration - 0.6).map((x) => voice[k] + x);
    return s.items.map((x, j) => ({ text: x.label, from: at[j], to: at[j + 1] ?? end }));
  });
}

/** The median colour behind a text: the frame's pixels under it that are not the text's own. */
export function colourBehind(frame: Uint8Array, box: TextBox, width = W, height = H): [number, number, number] | undefined {
  const px: [number, number, number][] = [];
  let total = 0;
  for (const r of box.lines) {
    for (let y = Math.max(0, Math.round(r.y)); y < Math.min(height, r.y + r.h); y += 2) {
      for (let x = Math.max(0, Math.round(r.x)); x < Math.min(width, r.x + r.w); x += 2) {
        const o = (y * width + x) * 3;
        const c: [number, number, number] = [frame[o], frame[o + 1], frame[o + 2]];
        total++;
        if (Math.hypot(c[0] - box.color[0], c[1] - box.color[1], c[2] - box.color[2]) > 40) px.push(c);
      }
    }
  }
  if (!total) return undefined;
  // Almost every pixel is the text's own colour: it is drawn on itself.
  if (px.length < total * 0.2) return box.color;
  const mid = (i: 0 | 1 | 2) => px.map((c) => c[i]).sort((a, b) => a - b)[px.length >> 1];
  return [mid(0), mid(1), mid(2)];
}

/** Renders the sample frames through the probe compositions and returns what each one shows. */
async function layoutFrames(plan: AnyPlan): Promise<{ t: number; boxes: TextBox[] }[]> {
  const { bundle } = await import('@remotion/bundler');
  const { openBrowser, renderStill, selectComposition } = await import('@remotion/renderer');
  const serveUrl = await bundle({ entryPoint: join(VIDEO_DIR, 'src', 'formats', 'index.ts'), publicDir: join(VIDEO_DIR, 'public') });
  const browserExecutable = process.env.REMOTION_BROWSER_EXECUTABLE || null;
  const browser = await openBrowser('chrome', { browserExecutable });
  const still = join(dir, 'check.png');
  const inputProps = plan as unknown as Record<string, unknown>;
  const out: { t: number; boxes: TextBox[] }[] = [];
  try {
    const composition = await selectComposition({ serveUrl, id: `${COMPOSITION[plan.format]}Probe`, inputProps, puppeteerInstance: browser, browserExecutable });
    for (const t of checkTimes(plan)) {
      const frame = Math.min(composition.durationInFrames - 1, Math.round(t * composition.fps));
      let boxes: TextBox[] | null = null;
      await renderStill({
        serveUrl, composition, inputProps, frame, output: still, puppeteerInstance: browser, browserExecutable, overwrite: true,
        onBrowserLog: (l) => {
          const at = l.text.indexOf(PROBE);
          if (at < 0) return;
          const got = JSON.parse(l.text.slice(at + PROBE.length)) as { frame: number; boxes: TextBox[] };
          if (got.frame === frame) boxes = got.boxes;
        },
      });
      if (!boxes) throw new Error(`no layout was measured at ${t} s`);
      const rgb = execFileSync('ffmpeg', ['-nostdin', '-v', 'error', '-i', still, '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-'], { maxBuffer: 1 << 26 });
      if (rgb.length !== W * H * 3) throw new Error(`the still at ${t} s is not ${W}×${H}`);
      out.push({ t, boxes: (boxes as TextBox[]).map((b) => ({ ...b, behind: colourBehind(rgb, b) })) });
    }
  } finally {
    await browser.close({ silent: true });
    rmSync(still, { force: true });
  }
  return out;
}

/** Integrated loudness and true peak of the file, or of one narration segment its RMS level. */
function loudness(f: string): { lufs: number | null; truePeak: number | null } {
  const r = spawnSync('ffmpeg', ['-nostdin', '-hide_banner', '-i', f, '-vn', '-af', 'ebur128=peak=true', '-f', 'null', '-'], { encoding: 'utf8' });
  return parseLoudness(r.stderr ?? '');
}
function rmsOf(f: string): number {
  const r = spawnSync('ffmpeg', ['-nostdin', '-hide_banner', '-i', f, '-af', 'volumedetect', '-f', 'null', '-'], { encoding: 'utf8' });
  const m = (r.stderr ?? '').match(/mean_volume:\s*(-?[\d.]+) dB/);
  return m ? Number(m[1]) : -Infinity;
}

/** Brightest 1 % of a preview frame. */
function brightOf(frame: Uint8Array): number {
  const v: number[] = [];
  for (let i = 0; i < frame.length; i += 3) v.push(Math.max(frame[i], frame[i + 1], frame[i + 2]));
  return v.sort((a, b) => b - a)[Math.floor(v.length / 100)];
}

/**
 * The gate before publishing (qa.ts). A check that cannot be made fails the
 * step: an unmeasured video is not a good one.
 */
async function cmdCheck(): Promise<number> {
  const plan = loadAny();
  const input = resolve(opt('in')!);
  const texts = narrationOf(plan);
  const frames: { t: number; problems: Problem[] }[] = [];
  const attempt = async (what: string, run: () => Promise<void> | void) => {
    try {
      await run();
    } catch (e) {
      frames.push({ t: -1, problems: [{ level: 'error', rule: 'not-checked', text: `${what}: ${(e as Error).message.split('\n')[0]}` }] });
    }
  };
  await attempt('the finished file', () => {
    const segs = plan.segments ?? [];
    if (segs.length !== texts.length || segs.some((s) => !s.file)) throw new Error('the plan has no recorded narration');
    if (plan.format === 'recap' && durationOf(plan) > REEL_MAX) throw new Error(`it lasts ${durationOf(plan).toFixed(1)} s and Instagram takes ${REEL_MAX}`);
    frames.push({
      t: -1,
      problems: mediaProblems({
        duration: Number(probe(input).format.duration),
        expected: durationOf(plan),
        bytes: statSync(input).size,
        bright: previewFrames(input).map(brightOf),
        fps: PACE.fps,
        ...loudness(input),
        voice: segs.map((s, i) => ({ chars: texts[i].length, seconds: s.duration, rms: rmsOf(join(VIDEO_DIR, 'public', s.file!)) })),
      }),
    });
  });
  await attempt('the reading times', () => {
    frames.push({ t: -1, problems: readingProblems(readTimes(plan)) });
  });
  await attempt('the text on screen', async () => {
    for (const f of await layoutFrames(plan)) frames.push({ t: f.t, problems: [...layoutProblems(f.boxes), ...(f.t === 0 ? coverProblems(f.boxes) : [])] });
  });
  const lines = qaLines(opt('name', plan.format)!, frames);
  console.log(lines.join('\n'));
  writeFileSync(file('qa.md'), lines.join('\n') + '\n');
  writeJson(file('qa.json'), frames);
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, lines.join('\n') + '\n\n');
  return frames.some((f) => f.problems.some((p) => p.level === 'error')) ? 1 : 0;
}

// ── publish-data / log ───────────────────────────────────────────────────────

/**
 * What the post scripts read (scripts/post-video-social.ts, video-caption.ts,
 * daily-log.ts): the old breaking.json shape, one entry per story — for a deep
 * dive, the one tracker with the video's title as its headline.
 */
export function publishData(plan: Plan, ctx: BriefContext | DeepContext) {
  const es = plan.lang === 'es';
  if (plan.format === 'brief') {
    return {
      date: plan.date,
      format: publishedAs(plan),
      totalTrackers: plan.outro.trackers,
      trackers: plan.stories.map((s) => {
        const c = (ctx as BriefContext).stories.find((x) => x.eventId === s.eventId);
        return {
          slug: s.slug,
          name: s.tracker, // the short name, as in the video: the long ones ("… Explosions Tracker") read badly in a post
          icon: '',
          // The Spanish cut's headline goes where the Spanish captions read it; the English one stays the record's.
          headline: es ? c?.title ?? s.headline : s.headline,
          ...(es ? { headlineEs: s.headline } : {}),
          headlineSource: 'event',
          eventId: s.eventId,
          eventDate: s.eventDate,
          kpiLabel: s.kpi?.label ?? '',
          kpiValue: s.kpi?.num ?? 0,
          kpiPrefix: s.kpi?.prefix ?? '',
          kpiSuffix: s.kpi?.suffix ?? '',
          sourceTier: s.source.tier,
          sourceLabel: s.source.name,
          mapCenter: [s.place.lat, s.place.lon],
          thumbnailUrls: c?.thumbnail ? [c.thumbnail] : [],
        };
      }),
    };
  }
  const d = ctx as DeepContext;
  const anchor = d.events.find((e) => e.id === plan.anchorEventId);
  return {
    date: plan.date,
    format: 'deepdive',
    title: plan.title,
    trackers: [{
      slug: plan.slug,
      name: es ? plan.tracker : d.trackerName,
      icon: '',
      headline: es ? anchor?.title ?? plan.title : plan.title,
      ...(es ? { headlineEs: plan.title } : {}),
      headlineSource: 'event',
      eventId: plan.anchorEventId,
      eventDate: anchor?.date ?? plan.date,
      kpiLabel: '',
      kpiValue: 0,
      kpiPrefix: '',
      kpiSuffix: '',
      sourceTier: Math.min(4, ...(anchor?.sources.map((s) => s.tier) ?? [])),
      sourceLabel: anchor?.sources[0]?.name ?? '',
      mapCenter: [plan.home.lat, plan.home.lon],
      thumbnailUrls: [],
    }],
  };
}

function cmdPublishData(): number {
  const plan = loadPlan();
  const ctx = readJson<BriefContext | DeepContext>(file('context.json'));
  writeJson(resolve(opt('out')!), publishData(plan, ctx));
  return 0;
}

/** What the site says of the video beside its player. */
export function siteRecord(plan: Plan, seconds: number): SiteVideo {
  return SiteVideoSchema.parse({
    version: 1, format: publishedAs(plan), date: plan.date, lang: plan.lang === 'es' ? 'es' : 'en', seconds: Math.round(seconds * 10) / 10,
    ...(plan.format === 'deepdive' ? { title: plan.title } : {}),
    stories: plan.format === 'brief'
      ? plan.stories.map((s) => ({ slug: s.slug, name: s.tracker, headline: s.headline }))
      : [{ slug: plan.slug, name: plan.tracker, headline: plan.title }],
    script: narrationOf(plan),
  });
}

/**
 * 720p at a fifth of the weight: a phone draws it no larger, and the site
 * keeps some twenty of them under the 1 GB of Pages. The cover is the first
 * frame, which the check holds to having the headline on it.
 */
function cmdSite(): number {
  const input = resolve(opt('in')!);
  const out = resolve(opt('out')!);
  const record = siteRecord(loadPlan(), Number(probe(input).format.duration));
  const stem = join(out, videoStem(record));
  mkdirSync(out, { recursive: true });
  execFileSync('ffmpeg', [
    '-nostdin', '-y', '-v', 'error', '-i', input, '-vf', 'scale=720:1280',
    '-c:v', 'libx264', '-preset', 'slow', '-crf', '27', '-profile:v', 'high', '-pix_fmt', 'yuv420p', '-bsf:v', BT709_TAGS,
    '-c:a', 'aac', '-b:a', '96k', '-movflags', '+faststart', `${stem}.mp4`,
  ], { stdio: 'inherit' });
  execFileSync('ffmpeg', ['-nostdin', '-y', '-v', 'error', '-i', input, '-frames:v', '1', '-vf', 'scale=720:1280', '-q:v', '5', `${stem}.jpg`], { stdio: 'inherit' });
  const made = probe(`${stem}.mp4`);
  const types = made.streams.map((s) => s.codec_type);
  if (!types.includes('video') || !types.includes('audio') || Math.abs(Number(made.format.duration) - record.seconds) > 0.5) {
    console.error(`::error::${stem}.mp4 is not the whole video: streams [${types.join(', ')}], ${made.format.duration} s of ${record.seconds}`);
    return 1;
  }
  writeJson(`${stem}.json`, record);
  console.log(`[site] ${stem}.mp4: ${(statSync(`${stem}.mp4`).size / 1e6).toFixed(1)} MB`);
  return 0;
}

function cmdLog(): number {
  const plan = loadPlan();
  const ctx = readJson<BriefContext | DeepContext>(file('context.json'));
  const video = resolve(opt('video')!);
  const logPath = resolve(opt('log', join(VIDEO_DIR, 'state', 'daily-log.json'))!);
  const size = existsSync(video) ? statSync(video).size : 0;
  const data = publishData(plan, ctx);
  const entry = {
    date: plan.date,
    renderedAt: new Date().toISOString(),
    // What /videos shows beside the date.
    mode: plan.format === 'deepdive' ? 'explainer' : publishedAs(plan),
    format: publishedAs(plan),
    cut: publishedAs(plan),
    compositionId: plan.format === 'brief' ? 'Brief' : 'DeepDive',
    ...(plan.format === 'deepdive' ? { title: plan.title } : {}),
    items: data.trackers.map((t) => ({
      slug: t.slug,
      name: t.name,
      headline: t.headline,
      eventId: t.eventId,
      eventDate: t.eventDate,
      sourceTier: t.sourceTier,
      sourceLabel: t.sourceLabel,
      thumbnailUrl: t.thumbnailUrls[0] ?? null,
    })),
    durationSeconds: Math.round(durationOf(plan) * 10) / 10,
    file: size ? video.split('/').pop() : null,
    fileSizeMb: size ? +(size / 1024 / 1024).toFixed(2) : null,
    narratedFile: size ? video.split('/').pop() : null,
    narratedSizeMb: size ? +(size / 1024 / 1024).toFixed(2) : null,
    ...(opt('run-id') ? { runId: opt('run-id') } : {}),
  };
  const log = existsSync(logPath) ? readJson<{ date: string; format?: string }[]>(logPath) : [];
  if (log.some((e) => e.date === entry.date && (e.format ?? 'legacy') === entry.format)) {
    console.log(`[log] ${entry.date} ${entry.format} already logged`);
    return 0;
  }
  const next = [...log, entry].sort((a, b) => b.date.localeCompare(a.date));
  writeJson(logPath, next);
  console.log(`[log] ${entry.date} ${entry.format}: ${entry.items.length} item(s)`);
  return 0;
}

// ── fetch-assets ─────────────────────────────────────────────────────────────

async function cmdFetchAssets(): Promise<number> {
  const jobs: [string | undefined, typeof GEO][] = [
    [opt('geo-dir'), GEO],
    [opt('kokoro-dir'), [KOKORO.model, KOKORO.voices]],
    [opt('qwen-dir'), [...QWEN, ...WHISPER]],
  ];
  for (const [d, files] of jobs) {
    if (!d) continue;
    for (const f of files) console.log(`[fetch] ${f.file}: ${await ensurePinned(f, resolve(d))}`);
  }
  return 0;
}

// ── main ─────────────────────────────────────────────────────────────────────

const COMMANDS: Record<string, () => number | Promise<number>> = {
  plan: cmdPlan,
  judge: cmdJudge,
  assets: cmdAssets,
  voice: cmdVoice,
  'es-request': cmdEsRequest,
  localize: cmdLocalize,
  render: cmdRender,
  finish: cmdFinish,
  check: cmdCheck,
  'publish-data': cmdPublishData,
  site: cmdSite,
  log: cmdLog,
  'fetch-assets': cmdFetchAssets,
};

const isMain = process.argv[1] && resolve(process.argv[1]) === resolve(import.meta.filename ?? '');
if (isMain) {
  const run = COMMANDS[cmd ?? ''];
  if (!run) {
    console.error(`usage: cli.ts <${Object.keys(COMMANDS).join('|')}> [options]`);
    process.exit(2);
  }
  Promise.resolve()
    .then(run)
    .then((code) => process.exit(code))
    .catch((err) => {
      console.error(`::error::formats ${cmd}: ${(err as Error)?.stack ?? err}`);
      process.exit(1);
    });
}

