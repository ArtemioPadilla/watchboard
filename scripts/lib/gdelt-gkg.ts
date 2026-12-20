/**
 * gdelt-gkg.ts — GDELT through its 15-minute file exports, not the DOC API.
 *
 * The DOC API (api.gdeltproject.org/api/v2/doc/doc) delivered 0 items in every
 * heavy run of December 2026: it allows one request per 5 s per IP and the scan
 * sent six at a time (HTTP 429), it reads an 8–15-word searchContext as an AND
 * of every word and answers plain text ("Your search…") instead of JSON, and
 * from the runners it mostly timed out or reset.
 *
 * The file exports have no key and no rate limit. Every 15 minutes GDELT
 * publishes a Global Knowledge Graph (GKG) file, announced in
 *   http://data.gdeltproject.org/gdeltv2/lastupdate.txt
 * as `<size> <md5> http://data.gdeltproject.org/gdeltv2/<YYYYMMDDHHMMSS>.gkg.csv.zip`.
 * Each row is one article GDELT saw in those 15 minutes: its URL, publisher
 * domain, themes, places and, in the Extras column, `<PAGE_TITLE>`. The
 * translated stream (lastupdate-translation.txt) covers 65 other languages.
 *
 * This module reads the newest files covering the scan window (at most
 * MAX_FILES per stream, each ≤ MAX_ZIP_BYTES, under one time budget), turns
 * rows with a title into dated candidates, and leaves matching them to a
 * tracker to the caller. The zip is read with node:zlib (one deflated entry).
 */
import { inflateRawSync } from 'node:zlib';

// http:// answers 301 to https://; ask https directly.
export const GDELT_LASTUPDATE_URL = 'https://data.gdeltproject.org/gdeltv2/lastupdate.txt';
export const GDELT_LASTUPDATE_TRANSLATION_URL = 'https://data.gdeltproject.org/gdeltv2/lastupdate-translation.txt';
/** Files GDELT publishes per hour. */
const FILE_INTERVAL_MS = 15 * 60_000;
/** Newest files tried per stream and run (2 h each). */
export const MAX_FILES = { english: 8, translation: 8 } as const;
/**
 * The translated stream announces a file about an hour before it can be
 * downloaded (2026-12-20 06:06 UTC: lastupdate-translation.txt listed 06:00,
 * every file after 05:00 answered 404). Its window reaches back this much
 * further, so a file that was not out yet at one run is read by the next.
 */
export const TRANSLATION_LAG_MS = 90 * 60_000;
/** A GKG zip is ~1–5 MB; anything bigger is not read. */
export const MAX_ZIP_BYTES = 25 * 1024 * 1024;

export interface GkgRow {
  /** Publication capture time, ISO. */
  timestamp: string;
  url: string;
  domain: string;
  title: string;
  themes: string[];
  /** Translated stream only: the source language code GDELT reports (e.g. "spa"). */
  sourceLanguage?: string;
}

/** Parse lastupdate.txt: the GKG file's URL and its timestamp. */
export function parseLastUpdate(text: string): { url: string; stamp: string } | null {
  for (const line of text.split('\n')) {
    const url = line.trim().split(/\s+/)[2];
    const m = url?.match(/\/(\d{14})\.(?:translation\.)?gkg\.csv\.zip$/);
    if (url && m) return { url, stamp: m[1] };
  }
  return null;
}

/** YYYYMMDDHHMMSS → epoch ms (UTC), or NaN. */
export function stampToMs(stamp: string): number {
  const m = stamp.match(/^(\d{4})(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})$/);
  return m ? Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +m[6]) : NaN;
}

function msToStamp(ms: number): string {
  return new Date(ms).toISOString().replace(/[-:T]/g, '').slice(0, 14);
}

/**
 * URLs of the GKG files from `latest` back to `since` (newest first), at most
 * `max`. Files are named by the quarter hour they cover.
 */
