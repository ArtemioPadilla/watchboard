#!/usr/bin/env tsx
/**
 * prefetch-sources.ts — the hourly act job's "Read the sources" step
 * (2026-12-20, round-3 audit agents #1/#4/#9; scripts/lib/source-text.ts).
 *
 * For each source URL of the triage entry (at most MAX_SOURCES):
 *   - bsky.app post   → public AppView getPostThread (no key): text, date,
 *                        link card; then the linked article, once, for its
 *                        meta and body; picture from the article, else the
 *                        card's or the post's own picture, never the avatar;
 *   - aggregator link → the outlet's own page, looked up by its headline in
 *                        the outlet's sitemap (scripts/lib/find-original.ts);
 *                        not found: the feed's title and description;
 *   - any other page  → og:/article: meta and the first ~1,500 body characters.
 * Every picture passes `imageGate()` and a probe of its first bytes (image,
 * at least 200×100, scripts/lib/image-probe.ts); otherwise the source has none.
 *
 * Writes into --out-dir (default /tmp):
 *   media-prefetch.json  [{url, thumbnail, source, found, rejected?}] — the
 *                        shape the act prompt already reads
 *   source-text.txt      SOURCE TEXT section (≤ 9,000 characters)
 *   corroboration.txt    SAME STORY section (scripts/lib/corroboration.ts)
 *   source-fetch.json    [{url, kind, ok, status?, error?}] for the run's
 *                        metrics file, so the nightly can retry what failed
 *
 * Env: ENTRY_DATA (the triage entry). Flags: --candidates <file> (this
 * scan's candidates), --pending <file> (the light scan's queue), --out-dir.
 * Never fails the step: a source that cannot be read is reported as such.
 */
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { safeFetch } from '../thumbnail-utils.js';
import { probeImage } from '../lib/image-probe.js';
import {
  blueskyThreadUrl,
  cleanText,
  extractBodyText,
  extractMeta,
  imageGate,
  parseBlueskyPostUrl,
  readBlueskyThread,
  renderSourceTexts,
  sourceKindOf,
  type SourceRead,
} from '../lib/source-text.js';
import { findCorroborators, renderCorroborators, type PoolItem } from '../lib/corroboration.js';
import { splitOutletSuffix } from '../lib/alert-format.js';
import { findOriginal, hostsOfOutlet, sitemapGetter } from '../lib/find-original.js';
import { loadOutletIndex } from '../../src/lib/coverage/coverage-node.js';
import { lookupOutlet } from '../../src/lib/coverage/outlets.js';
import { hostOf } from '../../src/lib/source-tiers.js';

export const MAX_SOURCES = 6;
const FETCH_TIMEOUT_MS = 10_000;
const HTML_MAX_BYTES = 800_000;
export const UA = 'Mozilla/5.0 (compatible; WatchboardBot/1.0; +https://watchboard.dev/methodology/)';

type Obj = Record<string, unknown>;

export interface Deps {
  fetchJson: (url: string) => Promise<{ status: number; json: unknown }>;
  fetchHtml: (url: string) => Promise<{ status: number; html: string; finalUrl: string }>;
  probe: (url: string) => Promise<{ ok: boolean; reason?: string }>;
  /** The outlet's page for a headline an aggregator carries, or null. */
  original?: (headline: string, hosts: readonly string[], day: string | undefined) => Promise<{ url: string } | null>;
}

async function readCapped(res: Response, max: number): Promise<string> {
  const reader = res.body?.getReader();
  if (!reader) return '';
  const chunks: Uint8Array[] = [];
  let total = 0;
  while (total < max) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    total += value.byteLength;
  }
  try { await reader.cancel(); } catch { /* ignore */ }
  const buf = new Uint8Array(Math.min(total, max));
  let off = 0;
  for (const c of chunks) {
    const take = Math.min(c.byteLength, buf.length - off);
    buf.set(c.subarray(0, take), off);
    off += take;
    if (off >= buf.length) break;
  }
  return new TextDecoder('utf-8', { fatal: false }).decode(buf);
}

