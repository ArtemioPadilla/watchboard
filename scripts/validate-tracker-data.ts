#!/usr/bin/env tsx
/**
 * Tracker data validator — single source of truth.
 *
 * Usage:
 *   tsx scripts/validate-tracker-data.ts             # JSON syntax + Zod schemas
 *   tsx scripts/validate-tracker-data.ts --syntax    # JSON syntax only (fast)
 *   tsx scripts/validate-tracker-data.ts --json      # machine-readable output
 *   tsx scripts/validate-tracker-data.ts --dates     # only the two checks of dates below
 *
 * Exit code:
 *   0 — all data files valid
 *   1 — at least one file invalid, or two events of one tracker share an ID
 *       (full report on stderr)
 *
 * A file in `data/events/` that is not `*.json` is an error too (`.gitkeep`
 * aside): `lebanon-war-2026/data/events/2026-12-14.json.new` reached `main` in
 * 79476cd52 and nothing noticed, because this script only read `*.json`.
 * `scripts/fix-event-lint.ts` deletes them.
 *
 * Duplicate KPI IDs are errors too: the translation pipeline, the locale
 * freshness gate and `dayCounter` inheritance all match KPIs by ID, and
 * yemen-conflict carried the same "days since" KPI twice (39 and 75).
 *
 * A map point (or the end of a line) away from the place its label names, or
 * outside the country it names, is an error (scripts/lib/place-check.ts).
 * `settle-map-points.ts` leaves out the ones a run adds.
 *
 * Warnings (stdout, never change the exit code): media thumbnails that are not
 * images (`thumbnailProblem` in src/lib/media-utils.ts) — surfaces already drop
 * them, so they are reported once per tracker for whoever cleans the data —
 * and "Days since" KPIs without a `dayCounter` (`frozenDayCountKpis`).
 *
 * Dates (plan 1.5): an event filed under an era whose years are not its own is
 * an error when another era has them (`fix-event-lint.ts` moves it, nightly
 * and after each breaking update) and a warning when none has; so is, as a
 * warning, a fact two topics tell with two dates (`scripts/lib/date-conflicts.ts`),
 * until someone reads the pair: fix the wrong date, or add the pair to
 * `scripts/lib/date-pairs-read.json`.
 * "Who is who" (`whoIssues`): a role over 80 characters or a second row for
 * the same person is an error; a person with one office here and another
 * there, or one the register or the dated statements contradict, is a
 * warning, because it lasts until the nightly settles every topic at once
 * (scripts/settle-political.ts) and must not hold back a deploy.
 *
 * Duplicate event IDs: an event's page and OG image live at
 * /{tracker}/events/{date}-{kebab(id)}, so two events whose IDs kebab to the
 * same string collide and Astro silently renders only one of them (196 events
 * had no page in December 2026). `scripts/dedupe-event-ids.ts` fixes them.
 *
 * Called by:
 *   - `npm run validate-data`                              (local dev)
 *   - .github/workflows/deploy.yml                         (pre-build gate)
 *   - .github/workflows/validate-data.yml                  (per-push check)
 *
 * Not called by update-data.yml or hourly-scan.yml: both validate with their
 * own inline Zod scripts. They do run `dedupe-event-ids.ts` right before
 * committing, so a duplicate event ID they write is fixed there; anything
 * else this script checks is still only caught by deploy.yml, after the data
 * is on main.
 */
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { z } from 'zod';
import * as S from '../src/lib/schemas.js';
import { collectEvents, findDuplicateEventIds, lineOfEvent } from './lib/event-ids.js';
import { trackerPlaceIssues } from './lib/place-check-node.js';
import { figureIssues, type Corpus } from './lib/figure-check.js';
import type { Row } from './lib/rows-file.js';
import { FIGURE_FILES, type FigureFile } from './lib/shared-figures.js';
import { loadFigures } from './settle-figures.js';
import { strayDataFiles } from './lib/stray-data-files.js';
import { dateConflicts, pairKey, type DatedEvent } from './lib/date-conflicts.js';
import { erasOutOfOrder, strayEvents, type Era } from './lib/timeline-eras.js';
import { partitionYear } from '../src/lib/timeline-utils.js';
import datePairsRead from './lib/date-pairs-read.json';
import { withCheckedDay } from '../src/lib/figure-date.js';
import { thumbnailProblem, type ThumbnailProblem } from '../src/lib/media-utils.js';
import { disagreements, officeRegister, whoProblems, type OfficeRegister, type WhoRow } from '../src/lib/ontology/offices.js';
import { readOffices } from '../src/lib/ontology/offices-node.js';
import { politicalStatuses } from '../src/lib/ontology/statements-node.js';
import { topicOpen } from '../src/lib/page-frame.js';
import { undeclaredCategories, similarCategoryColors, MIN_CATEGORY_COLOR_DISTANCE, type MapCategoryDef } from '../src/lib/map-style.js';

