/**
 * media-docs.ts — read a tracker's event files with the position of every
 * media item, and write fields onto items without reformatting the file.
 *
 * Shared by the writers that mark media (check-new-media.ts,
 * mark-generic-media.ts). Event files mix layouts (pretty and one-line
 * objects), so edits are spliced token by token (json-splice.ts) and the diff
 * is only the fields added or changed.
 */
import fs from 'node:fs';
import path from 'node:path';
import { parseLocated, prop, appendProp, removeProp, replaceValue, spliceOrStringify, type JsonNode, type TextEdit } from './json-splice';

export interface MediaLike {
  type?: string;
  url?: string;
  thumbnail?: string;
  source?: string;
  suspect?: boolean;
  suspectReason?: string;
  width?: number;
  height?: number;
  format?: string;
  [k: string]: unknown;
}

export interface EventLike {
  id?: unknown;
  title?: string;
  year?: unknown;
  sources?: Array<{ url?: string; tier?: number; name?: string }>;
  media?: MediaLike[];
  [k: string]: unknown;
}

export interface LocatedEvent {
  ev: EventLike;
  node: JsonNode;
}

export interface MediaDoc {
  /** Repo-relative path, forward slashes. */
  file: string;
  text: string;
  /** Parsed file; edits are made to it too, to prove the splice. */
  data: unknown;
  /** Events in document order. */
  events: LocatedEvent[];
  edits: TextEdit[];
}

export interface LocatedMedia {
  doc: MediaDoc;
  ev: EventLike;
  item: MediaLike;
  node: JsonNode;
}

/** Events of a partition (array of events) or a timeline (eras with `events`), with their nodes. */
export function parseMediaDoc(file: string, text: string): MediaDoc {
  const data = JSON.parse(text) as unknown;
  const root = parseLocated(text);
  const events: LocatedEvent[] = [];
  const doc: MediaDoc = { file, text, data, events, edits: [] };
  if (!Array.isArray(data) || root.kind !== 'array') return doc;
  if (path.basename(file) === 'timeline.json') {
    data.forEach((era: { events?: EventLike[] }, i: number) => {
      const eraNode = root.items[i];
      const evNode = eraNode && prop(eraNode, 'events')?.value;
      if (!Array.isArray(era?.events) || evNode?.kind !== 'array') return;
      era.events.forEach((ev, j) => {
        if (ev && typeof ev === 'object' && evNode.items[j]) events.push({ ev, node: evNode.items[j] });
      });
    });
  } else {
    data.forEach((ev: EventLike, i: number) => {
      if (ev && typeof ev === 'object' && root.items[i]) events.push({ ev, node: root.items[i] });
    });
  }
  return doc;
}

/** Every media item of a document, with its node. */
export function mediaOf(doc: MediaDoc): LocatedMedia[] {
  const out: LocatedMedia[] = [];
  for (const { ev, node } of doc.events) {
    const mediaNode = prop(node, 'media')?.value;
    if (!Array.isArray(ev.media) || mediaNode?.kind !== 'array') continue;
    ev.media.forEach((item, k) => {
      const itemNode = mediaNode.items[k];
      if (item && typeof item === 'object' && itemNode?.kind === 'object') out.push({ doc, ev, item, node: itemNode });
    });
  }
  return out;
}

/**
 * Set `fields` on a located item, in memory and as a pending splice: an
 * existing key is replaced in place, new keys are appended after the last
 * property in the object's own layout. `undefined` values are skipped.
 * Returns true when anything changed.
 */
export function setMediaFields(m: LocatedMedia, fields: Record<string, unknown>): boolean {
  const appended: TextEdit[] = [];
  let changed = false;
  for (const [key, value] of Object.entries(fields)) {
    if (value === undefined) continue;
    if (JSON.stringify(m.item[key]) === JSON.stringify(value)) continue;
    changed = true;
    if (key in m.item) {
      const e = replaceValue(m.node, key, value);
      if (e) m.doc.edits.push(e);
    } else {
      appended.push(appendProp(m.doc.text, m.node, key, value));
    }
    m.item[key] = value;
  }
  if (appended.length) {
    // Same insertion point for every new key: one edit, keys in order.
    m.doc.edits.push({ start: appended[0].start, end: appended[0].end, text: appended.map((e) => e.text).join('') });
  }
  return changed;
}

/** Remove `keys` from a located item (in memory and as splices). Returns true when anything was removed. */
export function removeMediaFields(m: LocatedMedia, keys: readonly string[]): boolean {
  let changed = false;
  for (const key of keys) {
    if (!(key in m.item)) continue;
    const e = removeProp(m.doc.text, m.node, key);
    if (e) m.doc.edits.push(e);
    delete m.item[key];
    changed = true;
  }
  return changed;
}

/** The text to write for a document with pending edits, or null when it has none. */
export function renderDoc(doc: MediaDoc): { text: string; spliced: boolean } | null {
  if (!doc.edits.length) return null;
  return spliceOrStringify(doc.text, doc.edits, doc.data);
}

/** Event files of one tracker: timeline.json first, then partitions oldest first. Repo-relative. */
export function eventFilesOf(root: string, slug: string): string[] {
  const base = `trackers/${slug}/data`;
  const files: string[] = [];
  if (fs.existsSync(path.join(root, base, 'timeline.json'))) files.push(`${base}/timeline.json`);
  const evDir = path.join(root, base, 'events');
  if (fs.existsSync(evDir)) {
    for (const f of fs.readdirSync(evDir).sort()) if (/^\d{4}-\d{2}-\d{2}\.json$/.test(f)) files.push(`${base}/events/${f}`);
  }
  return files;
}

/** Load a document, or undefined when it does not parse (the validators report that). */
export function loadMediaDoc(root: string, file: string): MediaDoc | undefined {
  try {
    return parseMediaDoc(file, fs.readFileSync(path.join(root, file), 'utf8'));
  } catch {
    return undefined;
  }
}

/** Write every document with pending edits; returns the files written. */
export function writeDocs(root: string, docs: readonly MediaDoc[]): string[] {
  const written: string[] = [];
  for (const doc of docs) {
    const out = renderDoc(doc);
    if (!out) continue;
    if (!out.spliced) console.warn(`::warning file=${doc.file}::splice did not reproduce the edit; rewrote the file with JSON.stringify`);
    fs.writeFileSync(path.join(root, doc.file), out.text);
    written.push(doc.file);
  }
  return written;
}
