#!/usr/bin/env tsx
/**
 * fix-event-lint.ts — deterministic fixes for the lint errors a machine can
 * settle without judgement (2026-12-19 data audit, step 6 item 5).
 *
 * In the 14 days before the audit, `lint-new-events.ts` reported 33 errors;
 * 24 of them had exactly one right answer and still reached `main`:
 *
 *   year       `year: "2026"` (or "Dec 2026") in a daily partition → the
 *              partition's own day ("Dec 6, 2026"). Only when the bare year
 *              (and month, if given) agree with the partition: a year that
 *              disagrees is a real question, left to the linter.
 *   thumbnail  `media[].thumbnail` equal to the item's own URL or to one of
 *              the event's source URLs → the thumbnail is dropped and the
 *              link kept. Surfaces already ignore such a thumbnail
 *              (`usableMedia`), so this only removes the false promise.
 *   digests    the same "nothing new" digest written night after night
 *              (quebec-independence: four in a row) → only the newest is
 *              kept. A digest is "quiet" when it updated no events and says
 *              no new development was found; two quiet digests are the
 *              same when their words overlap by `DIGEST_SIMILARITY`
 *              (figures folded, so an advancing day counter does not make
 *              them different) and they are at most 30 days apart.
 *   internal-text  a pipeline note in an event's public `detail` or
 *              `summary` ("The article could not be opened (HTTP 403), so…",
 *              ", per a feed summary", "by this job", "Watchboard could
 *              not…") → the sentence or clause moves to `confidenceReason`
 *              (scripts/lib/internal-text.ts). Only when unambiguous: a
 *              sentence that also states a figure, or a title, is left to the
 *              linter (2026-12-20 audit: 178 of 435 December files).
 *   headline   `heroHeadline` of meta.json typed in capitals → sentence case
 *              (`sentenceCase`, with the corpus as evidence of which words
 *              are names). Two topics opened in capitals for days in December
 *              2026: a run copies the style of the headline it replaces.
 *   style      a title that ends in ", Al Jazeera reports" with that outlet
 *              under it, "Zelenskyy", "linked to trial" → the house's form
 *              (scripts/lib/house-style.ts); the hero headline and summary too.
 *   era        an event of timeline.json filed under an era whose years are not
 *              its own → the era that has them (scripts/lib/timeline-eras.ts;
 *              validate-tracker-data fails on it).
 *   stray      a non-JSON file anywhere under the tracker's `data/` or
 *              `data-<locale>/` (an editor's `2026-12-14.json.new`, a
 *              script an agent left next to the data), or a symbolic link
 *              there → deleted. `.gitkeep` is kept
 *              (`scripts/lib/stray-data-files.ts`).
 *
 * Edits are spliced (`scripts/lib/json-splice.ts`): the diff shows only the
 * changed tokens whatever the file's layout.
 *
 * Usage:
 *   npx tsx scripts/fix-event-lint.ts --dry-run [--tracker <slug>[,<slug>]] [--since YYYY-MM-DD] [--json | --list]
 *   npx tsx scripts/fix-event-lint.ts                 # write
 *   --since limits the year and thumbnail fixes to partitions on or after
 *   the date (digests and stray files are always checked);
 *   --thumbnails-since limits only the thumbnail fix. The one-off corpus run
 *   used `--thumbnails-since 2026-11-19`: the 3,700 older page-URL
 *   thumbnails are already dropped by every surface (`usableMedia`), so
 *   deleting them changes nothing a reader sees and would only collide with
 *   the media work in flight.
 */
