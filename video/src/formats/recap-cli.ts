/**
 * The year recap, step by step (year-recap.yml puts the sessions in between).
 * Run from video/; everything of an edition is under output/recap/<edition>/.
 *
 *   candidates --edition year|good --year Y --until D → candidates.md, year-page.md, pick-prompt.txt
 *   judge      … [--final] → chosen.json, problems.md, repair-prompt.txt. Reads the pages the
 *              session cites. Exit 3: worth a second session. --final: exit 1 with too few stories
 *   photos     … → photos.md, sheets/, photo-prompt.txt: free photos to choose from
 *   plans      … [--geo-dir DIR] → en/plan.json, es/plan.json, for cli.ts voice, render, finish and check --dir
 *   trim       --dir DIR … → takes a story out while the recorded voice is longer than a Reel
 *   since      … --from D → the biggest events of ours from that day on, which the draft does not have
 */
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import type { FeatureCollection } from 'geojson';
import sharp, { type OverlayOptions } from 'sharp';
import { pageText } from '../../../scripts/lib/evidence-check.js';
import { extractMeta } from '../../../scripts/lib/source-text.js';
import { ROOT, TRACKERS_DIR, loadEvents } from './data.js';
import { cropForCams, loadGeoSources } from './geo-crop.js';
import { RecapPlanSchema } from './recap.js';
import { atWidth, credit, searchUrl, usable, SHEET, strip, type FreePhoto } from './recap-photos.js';
import { pathsOf, photoPrompt, pickPrompt, repairPrompt } from './recap-prompt.js';
import { LANGS, PicksSchema, buildPlan, candidates, checkPick, choose, estimatedSeconds, leaveOut, nowhere, yearPage, type Candidate, type ChosenPhoto, type PageRead, type RecapEdition, type Verdict } from './recap-year.js';
import { SFX, passSamples, tickSamples, wav } from './sfx.js';

const VIDEO_DIR = resolve(import.meta.dirname ?? '.', '../..');
const world = JSON.parse(readFileSync(join(VIDEO_DIR, 'src', 'formats', 'geo', 'world-110m.json'), 'utf8')) as FeatureCollection;
const args = process.argv.slice(2);
const opt = (name: string) => { const i = args.indexOf(`--${name}`); return i >= 0 ? args[i + 1] : undefined; };
const edition = opt('edition') as RecapEdition;
const year = Number(opt('year'));
const until = opt('until') ?? new Date().toISOString().slice(0, 10);
if (!['year', 'good'].includes(edition) || !(year > 2000) || !until.startsWith(`${year}-`)) throw new Error('--edition year|good --year Y --until YYYY-MM-DD of that year');
const dir = join(VIDEO_DIR, 'output', 'recap', edition);
const at = (name: string) => join(dir, name);
const paths = pathsOf(edition);
const readJson = <T>(p: string): T => JSON.parse(readFileSync(p, 'utf8')) as T;
const write = (p: string, v: string | object) => { mkdirSync(dirname(p), { recursive: true }); writeFileSync(p, typeof v === 'string' ? v : `${JSON.stringify(v, null, 1)}\n`); };
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
type Chosen = { open: { en: string[]; es: string[] }; stories: Verdict[] };
/** A frame as short as the real one, to time a list with. */
const secondsOf = (open: string[]) => (v: readonly Verdict[]) => Math.max(...LANGS.map((l) => estimatedSeconds(buildPlan(edition, l, year, until, open, v, new Map(), world))));

/** Our facts told by several topics (ontology/happenings): "topic/event" → the fact. */
function happeningsOf(): Map<string, string> {
  const out = new Map<string, string>();
  const from = join(ROOT, 'ontology', 'happenings');
  for (const f of readdirSync(from).filter((x) => x.startsWith(`${year}-`) && x.endsWith('.json'))) {
    for (const h of readJson<{ happenings: { id: string; members: { tracker: string; event: string }[] }[] }>(join(from, f)).happenings) {
      for (const m of h.members) out.set(`${m.tracker}/${m.event}`, h.id);
    }
  }
  return out;
}

