#!/usr/bin/env tsx
/**
 * build-outlets.ts — write src/data/outlets.json, the outlet registry of the
 * story coverage view (W10), from the publishers Watchboard actually sees.
 *
 *   1. Publishers: every item of the light/heavy scan triage logs (main file
 *      and weekly archives, `state-branch.ts pull light-scan` first) and every
 *      event source of the last 120 days, counted; social accounts and
 *      aggregators are skipped (they are not outlets). The `--top` most seen
 *      (default 400) are looked up.
 *   2. Wikidata (CC0), keyless, 1 request a second, every answer cached in
 *      ontology/outlets/wikidata-cache.json (`--offline` reads only that):
 *      the item whose official website (P856) is the publisher's host, else
 *      the item whose label or alias is the publisher's name and whose
 *      "instance of" says it is a news outlet (most sitelinks wins), unless
 *      the host's country ending says otherwise.
 *   3. Fields: country (P17, else P495) as ISO 3166 (P297), language (P407,
 *      else P364) as ISO 639-1 (P218), ownership from P31/P127 labels
 *      (src/lib/coverage/outlets.ts), lean only from a referenced P1387.
 *   4. ontology/outlets/overrides.json (a person's corrections, each with a
 *      reason) is applied last; ontology/outlets/audit.json records every
 *      decision. A publisher with no match is still listed (origin "seen")
 *      so its tier and name resolve; its country and ownership stay unknown.
 *      A matched outlet that left the most-seen list keeps its last record.
 *
 * Weekly in ontology-refresh.yml. Nothing is written when Wikidata cannot be
 * reached for so long that the step runs out of time.
 *
 * Usage: npx tsx scripts/coverage/build-outlets.ts [--offline] [--top 400] [--dry-run]
 */
import fs from 'node:fs';
import path from 'node:path';
import { publisherOf, splitOutletSuffix } from '../lib/alert-format';
import { blueskyDomainHandle, classifySource, hostOf, majorOutletForHost } from '../../src/lib/source-tiers';
import {
  classifyOwnership, hostContradictsCountry, hostKey, isNewsItem, leanFromLabel, mergeRegistry, nameKey,
  OutletRegistrySchema, withPrevious, type OutletOverride, type OutletRecord,
} from '../../src/lib/coverage/outlets';

const ROOT = process.cwd();
const CACHE = path.join(ROOT, 'ontology/outlets/wikidata-cache.json');
const AUDIT = path.join(ROOT, 'ontology/outlets/audit.json');
const OVERRIDES = path.join(ROOT, 'ontology/outlets/overrides.json');
const OUT = path.join(ROOT, 'src/data/outlets.json');
const UA = 'WatchboardCoverage/1.0 (https://github.com/ArtemioPadilla/watchboard; outlet registry)';
const API = 'https://www.wikidata.org/w/api.php';
const SPARQL = 'https://query.wikidata.org/sparql';

const args = process.argv.slice(2);
const OFFLINE = args.includes('--offline');
const DRY = args.includes('--dry-run');
const TOP = Number(args[args.indexOf('--top') + 1]) || 400;

interface Entity {
  labels: Record<string, string>;
  aliases: string[];
  p31: string[];
  p17: string[];
  p495: string[];
  p127: string[];
  p856: string[];
  p407: string[];
  p364: string[];
  p297?: string;
  p218?: string;
  p1387: { qid: string; refs: number }[];
  sitelinks: number;
}
interface Cache { search: Record<string, string[]>; site: Record<string, string[]>; entities: Record<string, Entity> }

const cache: Cache = fs.existsSync(CACHE) ? JSON.parse(fs.readFileSync(CACHE, 'utf8')) : { search: {}, site: {}, entities: {} };
let last = 0;
let requests = 0;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function get(url: string, init?: RequestInit): Promise<unknown> {
  if (OFFLINE) throw new Error('offline');
  for (let attempt = 0; ; attempt++) {
    const wait = last + 1000 - Date.now();
    if (wait > 0) await sleep(wait);
    last = Date.now();
    requests++;
    const res = await fetch(url, { ...init, headers: { 'User-Agent': UA, Accept: 'application/json', ...(init?.headers ?? {}) }, signal: AbortSignal.timeout(60_000) }).catch(() => null);
    if (res?.ok) return res.json();
    if (attempt >= 4 || (res && res.status !== 429 && res.status < 500)) throw new Error(`HTTP ${res?.status ?? 'network'} ${url.slice(0, 120)}`);
    await sleep(5000 * 2 ** attempt);
  }
}

