#!/usr/bin/env tsx
/**
 * fix-bluesky-outlet-tiers.ts — give sources cited as a listed outlet's own
 * Bluesky account (`bsky.app/profile/reuters.com/post/...`) the outlet's tier.
 *
 * Until 2026-12-19 the tier table rated every bsky.app URL tier 4, so the
 * act agent filed Reuters, AP and Al Jazeera posts as "tier 4, unverified"
 * (100 citations from 10 to 19 December) and the Telegram channel, event pages
 * and OG cards said so. The table now rates a domain-verified outlet handle
 * at the domain's tier (src/lib/source-tiers.ts, blueskyDomainHandle). This is
 * the one-off, re-runnable correction of the sources already written: a
 * declared tier WORSE than the table's for such a URL is raised to it.
 * Nothing else is touched; `status: "unverified"` is left alone (an agent may
 * have set it because the claim itself is unconfirmed).
 *
 * Translations: the same edit is applied to `data-{es,fr,pt}/` copies of a
 * changed partition whose recorded hash matched the English before the edit
 * (the copy was current), and the hash is moved to the new English bytes, so
 * the site keeps serving them and translate-data.yml does not re-translate a
 * file for a number it never translates. A stale copy is left as it was.
 *
 * Usage:
 *   npx tsx scripts/fix-bluesky-outlet-tiers.ts --dry-run
 *   npx tsx scripts/fix-bluesky-outlet-tiers.ts [--dir <trackers dir>]
 */
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { blueskyDomainHandle, classifySource } from '../src/lib/source-tiers';
import { parseLocated, prop, replaceValue, spliceOrStringify, type JsonNode, type TextEdit } from './lib/json-splice';
import { HASHES_FILE, readHashes, serializeHashes, translationHashOfText } from './lib/translation-run';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const LOCALES = ['es', 'fr', 'pt'] as const;

/** The tier the table gives a Bluesky outlet-account URL, or null for any other source. */
export function blueskyOutletTier(url: unknown): number | null {
  if (typeof url !== 'string' || !blueskyDomainHandle(url)) return null;
  const c = classifySource({ url });
  return c.kind === 'social' ? null : c.bestTier;
}

interface Located { ev: Record<string, unknown>; node: JsonNode }

function eventPairs(text: string, scope: 'events' | 'timeline'): Located[] {
  const data = JSON.parse(text) as unknown;
  const root = parseLocated(text);
  const out: Located[] = [];
  if (!Array.isArray(data) || root.kind !== 'array') return out;
  if (scope === 'events') {
    data.forEach((ev, i) => { if (ev && typeof ev === 'object' && root.items[i]?.kind === 'object') out.push({ ev, node: root.items[i] }); });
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

export interface TierFix { eventId: string; url: string; from: number; to: number }

/**
 * The edited text of one events or timeline file, and what changed; null when
 * nothing does. Edits are spliced token by token, so the diff is the changed
 * numbers only.
 */
export function planTierFixes(text: string, scope: 'events' | 'timeline'): { text: string; fixes: TierFix[] } | null {
  const data = JSON.parse(text) as unknown;
  const pairs = eventPairs(text, scope);
  // eventPairs parsed its own copy: re-point it at `data` so the splice check compares like with like.
  const evs: Record<string, unknown>[] = scope === 'events'
    ? (Array.isArray(data) ? data.filter((e) => e && typeof e === 'object') : [])
    : (Array.isArray(data) ? data.flatMap((era) => (era && Array.isArray(era.events) ? era.events.filter((e: unknown) => e && typeof e === 'object') : [])) : []);
  if (evs.length !== pairs.length) throw new Error('event count mismatch between parsers');
  const edits: TextEdit[] = [];
  const fixes: TierFix[] = [];
  pairs.forEach(({ node }, i) => {
    const ev = evs[i];
    const srcNode = prop(node, 'sources')?.value;
    if (!Array.isArray(ev.sources) || srcNode?.kind !== 'array') return;
    ev.sources.forEach((s: Record<string, unknown>, j: number) => {
      const best = s && typeof s === 'object' ? blueskyOutletTier(s.url) : null;
      if (best === null || typeof s.tier !== 'number' || s.tier <= best || !srcNode.items[j]) return;
      const e = replaceValue(srcNode.items[j], 'tier', best);
      if (!e) return;
      edits.push(e);
      fixes.push({ eventId: String(ev.id ?? '?'), url: String(s.url), from: s.tier, to: best });
      s.tier = best;
    });
  });
  if (!fixes.length) return null;
  return { text: spliceOrStringify(text, edits, data).text, fixes };
}

export function run(dir: string, opts: { dryRun: boolean; log?: (m: string) => void }): { fixes: number; files: number; translations: number } {
  const log = opts.log ?? console.log;
  let fixes = 0;
  let files = 0;
  let translations = 0;
  for (const slug of readdirSync(dir).sort()) {
    const trackerDir = join(dir, slug);
    const dataDir = join(trackerDir, 'data');
    if (!existsSync(dataDir)) continue;
    const rels: Array<{ rel: string; scope: 'events' | 'timeline' }> = [];
    if (existsSync(join(dataDir, 'timeline.json'))) rels.push({ rel: 'timeline.json', scope: 'timeline' });
    if (existsSync(join(dataDir, 'events'))) {
      for (const f of readdirSync(join(dataDir, 'events')).sort()) if (/^\d{4}-\d{2}-\d{2}\.json$/.test(f)) rels.push({ rel: `events/${f}`, scope: 'events' });
    }
    const hashesPath = join(trackerDir, HASHES_FILE);
    const hashes = existsSync(hashesPath) ? readHashes(trackerDir) : null;
    let hashesChanged = false;
    for (const { rel, scope } of rels) {
      const path = join(dataDir, rel);
      const before = readFileSync(path, 'utf8');
      const plan = planTierFixes(before, scope);
      if (!plan) continue;
      files++;
      fixes += plan.fixes.length;
      for (const f of plan.fixes) log(`${slug}/${rel}: ${f.eventId} ${f.url} tier ${f.from} → ${f.to}`);
      if (opts.dryRun) continue;
      writeFileSync(path, plan.text);
      // Version-3 hashes cover the translatable text only (translation-run.ts).
      const oldSha = translationHashOfText(rel, before);
      const newSha = translationHashOfText(rel, plan.text);
      for (const locale of LOCALES) {
        const entry = hashes?.locales[locale]?.hashes;
        const trPath = join(trackerDir, `data-${locale}`, rel);
        if (!entry || !oldSha || !newSha || entry[rel] !== oldSha || !existsSync(trPath)) continue;
        const tr = planTierFixes(readFileSync(trPath, 'utf8'), scope);
        if (tr) writeFileSync(trPath, tr.text);
        entry[rel] = newSha;
        hashesChanged = true;
        translations++;
      }
    }
    if (hashesChanged && hashes) writeFileSync(hashesPath, serializeHashes(hashes));
  }
  log(`${opts.dryRun ? '[dry-run] ' : ''}${fixes} source(s) in ${files} file(s) raised to their outlet's tier; ${translations} current translation(s) kept current`);
  return { fixes, files, translations };
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const argv = process.argv.slice(2);
  const dirIdx = argv.indexOf('--dir');
  const dir = dirIdx >= 0 ? resolve(argv[dirIdx + 1]) : join(ROOT, 'trackers');
  run(dir, { dryRun: argv.includes('--dry-run') });
}
