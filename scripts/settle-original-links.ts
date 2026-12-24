#!/usr/bin/env tsx
/**
 * settle-original-links.ts — an event cites the outlet's page, not the place
 * where its headline was found (plan 2.6). No model.
 *
 *   - a Google News link that names its outlet: the headline is looked up in
 *     the outlet's own sitemap (scripts/lib/find-original.ts);
 *   - a post of an outlet's own Bluesky account: the article its link card
 *     carries. The post had two sentences, and the event credited it with
 *     what only the article says (audit h1b 33).
 *
 * The source keeps its place in the event and gets the article's address, the
 * outlet's plain name and the table's tier. When the page opens and says what
 * the event's title says, a note that "the page could not be opened" goes too:
 * it does not hold any more. A link whose article is not found stays as it was
 * and is tried again the next night.
 *
 * Runs in the hourly act job after the agent and in the nightly finalize, both
 * before the tiers and the unverified marks. Time-boxed; never fails the run.
 *
 * Usage: npx tsx scripts/settle-original-links.ts [--tracker <slug>] [--since YYYY-MM-DD] [--budget <seconds>] [--dry-run]
 */
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { READ_FAILURE, registrableDomain } from '../src/lib/event-verification';
import { loadOutletIndex } from '../src/lib/coverage/coverage-node';
import { lookupOutlet } from '../src/lib/coverage/outlets';
import { splitSentences } from '../src/lib/digest-text';
import { blueskyDomainHandle, classifySource, hostMatches, hostOf, majorOutletForHost, outletBehindGoogleNews } from '../src/lib/source-tiers';
import { splitOutletSuffix } from './lib/alert-format';
import { daysBetween, normalizeUrl, textHasFigure, titleFigures, titleTokens } from './lib/event-lint';
import { findOriginal, hostsOfOutlet, sitemapGetter, type Getter } from './lib/find-original';
import { blueskyThreadUrl, extractBodyText, extractMeta, parseBlueskyPostUrl, readBlueskyThread } from './lib/source-text';
import { realDeps, type Deps } from './ci/prefetch-sources';

type Row = Record<string, unknown>;
interface Src { name?: string; url?: string; tier?: number }
export interface Swap { id: string; from: string; to: string; read: boolean; publishedAt?: string }
export interface LinkDeps { get: Getter; page: Pick<Deps, 'fetchHtml' | 'fetchJson'>; headlines: ReadonlyMap<string, string>; hosts: (outlet: string) => readonly string[] }

/** Days between the page and the event beyond which they are not the same story. */
const SAME_STORY_DAYS = 4;

const list = (v: unknown): Src[] => (Array.isArray(v) ? v.filter((s): s is Src => !!s && typeof s === 'object') : []);

/** The page tells the same thing: it has every figure of the title and most of its words. */
export function pageConfirms(title: string, page: string): boolean {
  if (!page || !titleFigures(title).every((f) => textHasFigure(page, f))) return false;
  const words = [...titleTokens(title)];
  const said = titleTokens(page);
  return words.length >= 4 && words.filter((w) => said.has(w)).length / words.length >= 0.6;
}

/** Without the sentences that say a page was not read. */
export function withoutReadFailure(reason: string): string {
  return splitSentences(reason).filter((s) => !READ_FAILURE.test(s) && !/\baggregator\b|\bGoogle News\b/i.test(s)).join(' ').trim();
}