type Issue = {
  tracker: string;
  file: string;
  kind: 'json' | 'schema' | 'duplicate' | 'stray' | 'color' | 'era' | 'who' | 'place' | 'figure';
  line?: number;
  field?: string;
  message: string;
};

type Warning = {
  tracker: string;
  file: string;
  kind: 'thumbnail' | 'day-counter' | 'check-date' | 'category' | 'date' | 'who' | 'figure';
  count: number;
  message: string;
};

export const SCHEMA_MAP: Record<string, z.ZodTypeAny> = {
  'kpis.json': z.array(S.KpiSchema),
  'timeline.json': z.array(S.TimelineEraSchema),
  'map-points.json': z.array(S.MapPointSchema),
  'map-lines.json': z.array(S.MapLineSchema),
  'strike-targets.json': z.array(S.StrikeItemSchema),
  'retaliation.json': z.array(S.StrikeItemSchema),
  'assets.json': z.array(S.AssetSchema),
  'casualties.json': z.array(S.CasualtyRowSchema),
  'econ.json': z.array(S.EconItemSchema),
  'claims.json': z.array(S.ClaimSchema),
  'political.json': z.array(S.PolItemSchema),
  'upcoming.json': z.array(S.UpcomingSchema),
  'meta.json': S.MetaSchema,
  'digests.json': z.array(S.DigestEntrySchema),
};
export const EVENT_SCHEMA = z.array(S.TimelineEventSchema);

const SKIP_FILES = new Set(['review-manifest.json', 'update-log.json']);

function approxLineFromPosition(text: string, pos: number): number {
  return text.slice(0, pos).split('\n').length;
}

function parseJsonWithLine(file: string, raw: string): { ok: true; value: unknown } | { ok: false; line: number; message: string } {
  try {
    return { ok: true, value: JSON.parse(raw) };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    const match = message.match(/position (\d+)/);
    const line = match ? approxLineFromPosition(raw, Number(match[1])) : 1;
    return { ok: false, line, message };
  }
}

/** One issue per event whose ID (as it appears in the permalink) another event of the tracker already uses. */
function duplicateIdIssues(slug: string, dataDir: string): Issue[] {
  const out: Issue[] = [];
  const texts = new Map<string, string>();
  const where = (file: string, index: number[]) => {
    let text = texts.get(file);
    if (text === undefined) texts.set(file, (text = fs.readFileSync(path.join(dataDir, file), 'utf8')));
    return { file: path.relative(process.cwd(), path.join(dataDir, file)), line: lineOfEvent(text, file, index) };
  };
  for (const group of findDuplicateEventIds(collectEvents(dataDir))) {
    const [first, ...rest] = group.occurrences;
    const firstLoc = where(first.file, first.index);
    for (const occ of rest) {
      const loc = where(occ.file, occ.index);
      const same = occ.event.id === first.event.id ? '' : ` ("${first.event.id}" and "${occ.event.id}" make the same URL)`;
      out.push({
        tracker: slug,
        file: loc.file,
        kind: 'duplicate',
        line: loc.line,
        field: 'id',
        message:
          `Duplicate event ID "${occ.event.id}" — already used at ${firstLoc.file}:${firstLoc.line}${same}. ` +
          `Only one of them gets a page and an OG image. Fix: npx tsx scripts/dedupe-event-ids.ts --tracker ${slug}`,
      });
    }
  }
  return out;
}

/**
 * One issue per file under the tracker's `data/` and `data-<locale>/`
 * directories that is not `*.json` (`.gitkeep` is allowed), sub-directories
 * included, and per symbolic link there. The rule covered `data/events/`
 * only until three `_update_*.py` an agent left in myanmar-civil-war/data/
 * stayed committed for three months (security audit round 3, N12).
 */