export function gkgFileUrls(latestUrl: string, latestStamp: string, since: Date, max: number): string[] {
  const latest = stampToMs(latestStamp);
  if (Number.isNaN(latest)) return [];
  const out: string[] = [];
  const base = latestUrl.replace(/^http:\/\//, 'https://');
  for (let t = latest; t > since.getTime() - FILE_INTERVAL_MS && out.length < max; t -= FILE_INTERVAL_MS) {
    out.push(base.replace(latestStamp, msToStamp(t)));
  }
  return out;
}

/**
 * The first file of a zip archive, inflated. GDELT's archives hold exactly
 * one deflated (or stored) CSV. Sizes come from the central directory, which
 * is right even when the local header defers them to a data descriptor.
 */
export function unzipFirstEntry(zip: Uint8Array): Buffer {
  const buf = Buffer.from(zip.buffer, zip.byteOffset, zip.byteLength);
  // End of central directory: signature 0x06054b50, within the last 64 KB.
  let eocd = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 65_557); i--) {
    if (buf.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
  }
  if (eocd < 0) throw new Error('zip: no end of central directory');
  const cd = buf.readUInt32LE(eocd + 16);
  if (buf.readUInt32LE(cd) !== 0x02014b50) throw new Error('zip: bad central directory');
  const method = buf.readUInt16LE(cd + 10);
  const compressed = buf.readUInt32LE(cd + 20);
  const localOffset = buf.readUInt32LE(cd + 42);
  if (buf.readUInt32LE(localOffset) !== 0x04034b50) throw new Error('zip: bad local header');
  const start = localOffset + 30 + buf.readUInt16LE(localOffset + 26) + buf.readUInt16LE(localOffset + 28);
  const data = buf.subarray(start, start + compressed);
  if (method === 0) return Buffer.from(data);
  if (method === 8) return inflateRawSync(data);
  throw new Error(`zip: unsupported compression method ${method}`);
}

function decodeEntities(s: string): string {
  return s
    .replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#0?39;|&apos;/g, "'")
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>')
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => safeCodePoint(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, n) => safeCodePoint(Number(n)));
}

function safeCodePoint(n: number): string {
  return Number.isInteger(n) && n > 0 && n <= 0x10ffff ? String.fromCodePoint(n) : '';
}

/**
 * Rows of a GKG 2.1 CSV (tab-separated, 27 columns) that carry a page title.
 * Columns used: 1 DATE, 3 SourceCommonName, 4 DocumentIdentifier (the URL),
 * 7 V1Themes, 25 TranslationInfo, 26 Extras (`<PAGE_TITLE>…</PAGE_TITLE>`).
 */