// ── 1. Publishers seen ─────────────────────────────────────────────────────

interface Seen { key: string; name: string; hosts: Map<string, number>; names: Set<string>; count: number }
const SKIP_HOST = /(^|\.)(bsky\.app|bsky\.social|t\.me|telegram\.me|x\.com|twitter\.com|facebook\.com|instagram\.com|youtube\.com|tiktok\.com|reddit\.com|news\.google\.com|google\.com|yahoo\.com|msn\.com|wikipedia\.org|wikimedia\.org)$/;

function seenPublishers(): Seen[] {
  const by = new Map<string, Seen>();
  const add = (name: string, host: string | null, tierKey?: string) => {
    if (!name || /^@|\((telegram|bluesky)\)$/i.test(name) || /^(google news|yahoo|yahoo news|msn|aggregator|unknown)$/i.test(name)) return;
    if (host && SKIP_HOST.test(host)) host = null;
    // A publisher with a host is that host: one name on many hosts is
    // syndication (AP copy on local TV sites), not one outlet.
    const key = tierKey ?? (host ? hostKey(host) : nameKey(name));
    if (!key) return;
    const s = by.get(key) ?? { key, name, hosts: new Map(), names: new Set(), count: 0 };
    s.count++;
    s.names.add(nameKey(name));
    if (host) s.hosts.set(hostKey(host), (s.hosts.get(hostKey(host)) ?? 0) + 1);
    by.set(key, s);
  };
  const dir = path.join(ROOT, 'public/_hourly');
  for (const f of fs.existsSync(dir) ? fs.readdirSync(dir).filter((x) => /^triage-log(-\d{4}-W\d\d)?\.json$/.test(x)) : []) {
    const j = JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8')) as { entries: { candidate: { title: string; url: string; source?: string; sourceTier?: 1 | 2 | 3 } }[] };
    for (const e of j.entries) {
      const c = e.candidate;
      const p = publisherOf(c);
      if (p.via) add(splitOutletSuffix(c.title).outlet ?? '', null);
      else if (/bsky\.app/.test(c.url)) add(p.name, blueskyDomainHandle(c.url));
      else add(p.name, hostOf(c.url));
    }
  }
  const since = new Date(Date.now() - 120 * 864e5).toISOString().slice(0, 10);
  for (const t of fs.readdirSync(path.join(ROOT, 'trackers'))) {
    const d = path.join(ROOT, 'trackers', t, 'data/events');
    if (!fs.existsSync(d)) continue;
    for (const f of fs.readdirSync(d)) {
      if (!f.endsWith('.json') || f.slice(0, 10) < since) continue;
      let evs: { sources?: { name?: string; url?: string }[] }[] = [];
      try { evs = JSON.parse(fs.readFileSync(path.join(d, f), 'utf8')); } catch { continue; }
      for (const ev of evs) for (const s of ev.sources ?? []) {
        const host = hostOf(s.url);
        if (host && classifySource({ url: s.url }).kind === 'aggregator') continue;
        const name = (s.name ?? '').replace(/\s*\(.*\)$/, '');
        // An event source's name is the outlet's only when it matches its host's brand.
        const brand = host && nameKey(name).replace(/\s/g, '') && host.replace(/[^a-z0-9]/g, '').includes(nameKey(name).replace(/\s/g, ''));
        if (host) add(brand ? name : majorOutletForHost(host)?.name ?? host, host);
        else if (name) add(name, null);
      }
    }
  }
  // Merge name-only publishers (Google News tails) into the host-keyed one that shares a name.
  const hostByName = new Map<string, Seen>();
  for (const p of by.values()) if (p.hosts.size) for (const n of p.names) if (!hostByName.has(n) || hostByName.get(n)!.count < p.count) hostByName.set(n, p);
  for (const p of [...by.values()]) {
    if (p.hosts.size) continue;
    const into = [...p.names].map((n) => hostByName.get(n)).find(Boolean);
    if (!into) continue;
    into.count += p.count;
    for (const n of p.names) into.names.add(n);
    by.delete(p.key);
  }
  return [...by.values()].sort((a, b) => b.count - a.count || a.key.localeCompare(b.key));
}

// ── 2. Wikidata ────────────────────────────────────────────────────────────

const firstIds = (claims: Record<string, { mainsnak: { datavalue?: { value: unknown } }; references?: unknown[]; rank?: string }[]> | undefined, p: string): string[] =>
  (claims?.[p] ?? []).filter((c) => c.rank !== 'deprecated').map((c) => (c.mainsnak.datavalue?.value as { id?: string } | undefined)?.id).filter((x): x is string => !!x);

