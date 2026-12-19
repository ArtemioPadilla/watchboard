/**
 * check-wikimedia-media.ts — hide Wikipedia pictures that illustrate a
 * different event.
 *
 * scripts/backfill-wikimedia.ts gave ~1,500 events a picture by searching
 * Wikipedia for the event title. When the search missed, the event shows a
 * confident picture of something else (scripts/lib/wikimedia-match.ts has
 * the examples and the rule). This script applies that rule to every media
 * item the backfill wrote (source "Wikipedia / …" or "Wikimedia Commons / …"
 * with an upload.wikimedia.org thumbnail) and marks the mismatches
 * `suspect: true` with a `suspectReason`, which usableMedia() already hides
 * on every surface. Nothing is deleted: the item keeps its link, and a human
 * can drop the flag.
 *
 * Usage:
 *   npx tsx scripts/check-wikimedia-media.ts                 # report only
 *   npx tsx scripts/check-wikimedia-media.ts --write         # mark suspects
 *   npx tsx scripts/check-wikimedia-media.ts --tracker world-war-2
 *   npx tsx scripts/check-wikimedia-media.ts --list out.tsv  # every verdict, for review
 *
 * Files are edited token by token (scripts/lib/json-splice.ts), so compact
 * layouts survive and the diff is only the added fields.
 */
import fs from 'node:fs';
import path from 'node:path';
import { corpusDocFreq, trackerWords } from './lib/wikimedia-match-node';
import { isSearchBackfilled, matchWikimedia, articleTitle, fileTitle, type MatchVerdict } from './lib/wikimedia-match';
import { parseLocated, prop, appendProp, spliceOrStringify, type JsonNode, type TextEdit } from './lib/json-splice';

const TRACKERS_DIR = 'trackers';

interface Media {
  url?: string;
  source?: string;
  thumbnail?: string;
  suspect?: boolean;
  suspectReason?: string;
}
interface Ev {
  id?: string;
  title?: string;
  detail?: string;
  year?: string;
  media?: Media[];
}

interface Doc {
  file: string;
  text: string;
  /** The parsed file; edits are made to it too, to prove the splice. */
  data: unknown;
  /** Events in document order, with the located node of each. */
  events: Array<{ ev: Ev; node: JsonNode }>;
}

function eventsOf(file: string, text: string): Doc {
  const data = JSON.parse(text);
  const root = parseLocated(text);
  const events: Doc['events'] = [];
  const isTimeline = path.basename(file) === 'timeline.json';
  if (!Array.isArray(data) || root.kind !== 'array') return { file, text, data, events };
  if (isTimeline) {
    data.forEach((era: { events?: Ev[] }, i: number) => {
      const eraNode = root.items[i];
      const evNode = eraNode && prop(eraNode, 'events')?.value;
      if (!Array.isArray(era?.events) || evNode?.kind !== 'array') return;
      era.events.forEach((ev, j) => events.push({ ev, node: evNode.items[j] }));
    });
  } else {
    data.forEach((ev: Ev, i: number) => events.push({ ev, node: root.items[i] }));
  }
  return { file, text, data, events };
}

function loadDocs(slug: string): Doc[] {
  const dir = path.join(TRACKERS_DIR, slug, 'data');
  const files: string[] = [];
  if (fs.existsSync(path.join(dir, 'timeline.json'))) files.push(path.join(dir, 'timeline.json'));
  const evDir = path.join(dir, 'events');
  if (fs.existsSync(evDir)) for (const f of fs.readdirSync(evDir).sort()) if (f.endsWith('.json')) files.push(path.join(evDir, f));
  const docs: Doc[] = [];
  for (const f of files) {
    try {
      docs.push(eventsOf(f, fs.readFileSync(f, 'utf8')));
    } catch {
      // Unparseable files are validate-data's business.
    }
  }
  return docs;
}

/** One insertion adding `"suspect": true` and `"suspectReason"` after the item's last property, in its layout. */
function flagEdit(text: string, item: JsonNode, reason: string): TextEdit {
  const e = appendProp(text, item, 'suspect', true);
  const sep = /^,\n[ \t]*/.exec(e.text)?.[0] ?? ', ';
  return { ...e, text: `${e.text}${sep}"suspectReason": ${JSON.stringify(reason)}` };
}

function main() {
  const args = process.argv.slice(2);
  const write = args.includes('--write');
  const ti = args.indexOf('--tracker');
  const only = ti !== -1 ? args[ti + 1] : null;
  const li = args.indexOf('--list');
  const listPath = li !== -1 ? args[li + 1] : null;

  const df = corpusDocFreq();
  const slugs = fs.readdirSync(TRACKERS_DIR).filter((s) => fs.existsSync(path.join(TRACKERS_DIR, s, 'tracker.json')) && (!only || s === only));
  let checked = 0;
  let already = 0;
  let marked = 0;
  const perTracker: Record<string, number> = {};
  const rows: string[] = ['verdict\tslug\tyear\tevent\tarticle\tfile\tarticleCov\tcombinedCov\tfileCov\treason'];

  for (const slug of slugs) {
    const tracker = trackerWords(slug);
    for (const doc of loadDocs(slug)) {
      const edits: TextEdit[] = [];
      for (const { ev, node } of doc.events) {
        const mediaNode = node && prop(node, 'media')?.value;
        (ev.media ?? []).forEach((m, k) => {
          if (!isSearchBackfilled(m)) return;
          checked++;
          const v: MatchVerdict = matchWikimedia(m, { title: ev.title, detail: ev.detail, year: ev.year, tracker }, df);
          rows.push([v.suspect ? 'SUSPECT' : 'ok', slug, ev.year ?? '', ev.title ?? '', articleTitle(m), fileTitle(m.thumbnail), v.articleCoverage.toFixed(2), v.combinedCoverage.toFixed(2), v.fileCoverage.toFixed(2), v.reason ?? ''].map((c) => String(c).replace(/\t/g, ' ')).join('\t'));
          if (!v.suspect) return;
          if (m.suspect) {
            already++;
            return;
          }
          marked++;
          perTracker[slug] = (perTracker[slug] ?? 0) + 1;
          const itemNode = mediaNode?.kind === 'array' ? mediaNode.items[k] : undefined;
          if (!itemNode || itemNode.kind !== 'object') return;
          edits.push(flagEdit(doc.text, itemNode, v.reason!));
          m.suspect = true;
          m.suspectReason = v.reason;
        });
      }
      if (write && edits.length > 0) {
        const out = spliceOrStringify(doc.text, edits, doc.data);
        if (!out.spliced) console.warn(`::warning::${doc.file}: splice did not reproduce the edit; file re-serialised`);
        fs.writeFileSync(doc.file, out.text);
      }
    }
  }

  if (listPath) fs.writeFileSync(listPath, rows.join('\n') + '\n');
  console.log(`Wikimedia search pictures checked: ${checked}`);
  console.log(`  mismatches already hidden: ${already}`);
  console.log(`  mismatches ${write ? 'marked suspect' : 'found (not written; --write to mark)'}: ${marked}`);
  for (const [s, n] of Object.entries(perTracker).sort((a, b) => b[1] - a[1])) console.log(`    ${s}: ${n}`);
}

main();