export function parseGkgCsv(csv: string): GkgRow[] {
  const out: GkgRow[] = [];
  for (const line of csv.split('\n')) {
    if (!line) continue;
    const c = line.split('\t');
    if (c.length < 27) continue;
    const ms = stampToMs(c[1]);
    const url = c[4];
    const title = decodeEntities(c[26].match(/<PAGE_TITLE>([\s\S]*?)<\/PAGE_TITLE>/)?.[1] ?? '').replace(/\s+/g, ' ').trim();
    if (Number.isNaN(ms) || !/^https?:\/\//.test(url) || title.length < 15) continue;
    const lang = c[25].match(/srclc:([a-z]{3})/)?.[1];
    out.push({
      timestamp: new Date(ms).toISOString(),
      url,
      domain: c[3],
      title,
      themes: c[7] ? c[7].split(';').filter(Boolean) : [],
      ...(lang ? { sourceLanguage: lang } : {}),
    });
  }
  return out;
}

export interface GkgFetchResult {
  rows: GkgRow[];
  /** Files read / attempted, per stream. */
  files: { attempted: number; ok: number };
  failed: { url: string; reason: string }[];
}

type FetchLike = (url: string, init: RequestInit) => Promise<Response>;

/**
 * Read the GKG files of one stream that cover `since`..now, newest first,
 * within `budgetMs` overall. One failed file does not stop the others; a
 * failed lastupdate.txt fails the stream.
 */
export async function fetchGkgStream(opts: {
  lastUpdateUrl: string;
  since: Date;
  maxFiles: number;
  budgetMs: number;
  fetchImpl?: FetchLike;
  userAgent?: string;
  timeoutMs?: number;
}): Promise<GkgFetchResult> {
  const doFetch: FetchLike = opts.fetchImpl ?? ((u, i) => fetch(u, i));
  const headers = { 'User-Agent': opts.userAgent ?? 'Watchboard/1.0 hourly-scan' };
  const timeoutMs = opts.timeoutMs ?? 15_000;
  const deadline = Date.now() + opts.budgetMs;
  const result: GkgFetchResult = { rows: [], files: { attempted: 0, ok: 0 }, failed: [] };

  const lu = await doFetch(opts.lastUpdateUrl, { headers, signal: AbortSignal.timeout(timeoutMs) });
  if (!lu.ok) throw new Error(`lastupdate HTTP ${lu.status}`);
  const latest = parseLastUpdate(await lu.text());
  if (!latest) throw new Error('lastupdate: no GKG file listed');

  for (const url of gkgFileUrls(latest.url, latest.stamp, opts.since, opts.maxFiles)) {
    if (Date.now() > deadline) break;
    result.files.attempted++;
    try {
      const res = await doFetch(url, { headers, signal: AbortSignal.timeout(Math.min(timeoutMs, Math.max(1_000, deadline - Date.now()))) });
      // GDELT occasionally skips a quarter hour: a missing file is not an outage.
      if (res.status === 404) { result.failed.push({ url, reason: 'HTTP 404' }); continue; }
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const len = Number(res.headers.get('content-length') ?? 0);
      if (len > MAX_ZIP_BYTES) throw new Error(`too large (${len} bytes)`);
      const zip = new Uint8Array(await res.arrayBuffer());
      if (zip.byteLength > MAX_ZIP_BYTES) throw new Error(`too large (${zip.byteLength} bytes)`);
      result.rows.push(...parseGkgCsv(unzipFirstEntry(zip).toString('utf8')));
      result.files.ok++;
    } catch (err) {
      const e = err as { name?: string; message?: string };
      result.failed.push({ url, reason: e?.name === 'TimeoutError' ? 'timeout' : (e?.message ?? String(err)) });
    }
  }
  return result;
}

/** Score a headline against the trackers: best tracker and its score (0–1). */
export type GkgRouter = (row: GkgRow) => { tracker: string | null; score: number; known: boolean };

/** Rows kept per run, after routing. GDELT is wide and noisy: it adds to the
 *  scan's own feeds, it does not replace them. */
export const MAX_GDELT_CANDIDATES = 60;
/** keyword-match score a row needs: the light scan queues from 0.25, but a
 *  sample of 3,136 rows (2 h, 2026-12-20) kept mostly unrelated local news
 *  between 0.25 and 0.5 ("Banbury police drop-in" → papua-riots-2026). */
export const MIN_GDELT_SCORE = 0.5;

function titleKey(title: string): string {
  // Syndicated copies (Big News Network sites, " – Outlet" suffixes) share a headline.
  return title.toLowerCase().replace(/\s[–|-]\s[^–|-]{2,40}$/, '').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
}

/**
 * Route GKG rows and keep the best: score ≥ MIN_GDELT_SCORE, one row per URL
 * and per headline, listed outlets (`known`) before unknown sites, then by
 * score, then newest; at most `cap`.
 */
export function pickGkgCandidates(rows: GkgRow[], route: GkgRouter, cap: number = MAX_GDELT_CANDIDATES): { row: GkgRow; tracker: string; score: number }[] {
  const scored: { row: GkgRow; tracker: string; score: number; known: boolean }[] = [];
  for (const row of rows) {
    const r = route(row);
    if (r.tracker && r.score >= MIN_GDELT_SCORE) scored.push({ row, tracker: r.tracker, score: r.score, known: r.known });
  }
  scored.sort((a, b) =>
    Number(b.known) - Number(a.known) || b.score - a.score || b.row.timestamp.localeCompare(a.row.timestamp));
  const urls = new Set<string>();
  const titles = new Set<string>();
  const out: { row: GkgRow; tracker: string; score: number }[] = [];
  for (const s of scored) {
    const tk = titleKey(s.row.title);
    if (urls.has(s.row.url) || titles.has(tk)) continue;
    urls.add(s.row.url);
    titles.add(tk);
    out.push({ row: s.row, tracker: s.tracker, score: s.score });
    if (out.length >= cap) break;
  }
  return out;
}
