/**
 * edition-node.ts — reading the editions (`public/_edition/AAAA-MM-DD.json`)
 * from disk, for the pages and for the script that writes the next one.
 * Paths from process.cwd(): a path from import.meta.url points into dist/ in
 * the static build.
 */
import fs from 'node:fs';
import path from 'node:path';
import { EditionSchema, type Edition } from './edition';

export const EDITION_DIR = 'public/_edition';
const FILE = /^\d{4}-\d{2}-\d{2}\.json$/;

let memo: { dir: string; editions: Edition[] } | null = null;

/** Every edition, newest first. A file that does not validate stops the build: it is ours. */
export function loadEditions(root = process.cwd(), { fresh = false }: { fresh?: boolean } = {}): Edition[] {
  const dir = path.join(root, EDITION_DIR);
  if (!fresh && memo?.dir === dir) return memo.editions;
  const files = fs.existsSync(dir) ? fs.readdirSync(dir).filter((f) => FILE.test(f)).sort().reverse() : [];
  const editions = files.map((f) => {
    const e = EditionSchema.parse(JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8')));
    if (`${e.date}.json` !== f) throw new Error(`${EDITION_DIR}/${f} says it is the edition of ${e.date}`);
    return e;
  });
  memo = { dir, editions };
  return editions;
}

/** What the editions said of a topic's events in a language, by event: a translation the topic's page can use before its own arrives. */
export function editionTexts(tracker: string, locale: string, root = process.cwd()): Map<string, { title?: string; text?: string }> {
  if (locale !== 'es' && locale !== 'fr' && locale !== 'pt') return new Map();
  return new Map(loadEditions(root).flatMap((e) => e.stories).filter((s) => s.tracker === tracker && s.title[locale]).reverse()
    .map((s) => [s.eventId, { title: s.title[locale], ...(locale === 'es' && s.text.es ? { text: s.text.es } : {}) }]));
}
