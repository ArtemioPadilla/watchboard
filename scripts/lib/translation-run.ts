/**
 * The deterministic half of `translate-data.yml`: what to translate, whether
 * what came back is publishable, and what has been translated for which locale.
 *
 * Two defects this replaces (T-02 in docs/reviews/2026-12):
 *
 * 1. Validation was all-or-nothing. One bash loop walked every
 *    `data-{locale}/` directory in the repo — including April files written
 *    against an older English shape — and a single mismatch skipped the whole
 *    commit. The step only wrote `valid=false`, so the job finished green with
 *    nothing published: the 4 and 7 December 2026 runs translated 30+ files
 *    each and threw them all away. Here each tracker is judged on the files
 *    this run changed; a bad one is reverted and named, the rest are published,
 *    and the caller turns the job red (see `gateVerdict`).
 *
 * 2. `translation-hashes.json` held one `"locale"` that every run overwrote, so
 *    translating fr recorded the English hashes as done for es and pt too (all
 *    134 files said `"fr"`). The file is now keyed per locale (format below),
 *    and only the workflow writes it — after validation, for the files that
 *    passed — instead of the model, which used to write it before anything had
 *    been checked.
 *
 * `translation-hashes.json`, version 3 (2026-12-20):
 *
 *   {
 *     "version": 3,
 *     "locales": {
 *       "fr": {
 *         "lastTranslated": "2026-12-02T17:16:11.478Z",
 *         "hashes": {
 *           "meta.json": "<sha256 of the translatable projection of the English meta.json>",
 *           "events/2026-12-01.json": "<sha256 of the projection of the English partition>"
 *         }
 *       }
 *     }
 *   }
 *
 * Keys of `hashes` are paths relative to `data/` (and to `data-{locale}/`).
 * A hash is `projectionHash` (src/lib/locale-data.ts) of the English file the
 * translation was accepted against: the sha256 of every string at a
 * translatable field with its path — for `digests.json`, of the newest
 * entries the translation covers. A value, a date, a tier or an id changing
 * in the English leaves it alone, so the translation stays served (the site
 * splices today's values into it) and stays out of the queue; only new or
 * changed text makes a file pending. `lastTranslated` is when that locale
 * last had a file accepted for this tracker.
 *
 * Version 2 recorded the sha256 of the whole English file's bytes, so any
 * non-translatable edit (a KPI value, `meta.lastUpdated`, a source tier)
 * invalidated the whole translation until the next run. `readHashes`
 * upgrades a version-1 or -2 file in memory: an entry whose bytes still match
 * the English becomes that English file's projection; any other is dropped
 * (the file is pending, as it already was). `translation-run.ts migrate`
 * also looks the old English up in git history, which recovers the
 * translations whose text is still current.
 *
 * The site reads these hashes too: `src/lib/data.ts` serves a `data-{locale}/`
 * file only while its recorded hash matches the English at build time
 * (`src/lib/locale-data.ts`), and honours a version-2 file the old way. So a
 * hash must be recorded only for a translation that passed validation, and
 * only of the English it was translated from.
 */
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { z } from 'zod';
import * as S from '../../src/lib/schemas.js';
import { LOCALE_FIELD_SPECS, PHASE1_FILES, localeSpecKey, type FieldSpec } from '../../src/lib/translation-fields.js';
import { HASHES_VERSION, projectionHash } from '../../src/lib/locale-data.js';

export const HASHES_FILE = 'translation-hashes.json';

/**
 * Translatable fields per file: TRANSLATABLE_FIELDS plus `digests.json`
 * (src/lib/translation-fields.ts `LOCALE_FIELD_SPECS`).
 *
 * Digests are the one file that may be translated partially: the English is a
 * newest-first log of up to ~60 entries, and the translation may stop early —
 * it must be a prefix of the English (see `compareDigests`).
 */
export const FIELD_SPECS: Record<string, FieldSpec[]> = LOCALE_FIELD_SPECS;

