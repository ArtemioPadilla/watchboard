#!/usr/bin/env tsx
/**
 * mark-unverified-events.ts — set `status: "unverified"` on high-impact events
 * that do not meet the sourcing bar (review item E4-09).
 *
 * High impact = breaking, or a title that reports deaths. The bar = one
 * source of tier ≤ 2 or two independent sources of tier ≤ 3, tiers as the
 * fixed table allows them (`src/lib/event-verification.ts`). Run it after
 * `scripts/fix-aggregator-sources.ts`: until the tiers are corrected, a
 * Google News link labelled tier 2 would count as a tier 2 source.
 *
 * Second rule (2026-12-19 audit, step 6 item 4): an event in a daily
 * partition whose sources are all tier 4 by the table (a Google News or
 * AllAfrica link, a Telegram post, Wikipedia) is marked too, whatever its
 * impact, and an `eventConfidence: "verified"` on it becomes "unverified":
 * 972 such events carried no badge and 66 of them claimed "verified".
 * Timeline eras are left to the first rule only: their tier-4 sources are
 * mostly encyclopedia background for pre-tracker history.
 *
 * Third rule (2026-12-20, round-3 audit): a high-impact event whose
 * `confidenceReason` says the agent could not read what it cites ("could not
 * be opened / read / resolved", "HTTP 403", "feed summary only") is marked:
 * whether such an event carried the mark had been the agent's choice (11 of
 * 27). All three rules are `verificationStatus()` in
 * src/lib/event-verification.ts, which the linter and the prompts share.
 *
 * Re-runnable: an event already marked is left alone. By default it only
 * adds the status; `--clear` also removes it from events that now meet the
 * bar (a better source was added since, or the table rates a source better:
 * #656 gave outlets' own Bluesky accounts their outlet's tier). The nightly
 * runs it with `--clear` (2026-12-19 audit, round 2: 181 events carried a
 * mark today's rule would not set, 25 of them high impact with a tier 1-2
 * source, and the social queue posted some of them).
 *
 * What `--clear` never clears (`clearableMark`): a mark the event would not
 * pass under the strictest bar (the hourly scan holds every event to the
 * high-impact bar, so a quiet event an act agent marked stays marked unless
 * it has a tier ≤ 2 source or two independent tier ≤ 3 ones), and a mark an
 * agent explained in `confidenceReason` for anything but the tier of its
 * sources: "the page could not be fetched", "unconfirmed per Reuters",
 * "Houthi media says" are the agent's judgment of the claim, which the table
 * cannot overrule. Only a reason that blames a tier-4 / social / aggregator
 * source, and nothing about the claim, is the rule's own reason.
 *
 * With `--base <ref>` (the nightly passes HEAD) `--clear` also lifts a mark
 * that a source added since that commit answers (`corroboratedMark`), and
 * drops the `confidenceReason` that spoke of the earlier sources: left there,
 * "could not be opened" would mark the event again the next night.
 *
 * Translations: the same edit, by event id, is applied to a `data-{es,fr,pt}/`
 * copy whose recorded hash matched the English before the edit, and the hash
 * is moved to the new English bytes, so a status change does not send a
 * current translation back to English (`status` is not translated).
 *
 * Edits are spliced into the files (`scripts/lib/json-splice.ts`), so the
 * diff is one added line per event whatever the file's layout.
 *
 * Usage:
 *   npx tsx scripts/mark-unverified-events.ts --dry-run [--tracker <slug>] [--list]
 *   npx tsx scripts/mark-unverified-events.ts [--clear [--base HEAD]]
 */
