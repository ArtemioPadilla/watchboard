/**
 * strip-happening.ts — take `happening` ids out of event files (partitions
 * and timeline eras), token by token (scripts/lib/json-splice.ts), so every
 * other byte stays as it was.
 *
 * Happening membership is derived data and lives in ontology/happenings/
 * only (lib/happening-store.ts). Used by the one-time migration
 * (build-happenings.ts strips every field it finds, so the weekly rebuild
 * also removes one that slipped through) and by ingest-accept.ts, which
 * reads an ingestion agent's `happening` as a proposal and then removes it.
 *
 * A translated copy (`data-{locale}/`) that was current for the English file
 * (its sha256 recorded in translation-hashes.json) loses the field too and
 * its hash moves to the new English bytes: the strings did not change, so it
 * still translates exactly today's English and stays served
 * (src/lib/locale-data.ts). A copy that was already stale is left alone.
 */
import fs from 'node:fs';
import path from 'node:path';
import { parseLocated, prop, removeProp, spliceOrStringify, type JsonNode, type TextEdit } from '../../lib/json-splice';
import { readHashes, sha256, writeHashes } from '../../lib/translation-run';

function eventNodes(root: JsonNode, parsed: unknown, partition: boolean): { node: JsonNode; obj: Record<string, unknown> }[] {
  const out: { node: JsonNode; obj: Record<string, unknown> }[] = [];
  if (root.kind !== 'array' || !Array.isArray(parsed)) return out;
  if (partition) {
    root.items.forEach((n, i) => { if (n.kind === 'object') out.push({ node: n, obj: parsed[i] as Record<string, unknown> }); });
    return out;
  }
  root.items.forEach((era, i) => {
    const evs = prop(era, 'events')?.value;
    const vals = (parsed[i] as { events?: unknown[] })?.events;
    if (evs?.kind === 'array' && Array.isArray(vals)) evs.items.forEach((n, j) => { if (n.kind === 'object') out.push({ node: n, obj: vals[j] as Record<string, unknown> }); });
  });
  return out;
}

/**
 * The file without `happening` on the events `only` names (every event when
 * omitted). Null when nothing changes; throws when the splice cannot be
 * proven equal to the intended JSON.
 */
export function stripText(text: string, partition: boolean, only?: Set<string>): string | null {
  if (!text.includes('"happening"')) return null;
  const root = parseLocated(text);
  const expected = JSON.parse(text);
  const edits: TextEdit[] = [];
  for (const { node, obj } of eventNodes(root, expected, partition)) {
    if (!obj || !Object.prototype.hasOwnProperty.call(obj, 'happening')) continue;
    if (only && !(typeof obj.id === 'string' && only.has(obj.id))) continue;
    const e = removeProp(text, node, 'happening');
    if (!e) throw new Error(`could not locate "happening" on event ${String(obj.id)}`);
    edits.push(e);
    delete obj.happening;
  }
  if (!edits.length) return null;
  const out = spliceOrStringify(text, edits, expected);
  if (!out.spliced) throw new Error('splice could not be proven equal to the intended JSON');
  return out.text;
}

const isPartition = (rel: string): boolean => /\/data(?:-[a-z]{2})?\/events\/[^/]+\.json$/.test(rel);

export interface StripResult {
  /** English event files changed (repo-relative). */
  english: string[];
  /** Translated copies changed with them. */
  locale: string[];
  /** translation-hashes.json files rewritten. */
  hashes: string[];
  failures: string[];
}

/**
 * Strip the field from English event files (repo-relative paths under
 * trackers/<slug>/data/) and from their current translations.
 */
export function stripFiles(root: string, files: string[], opts: { dryRun?: boolean; only?: Map<string, Set<string>> } = {}): StripResult {
  const res: StripResult = { english: [], locale: [], hashes: [], failures: [] };
  const hashUpdates = new Map<string, Map<string, { locale: string; next: string }[]>>();
  for (const rel of [...new Set(files)].sort()) {
    const m = rel.match(/^trackers\/([^/]+)\/data\/(events\/[^/]+\.json|timeline\.json)$/);
    if (!m) continue;
    const abs = path.join(root, rel);
    let text: string;
    try { text = fs.readFileSync(abs, 'utf8'); } catch { continue; }
    let next: string | null;
    try { next = stripText(text, isPartition(rel), opts.only?.get(rel)); } catch (e) { res.failures.push(`${rel}: ${(e as Error).message}`); continue; }
    if (next == null) continue;
    res.english.push(rel);
    if (!opts.dryRun) fs.writeFileSync(abs, next);
    // Translations that were current for the old bytes follow.
    const trackerDir = path.join(root, 'trackers', m[1]);
    const hashes = readHashes(trackerDir);
    const old = sha256(text);
    for (const [locale, entry] of Object.entries(hashes.locales)) {
      if (entry.hashes[m[2]] !== old) continue;
      const lrel = `trackers/${m[1]}/data-${locale}/${m[2]}`;
      const labs = path.join(root, lrel);
      if (!fs.existsSync(labs)) continue;
      const ltext = fs.readFileSync(labs, 'utf8');
      let lnext: string | null;
      try { lnext = stripText(ltext, isPartition(lrel), opts.only?.get(rel)); } catch (e) { res.failures.push(`${lrel}: ${(e as Error).message}`); continue; }
      if (lnext != null) {
        res.locale.push(lrel);
        if (!opts.dryRun) fs.writeFileSync(labs, lnext);
      }
      const list = hashUpdates.get(trackerDir) ?? new Map();
      list.set(m[2], [...(list.get(m[2]) ?? []), { locale, next: sha256(next) }]);
      hashUpdates.set(trackerDir, list);
    }
  }
  for (const [trackerDir, byRel] of [...hashUpdates].sort(([a], [b]) => a.localeCompare(b))) {
    const hashes = readHashes(trackerDir);
    for (const [rel, ups] of byRel) for (const u of ups) hashes.locales[u.locale].hashes[rel] = u.next;
    res.hashes.push(path.relative(root, path.join(trackerDir, 'translation-hashes.json')));
    if (!opts.dryRun) writeHashes(trackerDir, hashes);
  }
  return res;
}

/** Every English event file under trackers/ whose text mentions the field. */
export function filesWithField(root: string): string[] {
  const out: string[] = [];
  const base = path.join(root, 'trackers');
  if (!fs.existsSync(base)) return out;
  for (const slug of fs.readdirSync(base).sort()) {
    const data = path.join(base, slug, 'data');
    const cands: string[] = [];
    if (fs.existsSync(path.join(data, 'timeline.json'))) cands.push('timeline.json');
    if (fs.existsSync(path.join(data, 'events'))) for (const f of fs.readdirSync(path.join(data, 'events')).sort()) if (f.endsWith('.json')) cands.push(`events/${f}`);
    for (const c of cands) {
      try {
        if (fs.readFileSync(path.join(data, c), 'utf8').includes('"happening"')) out.push(`trackers/${slug}/data/${c}`);
      } catch { /* unreadable: the JSON gate reports it */ }
    }
  }
  return out;
}
