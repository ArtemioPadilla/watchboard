/**
 * The two halves of a string-table translation run around the model, with
 * the repository root as a parameter so tests can run them on a scratch repo.
 *
 *   extractRun → chunk files for the model + state (what each id stands for)
 *   applyRun   → model replies → translation memory → locale files written back
 *
 * Validation and hash recording are not here: `processRun` in
 * scripts/lib/translation-run.ts judges the written files exactly as before.
 */
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { currentTranslationHash, FIELD_SPECS, parsePorcelainZ, pendingFiles, readHashes, specKeyFor, translatableSourceFiles } from '../lib/translation-run.js';
import {
  buildStringTable,
  checkResponse,
  harvestCurrent,
  materialise,
  MEMORY_DIR,
  resyncedLocaleText,
  memoryPath,
  rankTrackers,
  readMemory,
  remember,
  serializeMemory,
  type PendingFile,
  type StringTable,
  type TableItem,
} from './string-table.js';
import { namedThreads } from '../../src/lib/ontology/threads-node.js';
import { firstScreen, pageWords } from './page-words.js';
import { audienceRank, readAudienceConfigs, readBehindDays } from './priority.js';
import { topicReaders } from '../lib/topic-readers.js';
import { readFrontFailures, recordFrontRun, writeFrontFailures, type FrontFailure } from './front-failures.js';

/** tracker → ids of its events told in a published storyline. Only Spanish has those pages. */
function storylineEvents(root: string, locale: string): Map<string, Set<string>> {
  const out = new Map<string, Set<string>>();
  if (locale !== 'es') return out;
  for (const key of namedThreads(root).flatMap((t) => t.events)) {
    const at = key.indexOf('/');
    const slug = key.slice(0, at);
    (out.get(slug) ?? out.set(slug, new Set()).get(slug)!).add(key.slice(at + 1));
  }
  return out;
}

/** Every pending English file of these trackers, parsed. Unparseable English is skipped (the validator would reject it). */
export function loadPending(trackersDir: string, slugs: string[], locale: string): PendingFile[] {
  const out: PendingFile[] = [];
  const storyline = storylineEvents(dirname(trackersDir), locale);
  for (const slug of slugs) {
    const dir = join(trackersDir, slug);
    for (const rel of pendingFiles(dir, locale)) {
      const spec = specKeyFor(rel);
      if (!spec) continue;
      let data: unknown;
      try {
        data = JSON.parse(readFileSync(join(dir, 'data', rel), 'utf8'));
      } catch {
        continue;
      }
      out.push({ slug, rel, patterns: FIELD_SPECS[spec].map((f) => f.path), data, missing: !existsSync(join(dir, `data-${locale}`, rel)), storyline: storyline.get(slug) });
    }
  }
  return out;
}

export interface RunState {
  locale: string;
  slugs: string[];
  chunks: TableItem[][];
}

export function extractRun(opts: {
  root: string;
  locale: string;
  slugs: string[];
  maxChars: number;
  maxChunks: number;
  now: number;
  /** Send nothing past this priority tier (the daily small run: 3). */
  maxTier?: number;
}): { table: StringTable; rank: Map<string, number>; state: RunState } {
  const trackersDir = join(opts.root, 'trackers');
  const files = [...loadPending(trackersDir, opts.slugs, opts.locale), ...opts.slugs.flatMap((s) => [...pageWords(trackersDir, s, opts.locale), ...firstScreen(trackersDir, s)])];
  // Mexico, Latin America, the rest; by traffic, then activity (priority.ts).
  const rank = audienceRank(
    opts.slugs,
    readAudienceConfigs(trackersDir, opts.slugs),
    topicReaders(opts.root),
    rankTrackers(trackersDir, opts.slugs, opts.now),
    readBehindDays(trackersDir, opts.slugs, opts.locale),
  );
  const memory = readMemory(opts.root, opts.locale);
  harvestCurrent(trackersDir, opts.slugs, memory);
  const table = buildStringTable({
    files,
    trackerRank: rank,
    memory,
    now: opts.now,
    maxChars: opts.maxChars,
    maxChunks: opts.maxChunks,
    maxTier: opts.maxTier,
  });
  return { table, rank, state: { locale: opts.locale, slugs: opts.slugs, chunks: table.chunks } };
}

