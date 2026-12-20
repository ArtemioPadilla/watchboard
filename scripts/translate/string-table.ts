/**
 * string-table.ts — translate tracker data as a table of distinct strings with
 * a translation memory, instead of asking the model to rewrite whole files.
 *
 * Why (measured 2026-12-11): a `translate-data.yml` run committed about three
 * files (one tracker) while 9,837 files were pending per locale. The agent
 * spent its 50 turns reading and writing whole JSON files with tools — every
 * id, date, URL and source object went through the model and back, and a
 * single wrong byte in any of them cost the whole tracker. At that rate the
 * backlog never clears.
 *
 * Now the deterministic side does everything except the translating:
 *
 * 1. `buildStringTable` walks the pending English files (the same files and
 *    fields `scripts/lib/translation-run.ts` plans and validates) in priority
 *    order, collects every translatable string, drops the ones the memory
 *    already holds, deduplicates the rest and cuts them into chunks sized to
 *    what one model reply can carry.
 * 2. The model reads a chunk (`[{id, f, text}]`) and writes one JSON object
 *    `{id: translation}` with one Write call. `checkResponse` accepts or
 *    rejects every entry; accepted ones go into the memory, keyed by sha256 of
 *    the English string.
 * 3. `materialise` writes back every pending file whose strings are now all in
 *    the memory: the English file's own text with only the translatable string
 *    tokens replaced, so every other byte is the English byte. The existing
 *    per-tracker validation and hash recording (`processRun`) then runs
 *    unchanged on those files.
 *
 * Priority (what a reader sees first, `priority.ts`): tiers across all
 * trackers — front (meta + kpis), events of the last 7 days, digests of the
 * last 14 days, then the backlog — and within a tier Mexico, Latin America,
 * then the rest by traffic and activity index. Serving is per file since
 * #591, so the meta of the 60th tracker is worth more than the 300th-oldest
 * partition of the first one; that is why the order is tier-major rather
 * than tracker-major.
 *
 * Pure apart from the `*FromDisk` helpers at the bottom.
 */
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { parseLocated, applyEdits, type JsonNode, type TextEdit } from '../lib/json-splice.js';
import { findUntranslated, LOCALES, type CheckedLocale } from '../check-translations.js';
import { computeActivity, countKpiDeltas } from '../../src/lib/activity-index.js';
import { compareDigests, compareToSource, currentTranslationHash, FIELD_SPECS, readHashes, specKeyFor } from '../lib/translation-run.js';
import { spliceTranslation, translatableStrings } from '../../src/lib/locale-data.js';
import { priorityOf, type Priority } from './priority.js';

export const sha256 = (s: string): string => createHash('sha256').update(s).digest('hex');

// ── Strings in a file ─────────────────────────────────────────────────────

/** `[].sideA.text`-style pattern of a child, as `compareToSource` builds it. */
function childPattern(parent: string, key: string | null): string {
  if (key === null) return `${parent}[]`;
  return parent ? `${parent}.${key}` : key;
}

export interface FoundString {
  /** Spec pattern, e.g. `[].events[].title`. */
  pattern: string;
  /** Index of the root array item it sits in (digests: entry index), or -1. */
  rootIndex: number;
  value: string;
}

/**
 * Every string at a translatable pattern, in document order. Non-strings and
 * empty strings are not translatable text and are skipped (the validator
 * accepts them copied).
 */
export function collectStrings(data: unknown, patterns: string[]): FoundString[] {
  const wanted = new Set(patterns);
  const out: FoundString[] = [];
  const walk = (node: unknown, pattern: string, rootIndex: number, depth: number): void => {
    if (wanted.has(pattern) && typeof node === 'string') {
      if (node.trim() !== '') out.push({ pattern, rootIndex, value: node });
      return;
    }
    if (Array.isArray(node)) {
      node.forEach((v, i) => walk(v, childPattern(pattern, null), depth === 0 ? i : rootIndex, depth + 1));
    } else if (node && typeof node === 'object') {
      for (const [k, v] of Object.entries(node)) walk(v, childPattern(pattern, k), rootIndex, depth + 1);
    }
  };
  walk(data, '', -1, 0);
  return out;
}