export function strayDataFileIssues(slug: string, trackerDir: string): Issue[] {
  return strayDataFiles(trackerDir).map((rel) => ({
    tracker: slug,
    file: path.relative(process.cwd(), path.join(trackerDir, rel)),
    kind: 'stray' as const,
    message: `Not a .json file in the tracker's data — the loader ignores it and it should not be committed. Fix: npx tsx scripts/fix-event-lint.ts --tracker ${slug}`,
  }));
}

/** One issue per KPI whose ID an earlier KPI of the same file already uses. */
function duplicateKpiIds(kpis: unknown): { id: string; index: number; firstIndex: number }[] {
  if (!Array.isArray(kpis)) return [];
  const seen = new Map<string, number>();
  const out: { id: string; index: number; firstIndex: number }[] = [];
  kpis.forEach((kpi, index) => {
    const id = kpi && typeof kpi === 'object' ? (kpi as { id?: unknown }).id : undefined;
    if (typeof id !== 'string') return;
    const first = seen.get(id);
    if (first === undefined) seen.set(id, index);
    else out.push({ id, index, firstIndex: first });
  });
  return out;
}

type ThumbHit = { file: string; eventId: string; problem: ThumbnailProblem };

/** Media thumbnails in a timeline.json (eras) or events/*.json (flat) that are not images. */
function thumbnailHits(file: string, value: unknown, isTimeline: boolean): ThumbHit[] {
  if (!Array.isArray(value)) return [];
  const events: unknown[] = isTimeline
    ? value.flatMap((era) => (era && Array.isArray((era as { events?: unknown }).events) ? (era as { events: unknown[] }).events : []))
    : value;
  const out: ThumbHit[] = [];
  for (const ev of events) {
    const media = ev && typeof ev === 'object' ? (ev as { media?: unknown }).media : undefined;
    if (!Array.isArray(media)) continue;
    for (const m of media) {
      if (!m || typeof m !== 'object') continue;
      const { thumbnail, url } = m as { thumbnail?: unknown; url?: unknown };
      if (typeof thumbnail !== 'string' || !thumbnail) continue;
      const problem = thumbnailProblem(thumbnail, [typeof url === 'string' ? url : undefined]);
      if (problem) out.push({ file, eventId: String((ev as { id?: unknown }).id ?? '?'), problem });
    }
  }
  return out;
}

/**
 * KPIs labelled "Days since …" with no `dayCounter`: their value is a count
 * an agent wrote once, frozen from then on ("Days Since El Mencho Killed 212 ·
 * as of Sep 22" on /mexico/ in December). `dayCounter: {from, mode:
 * 'daysSince'}` makes the site count it.
 */
export function frozenDayCountKpis(kpis: unknown): string[] {
  if (!Array.isArray(kpis)) return [];
  return kpis
    .filter((k) => k && typeof k === 'object' && typeof k.label === 'string' && /^\s*days?\s+since\b/i.test(k.label) && !k.dayCounter)
    .map((k) => String(k.id));
}

/**
 * Figures checked before the day of the page they cite ("Rosstat, Sep 25
 * 2026", checked on Sep 21). The site shows the later day; settle-evidence.ts
 * keeps new ones from being written.
 */
export function checkedTooEarly(rows: unknown): string[] {
  if (!Array.isArray(rows)) return [];
  const known = rows.filter((r) => r && typeof r === 'object' && typeof r.source === 'string');
  const today = new Date().toISOString().slice(0, 10);
  return withCheckedDay(known, today).flatMap((r, i) => (r === known[i] ? [] : [String(r.id)]));
}

function thumbnailWarning(slug: string, hits: ThumbHit[]): Warning | undefined {
  if (hits.length === 0) return undefined;
  const byProblem = new Map<string, number>();
  for (const h of hits) byProblem.set(h.problem, (byProblem.get(h.problem) ?? 0) + 1);
  const breakdown = [...byProblem].map(([p, n]) => `${p}: ${n}`).join(', ');
  const first = hits[0];
  return {
    tracker: slug,
    file: first.file,
    kind: 'thumbnail',
    count: hits.length,
    message:
      `${hits.length} media thumbnail(s) are not images (${breakdown}); first: event "${first.eventId}" in ${first.file}. ` +
      'Surfaces drop them (usableMedia), so the event shows no picture.',
  };
}