export interface LocaleHashes {
  lastTranslated?: string;
  hashes: Record<string, string>;
}

export interface HashesFile {
  version: 3;
  locales: Record<string, LocaleHashes>;
}

const emptyHashes = (): HashesFile => ({ version: HASHES_VERSION, locales: {} });

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

function stringMap(v: unknown): Record<string, string> {
  if (!isRecord(v)) return {};
  const out: Record<string, string> = {};
  for (const [k, h] of Object.entries(v)) if (typeof h === 'string') out[k] = h;
  return out;
}

function localeEntry(v: unknown): LocaleHashes {
  const r = isRecord(v) ? v : {};
  const entry: LocaleHashes = { hashes: stringMap(r.hashes) };
  if (typeof r.lastTranslated === 'string') entry.lastTranslated = r.lastTranslated;
  return entry;
}

/**
 * Turns a version-1/2 entry (sha256 of the English bytes the translation was
 * made from) into a version-3 one (projection hash), or null to drop it.
 */
export type UpgradeEntry = (locale: string, rel: string, bytesHash: string) => string | null;

/**
 * Any `translation-hashes.json` content → version 3.
 *
 * Version 3 is kept as it is. Version-1/2 entries are byte hashes, which mean
 * nothing to version 3: each goes through `upgrade`, and is dropped without
 * one. Version 1 (`{ locale, lastTranslated, hashes }`) is attributed to the
 * one locale it names, which is the only locale it is evidence for; a shape
 * that names no locale is dropped. Dropping costs a retranslation, never lost
 * text.
 */
export function migrateHashes(raw: unknown, upgrade?: UpgradeEntry): HashesFile {
  if (!isRecord(raw)) return emptyHashes();
  let byteLocales: Record<string, LocaleHashes>;
  if (isRecord(raw.locales)) {
    const locales: Record<string, LocaleHashes> = {};
    for (const [locale, entry] of Object.entries(raw.locales)) locales[locale] = localeEntry(entry);
    if (raw.version === HASHES_VERSION) return { version: HASHES_VERSION, locales };
    byteLocales = locales;
  } else if (typeof raw.locale === 'string' && raw.locale) {
    byteLocales = { [raw.locale]: localeEntry(raw) };
  } else {
    return emptyHashes();
  }
  const out = emptyHashes();
  for (const [locale, entry] of Object.entries(byteLocales)) {
    const next: LocaleHashes = { hashes: {} };
    if (entry.lastTranslated) next.lastTranslated = entry.lastTranslated;
    for (const [rel, bytes] of Object.entries(entry.hashes)) {
      const p = upgrade?.(locale, rel, bytes) ?? null;
      if (p) next.hashes[rel] = p;
    }
    out.locales[locale] = next;
  }
  return out;
}

function readJsonFile(p: string): unknown {
  try {
    return JSON.parse(readFileSync(p, 'utf8'));
  } catch {
    return undefined;
  }
}

/** Entries of the locale file, for a `digests.json` prefix; undefined for any other file or when unreadable. */
function localePrefixLength(trackerDir: string, locale: string, rel: string): number | undefined {
  if (rel !== 'digests.json') return undefined;
  const tr = readJsonFile(join(trackerDir, `data-${locale}`, rel));
  return Array.isArray(tr) ? tr.length : undefined;
}

/**
 * The version-3 hash `locale`'s translation of `rel` must carry to count as
 * current: the projection of the English file on disk (for digests, of the
 * newest entries the locale file holds). Null without an English file.
 */
export function currentTranslationHash(trackerDir: string, locale: string, rel: string): string | null {
  const en = readJsonFile(join(trackerDir, 'data', rel));
  if (en === undefined) return null;
  return projectionHash(rel, en, localePrefixLength(trackerDir, locale, rel));
}

/** The version-3 hash of English `text` for `rel` (no prefix: not for digests). */
export function translationHashOfText(rel: string, text: string): string | null {
  try {
    return projectionHash(rel, JSON.parse(text));
  } catch {
    return null;
  }
}

