/**
 * mark-generic-media.ts — hide stock pictures used as event photos.
 *
 * Marks `suspect: true` + `suspectReason: "generic"` on every media item
 * whose picture is used by ≥ 3 different articles across the whole corpus,
 * or is a Wikimedia render of an SVG flag, seal, emblem or logo (rules in
 * scripts/lib/generic-media.ts). usableMedia() hides a suspect item on every
 * surface; the link stays. Pictures in ontology/generic-media-allowlist.json
 * are legitimate reuse and never marked; a "generic" mark that no longer
 * applies is cleared. Any other suspect reason is left alone.
 *
 * Weekly in ontology-refresh.yml. Report-only without --write.
 *
 * Usage:
 *   npx tsx scripts/mark-generic-media.ts [--write] [--top 20] [--json out.json]
 */
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { articleKey, genericDecision, isSymbolRender, parseAllowlist, pictureKey, reusedPictures, GENERIC_REASON, type PictureUse } from './lib/generic-media';
import { pictureUrl } from './lib/media-gate';
import { thumbnailProblem } from '../src/lib/media-utils';
import { eventFilesOf, loadMediaDoc, mediaOf, removeMediaFields, setMediaFields, writeDocs, type LocatedMedia, type MediaDoc } from './lib/media-docs';

export const ALLOWLIST_FILE = 'ontology/generic-media-allowlist.json';

function arg(argv: string[], k: string): string | undefined {
  const i = argv.indexOf(k);
  return i >= 0 ? argv[i + 1] : undefined;
}

export interface GenericReport {
  reusedPictures: number;
  reusedEvents: number;
  symbolRenders: number;
  symbolEvents: number;
  marked: number;
  cleared: number;
  top: Array<{ picture: string; articles: number; events: number }>;
}

/** Decide and stage the edits for every item; returns the report. Pure over the loaded docs. */
export function markGeneric(docs: MediaDoc[], allow: ReadonlySet<string>, topN = 20): GenericReport {
  // Only pictures a surface would draw: an article page used as thumbnail or
  // an avatar is already hidden by thumbnailProblem() and says nothing about reuse.
  const all: LocatedMedia[] = docs.flatMap((d) => mediaOf(d)).filter((m) => {
    const pic = pictureUrl(m.item);
    return !!pic && thumbnailProblem(pic, m.item.thumbnail ? [m.item.url] : []) === undefined;
  });
  const uses: PictureUse[] = [];
  for (const m of all) {
    const pic = pictureUrl(m.item);
    if (pic) uses.push({ picture: pic, article: articleKey(m.item, pic, m.ev.sources, `${m.doc.file}#${String(m.ev.id)}`) });
  }
  const reused = reusedPictures(uses);
  for (const k of allow) reused.delete(k);
  const reusedEvents = new Set<string>();
  const symbolEvents = new Set<string>();
  const symbolPics = new Set<string>();
  const eventsByPic = new Map<string, Set<string>>();
  let marked = 0;
  let cleared = 0;
  for (const m of all) {
    const pic = pictureUrl(m.item);
    if (!pic) continue;
    const key = pictureKey(pic);
    const evKey = `${m.doc.file}#${String(m.ev.id)}`;
    if (reused.has(key)) {
      reusedEvents.add(evKey);
      const s = eventsByPic.get(key) ?? new Set<string>();
      s.add(evKey);
      eventsByPic.set(key, s);
    }
    if (!allow.has(key) && isSymbolRender(pic)) {
      symbolEvents.add(evKey);
      symbolPics.add(key);
    }
    const d = genericDecision(m.item, pic, reused, allow);
    if (d === 'mark' && setMediaFields(m, { suspect: true, suspectReason: GENERIC_REASON })) marked++;
    if (d === 'clear' && removeMediaFields(m, ['suspect', 'suspectReason'])) cleared++;
  }
  const top = [...reused.entries()]
    .map(([picture, articles]) => ({ picture, articles, events: eventsByPic.get(picture)?.size ?? 0 }))
    .sort((a, b) => b.events - a.events || b.articles - a.articles)
    .slice(0, topN);
  return { reusedPictures: reused.size, reusedEvents: reusedEvents.size, symbolRenders: symbolPics.size, symbolEvents: symbolEvents.size, marked, cleared, top };
}

function main(): void {
  const argv = process.argv.slice(2);
  const root = process.cwd();
  const write = argv.includes('--write');
  const allowPath = path.join(root, ALLOWLIST_FILE);
  const allow = fs.existsSync(allowPath) ? parseAllowlist(JSON.parse(fs.readFileSync(allowPath, 'utf8'))) : new Set<string>();
  const docs: MediaDoc[] = [];
  for (const slug of fs.readdirSync(path.join(root, 'trackers')).sort()) {
    if (!fs.existsSync(path.join(root, 'trackers', slug, 'tracker.json'))) continue;
    for (const f of eventFilesOf(root, slug)) {
      const d = loadMediaDoc(root, f);
      if (d) docs.push(d);
    }
  }
  const r = markGeneric(docs, allow, Number(arg(argv, '--top') ?? 20) || 20);
  const written = write ? writeDocs(root, docs) : [];
  const lines = [
    '### Generic pictures',
    '',
    `Reused by ≥ 3 articles: ${r.reusedPictures} pictures on ${r.reusedEvents} events. Wikimedia flag/seal/emblem/logo renders: ${r.symbolRenders} pictures on ${r.symbolEvents} events. Allowlisted: ${allow.size}.`,
    `${write ? 'Marked' : 'Would mark'} ${r.marked} item(s) generic, ${write ? 'cleared' : 'would clear'} ${r.cleared}; files written: ${written.length}.`,
    '',
    '| Events | Articles | Picture |',
    '|---:|---:|---|',
    ...r.top.map((t) => `| ${t.events} | ${t.articles} | ${t.picture.slice(0, 110)} |`),
  ];
  console.log(lines.join('\n'));
  if (process.env.GITHUB_STEP_SUMMARY) fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, lines.join('\n') + '\n');
  const json = arg(argv, '--json');
  if (json) fs.writeFileSync(json, JSON.stringify(r, null, 2) + '\n');
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) main();