/**
 * Map points and lines whose `cat` the tracker does not declare in
 * `map.categories`. They are drawn grey under one "Other" filter
 * (src/lib/map-style.ts); before that, both maps dropped them without a
 * trace: 130 Gaza strike lines, every point of a tracker whose agent
 * invented its own ids. A warning, not an error: the nightly agents write the
 * data but cannot edit tracker.json, so the fix is a person's.
 */
export function undeclaredCategoryWarning(
  slug: string,
  file: string,
  categories: readonly MapCategoryDef[] | undefined,
  items: readonly { cat: string }[],
): Warning | undefined {
  const missing = undeclaredCategories(categories, items);
  if (missing.size === 0) return undefined;
  const count = [...missing.values()].reduce((a, b) => a + b, 0);
  const list = [...missing].map(([id, n]) => `"${id}" ×${n}`).join(', ');
  return {
    tracker: slug,
    file,
    kind: 'category',
    count,
    message:
      `${count} map point(s)/line(s) use categories not in map.categories (${list}). ` +
      'They show as grey "Other": declare each in tracker.json (id, label, color) or move the item to a declared category.',
  };
}

function readMapCategoryWarning(slug: string, trackerDir: string): Warning | undefined {
  let categories: MapCategoryDef[] | undefined;
  try {
    const cfg = JSON.parse(fs.readFileSync(path.join(trackerDir, 'tracker.json'), 'utf8'));
    if (!cfg?.map) return undefined;
    categories = Array.isArray(cfg.map.categories) ? cfg.map.categories : [];
  } catch {
    return undefined; // tracker.json problems are the config schema's to report
  }
  const items: { cat: string }[] = [];
  for (const f of ['map-points.json', 'map-lines.json']) {
    try {
      const arr = JSON.parse(fs.readFileSync(path.join(trackerDir, 'data', f), 'utf8'));
      if (Array.isArray(arr)) for (const it of arr) if (typeof it?.cat === 'string') items.push(it);
    } catch { /* missing or unparseable: reported by visit() */ }
  }
  return undeclaredCategoryWarning(slug, path.relative(process.cwd(), path.join(trackerDir, 'tracker.json')), categories, items);
}

/**
 * Two map categories of one tracker whose colours look alike (CIE76 ΔE under
 * MIN_CATEGORY_COLOR_DISTANCE): an error, because a reader cannot tell them
 * apart on the map, and only a person edits tracker.json, so it cannot be a
 * bot's doing (audit F2).
 */
export function similarColorIssues(
  slug: string,
  file: string,
  categories: readonly MapCategoryDef[] | undefined,
): Issue[] {
  return similarCategoryColors(categories).map(({ a, b, distance }) => ({
    tracker: slug,
    file,
    kind: 'color' as const,
    field: 'map.categories',
    message:
      `Categories "${a.id}" (${a.color}) and "${b.id}" (${b.color}) look alike on the map ` +
      `(ΔE ${distance.toFixed(1)} < ${MIN_CATEGORY_COLOR_DISTANCE}). Give one of them a clearly different colour.`,
  }));
}

function readSimilarColorIssues(slug: string, trackerDir: string): Issue[] {
  try {
    const cfg = JSON.parse(fs.readFileSync(path.join(trackerDir, 'tracker.json'), 'utf8'));
    if (!Array.isArray(cfg?.map?.categories)) return [];
    return similarColorIssues(slug, path.relative(process.cwd(), path.join(trackerDir, 'tracker.json')), cfg.map.categories);
  } catch {
    return [];
  }
}

/** Events filed under an era of other years: an error when another era has theirs, else a warning. */
export function eraIssues(slug: string, file: string, timeline: readonly Era[]): { issues: Issue[]; warnings: Warning[] } {
  const strays = strayEvents(timeline);
  const issues = strays.filter((s) => s.to !== undefined).map((s): Issue => ({
    tracker: slug, file, kind: 'era', field: s.id,
    message: `"${s.id}" (${s.year}) is under "${timeline[s.era].era}" and belongs in "${timeline[s.to!].era}". Fix: npx tsx scripts/fix-event-lint.ts --tracker ${slug}`,
  }));
  const lost = strays.filter((s) => s.to === undefined);
  const warnings: Warning[] = lost.length ? [{
    tracker: slug, file, kind: 'date', count: lost.length,
    message: `${lost.length} event(s) outside the years of every era (first: "${lost[0].id}", ${lost[0].year}, under "${timeline[lost[0].era].era}"): widen the era's name or give them one.`,
  }] : [];
  for (const [i, j] of erasOutOfOrder(timeline)) {
    warnings.push({ tracker: slug, file, kind: 'date', count: 1, message: `Era "${timeline[j].era}" comes after "${timeline[i].era}", which begins later.` });
  }
  return { issues, warnings };
}