/**
 * Upgrades a byte hash that still matches the English on disk; anything else
 * is dropped. `history` may supply the English bytes a hash was made from
 * (git, for `translation-run.ts migrate`).
 */
export function upgradeFromDisk(trackerDir: string, history?: (rel: string, bytesHash: string) => Buffer | null): UpgradeEntry {
  return (locale, rel, bytesHash) => {
    const enPath = join(trackerDir, 'data', rel);
    if (!existsSync(enPath) || !localeSpecKey(rel)) return null;
    const now = readFileSync(enPath);
    let source: Buffer | null = sha256(now) === bytesHash ? now : null;
    if (!source && history) source = history(rel, bytesHash);
    if (!source) return null;
    try {
      return projectionHash(rel, JSON.parse(source.toString('utf8')), localePrefixLength(trackerDir, locale, rel));
    } catch {
      return null;
    }
  };
}

export function readHashes(trackerDir: string, history?: (rel: string, bytesHash: string) => Buffer | null): HashesFile {
  const p = join(trackerDir, HASHES_FILE);
  if (!existsSync(p)) return emptyHashes();
  try {
    return migrateHashes(JSON.parse(readFileSync(p, 'utf8')), upgradeFromDisk(trackerDir, history));
  } catch {
    return emptyHashes();
  }
}

/** Stable serialisation: locales and file keys sorted, 2-space indent. */
export function serializeHashes(file: HashesFile): string {
  const locales: Record<string, LocaleHashes> = {};
  for (const locale of Object.keys(file.locales).sort()) {
    const e = file.locales[locale];
    const hashes: Record<string, string> = {};
    for (const k of Object.keys(e.hashes).sort()) hashes[k] = e.hashes[k];
    locales[locale] = e.lastTranslated ? { lastTranslated: e.lastTranslated, hashes } : { hashes };
  }
  return JSON.stringify({ version: HASHES_VERSION, locales }, null, 2) + '\n';
}

export function writeHashes(trackerDir: string, file: HashesFile): void {
  writeFileSync(join(trackerDir, HASHES_FILE), serializeHashes(file));
}

export function sha256(content: string | Buffer): string {
  return createHash('sha256').update(content).digest('hex');
}

/** `meta.json` → `meta.json`, `events/2026-01-01.json` → `events/*.json`, else undefined. */
export const specKeyFor = localeSpecKey;

/** Every English file under `data/` that has a translation spec, relative to `data/`. */
export function translatableSourceFiles(dataDir: string): string[] {
  if (!existsSync(dataDir)) return [];
  const out: string[] = [];
  for (const f of readdirSync(dataDir).sort()) if (f !== 'events' && specKeyFor(f)) out.push(f);
  const events = join(dataDir, 'events');
  if (existsSync(events)) {
    for (const f of readdirSync(events).sort()) if (specKeyFor(`events/${f}`)) out.push(`events/${f}`);
  }
  return out;
}

/**
 * Files whose English *text* changed since this locale last accepted them, or
 * whose translation is missing. A non-translatable change (a KPI value, a
 * date, a tier) does not make a file pending: the recorded projection still
 * matches, the site splices today's values in, and `resyncedLocaleText`
 * brings the file on disk up to date. Other locales' hashes are never
 * consulted.
 */
export function pendingFiles(trackerDir: string, locale: string, hashes = readHashes(trackerDir)): string[] {
  const known = hashes.locales[locale]?.hashes ?? {};
  return translatableSourceFiles(join(trackerDir, 'data')).filter((rel) => {
    const trPath = join(trackerDir, `data-${locale}`, rel);
    if (!existsSync(trPath)) return true;
    if (!known[rel] || known[rel] !== currentTranslationHash(trackerDir, locale, rel)) return true;
    return rel === 'digests.json' && isPartialDigests(join(trackerDir, 'data', rel), trPath);
  });
}