const getSitemap = sitemapGetter(FETCH_TIMEOUT_MS);

/** Where the outlet of an aggregator item publishes: the feed says, else its name does. */
function outletHosts(feed: PoolItem): string[] {
  const { outlet } = splitOutletSuffix(feed.title);
  const said = hostOf(feed.outletUrl);
  const known = outlet ? hostsOfOutlet(outlet, (n) => lookupOutlet(loadOutletIndex(), { name: n })?.domains ?? []) : [];
  return [...new Set([...(said ? [said] : []), ...known])];
}

export const realDeps: Deps = {
  original: (headline, hosts, day) => findOriginal(headline, hosts, getSitemap, { around: day }),
  async fetchJson(url) {
    const res = await fetch(url, { headers: { 'User-Agent': UA, Accept: 'application/json' }, signal: AbortSignal.timeout(FETCH_TIMEOUT_MS) });
    const text = await res.text();
    let json: unknown = null;
    try { json = JSON.parse(text); } catch { /* not JSON */ }
    return { status: res.status, json };
  },
  async fetchHtml(url) {
    const { response, finalUrl } = await safeFetch(url, {
      method: 'GET',
      timeoutMs: FETCH_TIMEOUT_MS,
      headers: { 'User-Agent': UA, Accept: 'text/html,application/xhtml+xml', 'Accept-Language': 'en,es;q=0.8,fr;q=0.6' },
    });
    const html = response.ok ? await readCapped(response, HTML_MAX_BYTES) : '';
    if (!response.ok) { try { await response.body?.cancel(); } catch { /* ignore */ } }
    return { status: response.status, html, finalUrl };
  },
  async probe(url) {
    const v = await probeImage(url);
    return { ok: v.ok, reason: v.reason };
  },
};

/** Pick the first picture that passes the URL gate and the byte probe. */
async function pickImage(candidates: Array<string | undefined>, pageUrls: string[], deps: Deps): Promise<{ image: string | null; rejected?: string }> {
  const reasons: string[] = [];
  for (const c of candidates) {
    if (!c) continue;
    const gate = imageGate(c, pageUrls);
    if (!gate.ok) { reasons.push(gate.reason ?? 'gate'); continue; }
    const p = await deps.probe(c);
    if (p.ok) return { image: c };
    reasons.push(p.reason ?? 'probe');
  }
  return { image: null, ...(reasons.length ? { rejected: reasons.join(', ') } : {}) };
}

async function readPage(url: string, deps: Deps): Promise<{ status: number; meta: ReturnType<typeof extractMeta> | null; body: string; finalUrl: string; error?: string }> {
  try {
    const r = await deps.fetchHtml(url);
    if (r.status >= 400 || !r.html) return { status: r.status, meta: null, body: '', finalUrl: r.finalUrl };
    return { status: r.status, meta: extractMeta(r.html, r.finalUrl), body: extractBodyText(r.html), finalUrl: r.finalUrl };
  } catch (e) {
    return { status: 0, meta: null, body: '', finalUrl: url, error: (e as Error).message?.slice(0, 120) ?? 'error' };
  }
}