/**
 * Undo every change under `trackers/` and `i18n/`. The model has no reason to
 * touch either, and the write-back must start from the committed English.
 */
export function undoModelEdits(root: string): string[] {
  const git = (args: string[]) => execFileSync('git', ['--literal-pathspecs', ...args], { cwd: root, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 });
  const changes = parsePorcelainZ(git(['status', '--porcelain=v1', '-z', '--untracked-files=all', '--', 'trackers', MEMORY_DIR.split('/')[0]]));
  const tracked = changes.filter((c) => !c.untracked).map((c) => c.path);
  for (let i = 0; i < tracked.length; i += 200) git(['checkout', 'HEAD', '--', ...tracked.slice(i, i + 200)]);
  for (const c of changes.filter((c) => c.untracked)) rmSync(join(root, c.path), { force: true });
  return changes.map((c) => c.path);
}

export interface ApplyReport {
  locale: string;
  accepted: number;
  /** New or changed memory entries: harvested plus accepted. */
  memoryAdded: number;
  /** Taken from published translations that are still current (`harvestCurrent`). */
  harvested: number;
  missing: number;
  unknown: number;
  digitWarnings: number;
  rejected: Array<{ chunk: number; id: string; reason: string; text: string }>;
  /** Repo-relative paths of the locale files written. */
  written: string[];
  trackers: number;
  /** Digests written as a newest-first prefix. */
  partialDigests: number;
  /** Of `written`: current translations whose non-translatable fields were brought up to today's English. */
  resynced: number;
  /** Changes the model made under trackers/ or i18n/, undone. */
  undone: string[];
  /** Per chunk: why its reply could not be read, if it could not. */
  unreadable: string[];
  /** Front-tier strings rejected in enough runs to report now (front-failures.ts). */
  frontAlerts: FrontFailure[];
  /** Front-tier strings currently on record as rejected (any count). */
  frontFailing: number;
  /** Whether `i18n/state/front-failures-{locale}.json` was rewritten. */
  frontStateChanged: boolean;
}

/**
 * Check the replies, grow the memory, write back every pending file it now
 * covers. `reply(i)` returns the parsed reply for chunk i (0-based), or
 * undefined when there is none.
 */