/**
 * Strings that need no translation and never go to the model: no letter at
 * all ("—", "1,200", "2026-12-01") or a bare URL. They map to themselves.
 */
export function isIdentityString(s: string): boolean {
  const t = s.trim();
  return !/\p{L}/u.test(t) || /^https?:\/\/\S+$/.test(t);
}

// ── Translation memory ────────────────────────────────────────────────────

export interface MemoryEntry {
  /** The translation. */
  t: string;
  /** Day it was accepted (YYYY-MM-DD). */
  d: string;
}

export interface Memory {
  version: 1;
  locale: string;
  /** sha256 hex of the English string → its accepted translation. */
  entries: Record<string, MemoryEntry>;
}

export const emptyMemory = (locale: string): Memory => ({ version: 1, locale, entries: {} });

export function parseMemory(text: string, locale: string): Memory {
  const raw = JSON.parse(text) as Partial<Memory>;
  if (raw.version !== 1 || raw.locale !== locale || !raw.entries || typeof raw.entries !== 'object') {
    throw new Error(`translation memory: expected version 1 for locale ${locale}`);
  }
  const entries: Record<string, MemoryEntry> = {};
  for (const [k, v] of Object.entries(raw.entries)) {
    if (/^[0-9a-f]{64}$/.test(k) && v && typeof v.t === 'string' && typeof v.d === 'string') entries[k] = { t: v.t, d: v.d };
  }
  return { version: 1, locale, entries };
}

/**
 * One entry per line, keys sorted: a run that adds 2,000 strings is a
 * 2,000-line diff, not a rewrite of the file. Still plain JSON.
 */
export function serializeMemory(m: Memory): string {
  const keys = Object.keys(m.entries).sort();
  const lines = keys.map((k, i) => `    ${JSON.stringify(k)}: ${JSON.stringify({ t: m.entries[k].t, d: m.entries[k].d })}${i < keys.length - 1 ? ',' : ''}`);
  return `{\n  "version": 1,\n  "locale": ${JSON.stringify(m.locale)},\n  "entries": {\n${lines.join('\n')}${lines.length ? '\n' : ''}  }\n}\n`;
}

/** The translation of `english`, from the memory or because it needs none. */
export function lookup(m: Memory, english: string): string | undefined {
  if (isIdentityString(english)) return english;
  return m.entries[sha256(english)]?.t;
}

// ── Priority ──────────────────────────────────────────────────────────────
// The order lives in priority.ts: front (meta + kpis), events of the last 7
// days, digests of the last 14, then the backlog; Mexico and Latin America
// first inside each tier.
export { TIERS, RECENT_EVENT_DAYS, RECENT_DIGEST_DAYS } from './priority.js';

const DAY_MS = 86_400_000;

// ── The table ─────────────────────────────────────────────────────────────

export interface PendingFile {
  slug: string;
  /** Relative to `data/`. */
  rel: string;
  /** Spec patterns of its translatable fields. */
  patterns: string[];
  /** The English file's parsed content. */
  data: unknown;
  /** No locale file exists yet (never made, or purged): goes before a stale one in the front tier. */
  missing?: boolean;
}

export interface TableItem {
  /** Short id the model sees, unique within the run (`s1`, `s2`, …). */
  id: string;
  /** sha256 of `text`: the memory key. */
  hash: string;
  /** Field hint: `kpis.json [].label`. */
  f: string;
  text: string;
  tier: number;
  /** `slug/rel` of the first (highest-priority) place the string occurs; reporting only, never sent to the model. */
  src?: string;
  /**
   * A text longer than `SEGMENT_MAX` goes to the model in parts (`s12.1`,
   * `s12.2`, …), each on its own line, joined back with the English
   * separator after each part. Claude Code's Read tool cuts lines at 2,000
   * characters, and 928 strings of the corpus are longer (2.3 M characters,
   * the longest 17 k): sent whole, the model would see half a text and
   * return half a translation that no check could tell from a short one.
   */
  parts?: Array<{ id: string; text: string; sep: string }>;
}