/** Read one source. `feed` is the candidate the scan holds for this URL, if any. */
export async function readSource(url: string, feed: PoolItem | undefined, deps: Deps): Promise<SourceRead> {
  const kind = sourceKindOf(url);
  const feedSummary = feed?.summary ? cleanText(feed.summary) : undefined;
  if (kind === 'aggregator') {
    const found = feed?.title ? await deps.original?.(splitOutletSuffix(cleanText(feed.title)).headline, outletHosts(feed), feed.timestamp?.slice(0, 10)).catch(() => null) : null;
    if (found) {
      const page = await readSource(found.url, undefined, deps);
      if (page.ok) return { ...page, url, linkedUrl: found.url, original: true, feedSummary, publishedAt: page.publishedAt ?? feed?.timestamp };
    }
    return { url, kind, ok: !!(feed?.title || feedSummary), title: feed?.title ? cleanText(feed.title) : undefined, feedSummary, publishedAt: feed?.timestamp, image: null };
  }
  if (kind === 'bluesky') {
    const p = parseBlueskyPostUrl(url)!;
    let post: ReturnType<typeof readBlueskyThread> = null;
    let status = 0;
    let error: string | undefined;
    try {
      const r = await deps.fetchJson(blueskyThreadUrl(p));
      status = r.status;
      post = r.status < 400 ? readBlueskyThread(r.json) : null;
    } catch (e) {
      error = (e as Error).message?.slice(0, 120);
    }
    if (!post) return { url, kind, ok: false, status, error, feedSummary, title: feed?.title, image: null };
    const ext = post.external;
    // The article the card links, read once for its meta, body and picture.
    const page = ext?.uri && /^https?:\/\//.test(ext.uri) ? await readPage(ext.uri, deps) : null;
    const linkedUrl = page?.meta?.canonical ?? page?.finalUrl ?? ext?.uri;
    const pageUrls = [url, ...(ext?.uri ? [ext.uri] : []), ...(linkedUrl ? [linkedUrl] : [])];
    const pic = await pickImage([page?.meta?.image, ext?.thumb, post.images[0]?.fullsize, post.images[0]?.thumb], pageUrls, deps);
    const title = ext?.title ?? page?.meta?.title;
    const description = ext?.description ?? page?.meta?.description;
    return {
      url, kind, ok: !!(post.text || title || description), status,
      author: post.handle ?? p.handle,
      title: post.text ? post.text : title,
      description: [post.text && title ? `Linked article: ${title}` : '', description ?? ''].filter(Boolean).join(' — ') || undefined,
      publishedAt: post.createdAt ?? page?.meta?.publishedAt,
      body: page?.body || undefined,
      linkedUrl,
      feedSummary,
      image: pic.image,
      ...(pic.rejected ? { imageRejected: pic.rejected } : {}),
    };
  }
  const page = await readPage(url, deps);
  const meta = page.meta;
  const pic = meta ? await pickImage([meta.image], [url, page.finalUrl, ...(meta.canonical ? [meta.canonical] : [])], deps) : { image: null };
  const ok = !!(meta && (meta.description || page.body));
  return {
    url, kind, ok, status: page.status, ...(page.error ? { error: page.error } : {}),
    author: meta?.siteName,
    title: meta?.title ?? (feed?.title ? cleanText(feed.title) : undefined),
    description: meta?.description,
    publishedAt: meta?.publishedAt ?? feed?.timestamp,
    body: page.body || undefined,
    linkedUrl: meta?.canonical,
    feedSummary,
    image: pic.image,
    ...('rejected' in pic && pic.rejected ? { imageRejected: pic.rejected } : {}),
  };
}

function readJson(path: string | undefined): unknown {
  if (!path || !existsSync(path)) return undefined;
  try { return JSON.parse(readFileSync(path, 'utf8')); } catch { return undefined; }
}

/** Candidates of this scan plus the light scan's pending queue, as one pool. */
export function loadPool(candidatesPath?: string, pendingPath?: string): PoolItem[] {
  const pool: PoolItem[] = [];
  const add = (c: unknown) => {
    const o = c && typeof c === 'object' ? (c as Obj) : null;
    if (o && typeof o.title === 'string' && typeof o.url === 'string') pool.push(o as unknown as PoolItem);
  };
  const cands = readJson(candidatesPath);
  if (Array.isArray(cands)) cands.forEach(add);
  const pending = readJson(pendingPath) as { entries?: Array<{ candidate?: unknown }> } | undefined;
  if (Array.isArray(pending?.entries)) for (const e of pending!.entries) add(e?.candidate);
  return pool;
}