/**
 * A digests translation may be a newest-first prefix of the English log
 * (`compareDigests`), and the string-table run writes one when only the
 * newest entries are translated yet (scripts/translate/string-table.ts). Its
 * hash then matches, so without this the older entries would never be
 * planned again.
 */
function isPartialDigests(enPath: string, trPath: string): boolean {
  try {
    const en = JSON.parse(readFileSync(enPath, 'utf8'));
    const tr = JSON.parse(readFileSync(trPath, 'utf8'));
    return Array.isArray(en) && Array.isArray(tr) && tr.length < en.length;
  } catch {
    return true;
  }
}

/** meta.json, kpis.json, then digests.json, then the rest. */
function filePriority(rel: string): number {
  const i = PHASE1_FILES.indexOf(rel);
  if (i >= 0) return i;
  return rel === 'digests.json' ? PHASE1_FILES.length : PHASE1_FILES.length + 1;
}

export interface TrackerPlan {
  slug: string;
  /** Pending top-level files (meta.json, kpis.json, timeline.json, …). */
  files: string[];
  /** Pending event partitions, counted rather than listed: there are thousands. */
  pendingEvents: number;
}

export interface Plan {
  locale: string;
  trackers: TrackerPlan[];
  pendingFiles: number;
}

/**
 * The work list handed to the translator. Trackers with a pending Phase 1 file
 * (meta.json, kpis.json — what a reader sees first) come first, so a run that
 * exhausts its turns has spent them on the most visible text.
 */
export function buildPlan(trackersDir: string, slugs: string[], locale: string): Plan {
  const trackers: TrackerPlan[] = [];
  let total = 0;
  for (const slug of slugs) {
    const pending = pendingFiles(join(trackersDir, slug), locale);
    if (pending.length === 0) continue;
    total += pending.length;
    const files = pending.filter((f) => !f.startsWith('events/')).sort((a, b) => filePriority(a) - filePriority(b) || a.localeCompare(b));
    trackers.push({ slug, files, pendingEvents: pending.length - files.length });
  }
  const phase1 = (t: TrackerPlan) => (t.files.some((f) => PHASE1_FILES.includes(f)) ? 0 : 1);
  trackers.sort((a, b) => phase1(a) - phase1(b)); // stable: input order within each group
  return { locale, trackers, pendingFiles: total };
}

// ── Structural comparison ─────────────────────────────────────────────────

/** `[].sideA.text` → the same pattern `compareToSource` builds while walking. */
function childPattern(parent: string, key: string | null): string {
  if (key === null) return `${parent}[]`;
  return parent ? `${parent}.${key}` : key;
}

/**
 * A translation must be the English file with only its translatable strings
 * changed: same keys, same array lengths, every other value identical.
 * Returns human-readable problems (at most `limit`), empty when it matches.
 */
export function compareToSource(source: unknown, translated: unknown, specPaths: string[], limit = 5): string[] {
  const translatable = new Set(specPaths);
  const problems: string[] = [];
  const add = (p: string) => {
    if (problems.length < limit) problems.push(p);
  };

  const walk = (src: unknown, tr: unknown, pattern: string, at: string): void => {
    if (problems.length >= limit) return;
    const where = at || '(root)';
    if (translatable.has(pattern) && typeof src === 'string') {
      if (typeof tr !== 'string') add(`${where}: expected a translated string, got ${JSON.stringify(tr)}`);
      else if (src.trim() !== '' && tr.trim() === '') add(`${where}: translation is empty`);
      return;
    }
    if (Array.isArray(src)) {
      if (!Array.isArray(tr)) return add(`${where}: expected an array`);
      if (src.length !== tr.length) return add(`${where}: array length ${tr.length}, English has ${src.length}`);
      src.forEach((v, i) => walk(v, tr[i], childPattern(pattern, null), `${at}[${i}]`));
      return;
    }
    if (isRecord(src)) {
      if (!isRecord(tr)) return add(`${where}: expected an object`);
      const sk = Object.keys(src).sort();
      const tk = Object.keys(tr).sort();
      const missing = sk.filter((k) => !(k in tr));
      const extra = tk.filter((k) => !(k in src));
      if (missing.length) add(`${where}: missing keys ${missing.join(', ')}`);
      if (extra.length) add(`${where}: unexpected keys ${extra.join(', ')}`);
      for (const k of sk) if (k in tr) walk(src[k], tr[k], childPattern(pattern, k), at ? `${at}.${k}` : k);
      return;
    }
    if (JSON.stringify(src) !== JSON.stringify(tr)) {
      add(`${where}: must be copied from the English (${JSON.stringify(src)}), got ${JSON.stringify(tr)}`);
    }
  };

  walk(source, translated, '', '');
  return problems;
}

