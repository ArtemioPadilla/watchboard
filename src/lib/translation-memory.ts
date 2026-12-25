/**
 * translation-memory.ts — the translations accepted so far, by the English
 * they translate (`i18n/memory/{locale}.json`, written by scripts/translate/).
 *
 * Read by the pipeline that fills it (scripts/translate/string-table.ts) and
 * by the build. A translated file is served only while it translates the whole
 * English file (locale-data.ts), and a day's partition changes whenever an
 * event is added to it: on 2026-12-22 the memory held 380 whole events in
 * Spanish and the site served 311. An event is a unit of its own: its strings
 * are in the memory or they are not, whatever is filed next to it. Its address
 * in Spanish (`/es/{tracker}/events/…`) stands on that.
 *
 * Build and scripts only (node:fs, node:crypto).
 */
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { ownNumbers } from './own-numbers';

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

export const sha256 = (s: string): string => createHash('sha256').update(s).digest('hex');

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

const cache = new Map<string, Memory>();

/** `readMemory` for the page, read once per process: the build asks for every event of every page. */
export function cachedMemory(locale: string, root: string = process.cwd()): Memory {
  const key = `${root}|${locale}`;
  let m = cache.get(key);
  if (!m) {
    m = readMemory(root, locale);
    if (locale === 'fr') for (const e of Object.values(m.entries)) e.t = ownNumbers(e.t, locale);
    cache.set(key, m);
  }
  return m;
}

/**
 * Strings that need no translation and never go to the model: no letter at
 * all ("—", "1,200", "2026-12-01") or a bare URL. They map to themselves.
 */
export function isIdentityString(s: string): boolean {
  const t = s.trim();
  return !/\p{L}/u.test(t) || /^https?:\/\/\S+$/.test(t);
}

/** The translation of `english`, from the memory or because it needs none. */
export function lookup(m: Memory, english: string): string | undefined {
  if (isIdentityString(english)) return english;
  return m.entries[sha256(english)]?.t;
}

export interface EventText { title: string; detail: string; whyItMatters?: string }

/**
 * The event with its text translated, or null while any of it is missing: half
 * an event in Spanish is not a Spanish event. Everything else is the English's.
 */
export function eventFromMemory<E extends EventText>(m: Memory, ev: E): E | null {
  const title = lookup(m, ev.title);
  if (title === undefined) return null;
  const detail = lookup(m, ev.detail);
  if (detail === undefined) return null;
  if (!ev.whyItMatters) return { ...ev, title, detail };
  const whyItMatters = lookup(m, ev.whyItMatters);
  return whyItMatters === undefined ? null : { ...ev, title, detail, whyItMatters };
}