const readEvents = () => readdirSync(TRACKERS_DIR, { withFileTypes: true }).filter((d) => d.isDirectory() && existsSync(join(TRACKERS_DIR, d.name, 'data', 'events'))).flatMap((d) => loadEvents(d.name, 500));

/** To find stories by, never to cite (recap-year.ts). Without it there is only less to look at. */
async function yearPageLines(): Promise<{ month: string; text: string }[]> {
  const res = await commons(`https://en.wikipedia.org/w/index.php?title=${year}&action=raw`, 8);
  const lines = res ? yearPage(await res.text(), until) : [];
  if (lines.length < 20) console.log(`::warning::Wikipedia's page of ${year} gave ${lines.length} line(s): the session has only our events and its own searches`);
  return lines;
}

async function cmdCandidates(): Promise<number> {
  const events = readEvents();
  const list = candidates(events, happeningsOf(), edition, year, until);
  const line = (c: Candidate) => `- ${c.date} · topics ${c.topics}, outlets ${c.outlets} · ${c.title}\n  ${c.detail.replace(/\s+/g, ' ')}\n  ${c.sources.map((s) => s.url ?? s.name).join(' ')}`;
  const months = [...new Set(list.map((c) => c.date.slice(0, 7)))];
  const others = edition === 'year' ? await yearPageLines() : [];
  write(at('candidates.md'), `${months.map((m) => `## ${m}\n${list.filter((c) => c.date.startsWith(m)).map(line).join('\n')}`).join('\n\n')}\n`);
  // The same months: a file of its own, so that neither hides the other.
  write(at('year-page.md'), `${[...new Set(others.map((o) => o.month))].map((m) => `## ${m}\n${others.filter((o) => o.month === m).map((o) => `- ${o.text}`).join('\n')}`).join('\n\n')}\n`);
  write(at('pick-prompt.txt'), pickPrompt(edition, year, until));
  console.log(`[recap] ${events.length} events read, ${list.length} candidates in ${months.length} month(s), ${others.length} line(s) of the year's page`);
  return list.length ? 0 : 1;
}

const UA = 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36';
async function readPage(url: string): Promise<PageRead> {
  try {
    const res = await fetch(url, { headers: { 'user-agent': UA, accept: 'text/html,*/*;q=0.5', 'accept-language': 'en,es;q=0.8' }, redirect: 'follow', signal: AbortSignal.timeout(25_000) });
    if (!res.ok) return { url, ok: false, text: '', why: `HTTP ${res.status}` };
    // Its bytes read as text say nothing: the WHO's fact sheet "did not seem to be about" its own report.
    if (/application\/pdf/i.test(res.headers.get('content-type') ?? '')) return { url, ok: false, text: '', why: 'a PDF: cite the web page that says it' };
    const html = (await res.text()).slice(0, 4_000_000);
    const { publishedAt, title, description } = extractMeta(html, url);
    return { url, ok: true, text: `${title ?? ''} ${description ?? ''} ${pageText(html)}`, ...(publishedAt ? { publishedAt } : {}) };
  } catch (e) {
    return { url, ok: false, text: '', why: (e as Error).name === 'TimeoutError' ? 'no answer' : (e as Error).message.slice(0, 80) };
  }
}

function readPicks(name: string): { open: Chosen['open']; stories: unknown[] } | string {
  if (!existsSync(at(name))) return `${name} was not written`;
  let raw: unknown;
  try { raw = readJson(at(name)); } catch { return `${name} is not JSON`; }
  const got = PicksSchema.safeParse(raw);
  return got.success ? got.data : `${name} does not have the shape asked for: ${got.error.issues.slice(0, 3).map((x) => `${x.path.join('.')}: ${x.message}`).join('; ')}`;
}

async function cmdJudge(): Promise<number> {
  const final = args.includes('--final');
  const now = readPicks('picks.json');
  // What passed before the second session still counts: it may have lost or spoilt something.
  const before = final ? readPicks('picks.first.json') : 'none';
  const lists = [now, before].filter((x) => typeof x !== 'string');
  if (typeof now === 'string') console.log(`::${lists.length ? 'warning' : 'error'}::${now}`);
  if (!lists.length) return 1;
  if (!final) writeFileSync(at('picks.first.json'), readFileSync(at('picks.json')));
  const stories = [...new Map(lists.flatMap((x) => x.stories).map((x) => [JSON.stringify(x), x])).values()];
  const urls = [...new Set(stories.flatMap((s) => ((s as { sources?: { url?: unknown }[] }).sources ?? []).map((x) => x?.url)).filter((u): u is string => typeof u === 'string' && /^https?:\/\//.test(u)))];
  const reads = new Map<string, PageRead>();
  const queue = [...urls];
  await Promise.all(Array.from({ length: 6 }, async () => { for (let u = queue.shift(); u; u = queue.shift()) reads.set(u, await readPage(u)); }));
  const { open } = lists[0];
  const passed: Verdict[] = [];
  const lines: string[] = [];
  let failed = 0;
  for (const s of stories) {
    const v = checkPick(s, edition, year, until, reads, world);
    const name = (s as { id?: string })?.id ?? '?';
    if ('ok' in v) {
      if (passed.some((x) => x.pick.id === v.ok.pick.id)) continue;
      passed.push(v.ok);
      if (nowhere(v.ok.pick)) lines.push(`- ${name}: passes, but "${v.ok.pick.en.place}" is no place: give the city of who reports it, or the launch site of a flight, with its country and coordinates.`);
      if (v.ok.noFigure) lines.push(`- ${name}: passes without its figure. ${v.ok.noFigure}`);
    } else {
      failed++;
      lines.push(`- ${name}: FAILS. ${v.problems.join('; ')}`);
    }
  }
  const { chosen, emptyMonths } = choose(passed, year, until, secondsOf(open.en));
  write(at('chosen.json'), { open, stories: chosen } satisfies Chosen);
  const report = [
    `${stories.length} stories written, ${passed.length} pass, ${chosen.length} told (${secondsOf(open.en)(chosen).toFixed(0)} s estimated).`,
    ...(emptyMonths.length ? [`Months with no story that passes: ${emptyMonths.join(', ')}.`] : []),
    ...lines,
  ].join('\n');
  write(at('problems.md'), `${report}\n`);
  write(at('repair-prompt.txt'), repairPrompt(edition, year, until));
  console.log(`${report}\n\n${chosen.map((v) => `${v.pick.date} ${v.pick.rank} ${v.pick.en.text} [${v.noFigure ? '-' : v.pick.en.value ?? '-'}] ${v.source.name}, tier ${v.source.tier}`).join('\n')}`);
  const enough = chosen.length >= Math.min(10, Number(until.slice(5, 7)));
  if (final) return enough ? 0 : 1;
  return emptyMonths.length || !enough || failed > 4 || chosen.some((v) => v.noFigure || nowhere(v.pick)) ? 3 : 0;
}

/** Wikimedia asks for one request at a time and says how long to wait when it is busy: it is done so, and given up without noise. */
async function commons(url: string, tries = 8): Promise<Response | null> {
  for (let i = 0; i < tries; i++) {
    let wait = 5;
    try {
      const res = await fetch(url, { headers: { 'user-agent': 'WatchboardRecap/1.0 (https://watchboard.dev)' }, signal: AbortSignal.timeout(25_000) });
      // The API says "busy" (maxlag, its own limits) with a 200 and an error inside: taken for an answer, it was "no photo" of Lula.
      const busy = res.ok && res.headers.get('content-type')?.includes('json') && 'error' in ((await res.clone().json()) as object);
      if (res.ok && !busy) return res;
      if (!busy && res.status !== 429 && res.status < 500) return null;
      wait = Math.min(60, Number(res.headers.get('retry-after')) || 10) + 1;
    } catch { /* again */ }
    await sleep(wait * 1000 + Math.random() * 3000);
  }
  return null;
}

const CELL = { w: 500, h: 340 };
async function cmdPhotos(): Promise<number> {
  const { stories } = readJson<Chosen>(at('chosen.json'));
  // Kept as it goes: a second run of this step asks only for what is missing.
  const found: Record<string, FreePhoto[]> = existsSync(at('photo-candidates.json')) ? readJson(at('photo-candidates.json')) : {};
  mkdirSync(at('sheets'), { recursive: true });
  const stop = Date.now() + 25 * 60_000;
  /** False when Wikimedia did not answer: that is not "there is no photo". */
  const look = async (p: Verdict['pick']): Promise<boolean> => {
    const list: FreePhoto[] = [];
    let answered = false;
    // The exact search, the safe one when that finds little, and the place itself: it is never a lie, and it is better than no picture.
    const place = nowhere(p) ? '' : [...new Set([p.en.place, p.country ?? ''])].join(' ').trim();
    for (const [q, upTo] of [...p.photos.slice(0, 3).map((x) => [x, SHEET - 2] as const), [place, SHEET] as const]) {
      if (!q || (upTo < SHEET && list.length >= 4)) continue;
      const res = await commons(searchUrl(q));
      if (!res) continue;
      answered = true;
      for (const x of usable(await res.json())) if (list.length < upTo && !list.some((y) => y.thumb === x.thumb)) list.push(x);
      await sleep(700);
    }
    const shown: FreePhoto[] = [];
    const cells: OverlayOptions[] = [];
    for (const x of list) {
      const res = await commons(x.thumb, 3);
      const img = res && await sharp(Buffer.from(await res.arrayBuffer())).resize(CELL.w, CELL.h, { fit: 'contain', background: '#111' }).toBuffer().catch(() => null);
      if (!img) continue;
      const k = shown.push(x) - 1;
      const [left, top] = [(k % 2) * CELL.w, Math.floor(k / 2) * CELL.h];
      cells.push({ input: img, left, top }, { input: Buffer.from(`<svg width="52" height="44"><rect width="52" height="44" fill="#ffb224"/><text x="26" y="33" font-family="sans-serif" font-size="32" font-weight="700" text-anchor="middle">${k + 1}</text></svg>`), left, top });
      await sleep(300);
    }
    if (!shown.length) { console.log(`[photos] ${p.id}: ${!answered ? 'Wikimedia did not answer' : list.length ? 'none could be downloaded' : 'none found'}`); return answered; }
    await sharp({ create: { width: CELL.w * 2, height: CELL.h * Math.ceil(shown.length / 2), channels: 3, background: '#111' } }).composite(cells).jpeg({ quality: 82 }).toFile(at(`sheets/${p.id}.jpg`));
    found[p.id] = shown;
    write(at('photo-candidates.json'), found);
    console.log(`[photos] ${p.id}: ${shown.length}`);
    return true;
  };
  // By importance: if Wikimedia keeps us waiting, the ones told on the map alone are the least. Then once more for those it did not answer.
  let left = stories.map((v) => v.pick).filter((p) => !found[p.id]?.length).sort((a, b) => a.rank - b.rank);
  for (let round = 0; round < 2 && left.length; round++) {
    const again: typeof left = [];
    for (const p of left) if (Date.now() > stop || !(await look(p))) again.push(p);
    left = again;
  }
  if (left.length) console.log(`::warning::no answer from Wikimedia for ${left.map((p) => p.id).join(', ')}: they are told on the map`);
  const told = stories.map((v) => v.pick).filter((p) => found[p.id]?.length);
  write(at('photo-candidates.json'), found);
  write(at('photos.md'), `${told.map((p) => `## ${p.id}\n${p.en.text} (${p.en.place}, ${p.date})\nSheet: ${dirname(paths.photos)}/sheets/${p.id}.jpg\n${found[p.id].map((x, k) => `${k + 1}. ${x.title}${x.year ? `, ${x.year}` : ''}. ${x.description}`).join('\n')}`).join('\n\n')}\n`);
  write(at('photo-prompt.txt'), photoPrompt(edition));
  return 0;
}

/** The chosen photos, in full; whatever cannot be had is a story told on the map. */
async function photosOf(ids: string[]): Promise<Map<string, ChosenPhoto>> {
  const out = new Map<string, ChosenPhoto>();
  if (!existsSync(at('photo-picks.json')) || !existsSync(at('photo-candidates.json'))) return out;
  let picks: Record<string, { n?: unknown; y?: unknown; en?: unknown; es?: unknown } | null> = {};
  try { picks = readJson(at('photo-picks.json')); } catch { console.log('::warning::photo-picks.json is not JSON: no photos'); }
  const found = readJson<Record<string, FreePhoto[]>>(at('photo-candidates.json'));
  const run = `formats/recap-${year}-${edition}`;
  mkdirSync(join(VIDEO_DIR, 'public', run), { recursive: true });
  for (const id of ids) {
    const p = picks[id];
    const photo = p && typeof p.n === 'number' ? found[id]?.[p.n - 1] : undefined;
    if (!p || !photo) continue;
    const caption = (v: unknown) => (typeof v === 'string' && v.length <= 30 && !/[<>]/.test(v) ? v : '');
    const res = await commons(atWidth(photo.thumb, photo.width > 1280 ? 1280 : 960)) ?? await commons(photo.thumb);
    const src = `${run}/${id}.jpg`;
    const info = res && await (async () => {
      const img = sharp(Buffer.from(await res.arrayBuffer()));
      const { width = 0, height = 0 } = await img.metadata();
      const portrait = width / height < 1.15;
      await (portrait ? img : img.extract(strip(width, height, p.y))).jpeg({ quality: 88 }).toFile(join(VIDEO_DIR, 'public', src));
      return { portrait };
    })().catch(() => null);
    if (!info) { console.log(`[photos] ${id}: could not be downloaded`); continue; }
    out.set(id, { src, credit: { en: credit(photo, caption(p.en), 'en'), es: credit(photo, caption(p.es), 'es') }, ...(info.portrait ? { portrait: true, ...(typeof p.y === 'number' && p.y >= 0 && p.y <= 100 ? { at: `50% ${Math.round(p.y)}%` } : {}) } : {}) });
    await sleep(500);
  }
  return out;
}

async function cmdPlans(): Promise<number> {
  const { open, stories } = readJson<Chosen>(at('chosen.json'));
  const photos = await photosOf(stories.map((v) => v.pick.id));
  const geo = loadGeoSources(opt('geo-dir') ?? process.env.NATURAL_EARTH_DIR);
  const run = join(VIDEO_DIR, 'public', 'formats', 'run');
  mkdirSync(run, { recursive: true });
  writeFileSync(join(run, SFX.tick), wav(tickSamples()));
  writeFileSync(join(run, SFX.pass), wav(passSamples()));
  for (const lang of LANGS) {
    const plan = RecapPlanSchema.parse(buildPlan(edition, lang, year, until, open[lang], stories, photos, world));
    plan.geo = cropForCams(plan.stories.filter((s) => s.focus.length).map((s) => s.cam), geo);
    plan.sfx = true;
    write(at(`${lang}/plan.json`), JSON.stringify(plan));
  }
  console.log(`[recap] ${stories.length} stories, ${photos.size} with a photo`);
  return 0;
}

/** What happened since the draft, for the owner to weigh on the last day: the video does not have it. */
function cmdSince(): number {
  const from = opt('from')!;
  const list = candidates(readEvents(), happeningsOf(), edition, year, until).filter((c) => c.date >= from).sort((a, b) => b.score - a.score).slice(0, 5);
  console.log(list.map((c) => `• ${c.title}`).join('\n'));
  return 0;
}

function cmdTrim(): number {
  const file = join(resolve(opt('dir')!), 'plan.json');
  const plan = RecapPlanSchema.parse(readJson(file));
  const ranks = new Map(readJson<Chosen>(at('chosen.json')).stories.map((v) => [v.pick.id, v.pick.rank]));
  for (let i = leaveOut(plan, ranks); i >= 0; i = leaveOut(plan, ranks)) {
    console.log(`[recap] ${plan.lang}: ${plan.stories[i].id} is left out, the voice is too long for a Reel`);
    plan.stories.splice(i, 1);
    plan.segments!.splice(i + 1, 1);
  }
  write(file, JSON.stringify(plan));
  return 0;
}

const COMMANDS: Record<string, () => number | Promise<number>> = { candidates: cmdCandidates, judge: cmdJudge, photos: cmdPhotos, plans: cmdPlans, trim: cmdTrim, since: cmdSince };
const run = COMMANDS[args[0]];
if (!run) throw new Error(`commands: ${Object.keys(COMMANDS).join(', ')}`);
process.exit(await run());