/**
 * A translated digest log is the newest N English entries (N ≥ 1), in the
 * English order, each differing only in title and summary. Stopping early is
 * fine; skipping, reordering or inventing an entry is not.
 */
export function compareDigests(source: unknown, translated: unknown, specPaths: string[]): string[] {
  if (!Array.isArray(source) || !Array.isArray(translated)) return ['(root): expected an array'];
  // A topic without digests (markets, fed by public data) has an empty log in every language.
  if (translated.length === 0) return source.length === 0 ? [] : ['(root): no entries'];
  if (translated.length > source.length) return [`(root): ${translated.length} entries, English has ${source.length}`];
  return compareToSource(source.slice(0, translated.length), translated, specPaths);
}

/** The schema `src/lib/data.ts` parses this file with at build time. */
const SCHEMAS: Record<string, z.ZodTypeAny> = {
  'meta.json': S.MetaSchema,
  'kpis.json': z.array(S.KpiSchema),
  'timeline.json': z.array(S.TimelineEraSchema),
  'events/*.json': z.array(S.TimelineEventSchema),
  'map-points.json': z.array(S.MapPointSchema),
  'strike-targets.json': z.array(S.StrikeItemSchema),
  'retaliation.json': z.array(S.StrikeItemSchema),
  'assets.json': z.array(S.AssetSchema),
  'casualties.json': z.array(S.CasualtyRowSchema),
  'econ.json': z.array(S.EconItemSchema),
  'claims.json': z.array(S.ClaimSchema),
  'political.json': z.array(S.PolItemSchema),
  'digests.json': z.array(S.DigestEntrySchema),
};

/** Problems with one translated file, relative to its tracker. Empty = publishable. */
export function validateTranslatedFile(trackerDir: string, locale: string, rel: string): string[] {
  const spec = specKeyFor(rel);
  if (!spec) return [`${rel}: no translation spec (src/lib/translation-fields.ts)`];
  const trPath = join(trackerDir, `data-${locale}`, rel);
  const srcPath = join(trackerDir, 'data', rel);
  if (!existsSync(trPath)) return [`${rel}: translated file was deleted`];
  if (!existsSync(srcPath)) return [`${rel}: no English source at data/${rel}`];
  let translated: unknown;
  try {
    translated = JSON.parse(readFileSync(trPath, 'utf8'));
  } catch (err) {
    return [`${rel}: invalid JSON (${err instanceof Error ? err.message : String(err)})`];
  }
  let source: unknown;
  try {
    source = JSON.parse(readFileSync(srcPath, 'utf8'));
  } catch {
    return [`${rel}: English source data/${rel} is not valid JSON`];
  }
  const paths = FIELD_SPECS[spec].map((f) => f.path);
  const problems = (spec === 'digests.json' ? compareDigests(source, translated, paths) : compareToSource(source, translated, paths)).map(
    (p) => `${rel} ${p}`,
  );
  const schema = SCHEMAS[spec];
  if (schema) {
    const parsed = schema.safeParse(translated);
    if (!parsed.success) {
      for (const e of parsed.error.issues.slice(0, 3)) problems.push(`${rel} schema [${e.path.join('.')}]: ${e.message}`);
    }
  }
  return problems;
}