const keyOf = (u: string) => u.trim().replace(/#.*$/, '').replace(/\/+$/, '');

export async function run(opts: { entry: unknown; pool: PoolItem[]; outDir: string; deps?: Deps; now?: Date; log?: (s: string) => void }): Promise<{ reads: SourceRead[] }> {
  const deps = opts.deps ?? realDeps;
  const log = opts.log ?? console.log;
  const now = opts.now ?? new Date();
  const entry = (opts.entry && typeof opts.entry === 'object' ? opts.entry : {}) as Obj;
  const events = Array.isArray(entry.events) ? (entry.events as Obj[]) : [];
  const urls: string[] = [];
  for (const ev of events) {
    for (const u of Array.isArray(ev.sources) ? ev.sources : []) {
      if (typeof u === 'string' && /^https?:\/\//i.test(u) && !urls.includes(u)) urls.push(u);
    }
  }
  const byUrl = new Map(opts.pool.map((c) => [keyOf(c.url), c] as const));
  const reads: SourceRead[] = [];
  for (const url of urls.slice(0, MAX_SOURCES)) {
    const r = await readSource(url, byUrl.get(keyOf(url)), deps);
    reads.push(r);
    log(`[prefetch-sources] ${r.ok ? 'read' : 'NOT read'} ${r.kind} ${url}${r.status ? ` (HTTP ${r.status})` : ''}${r.image ? ' + picture' : r.imageRejected ? ` (picture refused: ${r.imageRejected})` : ''}`);
  }

  // The headline(s) the triage acted on, for the same-story search.
  const targets = urls.map((u) => {
    const c = byUrl.get(keyOf(u));
    const r = reads.find((x) => x.url === u);
    return { title: c?.title ?? r?.title ?? String(events[0]?.summary ?? ''), url: u, source: c?.source, sourceTier: c?.sourceTier };
  });
  if (targets.length === 0 && typeof events[0]?.summary === 'string') targets.push({ title: String(events[0].summary), url: '', source: undefined, sourceTier: undefined });
  const corroborators = findCorroborators(targets.filter((t) => t.title), opts.pool, now);
  log(`[prefetch-sources] ${corroborators.length} same-story item(s) from other publishers`);

  const media = reads.map((r) => ({
    url: r.url,
    thumbnail: r.image,
    source: hostOf(r.linkedUrl ?? r.url) ?? 'unknown',
    found: r.image !== null,
    ...(r.imageRejected ? { rejected: r.imageRejected } : {}),
  }));
  writeFileSync(join(opts.outDir, 'media-prefetch.json'), JSON.stringify(media, null, 2));
  writeFileSync(join(opts.outDir, 'source-text.txt'), renderSourceTexts(reads));
  writeFileSync(join(opts.outDir, 'corroboration.txt'), renderCorroborators(corroborators));
  writeFileSync(
    join(opts.outDir, 'source-fetch.json'),
    JSON.stringify(reads.map((r) => ({ url: r.url, kind: r.kind, ok: r.ok, ...(r.status !== undefined ? { status: r.status } : {}), ...(r.error ? { error: r.error } : {}) }))),
  );
  const read = reads.filter((r) => r.ok).length;
  log(`[prefetch-sources] ${read}/${reads.length} source(s) read, ${media.filter((m) => m.found).length} picture(s) kept`);
  return { reads };
}

function arg(argv: string[], flag: string): string | undefined {
  const i = argv.indexOf(flag);
  return i >= 0 ? argv[i + 1] : undefined;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const argv = process.argv.slice(2);
  let entry: unknown = {};
  try { entry = JSON.parse(process.env.ENTRY_DATA || '{}'); } catch { entry = {}; }
  const outDir = arg(argv, '--out-dir') ?? '/tmp';
  run({ entry, pool: loadPool(arg(argv, '--candidates'), arg(argv, '--pending')), outDir }).catch((e) => {
    // Never fail the step: write empty outputs so the prompt still renders.
    console.log(`::warning::prefetch-sources failed: ${(e as Error).message}`);
    writeFileSync(join(outDir, 'media-prefetch.json'), '[]');
    writeFileSync(join(outDir, 'source-text.txt'), renderSourceTexts([]));
    writeFileSync(join(outDir, 'corroboration.txt'), renderCorroborators([]));
    writeFileSync(join(outDir, 'source-fetch.json'), '[]');
  });
}