export function applyRun(opts: {
  root: string;
  state: RunState;
  replies: Array<unknown>;
  now: number;
  unreadable?: string[];
  /**
   * Undo changes under trackers/ and i18n/ first (default). Only a run that
   * had a model in it needs this; the daily write-back from the memory alone
   * (translate-materialise.yml) runs one locale after another in one checkout
   * and must keep the previous locale's committed work.
   */
  undo?: boolean;
}): ApplyReport {
  const { root, state, now } = opts;
  const locale = state.locale;
  const undone = opts.undo === false ? [] : undoModelEdits(root);

  const memory = readMemory(root, locale);
  const harvested = harvestCurrent(join(root, 'trackers'), state.slugs, memory);
  const day = new Date(now).toISOString().slice(0, 10);
  const report: ApplyReport = {
    locale,
    accepted: 0,
    memoryAdded: harvested,
    harvested,
    missing: 0,
    unknown: 0,
    digitWarnings: 0,
    rejected: [],
    written: [],
    trackers: 0,
    partialDigests: 0,
    resynced: 0,
    undone,
    unreadable: opts.unreadable ?? [],
    frontAlerts: [],
    frontFailing: 0,
    frontStateChanged: false,
  };
  const checks = state.chunks.map((chunk, i) => checkResponse(chunk, opts.replies[i], locale));
  state.chunks.forEach((chunk, i) => {
    const check = checks[i];
    report.accepted += check.accepted.length;
    report.memoryAdded += remember(memory, check.accepted, day);
    report.missing += check.missing.length;
    report.unknown += check.unknown.length;
    report.digitWarnings += check.digitWarnings.length;
    for (const r of check.rejected) report.rejected.push({ chunk: i + 1, ...r });
  });
  if (report.memoryAdded > 0) {
    mkdirSync(dirname(memoryPath(root, locale)), { recursive: true });
    writeFileSync(memoryPath(root, locale), serializeMemory(memory));
  }
  // Only a run that sent strings has anything to say about rejections; the
  // daily write-back from the memory (no chunks) leaves the record alone.
  if (state.chunks.length > 0) {
    const failures = readFrontFailures(root, locale);
    const { changed, alerts } = recordFrontRun(failures, state.chunks, checks, now);
    if (changed) writeFrontFailures(root, failures);
    report.frontAlerts = alerts;
    report.frontStateChanged = changed;
    report.frontFailing = Object.keys(failures.items).length;
  }

  // Every pending file the memory now covers, not only the ones this run's
  // strings came from: a string translated for one tracker completes the same
  // string everywhere, and strings from earlier runs complete files too.
  const trackers = new Set<string>();
  for (const slug of state.slugs) {
    const tdir = join(root, 'trackers', slug);
    for (const rel of pendingFiles(tdir, locale)) {
      const spec = specKeyFor(rel);
      if (!spec) continue;
      const enBytes = readFileSync(join(tdir, 'data', rel));
      let res;
      try {
        res = materialise(rel, enBytes.toString('utf8'), FIELD_SPECS[spec].map((f) => f.path), memory);
      } catch {
        continue; // unparseable English: nothing to translate from
      }
      if (!res) continue;
      const target = join(tdir, `data-${locale}`, rel);
      // Already published and recorded for this very English: nothing to do.
      // (A digests prefix stays pending until it is complete; without this
      // every run would re-stamp every tracker's hash file.)
      if (existsSync(target) && readFileSync(target, 'utf8') === res.text && readHashes(tdir).locales[locale]?.hashes[rel] === currentTranslationHash(tdir, locale, rel)) {
        continue;
      }
      mkdirSync(dirname(target), { recursive: true });
      writeFileSync(target, res.text);
      report.written.push(`trackers/${slug}/data-${locale}/${rel}`);
      trackers.add(slug);
      if (res.entries !== undefined) report.partialDigests++;
    }
  }
  // Files whose text is still current but whose values, dates or tiers moved
  // in the English: rewritten from the translation itself, no memory needed.
  // The site already splices today's values in at build time; this keeps the
  // files on disk (read by the Telegram, video and newsletter scripts) right.
  for (const slug of state.slugs) {
    const tdir = join(root, 'trackers', slug);
    const pending = new Set(pendingFiles(tdir, locale));
    for (const rel of translatableSourceFiles(join(tdir, 'data'))) {
      if (pending.has(rel)) continue;
      const target = join(tdir, `data-${locale}`, rel);
      const relPath = `trackers/${slug}/data-${locale}/${rel}`;
      if (!existsSync(target) || report.written.includes(relPath)) continue;
      const current = readFileSync(target, 'utf8');
      let text: string | null;
      try {
        text = resyncedLocaleText(rel, readFileSync(join(tdir, 'data', rel), 'utf8'), JSON.parse(current));
      } catch {
        continue;
      }
      if (text === null || text === current) continue;
      writeFileSync(target, text);
      report.written.push(relPath);
      report.resynced++;
      trackers.add(slug);
    }
  }
  report.trackers = trackers.size;
  return report;
}

/** Read chunk replies `out-1.json …` from `dir`; a missing or invalid file is undefined plus a note. */
export function readReplies(dir: string, chunks: number): { replies: unknown[]; unreadable: string[] } {
  const replies: unknown[] = [];
  const unreadable: string[] = [];
  for (let i = 1; i <= chunks; i++) {
    const p = join(dir, `out-${i}.json`);
    if (!existsSync(p)) {
      replies.push(undefined);
      unreadable.push(`chunk ${i}: no reply`);
      continue;
    }
    try {
      // A Markdown fence around the object is the one wrapping worth
      // forgiving: the content is the same, and refusing it loses a chunk.
      const text = readFileSync(p, 'utf8').trim().replace(/^```(?:json)?\s*\n/, '').replace(/\n```$/, '');
      replies.push(JSON.parse(text));
    } catch (err) {
      replies.push(undefined);
      unreadable.push(`chunk ${i}: not valid JSON (${err instanceof Error ? err.message : String(err)})`);
    }
  }
  return { replies, unreadable };
}