export interface WhoTopic { slug: string; open: boolean; rows: WhoRow[] }

/** Problems of every topic's "Who is who", and people whose office differs from topic to topic. */
export function whoIssues(topics: readonly WhoTopic[], register: OfficeRegister, contradicted: (slug: string) => string[] = () => []): { issues: Issue[]; warnings: Warning[] } {
  const issues: Issue[] = [];
  const warnings: Warning[] = [];
  const file = (slug: string) => `trackers/${slug}/data/political.json`;
  for (const t of topics) {
    const found = whoProblems(t.rows, { open: t.open, register });
    for (const p of found.filter((x) => x.level === 'error')) issues.push({ tracker: t.slug, file: file(t.slug), kind: 'who', field: p.id, message: `${p.message}. Fix: npx tsx scripts/settle-political.ts --tracker ${t.slug}` });
    const warn = [...found.filter((x) => x.level === 'warning').map((x) => x.message), ...(t.open ? contradicted(t.slug) : [])];
    if (warn.length) warnings.push({ tracker: t.slug, file: file(t.slug), kind: 'who', count: warn.length, message: `${warn.length} office(s) out of date: ${warn.slice(0, 3).join('; ')}` });
  }
  const spread = disagreements(topics.filter((t) => t.open).flatMap((t) => t.rows.map((r) => ({ topic: t.slug, name: r.name, role: r.role }))), register);
  for (const d of spread) {
    warnings.push({ tracker: d.roles[0].topic, file: file(d.roles[0].topic), kind: 'who', count: d.roles.length, message: `${d.name} has different offices: ${d.roles.map((r) => `${r.topic}: "${r.role}"`).join(' · ')}. Add the person to ontology/statements/offices.json` });
  }
  return { issues, warnings };
}

/** One warning per fact two topics tell with two dates and nobody has read (date-conflicts.ts). */
export function dateWarnings(events: readonly (DatedEvent & { file: string })[], read: ReadonlySet<string> = new Set(datePairsRead.pairs)): Warning[] {
  const files = new Map(events.map((e) => [`${e.tracker}/${e.id}`, e.file]));
  return dateConflicts(events, read).map(({ a, b, days }) => ({
    tracker: a.tracker, file: files.get(`${a.tracker}/${a.id}`)!, kind: 'date' as const, count: 1,
    message: `The same fact with two dates, ${days} days apart? ${a.tracker} ${a.year} "${a.title}" and ${b.tracker} ${b.year} "${b.title}". Fix the wrong one, or add "${pairKey(a, b)}" to scripts/lib/date-pairs-read.json.`,
  }));
}

function readWhoTopics(trackersDir: string, slugs: readonly string[], today: string): WhoTopic[] {
  return slugs.flatMap((slug) => {
    try {
      const rows = JSON.parse(fs.readFileSync(path.join(trackersDir, slug, 'data', 'political.json'), 'utf8'));
      const cfg = JSON.parse(fs.readFileSync(path.join(trackersDir, slug, 'tracker.json'), 'utf8'));
      if (!Array.isArray(rows)) return [];
      return [{ slug, open: topicOpen(cfg, today), rows: rows.filter((r) => typeof r?.name === 'string' && typeof r?.role === 'string') }];
    } catch {
      return []; // unreadable files are reported by visit()
    }
  });
}