// ── The run: what changed, what passes, what gets published ───────────────

export interface Change {
  path: string;
  untracked: boolean;
}

/** `git status --porcelain=v1 -z` → changed paths. Renames yield the new path. */
export function parsePorcelainZ(out: string): Change[] {
  const parts = out.split('\0');
  const changes: Change[] = [];
  for (let i = 0; i < parts.length; i++) {
    const entry = parts[i];
    if (entry.length < 4) continue;
    const xy = entry.slice(0, 2);
    changes.push({ path: entry.slice(3), untracked: xy === '??' });
    if (xy[0] === 'R' || xy[0] === 'C') i++; // the next field is the original path
  }
  return changes;
}

export interface Git {
  /** Every changed or untracked file under `trackers/`, relative to the repo root. */
  changes(): Change[];
  /** Put tracked paths back to HEAD. */
  restore(paths: string[]): void;
}

export function realGit(root: string): Git {
  const git = (args: string[]) => execFileSync('git', ['--literal-pathspecs', ...args], { cwd: root, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 });
  return {
    changes: () => parsePorcelainZ(git(['status', '--porcelain=v1', '-z', '--untracked-files=all', '--', 'trackers'])),
    restore: (paths) => {
      for (let i = 0; i < paths.length; i += 200) {
        git(['checkout', 'HEAD', '--', ...paths.slice(i, i + 200)]);
      }
    },
  };
}

export interface TrackerOutcome {
  slug: string;
  files: string[];
}

export interface RejectedTracker extends TrackerOutcome {
  problems: string[];
}

export interface RunReport {
  locale: string;
  published: TrackerOutcome[];
  rejected: RejectedTracker[];
  /** Changes outside `trackers/{slug}/data-{locale}/` (English data, hash files, other locales), undone. */
  outOfScope: string[];
  /** Paths to stage for the commit: accepted translations plus their hash files. */
  stage: string[];
}

const TRANSLATED_PATH = /^trackers\/([^/]+)\/data-([^/]+)\/(.+)$/;

function undo(root: string, git: Git, changes: Change[]): void {
  const tracked = changes.filter((c) => !c.untracked).map((c) => c.path);
  if (tracked.length) git.restore(tracked);
  for (const c of changes.filter((c) => c.untracked)) rmSync(join(root, c.path), { force: true });
}

/**
 * Judge every tracker the translator touched, separately.
 *
 * - Anything changed outside `trackers/{slug}/data-{locale}/` is undone: the
 *   translator must not edit English data, other locales or the hash files.
 * - A tracker whose changed files all validate is published, and its hashes
 *   for exactly those files are recorded under this locale.
 * - A tracker with any failing file has all of this run's changes to it undone
 *   and is reported with its problems. It stays pending for the next run.
 */
export function processRun(opts: { root: string; locale: string; now: string; git?: Git; also?: string[] }): RunReport {
  const { root, locale, now } = opts;
  const git = opts.git ?? realGit(root);
  const report: RunReport = { locale, published: [], rejected: [], outOfScope: [], stage: [] };

  const byTracker = new Map<string, Change[]>();
  const stray: Change[] = [];
  const changes = git.changes();
  // Files the string-table run wrote that came out byte-identical to the
  // committed translation: git sees no change, but their hash still has to be
  // recorded or they stay pending forever. Only paths inside this locale's
  // directories are taken; they are tracked (an untracked one is a change).
  const seen = new Set(changes.map((c) => c.path));
  for (const p of opts.also ?? []) {
    const m = TRANSLATED_PATH.exec(p);
    if (m && m[2] === locale && !seen.has(p)) {
      changes.push({ path: p, untracked: false });
      seen.add(p);
    }
  }
  for (const c of changes) {
    const m = TRANSLATED_PATH.exec(c.path);
    if (m && m[2] === locale) {
      const list = byTracker.get(m[1]) ?? [];
      list.push(c);
      byTracker.set(m[1], list);
    } else {
      stray.push(c);
    }
  }
  if (stray.length) {
    undo(root, git, stray);
    report.outOfScope = stray.map((c) => c.path).sort();
  }

  for (const slug of [...byTracker.keys()].sort()) {
    const changes = byTracker.get(slug)!;
    const trackerDir = join(root, 'trackers', slug);
    const prefix = `trackers/${slug}/data-${locale}/`;
    const files = changes.map((c) => c.path.slice(prefix.length)).sort();
    const problems = files.flatMap((rel) => validateTranslatedFile(trackerDir, locale, rel));
    if (problems.length) {
      undo(root, git, changes);
      report.rejected.push({ slug, files, problems });
      continue;
    }
    const hashes = readHashes(trackerDir);
    const entry = (hashes.locales[locale] ??= { hashes: {} });
    for (const rel of files) {
      const h = currentTranslationHash(trackerDir, locale, rel);
      if (h) entry.hashes[rel] = h;
    }
    entry.lastTranslated = now;
    writeHashes(trackerDir, hashes);
    report.published.push({ slug, files });
    report.stage.push(...files.map((rel) => prefix + rel), `trackers/${slug}/${HASHES_FILE}`);
  }
  return report;
}