/** Longest text sent as one line (JSON-escaped length), safely under the Read tool's 2,000-character line cut. */
export const SEGMENT_MAX = 1500;

/**
 * Split at sentence ends (else at a space, else hard) into parts whose
 * JSON-escaped length is ≤ max. `sep` is the whitespace that followed the
 * part in the English, so joining parts and seps gives the text back.
 */
export function splitLong(text: string, max = SEGMENT_MAX): Array<{ text: string; sep: string }> {
  const len = (t: string) => JSON.stringify(t).length - 2;
  if (len(text) <= max) return [{ text, sep: '' }];
  const out: Array<{ text: string; sep: string }> = [];
  let rest = text;
  while (len(rest) > max) {
    // Largest prefix within max, measured escaped.
    let cut = Math.min(rest.length, max);
    while (cut > 1 && len(rest.slice(0, cut)) > max) cut--;
    // Never between the two halves of a surrogate pair.
    if (cut < rest.length && /[\uD800-\uDBFF]/.test(rest[cut - 1])) cut--;
    const window = rest.slice(0, cut);
    let at = -1;
    const sentence = /[.!?…;:](?:["'”’)\]]*)(\s+)/g;
    for (let m; (m = sentence.exec(window)); ) if (m.index + m[0].length - m[1].length > max / 3) at = m.index + m[0].length - m[1].length;
    if (at < 0) {
      const space = window.lastIndexOf(' ');
      at = space > max / 3 ? space : cut;
    }
    const ws = /^\s*/.exec(rest.slice(at))![0];
    out.push({ text: rest.slice(0, at), sep: ws });
    rest = rest.slice(at + ws.length);
  }
  out.push({ text: rest, sep: '' });
  return out;
}

export interface StringTable {
  /** Chunks to send, each within `maxChars` of English text (one oversize string may sit alone). */
  chunks: TableItem[][];
  stats: TableStats;
}

export interface TableStats {
  pendingFiles: number;
  pendingTrackers: number;
  /** Translatable string occurrences in the pending files. */
  strings: number;
  /** Occurrences that need no model (identity) or are already in the memory. */
  memoryHits: number;
  /** Distinct strings still to translate, and their English characters. */
  distinct: number;
  distinctChars: number;
  /** What this run sends. */
  queued: number;
  queuedChars: number;
  /** Distinct strings and chars to translate per tier. */
  byTier: Record<number, { distinct: number; chars: number }>;
  /** Distinct strings and chars this run sends, per tier. */
  queuedByTier: Record<number, { distinct: number; chars: number }>;
}

/**
 * Order every pending string, drop memory hits, deduplicate (the first —
 * highest-priority — occurrence wins) and cut into chunks.
 *
 * `trackerRank` maps slug → position (0 = most visible). `priority` is the
 * order of a string (default `priorityOf`); the simulation passes the old one
 * to compare. `maxTier` stops the run at that priority tier: the daily small
 * run (translate-data.yml) sends tiers 1–3 only, so it never spends quota on
 * the backlog; the stats still count every tier.
 */
export function buildStringTable(opts: {
  files: PendingFile[];
  trackerRank: Map<string, number>;
  memory: Memory;
  now: number;
  maxChars: number;
  maxChunks: number;
  priority?: (file: PendingFile, rootIndex: number, now: number) => Priority;
  maxTier?: number;
}): StringTable {
  const { files, trackerRank, memory, now, maxChars, maxChunks } = opts;
  const maxTier = opts.maxTier ?? Infinity;
  const priority = opts.priority ?? priorityOf;
  type Occ = { s: FoundString; file: PendingFile; tier: number; group: number; sub: number; rank: number; fileOrder: number; order: number };
  const occs: Occ[] = [];
  files.forEach((file, fileOrder) => {
    collectStrings(file.data, file.patterns).forEach((s, order) => {
      const { tier, group, sub } = priority(file, s.rootIndex, now);
      occs.push({ s, file, tier, group, sub, rank: trackerRank.get(file.slug) ?? Number.MAX_SAFE_INTEGER, fileOrder, order });
    });
  });
  occs.sort((a, b) => a.tier - b.tier || a.group - b.group || a.rank - b.rank || a.sub - b.sub || a.fileOrder - b.fileOrder || a.order - b.order);

  const seen = new Set<string>();
  const ordered: TableItem[] = [];
  let memoryHits = 0;
  const byTier: TableStats['byTier'] = {};
  for (const o of occs) {
    const text = o.s.value;
    if (lookup(memory, text) !== undefined) {
      memoryHits++;
      continue;
    }
    const hash = sha256(text);
    if (seen.has(hash)) continue;
    seen.add(hash);
    const t = (byTier[o.tier] ??= { distinct: 0, chars: 0 });
    t.distinct++;
    t.chars += text.length;
    const specFile = o.file.rel.startsWith('events/') ? 'events' : o.file.rel;
    ordered.push({ id: '', hash, f: `${specFile} ${o.s.pattern}`, text, tier: o.tier, src: `${o.file.slug}/${o.file.rel}` });
  }

  const chunks: TableItem[][] = [];
  let current: TableItem[] = [];
  let chars = 0;
  let n = 0;
  for (const item of ordered) {
    // `ordered` is tier-major, so the first string past maxTier ends the run.
    if (item.tier > maxTier) break;
    if (current.length && chars + item.text.length > maxChars) {
      chunks.push(current);
      current = [];
      chars = 0;
      if (chunks.length >= maxChunks) break;
    }
    item.id = `s${++n}`;
    const segs = splitLong(item.text);
    if (segs.length > 1) item.parts = segs.map((p, k) => ({ id: `${item.id}.${k + 1}`, text: p.text, sep: p.sep }));
    current.push(item);
    chars += item.text.length;
  }
  if (current.length && chunks.length < maxChunks) chunks.push(current);

  const queued = chunks.reduce((s, c) => s + c.length, 0);
  const queuedByTier: TableStats['queuedByTier'] = {};
  for (const item of chunks.flat()) {
    const t = (queuedByTier[item.tier] ??= { distinct: 0, chars: 0 });
    t.distinct++;
    t.chars += item.text.length;
  }
  return {
    chunks,
    stats: {
      pendingFiles: files.length,
      pendingTrackers: new Set(files.map((f) => f.slug)).size,
      strings: occs.length,
      memoryHits,
      distinct: ordered.length,
      distinctChars: ordered.reduce((s, i) => s + i.text.length, 0),
      queued,
      queuedChars: chunks.reduce((s, c) => s + c.reduce((x, i) => x + i.text.length, 0), 0),
      byTier,
      queuedByTier,
    },
  };
}

/** What the model reads: compact, one item per line. */
export function chunkInputText(chunk: TableItem[]): string {
  const lines = chunk.flatMap((i) =>
    i.parts ? i.parts.map((p, k) => JSON.stringify({ id: p.id, f: `${i.f} (part ${k + 1} of ${i.parts!.length})`, text: p.text })) : [JSON.stringify({ id: i.id, f: i.f, text: i.text })],
  );
  return '[\n' + lines.join(',\n') + '\n]\n';
}

// ── Checking the model's reply ────────────────────────────────────────────

const TAG = /<[^>]+>/g;
const URL = /https?:\/\/[^\s"'<>)]+/g;
const BRACE = /\{[A-Za-z0-9_]+\}/g;

function multiset(s: string, re: RegExp): string {
  return (s.match(re) ?? []).sort().join('\u0000');
}

function digits(s: string): string {
  return (s.match(/\d/g) ?? []).sort().join('');
}

/**
 * Why `translation` of `english` cannot be accepted, or null when it can.
 * Fields are the spec patterns it occurs under (operationName is exempt from
 * the English checks, as in scripts/check-translations.ts).
 */
export function rejectReason(english: string, translation: unknown, locale: string, checkEnglish = true): string | null {
  if (typeof translation !== 'string') return 'not a string';
  if (translation.trim() === '') return 'empty';
  if (multiset(english, TAG) !== multiset(translation, TAG)) return 'HTML tags changed';
  if (multiset(english, URL) !== multiset(translation, URL)) return 'URLs changed';
  if (multiset(english, BRACE) !== multiset(translation, BRACE)) return 'placeholders changed';
  if (translation.length > english.length * 3 + 40) return 'much longer than the English';
  if (checkEnglish && (LOCALES as readonly string[]).includes(locale)) {
    // The same rules scripts/check-translations.ts applies to the published
    // files, so nothing accepted here can fail that check later.
    const found = findUntranslated({ v: english }, { v: translation }, ['v'], locale as CheckedLocale);
    if (found.length) return found[0].reason;
  }
  return null;
}

/**
 * `rejectReason` for one part of a split string. A part may come back
 * identical to its English when it is only names: the long `footerNote`s are
 * "Data sourced from …" followed by 1,500 characters of outlet names, and the
 * second part ("Informador, López-Dóriga Digital, Nación321, …") is the same
 * in every language. Rejected as "identical to the English", it kept the
 * whole meta.json of sheinbaum-presidency, trump-presidencies,
 * world-cup-2026 and sinaloa-fragmentation from ever being written (runs of
 * 2026-12-14 to 12-17), so their `/es/` heroes stayed English. A copied part
 * is still rejected when it reads as English, and the joined text goes
 * through the full check, identical-to-English included, afterwards.
 */
export function partRejectReason(english: string, translation: unknown, locale: string, checkEnglish = true): string | null {
  const reason = rejectReason(english, translation, locale, checkEnglish);
  return reason === 'identical to the English' ? null : reason;
}

export interface ResponseCheck {
  accepted: Array<{ item: TableItem; translation: string }>;
  rejected: Array<{ id: string; reason: string; text: string }>;
  /** Ids the reply left out: they stay pending. */
  missing: string[];
  /** Keys in the reply that were not asked for: ignored. */
  unknown: string[];
  /** Accepted, but the digits differ (a format change is fine, a figure change is not): reported only. */
  digitWarnings: string[];
}

export function checkResponse(chunk: TableItem[], reply: unknown, locale: string): ResponseCheck {
  const out: ResponseCheck = { accepted: [], rejected: [], missing: [], unknown: [], digitWarnings: [] };
  if (!reply || typeof reply !== 'object' || Array.isArray(reply)) {
    out.missing = chunk.map((i) => i.id);
    return out;
  }
  const r = reply as Record<string, unknown>;
  const ids = new Set(chunk.flatMap((i) => (i.parts ? i.parts.map((p) => p.id) : [i.id])));
  out.unknown = Object.keys(r).filter((k) => !ids.has(k));
  for (const item of chunk) {
    const checkEnglish = !item.f.endsWith(' operationName');
    let tr: unknown;
    if (item.parts) {
      // Every part, each checked on its own, then the joined whole.
      const absent = item.parts.filter((p) => !(p.id in r)).map((p) => p.id);
      if (absent.length) {
        out.missing.push(...absent);
        continue;
      }
      const bad = item.parts.map((p) => ({ p, reason: partRejectReason(p.text, r[p.id], locale, checkEnglish) })).find((x) => x.reason);
      if (bad) {
        out.rejected.push({ id: bad.p.id, reason: bad.reason!, text: bad.p.text.slice(0, 80) });
        continue;
      }
      tr = item.parts.map((p) => (r[p.id] as string).trim() + p.sep).join('');
    } else {
      if (!(item.id in r)) {
        out.missing.push(item.id);
        continue;
      }
      tr = r[item.id];
    }
    const reason = rejectReason(item.text, tr, locale, checkEnglish);
    if (reason) {
      out.rejected.push({ id: item.id, reason, text: item.text.slice(0, 80) });
      continue;
    }
    if (digits(item.text) !== digits(tr as string)) out.digitWarnings.push(item.id);
    out.accepted.push({ item, translation: tr as string });
  }
  return out;
}

/** Add accepted translations to the memory. Returns how many keys were new or changed. */
export function remember(m: Memory, accepted: ResponseCheck['accepted'], day: string): number {
  let n = 0;
  for (const { item, translation } of accepted) {
    const prev = m.entries[item.hash];
    if (prev?.t === translation) continue;
    m.entries[item.hash] = { t: translation, d: day };
    n++;
  }
  return n;
}

// ── Writing the locale file ───────────────────────────────────────────────

export interface Materialised {
  text: string;
  /** Digests only: entries kept (a newest-first prefix). */
  entries?: number;
}

/**
 * The locale file for `englishText`, or null while any of its strings is
 * missing from the memory. The English text is kept byte for byte except the
 * tokens of translatable strings; `digests.json` may come out as the longest
 * newest-first prefix of fully translated entries (≥ 1), which is what
 * `compareDigests` and the per-file serving of #591 accept.
 */
/** Translation of the English string at concrete path `at` (`[3].label`), or undefined. */
export type Lookup = (english: string, at: string) => string | undefined;

export function materialise(rel: string, englishText: string, patterns: string[], source: Memory | Lookup): Materialised | null {
  const find: Lookup = typeof source === 'function' ? source : (english) => lookup(source, english);
  const root = parseLocated(englishText);
  const wanted = new Set(patterns);
  const edits: TextEdit[] = [];
  /** Root item index of the first string with no translation, or -1 when none (or not in an array). */
  let firstMissingRoot = Number.POSITIVE_INFINITY;
  let missingOutsideArray = false;

  const walk = (node: JsonNode, pattern: string, rootIndex: number, depth: number, at = ''): void => {
    if (node.kind === 'scalar') {
      if (wanted.has(pattern) && typeof node.value === 'string' && node.value.trim() !== '') {
        const t = find(node.value, at);
        if (t === undefined) {
          if (rootIndex < 0) missingOutsideArray = true;
          else firstMissingRoot = Math.min(firstMissingRoot, rootIndex);
        } else if (t !== node.value) {
          edits.push({ start: node.start, end: node.end, text: JSON.stringify(t), rootIndex } as TextEdit & { rootIndex: number });
        }
      }
      return;
    }
    if (node.kind === 'array') {
      node.items.forEach((it, i) => walk(it, childPattern(pattern, null), depth === 0 ? i : rootIndex, depth + 1, `${at}[${i}]`));
      return;
    }
    for (const p of node.props) walk(p.value, childPattern(pattern, p.key), rootIndex, depth + 1, at ? `${at}.${p.key}` : p.key);
  };
  walk(root, '', -1, 0);

  if (missingOutsideArray) return null;
  if (firstMissingRoot === Number.POSITIVE_INFINITY) return { text: applyEdits(englishText, edits) };
  if (rel !== 'digests.json' || root.kind !== 'array' || firstMissingRoot === 0) return null;

  // Digests: keep entries [0, k), drop the rest (and the comma before them).
  const k = firstMissingRoot;
  const kept = edits.filter((e) => (e as TextEdit & { rootIndex: number }).rootIndex < k);
  const lastKept = root.items[k - 1];
  const lastAll = root.items[root.items.length - 1];
  const cut: TextEdit = { start: lastKept.end, end: lastAll.end, text: '' };
  return { text: applyEdits(englishText, [...kept, cut]), entries: k };
}

// ── Seeding from published translations ───────────────────────────────────

/**
 * (English, translation) pairs of a validated locale file, walking both trees
 * together. `translated` has the English shape (digests: a prefix of it).
 */
export function pairStrings(english: unknown, translated: unknown, patterns: string[]): Array<{ en: string; tr: string; pattern: string }> {
  const wanted = new Set(patterns);
  const out: Array<{ en: string; tr: string; pattern: string }> = [];
  const walk = (en: unknown, tr: unknown, pattern: string): void => {
    if (wanted.has(pattern)) {
      if (typeof en === 'string' && typeof tr === 'string' && en.trim() !== '' && tr.trim() !== '') out.push({ en, tr, pattern });
      return;
    }
    if (Array.isArray(en) && Array.isArray(tr)) {
      for (let i = 0; i < Math.min(en.length, tr.length); i++) walk(en[i], tr[i], childPattern(pattern, null));
    } else if (en && tr && typeof en === 'object' && typeof tr === 'object' && !Array.isArray(en) && !Array.isArray(tr)) {
      for (const [k, v] of Object.entries(en)) walk(v, (tr as Record<string, unknown>)[k], childPattern(pattern, k));
    }
  };
  walk(english, translated, '');
  return out;
}

/**
 * Put into the memory the strings of every locale file that is a current,
 * valid translation: its recorded hash is the sha256 of the English file as
 * it is now, and it matches the English structure. Those are the files the
 * per-file prompt wrote (fr had 135 on 2026-12-14). Without this, a KPI value
 * changing tomorrow would send every label of that file back to the model.
 * Pairs that would fail the reply checks are not taken. Returns how many
 * entries were added.
 */
export function harvestCurrent(trackersDir: string, slugs: string[], m: Memory): number {
  let added = 0;
  for (const slug of slugs) {
    const dir = join(trackersDir, slug);
    const entry = readHashes(dir).locales[m.locale];
    if (!entry) continue;
    const day = (entry.lastTranslated ?? '').slice(0, 10) || 'unknown';
    for (const [rel, hash] of Object.entries(entry.hashes)) {
      const spec = specKeyFor(rel);
      const enPath = join(dir, 'data', rel);
      const trPath = join(dir, `data-${m.locale}`, rel);
      if (!spec || !existsSync(enPath) || !existsSync(trPath)) continue;
      if (currentTranslationHash(dir, m.locale, rel) !== hash) continue;
      let en: unknown;
      let tr: unknown;
      try {
        en = JSON.parse(readFileSync(enPath, 'utf8'));
        tr = JSON.parse(readFileSync(trPath, 'utf8'));
      } catch {
        continue;
      }
      // Today's English with the translation's strings: the pairs are the
      // same, and a value that moved since does not hide them.
      const spliced = spliceTranslation(rel, en, tr);
      if (spliced === null) continue;
      const patterns = FIELD_SPECS[spec].map((f) => f.path);
      const problems = spec === 'digests.json' ? compareDigests(en, spliced, patterns) : compareToSource(en, spliced, patterns);
      if (problems.length) continue;
      for (const p of pairStrings(en, spliced, patterns)) {
        if (isIdentityString(p.en)) continue;
        const key = sha256(p.en);
        if (m.entries[key]) continue;
        if (rejectReason(p.en, p.tr, m.locale, p.pattern !== 'operationName')) continue;
        m.entries[key] = { t: p.tr, d: day };
        added++;
      }
    }
  }
  return added;
}

/**
 * The locale file brought up to today's English without a model: the English
 * text with the translation's strings at the same paths, every other byte the
 * English byte (digests: the same newest-first prefix). Null when the
 * translation does not cover today's English text (its recorded projection
 * no longer matches) — that file is pending, not stale. Used by the
 * write-back for files a value, date or tier edit left behind.
 */
export function resyncedLocaleText(rel: string, englishText: string, localeData: unknown): string | null {
  const spec = specKeyFor(rel);
  if (!spec) return null;
  const patterns = FIELD_SPECS[spec].map((f) => f.path);
  const byPath = new Map(translatableStrings(localeData, patterns));
  const res = materialise(rel, englishText, patterns, (_en, at) => byPath.get(at));
  if (!res) return null;
  if (rel === 'digests.json' && Array.isArray(localeData) && res.entries !== undefined && res.entries !== localeData.length) return null;
  return res.text;
}

// ── Disk helpers ──────────────────────────────────────────────────────────

/** Visibility rank of each tracker: activity index, highest first; archived after active; slug breaks ties. */
export function rankTrackers(trackersDir: string, slugs: string[], now: number): Map<string, number> {
  const scored = slugs.map((slug) => {
    const dir = join(trackersDir, slug);
    const read = (p: string): unknown => {
      try {
        return JSON.parse(readFileSync(join(dir, p), 'utf8'));
      } catch {
        return undefined;
      }
    };
    const cfg = (read('tracker.json') ?? {}) as { status?: string; temporal?: string; updateIntervalDays?: number };
    const meta = (read('data/meta.json') ?? {}) as { breaking?: boolean; lastUpdated?: string };
    const digests = (read('data/digests.json') ?? []) as Array<{ date?: string; sectionsUpdated?: unknown[] }>;
    const kpis = read('data/kpis.json');
    const events: Array<{ date: string; sources?: { tier: number }[] }> = [];
    const evDir = join(dir, 'data', 'events');
    if (existsSync(evDir)) {
      // Only partitions inside the widest activity window matter; reading
      // all of them for every tracker would read the whole corpus twice.
      const cutoff = new Date(now - 120 * DAY_MS).toISOString().slice(0, 10);
      for (const f of readdirSync(evDir)) {
        const date = f.replace(/\.json$/, '');
        if (date < cutoff) continue;
        const list = read(`data/events/${f}`);
        if (Array.isArray(list)) for (const e of list) events.push({ date, sources: Array.isArray(e?.sources) ? e.sources : undefined });
      }
    }
    const score = computeActivity(
      {
        events,
        breaking: meta.breaking,
        lastUpdated: meta.lastUpdated ?? null,
        sectionsUpdatedCount: Array.isArray(digests) ? (digests[0]?.sectionsUpdated?.length ?? 0) : 0,
        kpiDeltaCount: countKpiDeltas(Array.isArray(kpis) ? kpis : []),
        latestDigestDate: Array.isArray(digests) ? (digests[0]?.date ?? null) : null,
        temporal: cfg.temporal,
        updateIntervalDays: cfg.updateIntervalDays,
      },
      new Date(now),
    ).score;
    return { slug, score, archived: cfg.status === 'archived' };
  });
  scored.sort((a, b) => Number(a.archived) - Number(b.archived) || b.score - a.score || a.slug.localeCompare(b.slug));
  return new Map(scored.map((s, i) => [s.slug, i]));
}

/**
 * Where the memory lives: `i18n/memory/{locale}.json` at the repo root.
 *
 * Not under `trackers/`: several scripts treat every directory there as a
 * tracker (validate-tracker-data, ensure-digests, generate-health,
 * dedupe-event-ids), and tests/ci/shock-templates.test.ts fails on any
 * `trackers/_*` directory.
 */
export const MEMORY_DIR = 'i18n/memory';
export const memoryPath = (root: string, locale: string): string => join(root, MEMORY_DIR, `${locale}.json`);

export function readMemory(root: string, locale: string): Memory {
  const p = memoryPath(root, locale);
  return existsSync(p) ? parseMemory(readFileSync(p, 'utf8'), locale) : emptyMemory(locale);
}