async function main() {
  const args = new Set(process.argv.slice(2));
  const syntaxOnly = args.has('--syntax') || args.has('--syntax-only');
  const jsonOutput = args.has('--json');
  const datesOnly = args.has('--dates');

  const issues: Issue[] = [];
  const warnings: Warning[] = [];
  const trackersDir = path.resolve('trackers');

  if (!fs.existsSync(trackersDir)) {
    console.error(`No trackers/ directory at ${trackersDir}`);
    process.exit(1);
  }

  const slugs = fs
    .readdirSync(trackersDir)
    .filter((s) => fs.statSync(path.join(trackersDir, s)).isDirectory())
    .sort();

  let filesChecked = 0;
  const dated: (DatedEvent & { file: string })[] = [];
  const corpus = new Map<string, Partial<Record<FigureFile, readonly Row[]>>>();

  for (const slug of slugs) {
    const dataDir = path.join(trackersDir, slug, 'data');
    if (!fs.existsSync(dataDir)) continue;
    const thumbHits: ThumbHit[] = [];

    const visit = (filePath: string) => {
      const base = path.basename(filePath);
      if (SKIP_FILES.has(base)) return;
      filesChecked++;
      const raw = fs.readFileSync(filePath, 'utf8');
      const parsed = parseJsonWithLine(filePath, raw);
      if (!parsed.ok) {
        issues.push({
          tracker: slug,
          file: path.relative(process.cwd(), filePath),
          kind: 'json',
          line: parsed.line,
          message: parsed.message,
        });
        return; // can't run Zod on unparseable JSON
      }

      if (syntaxOnly) return;

      const rel = path.relative(dataDir, filePath); // e.g. "events/2026-05-01.json" or "kpis.json"
      let schema: z.ZodTypeAny | undefined;
      if (rel.startsWith('events' + path.sep)) {
        schema = EVENT_SCHEMA;
      } else {
        schema = SCHEMA_MAP[base];
      }
      if (!schema) return; // no schema = ignore (e.g. tracker.json lives elsewhere)

      const relFile = path.relative(process.cwd(), filePath);
      if (['kpis.json', 'econ.json', 'casualties.json'].includes(base)) {
        const early = checkedTooEarly(parsed.value);
        if (early.length > 0) {
          warnings.push({ tracker: slug, file: relFile, kind: 'check-date', count: early.length, message: `${early.length} figure(s) checked before the day of the page they cite (${early.join(', ')}): lastUpdated is wrong.` });
        }
      }
      const figureFile = FIGURE_FILES.find((f) => `${f}.json` === base);
      if (figureFile && Array.isArray(parsed.value)) corpus.set(slug, { ...corpus.get(slug), [figureFile]: parsed.value as Row[] });
      if (base === 'kpis.json') {
        const frozen = frozenDayCountKpis(parsed.value);
        if (frozen.length) {
          warnings.push({
            tracker: slug,
            file: relFile,
            kind: 'day-counter',
            count: frozen.length,
            message:
              `${frozen.length} "Days since" KPI(s) without dayCounter (${frozen.join(', ')}): the value stays frozen. ` +
              'Add "dayCounter": {"from": "<YYYY-MM-DD of the event>", "mode": "daysSince"}.',
          });
        }
        for (const dup of duplicateKpiIds(parsed.value)) {
          issues.push({
            tracker: slug,
            file: relFile,
            kind: 'duplicate',
            field: `${dup.index}.id`,
            message:
              `Duplicate KPI ID "${dup.id}" — KPI #${dup.index} repeats KPI #${dup.firstIndex}. ` +
              'Keep one (the newer) and delete the other.',
          });
        }
      }
      if (base === 'timeline.json' || rel.startsWith('events' + path.sep)) {
        thumbHits.push(...thumbnailHits(relFile, parsed.value, base === 'timeline.json'));
      }

      const result = schema.safeParse(parsed.value);
      if (result.success && base === 'timeline.json') {
        const eras = parsed.value as Era<DatedEvent>[];
        const found = eraIssues(slug, relFile, eras);
        issues.push(...found.issues);
        warnings.push(...found.warnings);
        for (const era of eras) for (const e of era.events) dated.push({ tracker: slug, id: e.id, year: e.year, title: e.title, file: relFile });
      } else if (result.success && rel.startsWith('events' + path.sep)) {
        for (const e of parsed.value as DatedEvent[]) dated.push({ tracker: slug, id: e.id, year: partitionYear(e.year, base.slice(0, 10)), title: e.title, file: relFile });
      }
      if (!result.success) {
        for (const err of result.error.issues.slice(0, 5)) {
          issues.push({
            tracker: slug,
            file: path.relative(process.cwd(), filePath),
            kind: 'schema',
            field: err.path.join('.'),
            message: err.message,
          });
        }
      }
    };

    for (const f of fs.readdirSync(dataDir)) {
      const fp = path.join(dataDir, f);
      if (fs.statSync(fp).isFile() && f.endsWith('.json')) visit(fp);
    }
    const eventsDir = path.join(dataDir, 'events');
    if (fs.existsSync(eventsDir)) {
      for (const f of fs.readdirSync(eventsDir)) {
        if (f.endsWith('.json')) visit(path.join(eventsDir, f));
      }
    }

    issues.push(...strayDataFileIssues(slug, path.dirname(dataDir)));
    if (!syntaxOnly) {
      issues.push(...duplicateIdIssues(slug, dataDir));
      for (const i of trackerPlaceIssues(slug)) {
        issues.push({ tracker: slug, file: path.join('trackers', slug, 'data', 'map-points.json'), kind: 'place', field: i.id, message: `${i.message}. Move it, or add what is right to src/data/reviewed-places.json.` });
      }
    }
    const thumbWarning = thumbnailWarning(slug, thumbHits);
    if (thumbWarning) warnings.push(thumbWarning);
    if (!syntaxOnly) {
      const catWarning = readMapCategoryWarning(slug, path.dirname(dataDir));
      if (catWarning) warnings.push(catWarning);
      issues.push(...readSimilarColorIssues(slug, path.dirname(dataDir)));
    }
  }

  if (!syntaxOnly) warnings.push(...dateWarnings(dated));
  if (datesOnly) {
    issues.splice(0, issues.length, ...issues.filter((i) => i.kind === 'era'));
    warnings.splice(0, warnings.length, ...warnings.filter((w) => w.kind === 'date'));
  }
  if (!syntaxOnly && !datesOnly) {
    const today = new Date().toISOString().slice(0, 10);
    const who = whoIssues(readWhoTopics(trackersDir, slugs, today), officeRegister(readOffices()), (slug) =>
      [...politicalStatuses(slug, process.cwd(), today)].flatMap(([id, st]) =>
        st.kind === 'former' && st.period.value.type === 'item' ? [`${id}: ${st.period.value.label} holds that office since ${st.period.validFrom}`] : []));
    issues.push(...who.issues);
    warnings.push(...who.warnings);
  if (!syntaxOnly && !datesOnly) {
    const found = figureIssues(corpus as Corpus, loadFigures(process.cwd()));
    const at = (ref: string) => { const [tracker, file, id] = ref.split('/'); return { tracker, file: `trackers/${tracker}/data/${file}.json`, id }; };
    for (const e of found.errors) { const { id, ...where } = at(e.ref); issues.push({ ...where, kind: 'figure', field: id, message: e.message }); }
    for (const w of found.warnings) { const { id, ...where } = at(w.ref); warnings.push({ ...where, kind: 'figure', count: 1, message: `${id}: ${w.message}` }); }
  }

  if (jsonOutput) {
    console.log(JSON.stringify({ ok: issues.length === 0, filesChecked, issues, warnings }, null, 2));
  } else {
    // Warnings go to stdout and never change the exit code.
    for (const w of warnings) {
      const label = { thumbnail: 'THUMBNAIL', category: 'MAP CATEGORY', date: 'DATE', who: 'WHO IS WHO', 'day-counter': 'DAY COUNTER', 'check-date': 'CHECK DATE', figure: 'FIGURE' }[w.kind];
      console.log(`::warning file=${w.file}::${label}: ${w.message}`);
    }
    if (issues.length === 0) {
      console.log(`✓ ${filesChecked} tracker data file(s) valid${syntaxOnly ? ' (JSON syntax only)' : ''}`);
    } else {
      console.error(`✗ ${issues.length} issue(s) across ${filesChecked} file(s):\n`);
      for (const issue of issues) {
        const loc = issue.line !== undefined ? `:${issue.line}` : '';
        const field = issue.field ? ` [${issue.field}]` : '';
        // GitHub Actions annotation format — picked up automatically by Actions UI.
        console.error(`::error file=${issue.file},line=${issue.line ?? 1}::${issue.kind.toUpperCase()}${field}: ${issue.message}`);
        console.error(`  ${issue.file}${loc}${field}`);
        console.error(`    ${issue.message}\n`);
      }
    }
  }

  // exitCode, not exit(): process.exit() drops whatever is still buffered for
  // a pipe, which cut `--json` (and the error list piped through npm) off at
  // 64 KB once a run had a few hundred issues.
  process.exitCode = issues.length === 0 ? 0 : 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((err) => {
    console.error('Validator crashed:', err);
    process.exitCode = 2;
  });
}
