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
 * Its translated copies (`data-{locale}/`) lose the field too, so no copy
 * keeps a membership the English file no longer has. translation-hashes.json
 * is not touched: since hashes v3 (#708) a hash covers only the translatable
 * strings (`projectionHash`, src/lib/locale-data.ts), which `happening` is
 * not, so a translation that was current stays current. (Under v2 the hash
 * was the English file's sha256 and had to move with every byte.)
 */
import fs from 'node:fs';
import path from 'node:path';
import { parseLocated, prop, removeProp, spliceOrStringify, type JsonNode, type TextEdit } from '../../lib/json-splice';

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
  /** translation-hashes.json files rewritten: none since hashes v3 (kept for the callers' reports). */
  hashes: string[];
  failures: string[];
}

/**
 * Strip the field from English event files (repo-relative paths under
 * trackers/<slug>/data/) and from their current translations.
 */
export function stripFiles(root: string, files: string[], opts: { dryRun?: boolean; only?: Map<string, Set<string>> } = {}): StripResult {
  const res: StripResult = { english: [], locale: [], hashes: [], failures: [] };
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
    // Its translated copies follow (hashes stay: see the header).
    const trackerDir = path.join(root, 'trackers', m[1]);
    const locales = fs.existsSync(trackerDir)
      ? fs.readdirSync(trackerDir).map((d) => /^data-([a-z]{2})$/.exec(d)?.[1]).filter((l): l is string => !!l).sort()
      : [];
    for (const locale of locales) {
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
    }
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