async function fetchEntities(qids: string[]): Promise<void> {
  const need = [...new Set(qids)].filter((q) => !cache.entities[q]);
  for (let i = 0; i < need.length; i += 50) {
    const batch = need.slice(i, i + 50);
    const url = `${API}?action=wbgetentities&format=json&props=labels|aliases|claims|sitelinks&languages=en|es|pt|fr&ids=${batch.join('|')}`;
    const j = (await get(url)) as { entities: Record<string, { labels?: Record<string, { value: string }>; aliases?: Record<string, { value: string }[]>; claims?: Record<string, never[]>; sitelinks?: Record<string, unknown> }> };
    for (const [q, e] of Object.entries(j.entities ?? {})) {
      const claims = e.claims as unknown as Parameters<typeof firstIds>[0];
      const str = (p: string) => (claims?.[p] ?? []).map((c) => c.mainsnak.datavalue?.value).filter((v): v is string => typeof v === 'string');
      cache.entities[q] = {
        labels: Object.fromEntries(Object.entries(e.labels ?? {}).map(([l, v]) => [l, v.value])),
        aliases: [...new Set(Object.values(e.aliases ?? {}).flat().map((a) => a.value))].slice(0, 30),
        p31: firstIds(claims, 'P31'),
        p17: firstIds(claims, 'P17'),
        p495: firstIds(claims, 'P495'),
        p127: firstIds(claims, 'P127'),
        p856: str('P856').slice(0, 5),
        p407: firstIds(claims, 'P407'),
        p364: firstIds(claims, 'P364'),
        p297: str('P297')[0],
        p218: str('P218')[0],
        p1387: (claims?.P1387 ?? []).filter((c) => c.rank !== 'deprecated').map((c) => ({ qid: (c.mainsnak.datavalue?.value as { id?: string } | undefined)?.id ?? '', refs: (c.references ?? []).length })).filter((x) => x.qid),
        sitelinks: Object.keys(e.sitelinks ?? {}).length,
      };
    }
  }
}

async function search(name: string, lang: string): Promise<string[]> {
  const k = `${lang}:${name}`;
  if (cache.search[k]) return cache.search[k];
  const j = (await get(`${API}?action=wbsearchentities&format=json&type=item&limit=7&language=${lang}&uselang=${lang}&search=${encodeURIComponent(name)}`)) as { search?: { id: string }[] };
  cache.search[k] = (j.search ?? []).map((s) => s.id);
  return cache.search[k];
}