async function originalOf(s: Src, title: string, day: string, deps: LinkDeps): Promise<{ url: string; name: string } | null> {
  const url = s.url ?? '';
  const name = s.name ?? '';
  if (hostOf(url) === 'news.google.com') {
    const headline = splitOutletSuffix(deps.headlines.get(normalizeUrl(url) ?? '') ?? '');
    const outlet = headline.outlet ?? outletBehindGoogleNews(name);
    const hosts = outlet ? [...hostsOfOutlet(outlet, deps.hosts)] : [];
    const found = hosts.length ? await findOriginal(headline.headline || title, hosts, deps.get, { around: day }) : null;
    return found ? { url: found.url, name: majorOutletForHost(hosts[0])?.name ?? outlet! } : null;
  }
  const handle = blueskyDomainHandle(url);
  const post = handle ? parseBlueskyPostUrl(url) : null;
  if (!handle || !post) return null;
  const r = await deps.page.fetchJson(blueskyThreadUrl(post));
  const card = r.status < 400 ? readBlueskyThread(r.json)?.external?.uri : undefined;
  const hosts = [handle, ...(majorOutletForHost(handle)?.hosts ?? [])];
  let to = card ?? '';
  // A short link of the outlet's (reut.rs) says where it goes when asked.
  if (to && !hosts.some((h) => hostMatches(hostOf(to) ?? '', h))) to = (await deps.page.fetchHtml(to)).finalUrl;
  const clean = normalizeUrl(to);
  if (!clean || !clean.includes('/') || !hosts.some((h) => hostMatches(hostOf(to) ?? '', h))) return null;
  return { url: to.replace(/[?#].*$/, ''), name: name.replace(/\s*\([^)]*Bluesky[^)]*\)\s*$/i, '').trim() || majorOutletForHost(handle)?.name || handle };
}

/** Swap what can be swapped in one event, in place. */
export async function settleEvent(ev: Row, day: string, deps: LinkDeps): Promise<Swap[]> {
  const title = typeof ev.title === 'string' ? ev.title : '';
  const out: Swap[] = [];
  const sources = list(ev.sources);
  for (const s of sources) {
    const from = s.url ?? '';
    const to = await originalOf(s, title, day, deps).catch(() => null);
    if (!to) continue;
    if (sources.some((o) => o !== s && normalizeUrl(o.url) === normalizeUrl(to.url))) {
      // The article is cited already: the pointer to it adds nothing.
      ev.sources = list(ev.sources).filter((o) => o !== s);
      out.push({ id: String(ev.id), from, to: to.url, read: false });
      continue;
    }
    const page = await deps.page.fetchHtml(to.url).catch(() => null);
    const meta = page?.html ? extractMeta(page.html, page.finalUrl) : null;
    // The same headline returns ("North Korea fires a ballistic missile"): a page of another week is another story.
    if (meta?.publishedAt && Math.abs(daysBetween(meta.publishedAt.slice(0, 10), day)) > SAME_STORY_DAYS) continue;
    // A short link, a mirror or a section address of the outlet gives way to the page's own.
    const own = meta?.canonical;
    if (own && registrableDomain(hostOf(own) ?? '') === registrableDomain(hostOf(to.url) ?? '') && new URL(own).pathname.length > 10) to.url = own;
    s.url = to.url;
    s.name = to.name;
    s.tier = classifySource({ url: to.url }).bestTier;
    for (const m of list(ev.media)) if (m.url === from) m.url = to.url;
    const text = page?.html ? `${meta?.title ?? ''} ${meta?.description ?? ''} ${extractBodyText(page.html, 12_000)}` : '';
    const read = pageConfirms(title, text);
    if (read && typeof ev.confidenceReason === 'string' && READ_FAILURE.test(ev.confidenceReason) && sources.every((o) => hostOf(o.url) !== 'news.google.com')) {
      const left = withoutReadFailure(ev.confidenceReason);
      if (left) ev.confidenceReason = left; else delete ev.confidenceReason;
    }
    out.push({ id: String(ev.id), from, to: to.url, read, ...(meta?.publishedAt ? { publishedAt: meta.publishedAt } : {}) });
  }
  return out;
}

/** Headlines the scans recorded, by link: Google's title is the outlet's, the event's is ours. */
export function loadHeadlines(root: string): Map<string, string> {
  const out = new Map<string, string>();
  const dir = join(root, 'public/_hourly');
  const walk = (v: unknown): void => {
    if (Array.isArray(v)) { v.forEach(walk); return; }
    if (!v || typeof v !== 'object') return;
    const o = v as Row;
    const key = typeof o.title === 'string' ? normalizeUrl(o.url) : null;
    if (key?.startsWith('news.google.com')) out.set(key, String(o.title));
    Object.values(o).forEach(walk);
  };
  const files = ['/tmp/hourly-candidates.json', ...(existsSync(dir) ? readdirSync(dir).filter((f) => /^(?:pending-candidates|heavy-triage|triage-log.*)\.json$/.test(f)).map((f) => join(dir, f)) : [])];
  for (const f of files) { try { walk(JSON.parse(readFileSync(f, 'utf8'))); } catch { /* not on this machine */ } }
  return out;
}

export async function main(argv: string[], root = process.cwd(), now = new Date(), given?: LinkDeps): Promise<Swap[]> {
  const arg = (f: string): string | undefined => { const i = argv.indexOf(f); return i >= 0 ? argv[i + 1] : undefined; };
  const only = arg('--tracker');
  const since = arg('--since') ?? new Date(now.getTime() - 3 * 86_400_000).toISOString().slice(0, 10);
  const deadline = Date.now() + Number(arg('--budget') ?? 240) * 1000;
  const write = !argv.includes('--dry-run');
  const idx = loadOutletIndex(root);
  const deps = given ?? { get: sitemapGetter(), page: realDeps, headlines: loadHeadlines(root), hosts: (o) => lookupOutlet(idx, { name: o })?.domains ?? [] };
  const jobs: { file: string; day: string; slug: string }[] = [];
  for (const slug of readdirSync(join(root, 'trackers')).sort()) {
    if (only && slug !== only) continue;
    const dir = join(root, 'trackers', slug, 'data/events');
    if (!existsSync(dir)) continue;
    for (const f of readdirSync(dir)) if (/^\d{4}-\d{2}-\d{2}\.json$/.test(f) && f.slice(0, 10) >= since) jobs.push({ file: join(dir, f), day: f.slice(0, 10), slug });
  }
  jobs.sort((a, b) => b.day.localeCompare(a.day));
  const all: Swap[] = [];
  let left = 0;
  const worker = async (): Promise<void> => {
    for (let j = jobs.shift(); j; j = jobs.shift()) {
      if (Date.now() > deadline) { left++; continue; }
      const text = readFileSync(j.file, 'utf8');
      let events: unknown;
      try { events = JSON.parse(text); } catch { continue; } // validation reports it
      const swaps: Swap[] = [];
      for (const ev of Array.isArray(events) ? events : []) if (ev && typeof ev === 'object') swaps.push(...await settleEvent(ev as Row, j.day, deps));
      if (!swaps.length) continue;
      if (write) writeFileSync(j.file, JSON.stringify(events, null, 2) + (text.endsWith('\n') ? '\n' : ''));
      for (const s of swaps) console.log(`[original-links] ${j.slug} ${j.day} ${s.id}: ${s.to}${s.read ? ' (read, agrees)' : ''}${s.publishedAt ? ` published ${s.publishedAt.slice(0, 10)}` : ''}`);
      all.push(...swaps);
    }
  };
  await Promise.all(Array.from({ length: 6 }, worker));
  console.log(`[original-links] ${write ? '' : 'dry run: '}${all.length} link(s) now go to the outlet's own page, ${all.filter((s) => s.read).length} of them read${left ? `; out of time with ${left} file(s) left` : ''}`);
  return all;
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main(process.argv.slice(2)).then(() => process.exit(0), (e) => {
    console.log(`::warning::settle-original-links: ${(e as Error).message}`);
    process.exit(0);
  });
}