export interface Verdict {
  ok: boolean;
  reason: string;
}

/**
 * Whether the job should be red. A rejected tracker is a failure even when
 * others were published — that is what makes it visible; so is a run that had
 * work to do and published nothing, which is how the job used to finish green.
 */
export function gateVerdict(
  report: Pick<RunReport, 'published' | 'rejected'>,
  pendingBefore: number,
  pushed: boolean,
  /** Strings the run added to the translation memory (scripts/translate/). */
  memoryAdded = 0,
): Verdict {
  const n = report.published.length;
  if ((n > 0 || memoryAdded > 0) && !pushed) {
    return { ok: false, reason: `${n} tracker(s) validated and ${memoryAdded} string(s) translated but the commit was not pushed` };
  }
  if (report.rejected.length > 0) {
    const names = report.rejected.map((r) => r.slug).join(', ');
    return { ok: false, reason: `${report.rejected.length} tracker(s) rejected by validation (${names}); ${n} published` };
  }
  // A run whose strings only partly cover its files still made progress: the
  // memory is committed and the next run finishes those files. A run that
  // neither published a file nor added a string did nothing.
  if (pendingBefore > 0 && n === 0 && memoryAdded === 0) {
    return { ok: false, reason: `${pendingBefore} file(s) were pending and nothing was published or translated` };
  }
  const parts = [n > 0 ? `${n} tracker(s) published` : '', memoryAdded > 0 ? `${memoryAdded} string(s) added to the translation memory` : ''].filter(Boolean);
  return { ok: true, reason: parts.length ? parts.join('; ') : 'nothing pending' };
}

export function reportMarkdown(report: RunReport): string[] {
  const lines = [
    `### Validation (${report.locale})`,
    '',
    `- Published: **${report.published.length}** tracker(s), ${report.published.reduce((s, t) => s + t.files.length, 0)} file(s)`,
    `- Rejected: **${report.rejected.length}** tracker(s)`,
    `- Out-of-scope changes undone: ${report.outOfScope.length}`,
    '',
  ];
  if (report.published.length) {
    lines.push('| Published | Files |', '|---|---|');
    for (const t of report.published) lines.push(`| ${t.slug} | ${t.files.join(', ')} |`);
    lines.push('');
  }
  if (report.rejected.length) {
    lines.push('| Rejected | Problems |', '|---|---|');
    for (const t of report.rejected) lines.push(`| ${t.slug} | ${t.problems.map((p) => p.replace(/\|/g, '\\|')).join('<br>')} |`);
    lines.push('');
  }
  if (report.outOfScope.length) {
    lines.push('Undone (outside `data-' + report.locale + '/`): ' + report.outOfScope.slice(0, 20).map((p) => `\`${p}\``).join(', '));
    lines.push('');
  }
  return lines;
}