async function siteLookup(hosts: string[]): Promise<void> {
  const need = hosts.filter((h) => !cache.site[h]);
  for (let i = 0; i < need.length; i += 25) {
    const batch = need.slice(i, i + 25);
    const iris = batch.flatMap((h) => [`https://www.${h}/`, `https://www.${h}`, `https://${h}/`, `https://${h}`, `http://www.${h}/`, `http://www.${h}`, `http://${h}/`, `http://${h}`].map((u) => `<${u}>`));
    const q = `SELECT ?item ?site WHERE { VALUES ?site { ${iris.join(' ')} } ?item wdt:P856 ?site }`;
    const j = (await get(SPARQL, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/sparql-results+json' }, body: new URLSearchParams({ query: q }).toString() })) as { results: { bindings: { item: { value: string }; site: { value: string } }[] } };
    for (const h of batch) cache.site[h] = [];
    for (const b of j.results.bindings) {
      const host = hostKey(hostOf(b.site.value) ?? '');
      const qid = b.item.value.replace(/^.*\//, '');
      if (cache.site[host] && !cache.site[host].includes(qid)) cache.site[host].push(qid);
    }
  }
}

const label = (q: string): string => {
  const e = cache.entities[q];
  return e?.labels.en ?? e?.labels.es ?? e?.labels.fr ?? e?.labels.pt ?? q;
};

// ── 3. Decide ──────────────────────────────────────────────────────────────

interface AuditRow { key: string; name: string; count: number; hosts: string[]; decision: 'matched' | 'unmatched'; qid?: string; via?: 'website' | 'name'; reason: string; rejected?: { qid: string; label: string; why: string }[] }

async function main(): Promise<void> {
  const seen = seenPublishers().slice(0, TOP);
  console.log(`publishers seen: ${seen.length} looked up (top ${TOP})`);
  const audit: AuditRow[] = [];
  const records: OutletRecord[] = [];
  const allHosts = [...new Set(seen.flatMap((s) => [...s.hosts.keys()]))];
  try { await siteLookup(allHosts); } catch (e) { console.warn(`website lookup: ${(e as Error).message}`); }

  for (const s of seen) {
    const hosts = [...s.hosts.entries()].sort((a, b) => b[1] - a[1]).map(([h]) => h);
    // Only the publisher's most-seen host: an outlet's name also appears on
    // syndicated copies elsewhere (AP stories on pbs.org matched PBS).
    const byWebsite = hosts.slice(0, 1).flatMap((h) => cache.site[h] ?? []);
    let cands: string[] = [...byWebsite];
    try {
      cands.push(...(await search(s.name, 'en')));
      if (!cands.length || /[áéíóúãõçñ]/i.test(s.name)) cands.push(...(await search(s.name, 'es')));
    } catch (e) {
      if (!OFFLINE) console.warn(`search ${s.name}: ${(e as Error).message}`);
    }
    cands = [...new Set(cands)];
    try { await fetchEntities(cands); } catch (e) { console.warn(`entities: ${(e as Error).message}`); }
    const classIds = cands.flatMap((q) => [...(cache.entities[q]?.p31 ?? []), ...(cache.entities[q]?.p17.slice(0, 1) ?? [])]);
    try { await fetchEntities(classIds); } catch { /* labels only */ }

    const rejected: AuditRow['rejected'] = [];
    let chosen: { qid: string; via: 'website' | 'name' } | null = null;
    const webHits = byWebsite.filter((q) => cache.entities[q]);
    if (webHits.length) {
      const best = webHits.sort((a, b) => (cache.entities[b].sitelinks - cache.entities[a].sitelinks) || a.localeCompare(b))[0];
      chosen = { qid: best, via: 'website' };
    } else {
      const want = new Set([...s.names, nameKey(s.name)]);
      const ok = cands.filter((q) => {
        const e = cache.entities[q];
        if (!e) return false;
        // A short name (WSJ, DW) must be the item's label, not one of its aliases:
        // "WSJ" is also an alias of a manga magazine.
        const short = [...want].every((w) => w.replace(/\s/g, '').length <= 4);
        const names = [...Object.values(e.labels), ...(short ? [] : e.aliases)].map(nameKey);
        if (!names.some((n) => want.has(n))) { rejected.push({ qid: q, label: label(q), why: short ? 'short name is not the label' : 'name differs' }); return false; }
        if (!isNewsItem(e.p31.map(label))) { rejected.push({ qid: q, label: label(q), why: `not a news outlet (${e.p31.map(label).join(', ') || 'no P31'})` }); return false; }
        if (hosts.length && e.p856.length && !e.p856.some((u) => hosts.some((h) => hostKey(hostOf(u) ?? '').endsWith(h) || h.endsWith(hostKey(hostOf(u) ?? ''))))) {
          rejected.push({ qid: q, label: label(q), why: `website ${e.p856[0]} is not ${hosts[0]}` });
          return false;
        }
        const country = cache.entities[e.p17[0] ?? e.p495[0]]?.p297;
        if (hosts.length && hostContradictsCountry(hosts[0], country)) {
          rejected.push({ qid: q, label: label(q), why: `${hosts[0]} is not from ${country}` });
          return false;
        }
        return true;
      });
      if (ok.length) chosen = { qid: ok.sort((a, b) => (cache.entities[b].sitelinks - cache.entities[a].sitelinks) || a.localeCompare(b))[0], via: 'name' };
    }

    const id = (hosts[0] ?? s.key).replace(/[^a-z0-9.-]+/g, '-').replace(/^-+|-+$/g, '') || s.key;
    if (!chosen) {
      audit.push({ key: s.key, name: s.name, count: s.count, hosts, decision: 'unmatched', reason: cands.length ? 'no candidate passed' : 'no candidate', ...(rejected.length ? { rejected } : {}) });
      records.push({ id, name: s.name, domains: hosts, names: [...s.names], country: null, language: null, ownership: 'unknown', wikidata: null, lean: null, origin: 'seen' });
      continue;
    }
    const e = cache.entities[chosen.qid];
    const refQ = [...e.p17, ...e.p495, ...e.p127, ...e.p407, ...e.p364, ...e.p1387.map((x) => x.qid)];
    try { await fetchEntities(refQ); } catch { /* keep what is cached */ }
    try { await fetchEntities(e.p127.flatMap((o) => cache.entities[o]?.p31 ?? [])); } catch { /* labels only */ }
    const countryQ = e.p17[0] ?? e.p495[0];
    const langs = [...new Set([...e.p407, ...e.p364].map((q) => cache.entities[q]?.p218).filter(Boolean))];
    const own = classifyOwnership(e.p31.map(label), e.p127.map((o) => (cache.entities[o]?.p31 ?? []).map(label).concat(label(o))));
    const leanSt = e.p1387.filter((x) => x.refs > 0).map((x) => ({ ...x, pos: leanFromLabel(label(x.qid)) })).find((x) => x.pos);
    const domainList = [...new Set([...hosts, ...e.p856.map((u) => hostKey(hostOf(u) ?? '')).filter(Boolean)])];
    records.push({
      id: (domainList[0] ?? id).replace(/[^a-z0-9.-]+/g, '-'),
      name: s.name.length > 2 && !s.name.includes('.') ? s.name : label(chosen.qid),
      domains: domainList,
      names: [...new Set([...s.names, nameKey(label(chosen.qid))])],
      country: (countryQ && cache.entities[countryQ]?.p297) || null,
      language: langs.length === 1 ? langs[0]! : null,
      ownership: own.ownership,
      ...(own.basis ? { ownershipBasis: own.basis } : {}),
      wikidata: chosen.qid,
      lean: leanSt?.pos ? { position: leanSt.pos, label: label(leanSt.qid), qid: leanSt.qid, source: 'Wikidata P1387', references: leanSt.refs } : null,
      origin: 'wikidata',
    });
    audit.push({ key: s.key, name: s.name, count: s.count, hosts, decision: 'matched', qid: chosen.qid, via: chosen.via, reason: `${label(chosen.qid)}: ${e.p31.map(label).slice(0, 3).join(', ')}`, ...(rejected.length ? { rejected } : {}) });
  }

  // One record per id: the more-seen publisher wins, the other's names join it.
  const byId = new Map<string, OutletRecord>();
  for (const r of records) {
    const cur = byId.get(r.id);
    if (!cur) byId.set(r.id, r);
    else cur.names = [...new Set([...cur.names, ...r.names])];
  }
  const overrides: OutletOverride[] = fs.existsSync(OVERRIDES) ? JSON.parse(fs.readFileSync(OVERRIDES, 'utf8')).overrides : [];
  const previous: OutletRecord[] = fs.existsSync(OUT) ? JSON.parse(fs.readFileSync(OUT, 'utf8')).outlets : [];
  const outlets = mergeRegistry(withPrevious(previous, [...byId.values()]), overrides);
  const registry = OutletRegistrySchema.parse({ version: 1, generatedAt: new Date().toISOString().slice(0, 10), license: 'Outlet facts from Wikidata (CC0) and ontology/outlets/overrides.json', outlets });

  const matched = outlets.filter((o) => o.wikidata);
  const weight = new Map(audit.map((a) => [a.key, a.count]));
  const totalSeen = audit.reduce((n, a) => n + a.count, 0);
  const matchedSeen = audit.filter((a) => a.decision === 'matched').reduce((n, a) => n + a.count, 0);
  const leanSeen = audit.filter((a) => a.qid && outlets.find((o) => o.wikidata === a.qid)?.lean).reduce((n, a) => n + (weight.get(a.key) ?? 0), 0);
  const summary = {
    publishersLookedUp: seen.length,
    matched: matched.length,
    withCountry: outlets.filter((o) => o.country).length,
    withOwnership: outlets.filter((o) => o.ownership !== 'unknown').length,
    withLean: outlets.filter((o) => o.lean).length,
    itemsShareMatched: Math.round((matchedSeen / Math.max(totalSeen, 1)) * 1000) / 10,
    itemsShareWithLean: Math.round((leanSeen / Math.max(totalSeen, 1)) * 1000) / 10,
    requests,
  };
  console.log(JSON.stringify(summary));
  if (DRY) return;
  fs.mkdirSync(path.dirname(CACHE), { recursive: true });
  fs.writeFileSync(CACHE, JSON.stringify(cache) + '\n');
  fs.writeFileSync(AUDIT, JSON.stringify({ generatedAt: registry.generatedAt, summary, rows: audit }, null, 1) + '\n');
  if (!fs.existsSync(OVERRIDES)) fs.writeFileSync(OVERRIDES, JSON.stringify({ about: 'Corrections to the automatic outlet registry. Each entry: id, the fields to set (or drop: true), and a reason.', overrides: [] }, null, 2) + '\n');
  fs.writeFileSync(OUT, JSON.stringify(registry, null, 1) + '\n');
  console.log(`wrote ${path.relative(ROOT, OUT)} (${outlets.length} outlets)`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