import { readFileSync, writeFileSync, readdirSync, existsSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { join, resolve, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { allSourcesTier4, clearableMark, corroboratedMark, verificationStatus } from '../src/lib/event-verification';
import { appendProp, parseLocated, prop, removeProp, replaceValue, spliceOrStringify, type JsonNode, type TextEdit } from './lib/json-splice';
import { HASHES_FILE, readHashes, serializeHashes, translationHashOfText } from './lib/translation-run';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');

export interface MarkChange {
  tracker: string;
  file: string;
  id: string;
  title: string;
  /** `corroborated`: cleared because a source added since the base answers the mark. */
  action: 'marked' | 'cleared' | 'corroborated' | 'confidence';
  reason: string;
}

function eventPairs(text: string, scope: 'events' | 'timeline'): Array<{ ev: Record<string, unknown>; node: JsonNode }> {
  const data = JSON.parse(text) as unknown;
  const root = parseLocated(text);
  const out: Array<{ ev: Record<string, unknown>; node: JsonNode }> = [];
  if (!Array.isArray(data) || root.kind !== 'array') return out;
  if (scope === 'events') {
    data.forEach((ev, i) => {
      if (ev && typeof ev === 'object' && root.items[i]?.kind === 'object') out.push({ ev, node: root.items[i] });
    });
    return out;
  }
  data.forEach((era, i) => {
    const evNode = prop(root.items[i], 'events')?.value;
    if (!era || !Array.isArray(era.events) || evNode?.kind !== 'array') return;
    era.events.forEach((ev: unknown, j: number) => {
      if (ev && typeof ev === 'object' && evNode.items[j]?.kind === 'object') out.push({ ev: ev as Record<string, unknown>, node: evNode.items[j] });
    });
  });
  return out;
}

// The rule itself — the bar, every-source-tier-4, the agent's "could not be
// read", and which marks `--clear` may remove — lives in
// src/lib/event-verification.ts, shared with the linter and the prompts.
export { allSourcesTier4, clearableMark } from '../src/lib/event-verification';

/** Plan one file. `data` is re-parsed from `text` so the in-memory change mirrors the splice. */
export function planMarks(
  text: string,
  scope: 'events' | 'timeline',
  ctx: { tracker: string; file: string; clear: boolean; previous?: ReadonlyMap<string, Record<string, unknown>> },
): { text: string; changes: MarkChange[]; spliced: boolean } | null {
  const data = JSON.parse(text) as unknown;
  const pairs = eventPairs(text, scope);
  // Same traversal over `data` so the mutation lands on the object JSON.parse returned.
  const objs: Record<string, unknown>[] = [];
  if (Array.isArray(data)) {
    if (scope === 'events') data.forEach((ev) => ev && typeof ev === 'object' && objs.push(ev));
    else data.forEach((era) => era && Array.isArray(era.events) && era.events.forEach((ev: unknown) => ev && typeof ev === 'object' && objs.push(ev as Record<string, unknown>)));
  }
  if (objs.length !== pairs.length) throw new Error(`${ctx.file}: event count mismatch between parsers`);

  const edits: TextEdit[] = [];
  const changes: MarkChange[] = [];
  pairs.forEach(({ ev, node }, i) => {
    const decision = verificationStatus(ev, { scope });
    const tier4Only = scope === 'events' && allSourcesTier4(ev);
    const r = { verified: decision.status === undefined, reason: decision.reason };
    const base = { tracker: ctx.tracker, file: ctx.file, id: String(ev.id ?? '?'), title: String(ev.title ?? ''), reason: r.reason };
    if (tier4Only && ev.eventConfidence === 'verified') {
      edits.push(replaceValue(node, 'eventConfidence', 'unverified')!);
      objs[i].eventConfidence = 'unverified';
      changes.push({ ...base, action: 'confidence', reason: 'every source is tier 4: eventConfidence verified → unverified' });
    }
    const before = ctx.clear ? ctx.previous?.get(String(ev.id)) : undefined;
    if (!tier4Only && before && corroboratedMark(ev, before)) {
      edits.push(...liftMark(text, node, objs[i]));
      changes.push({ ...base, action: 'corroborated', reason: 'a source added in this run answers the mark' });
    } else if (!r.verified && ev.status !== 'unverified') {
      edits.push(prop(node, 'status') ? replaceStatus(node) : appendProp(text, node, 'status', 'unverified'));
      objs[i].status = 'unverified';
      changes.push({ ...base, action: 'marked' });
    } else if (r.verified && ctx.clear && clearableMark(ev)) {
      const e = removeProp(text, node, 'status');
      if (e) edits.push(e);
      delete objs[i].status;
      changes.push({ ...base, action: 'cleared' });
    }
  });
  if (changes.length === 0) return null;
  const out = spliceOrStringify(text, edits, data);
  return { text: out.text, changes, spliced: out.spliced };
}

/** Remove the mark and what went with it: the note about the earlier sources and an "unverified" confidence. */
function liftMark(text: string, node: JsonNode, obj: Record<string, unknown>): TextEdit[] {
  const keys = ['status', 'confidenceReason', ...(obj.eventConfidence === 'unverified' ? ['eventConfidence'] : [])];
  return keys.flatMap((k) => {
    const e = removeProp(text, node, k);
    delete obj[k];
    return e ? [e] : [];
  });
}

function replaceStatus(node: JsonNode): TextEdit {
  const p = prop(node, 'status')!;
  return { start: p.value.start, end: p.value.end, text: JSON.stringify('unverified') };
}

const LOCALES = ['es', 'fr', 'pt'] as const;

/**
 * Apply the English file's changes to a translated copy, by event id: the
 * copy's strings differ, so the rule is not re-run on it. Null when an id is
 * missing or repeated in the copy (then the translation goes stale, as any
 * other English edit makes it).
 */
export function applyChangesToCopy(text: string, scope: 'events' | 'timeline', changes: readonly MarkChange[]): string | null {
  const data = JSON.parse(text) as unknown;
  const pairs = eventPairs(text, scope);
  const objs: Record<string, unknown>[] = [];
  if (Array.isArray(data)) {
    if (scope === 'events') data.forEach((ev) => ev && typeof ev === 'object' && objs.push(ev));
    else data.forEach((era) => era && Array.isArray(era.events) && era.events.forEach((ev: unknown) => ev && typeof ev === 'object' && objs.push(ev as Record<string, unknown>)));
  }
  if (objs.length !== pairs.length) return null;
  const byId = new Map<string, number[]>();
  pairs.forEach(({ ev }, i) => byId.set(String(ev.id), [...(byId.get(String(ev.id)) ?? []), i]));
  const edits: TextEdit[] = [];
  for (const c of changes) {
    const at = byId.get(c.id);
    if (!at || at.length !== 1) return null;
    const i = at[0];
    const { ev, node } = pairs[i];
    if (c.action === 'confidence') {
      if (!prop(node, 'eventConfidence')) return null;
      edits.push(replaceValue(node, 'eventConfidence', 'unverified')!);
      objs[i].eventConfidence = 'unverified';
    } else if (c.action === 'marked') {
      if (ev.status === 'unverified') continue;
      edits.push(prop(node, 'status') ? replaceStatus(node) : appendProp(text, node, 'status', 'unverified'));
      objs[i].status = 'unverified';
    } else if (c.action === 'corroborated') {
      edits.push(...liftMark(text, node, objs[i]));
    } else {
      const e = removeProp(text, node, 'status');
      if (e) edits.push(e);
      delete objs[i].status;
    }
  }
  return spliceOrStringify(text, edits, data).text;
}

/** The events of the partitions that differ from `base`, as they were there: `<slug>/data/events/<day>.json` → id → event. */
export function eventsAt(trackersDir: string, base: string): (rel: string) => Map<string, Record<string, unknown>> | undefined {
  const git = (...args: string[]) => execFileSync('git', ['-C', trackersDir, ...args], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, stdio: ['ignore', 'pipe', 'pipe'] });
  const changed = new Set(git('diff', '--name-only', '--relative', '--diff-filter=M', base, '--', '.').split('\n').filter((f) => /^[^/]+\/data\/events\//.test(f)));
  return (rel) => {
    if (!changed.has(rel)) return undefined;
    const data = JSON.parse(git('show', `${base}:./${rel}`)) as unknown;
    return new Map((Array.isArray(data) ? data : []).filter((e) => e && typeof e === 'object').map((e) => [String(e.id), e]));
  };
}

export function markAll(opts: { trackersDir: string; tracker?: string; write: boolean; clear: boolean; base?: string }): { changes: MarkChange[]; files: number; reserialised: string[]; translations: number } {
  const previousOf = opts.clear && opts.base ? eventsAt(opts.trackersDir, opts.base) : undefined;
  const res = { changes: [] as MarkChange[], files: 0, reserialised: [] as string[], translations: 0 };
  for (const slug of readdirSync(opts.trackersDir).sort()) {
    if (opts.tracker && slug !== opts.tracker) continue;
    const dataDir = join(opts.trackersDir, slug, 'data');
    if (!existsSync(dataDir)) continue;
    const files: Array<{ path: string; rel: string; scope: 'events' | 'timeline' }> = [];
    if (existsSync(join(dataDir, 'timeline.json'))) files.push({ path: join(dataDir, 'timeline.json'), rel: 'timeline.json', scope: 'timeline' });
    const evDir = join(dataDir, 'events');
    if (existsSync(evDir)) for (const f of readdirSync(evDir).sort()) if (f.endsWith('.json')) files.push({ path: join(evDir, f), rel: `events/${f}`, scope: 'events' });
    const trackerDir = join(opts.trackersDir, slug);
    const hashes = opts.write && existsSync(join(trackerDir, HASHES_FILE)) ? readHashes(trackerDir) : null;
    let hashesChanged = false;
    for (const f of files) {
      let plan;
      try {
        plan = planMarks(readFileSync(f.path, 'utf8'), f.scope, { tracker: slug, file: f.rel, clear: opts.clear, previous: previousOf?.(`${slug}/data/${f.rel}`) });
      } catch (e) {
        console.warn(`[mark-unverified] skipping ${slug}/${f.rel}: ${(e as Error).message}`);
        continue;
      }
      if (!plan) continue;
      res.files++;
      res.changes.push(...plan.changes);
      if (!plan.spliced) res.reserialised.push(`${slug}/${f.rel}`);
      if (!opts.write) continue;
      const before = readFileSync(f.path, 'utf8');
      writeFileSync(f.path, plan.text);
      // Version-3 hashes cover the translatable text only (translation-run.ts).
      const [oldSha, newSha] = [translationHashOfText(f.rel, before), translationHashOfText(f.rel, plan.text)];
      for (const locale of LOCALES) {
        const entry = hashes?.locales[locale]?.hashes;
        const trPath = join(trackerDir, `data-${locale}`, f.rel);
        if (!entry || !oldSha || !newSha || entry[f.rel] !== oldSha || !existsSync(trPath)) continue;
        let copy: string | null = null;
        try {
          copy = applyChangesToCopy(readFileSync(trPath, 'utf8'), f.scope, plan.changes);
        } catch {
          copy = null;
        }
        if (copy === null) continue;
        writeFileSync(trPath, copy);
        entry[f.rel] = newSha;
        hashesChanged = true;
        res.translations++;
      }
    }
    if (hashesChanged && hashes) writeFileSync(join(trackerDir, HASHES_FILE), serializeHashes(hashes));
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
    console.error(`[mark-unverified] ERROR: trackers directory not found: ${trackersDir}`);
    return 2;
  }
  const write = !argv.includes('--dry-run');
  const res = markAll({ trackersDir, tracker: arg('--tracker'), write, clear: argv.includes('--clear'), base: arg('--base') });
  const marked = res.changes.filter((c) => c.action === 'marked').length;
  const tier4 = res.changes.filter((c) => c.action === 'marked' && c.reason === 'every source is tier 4').length;
  const confidence = res.changes.filter((c) => c.action === 'confidence').length;
  const cleared = res.changes.filter((c) => c.action === 'cleared').length;
  const corroborated = res.changes.filter((c) => c.action === 'corroborated').length;
  console.log(
    `[mark-unverified] ${write ? 'wrote' : 'dry run:'} ${marked} marked unverified (${tier4} because every source is tier 4), ` +
      `${confidence} eventConfidence verified → unverified, ${cleared} cleared, ${corroborated} cleared by a second source, in ${res.files} files` +
      (write ? `; ${res.translations} current translation(s) kept current` : ''),
  );
  if (res.reserialised.length) console.log(`[mark-unverified] WARNING: ${res.reserialised.length} files re-serialised: ${res.reserialised.slice(0, 5).join(', ')}`);
  if (argv.includes('--list')) for (const c of res.changes) console.log(`  ${c.action} ${c.tracker}/${c.file} ${c.id} — ${c.title.slice(0, 90)} (${c.reason})`);
  return 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = main(process.argv.slice(2));
}