import { readFileSync, writeFileSync, readdirSync, existsSync, unlinkSync } from 'node:fs';
import { join, resolve, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { normalizeUrl } from './lib/event-lint';
import { majorOutletForName } from '../src/lib/source-tiers';
import { readerDigestText } from '../src/lib/digest-text';
import { houseEnglish, withoutOutletTail } from './lib/house-style';
import { cleanEventText } from './lib/internal-text';
import { strayDataFiles } from './lib/stray-data-files';
import { moveStrays, type Era } from './lib/timeline-eras';
import { isAllCaps, loadCaseLexicon, sentenceCase, type CaseLexicon } from './lib/video-caption';
import { appendProp, parseLocated, prop, removeProp, replaceValue, spliceOrStringify, type JsonNode, type TextEdit } from './lib/json-splice';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const MONTH_NAMES = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

export type FixKind = 'year' | 'thumbnail' | 'digest' | 'stray' | 'internal-text' | 'headline' | 'style' | 'era';

export interface LintFix {
  kind: FixKind;
  tracker: string;
  file: string;
  id: string;
  detail: string;
}

/** "Dec 6, 2026" for 2026-12-06. */
export function formatPartitionDate(iso: string): string {
  const [y, m, d] = iso.split('-').map(Number);
  return `${MONTH_NAMES[m - 1]} ${d}, ${y}`;
}

/**
 * The year an imprecise `year` should become, or null to leave it alone.
 * Fixes "2026" and "Dec 2026" / "December 2026" when they agree with the
 * partition date; anything already day-precise, or disagreeing, is untouched.
 */
export function fixedYear(year: unknown, partition: string): string | null {
  if (typeof year !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(partition)) return null;
  const y = year.trim();
  const [py, pm] = partition.split('-').map(Number);
  if (/^\d{4}$/.test(y)) return Number(y) === py ? formatPartitionDate(partition) : null;
  const months = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
  const dayOnly = y.match(/^(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)\s+(\d{1,2})$/i);
  if (dayOnly) {
    const month = months.indexOf(dayOnly[1].slice(0, 3).toLowerCase()) + 1;
    // The day may be the day before the file (a late report filed the next morning). The year is the partition's.
    return month === pm ? `${dayOnly[1][0].toUpperCase()}${dayOnly[1].slice(1, 3).toLowerCase()} ${Number(dayOnly[2])}, ${py}` : null;
  }
  const range = y.match(/^(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)\s+(\d{1,2})\s*[–-]\s*(\d{1,2})$/i);
  if (range) {
    const month = months.indexOf(range[1].slice(0, 3).toLowerCase()) + 1;
    return month === pm ? `${range[1][0].toUpperCase()}${range[1].slice(1, 3).toLowerCase()} ${Number(range[2])}–${Number(range[3])}, ${py}` : null;
  }
  const m = y.match(/^([A-Za-z]{3,9})\.?\s+(\d{4})$/);
  if (m) {
    const idx = MONTHS.indexOf(m[1].slice(0, 3).toLowerCase());
    return idx + 1 === pm && Number(m[2]) === py ? formatPartitionDate(partition) : null;
  }
  return null;
}

/** Plan the year and thumbnail fixes of one `events/YYYY-MM-DD.json` file. */
export function planEventFile(
  text: string,
  ctx: { tracker: string; file: string; partition: string; fixYear?: boolean; fixThumbnails?: boolean; fixInternalText?: boolean; fixStyle?: boolean },
): { text: string; fixes: LintFix[]; spliced: boolean } | null {
  const data = JSON.parse(text) as unknown;
  const root = parseLocated(text);
  if (!Array.isArray(data) || root.kind !== 'array') return null;
  const edits: TextEdit[] = [];
  const fixes: LintFix[] = [];
  data.forEach((ev, i) => {
    const node = root.items[i];
    if (!ev || typeof ev !== 'object' || node?.kind !== 'object') return;
    const e = ev as Record<string, unknown>;
    const id = String(e.id ?? '?');
    if (ctx.fixYear !== false) {
      const next = fixedYear(e.year, ctx.partition);
      if (next) {
        edits.push(replaceValue(node, 'year', next)!);
        fixes.push({ kind: 'year', tracker: ctx.tracker, file: ctx.file, id, detail: `"${String(e.year)}" → "${next}"` });
        e.year = next;
      }
    }
    if (ctx.fixStyle !== false) {
      for (const key of ['title', 'detail', 'summary', 'whyItMatters'] as const) {
        if (typeof e[key] !== 'string') continue;
        let next = houseEnglish(e[key]);
        if (key === 'title') {
          const names = (Array.isArray(e.sources) ? e.sources : []).map((s) => String((s as { name?: unknown })?.name ?? ''));
          next = withoutOutletTail(next, names, e.status === 'unverified');
        }
        if (next === e[key]) continue;
        // One edit per field: the internal-text rule below starts from this text.
        edits.push(replaceValue(node, key, next)!);
        fixes.push({ kind: 'style', tracker: ctx.tracker, file: ctx.file, id, detail: `${key}: ${next.slice(0, 160)}` });
        e[key] = next;
      }
    }
    if (ctx.fixInternalText !== false) {
      const before = { detail: e.detail, summary: e.summary, confidenceReason: e.confidenceReason };
      const clean = cleanEventText(e);
      if (clean.changed) {
        for (const key of ['detail', 'summary'] as const) {
          if (e[key] === before[key]) continue;
          const edit = replaceValue(node, key, e[key])!;
          const at = edits.findIndex((x) => x.start === edit.start);
          if (at >= 0) edits[at] = edit; else edits.push(edit);
        }
        edits.push(
          typeof before.confidenceReason === 'string' && prop(node, 'confidenceReason')
            ? replaceValue(node, 'confidenceReason', e.confidenceReason)!
            : appendProp(text, node, 'confidenceReason', e.confidenceReason),
        );
        fixes.push({ kind: 'internal-text', tracker: ctx.tracker, file: ctx.file, id, detail: `moved to confidenceReason: ${clean.removed.join(' | ').slice(0, 160)}` });
      }
    }
    if (ctx.fixThumbnails !== false && Array.isArray(e.media)) {
      const mediaNode = prop(node, 'media')?.value;
      const sourceUrls = new Set(
        (Array.isArray(e.sources) ? e.sources : []).map((s) => normalizeUrl((s as { url?: unknown })?.url)).filter(Boolean),
      );
      e.media.forEach((m, j) => {
        const itemNode = mediaNode?.kind === 'array' ? mediaNode.items[j] : undefined;
        if (!m || typeof m !== 'object' || itemNode?.kind !== 'object') return;
        const item = m as Record<string, unknown>;
        const thumb = normalizeUrl(item.thumbnail);
        if (!thumb) return;
        if (thumb !== normalizeUrl(item.url) && !sourceUrls.has(thumb)) return;
        const edit = removeProp(text, itemNode, 'thumbnail');
        if (!edit) return;
        edits.push(edit);
        fixes.push({ kind: 'thumbnail', tracker: ctx.tracker, file: ctx.file, id, detail: `dropped thumbnail equal to the article URL ${String(item.thumbnail).slice(0, 100)}` });
        delete item.thumbnail;
      });
    }
  });
  if (edits.length === 0) return null;
  const out = spliceOrStringify(text, edits, data);
  return { text: out.text, fixes, spliced: out.spliced };
}

interface DigestLike {
  date?: unknown;
  summary?: unknown;
  sectionsUpdated?: unknown;
}

const QUIET = /\b(?:no new|nothing new|found no(?:thing)? new|no (?:fresh|further) (?:developments?|events?))\b/i;

/** A digest that added no event and says nothing new was found. */
export function isQuietDigest(d: DigestLike): boolean {
  const sections = Array.isArray(d.sectionsUpdated) ? d.sectionsUpdated : [];
  if (sections.includes('events')) return false;
  return typeof d.summary === 'string' && QUIET.test(d.summary);
}

/** Word set of a summary, figures folded to "#": "advanced to 142" and "advanced to 140" say the same. */
export function digestTokens(summary: string): Set<string> {
  return new Set(
    summary
      .toLowerCase()
      .replace(/\d+(?:[.,]\d+)*/g, '#')
      .split(/[^a-z#\u00c0-\u024f]+/)
      .filter((w) => w.length > 2),
  );
}

/** Jaccard similarity of two word sets. */
export function digestSimilarity(a: Set<string>, b: Set<string>): number {
  if (a.size === 0 || b.size === 0) return 0;
  let inter = 0;
  for (const w of a) if (b.has(w)) inter++;
  return inter / (a.size + b.size - inter);
}

/** Two quiet digests this similar say the same thing (read by hand on the 2026-12-19 corpus: pairs at ≥ 0.75 restate the same "nothing new"; below 0.65 the second sentence often carries a fact the newer one does not). */
export const DIGEST_SIMILARITY = 0.75;
const DIGEST_WINDOW_DAYS = 30;

/** Indices of digests to drop: older repeats of a newer quiet digest that says the same thing. */
export function repeatedQuietDigests(digests: DigestLike[]): number[] {
  const order = digests
    .map((d, i) => ({ d, i, t: Date.parse(String(d.date ?? '')) }))
    .filter((x) => Number.isFinite(x.t) && isQuietDigest(x.d))
    .sort((a, b) => b.t - a.t || a.i - b.i);
  const kept: Array<{ t: number; tokens: Set<string> }> = [];
  const drop: number[] = [];
  for (const x of order) {
    const tokens = digestTokens(String(x.d.summary));
    const repeat = kept.some((k) => k.t - x.t <= DIGEST_WINDOW_DAYS * 86_400_000 && digestSimilarity(k.tokens, tokens) >= DIGEST_SIMILARITY);
    if (repeat) drop.push(x.i);
    else kept.push({ t: x.t, tokens });
  }
  return drop.sort((a, b) => a - b);
}

/** Remove array items by index, keeping the layout of the rest. */
function removeItems(text: string, root: JsonNode, indices: number[]): TextEdit[] {
  if (root.kind !== 'array') return [];
  const set = new Set(indices);
  const edits: TextEdit[] = [];
  root.items.forEach((item, i) => {
    if (!set.has(i)) return;
    if (i > 0) edits.push({ start: root.items[i - 1].end, end: item.end, text: '' });
    else if (root.items.length > 1) edits.push({ start: item.start, end: root.items[1].start, text: '' });
    else edits.push({ start: root.start + 1, end: root.end - 1, text: '' });
  });
  // Adjacent removals overlap at a shared boundary only when both neighbours go;
  // merge them so applyEdits never sees an overlap.
  edits.sort((a, b) => a.start - b.start);
  const merged: TextEdit[] = [];
  for (const e of edits) {
    const last = merged[merged.length - 1];
    if (last && e.start < last.end) last.end = Math.max(last.end, e.end);
    else merged.push({ ...e });
  }
  return merged;
}

export function planDigests(text: string, ctx: { tracker: string; file: string; since?: string }): { text: string; fixes: LintFix[]; spliced: boolean } | null {
  const data = JSON.parse(text) as unknown;
  if (!Array.isArray(data)) return null;
  const drop = repeatedQuietDigests(data as DigestLike[]);
  const root = parseLocated(text);
  // Sentences about the run ("The hero headline was updated") leave the digests
  // written since `since`, before they are translated. Older ones keep their
  // text and their translation: the site leaves those sentences out itself.
  const edits: TextEdit[] = [];
  const cleaned: LintFix[] = [];
  if (ctx.since && root.kind === 'array') {
    data.forEach((d, i) => {
      const e = d as DigestLike | null;
      const node = root.items[i];
      if (drop.includes(i) || typeof e?.summary !== 'string' || typeof e.date !== 'string' || e.date < ctx.since! || node?.kind !== 'object') return;
      const { text: next, removed } = readerDigestText(e.summary);
      if (!removed.length || !next) return;
      edits.push(replaceValue(node, 'summary', next)!);
      e.summary = next;
      cleaned.push({ kind: 'internal-text', tracker: ctx.tracker, file: ctx.file, id: e.date, detail: `left out of the digest: ${removed.join(' | ').slice(0, 160)}` });
    });
  }
  if (drop.length === 0 && edits.length === 0) return null;
  const fixes: LintFix[] = drop.map((i) => {
    const d = data[i] as DigestLike;
    return { kind: 'digest' as const, tracker: ctx.tracker, file: ctx.file, id: String(d.date), detail: `repeat of a newer quiet digest: ${String(d.summary).slice(0, 90)}` };
  });
  const kept = data.filter((_, i) => !drop.includes(i));
  fixes.push(...cleaned);
  const out = spliceOrStringify(text, [...edits, ...(drop.length ? removeItems(text, root, drop) : [])], kept);
  return { text: out.text, fixes, spliced: out.spliced };
}

/**
 * The opening text in the house's form: a headline in capitals goes to
 * sentence case and loses ", Reuters reports" (an event's title often becomes
 * the headline), a summary ends with a full stop. Null when there is nothing to do.
 */
export function planHeadline(text: string, tracker: string, lexicon: () => CaseLexicon): { text: string; fixes: LintFix[]; spliced: boolean } | null {
  const meta = JSON.parse(text) as { heroHeadline?: unknown; heroSubtitle?: unknown };
  const root = parseLocated(text);
  if (root.kind !== 'object' || typeof meta?.heroHeadline !== 'string') return null;
  const edits: TextEdit[] = [];
  const fixes: LintFix[] = [];
  const set = (kind: FixKind, key: 'heroHeadline' | 'heroSubtitle', next: string): void => {
    if (next === meta[key]) return;
    edits.push(replaceValue(root, key, next)!);
    fixes.push({ kind, tracker, file: 'meta.json', id: key, detail: next });
    meta[key] = next;
  };
  const caps = isAllCaps(meta.heroHeadline);
  // The outlet is printed under the event the headline comes from.
  const headline = houseEnglish(caps ? sentenceCase(meta.heroHeadline, lexicon()) : meta.heroHeadline);
  const outlet = /, (?:the )?([^,]+) reports?$/.exec(headline)?.[1];
  set(caps ? 'headline' : 'style', 'heroHeadline', outlet && majorOutletForName(outlet) ? withoutOutletTail(headline, [outlet]) : headline);
  if (typeof meta.heroSubtitle === 'string') set('style', 'heroSubtitle', houseEnglish(meta.heroSubtitle).replace(/(?<=[\p{L}\p{N}%)])$/u, '.'));
  if (!edits.length) return null;
  const out = spliceOrStringify(text, edits, meta);
  return { text: out.text, fixes, spliced: out.spliced };
}

/** Events of `timeline.json` in the era of their years; null when all are. */
export function planEras(text: string, tracker: string): { text: string; fixes: LintFix[]; spliced: boolean } | null {
  const before = JSON.parse(text) as Era[];
  const root = parseLocated(text);
  if (!Array.isArray(before) || root.kind !== 'array') return null;
  const { timeline, moved } = moveStrays(before);
  if (!moved.length) return null;
  const edits: TextEdit[] = [];
  // An era left with nothing goes too: then the list is written again whole.
  if (timeline.length === before.length) {
    timeline.forEach((era, i) => {
      const node = root.items[i];
      if (JSON.stringify(era.events) !== JSON.stringify(before[i].events) && node.kind === 'object') edits.push({ ...replaceValue(node, 'events', null)!, text: JSON.stringify(era.events, null, 2).replace(/\n/g, '\n    ') });
    });
  }
  const out = spliceOrStringify(text, edits, timeline);
  const fixes = moved.map((s): LintFix => ({ kind: 'era', tracker, file: 'timeline.json', id: s.id, detail: `${s.year}: "${before[s.era].era}" → "${before[s.to!].era}"` }));
  return { text: out.text, fixes, spliced: out.spliced };
}

export function fixAll(opts: {
  trackersDir: string;
  trackers?: string[];
  since?: string;
  /** Thumbnail fixes only on partitions on or after this date (see the corpus note in the header). */
  thumbnailsSince?: string;
  write: boolean;
}): { fixes: LintFix[]; reserialised: string[] } {
  const res = { fixes: [] as LintFix[], reserialised: [] as string[] };
  const only = opts.trackers?.length ? new Set(opts.trackers) : null;
  // Read once, and only if a headline needs it: every tracker's recent prose.
  let words: CaseLexicon | undefined;
  const lexicon = () => (words ??= loadCaseLexicon(opts.trackersDir));
  for (const slug of readdirSync(opts.trackersDir).sort()) {
    if (only && !only.has(slug)) continue;
    const trackerDir = join(opts.trackersDir, slug);
    // Paths relative to the tracker here (data/…, data-es/…): the rule covers
    // every data directory, not only data/events/.
    for (const rel of strayDataFiles(trackerDir)) {
      res.fixes.push({ kind: 'stray', tracker: slug, file: rel, id: rel.slice(rel.lastIndexOf('/') + 1), detail: 'not a .json file: deleted' });
      if (opts.write) unlinkSync(join(trackerDir, rel));
    }
    const dataDir = join(trackerDir, 'data');
    if (!existsSync(dataDir)) continue;
    const evDir = join(dataDir, 'events');
    if (existsSync(evDir)) {
      for (const f of readdirSync(evDir).sort()) {
        const m = f.match(/^(\d{4}-\d{2}-\d{2})\.json$/);
        if (!m || (opts.since && m[1] < opts.since)) continue;
        const path = join(evDir, f);
        let plan;
        try {
          const fixThumbnails = !opts.thumbnailsSince || m[1] >= opts.thumbnailsSince;
          plan = planEventFile(readFileSync(path, 'utf8'), { tracker: slug, file: `events/${f}`, partition: m[1], fixThumbnails });
        } catch (e) {
          console.warn(`[fix-event-lint] skipping ${slug}/events/${f}: ${(e as Error).message}`);
          continue;
        }
        if (!plan) continue;
        res.fixes.push(...plan.fixes);
        if (!plan.spliced) res.reserialised.push(`${slug}/events/${f}`);
        if (opts.write) writeFileSync(path, plan.text);
      }
    }
    const timelinePath = join(dataDir, 'timeline.json');
    if (existsSync(timelinePath)) {
      try {
        const plan = planEras(readFileSync(timelinePath, 'utf8'), slug);
        if (plan) {
          res.fixes.push(...plan.fixes);
          if (!plan.spliced) res.reserialised.push(`${slug}/timeline.json`);
          if (opts.write) writeFileSync(timelinePath, plan.text);
        }
      } catch (e) {
        console.warn(`[fix-event-lint] skipping ${slug}/timeline.json: ${(e as Error).message}`);
      }
    }
    const metaPath = join(dataDir, 'meta.json');
    if (existsSync(metaPath)) {
      try {
        const plan = planHeadline(readFileSync(metaPath, 'utf8'), slug, lexicon);
        if (plan) {
          res.fixes.push(...plan.fixes);
          if (!plan.spliced) res.reserialised.push(`${slug}/meta.json`);
          if (opts.write) writeFileSync(metaPath, plan.text);
        }
      } catch (e) {
        console.warn(`[fix-event-lint] skipping ${slug}/meta.json: ${(e as Error).message}`);
      }
    }
    const digestsPath = join(dataDir, 'digests.json');
    if (existsSync(digestsPath)) {
      try {
        const plan = planDigests(readFileSync(digestsPath, 'utf8'), { tracker: slug, file: 'digests.json', since: opts.since });
        if (plan) {
          res.fixes.push(...plan.fixes);
          if (!plan.spliced) res.reserialised.push(`${slug}/digests.json`);
          if (opts.write) writeFileSync(digestsPath, plan.text);
        }
      } catch (e) {
        console.warn(`[fix-event-lint] skipping ${slug}/digests.json: ${(e as Error).message}`);
      }
    }
  }
  return res;
}

function main(argv: string[]): number {
  const arg = (flag: string) => {
    const i = argv.indexOf(flag);
    return i >= 0 ? argv[i + 1] : undefined;
  };
  const trackersDir = resolve(arg('--dir') ?? join(ROOT, 'trackers'));
  if (!existsSync(trackersDir)) {
    console.error(`[fix-event-lint] ERROR: trackers directory not found: ${trackersDir}`);
    return 2;
  }
  const since = arg('--since');
  const thumbnailsSince = arg('--thumbnails-since');
  for (const [flag, v] of [['--since', since], ['--thumbnails-since', thumbnailsSince]]) {
    if (v && !/^\d{4}-\d{2}-\d{2}$/.test(v)) {
      console.error(`[fix-event-lint] ERROR: ${flag} wants YYYY-MM-DD, got ${v}`);
      return 2;
    }
  }
  const trackers = arg('--tracker')?.split(',').map((s) => s.trim()).filter(Boolean);
  const write = !argv.includes('--dry-run');
  const res = fixAll({ trackersDir, trackers, since, thumbnailsSince, write });
  const count = (k: FixKind) => res.fixes.filter((f) => f.kind === k).length;
  const summary = { year: count('year'), thumbnail: count('thumbnail'), internalText: count('internal-text'), headline: count('headline'), style: count('style'), digest: count('digest'), era: count('era'), stray: count('stray'), reserialised: res.reserialised };
  if (argv.includes('--json')) {
    console.log(JSON.stringify({ write, ...summary, fixes: res.fixes }, null, 2));
  } else {
    console.log(
      `[fix-event-lint] ${write ? 'fixed' : 'dry run:'} ${summary.year} imprecise years, ${summary.thumbnail} page-URL thumbnails, ` +
        `${summary.internalText} events with pipeline notes in their text, ` +
        `${summary.headline} headlines in capitals, ${summary.style} texts in the house's form, ${summary.digest} repeated quiet digests, ${summary.era} events in another era's years, ${summary.stray} stray files`,
    );
    if (argv.includes('--list')) for (const f of res.fixes) console.log(`  ${f.kind.padEnd(9)} ${f.tracker}/${f.file} ${f.id} — ${f.detail}`);
    if (res.reserialised.length) console.log(`[fix-event-lint] WARNING: ${res.reserialised.length} files re-serialised: ${res.reserialised.slice(0, 5).join(', ')}`);
  }
  return 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = main(process.argv.slice(2));
}
