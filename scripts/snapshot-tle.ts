#!/usr/bin/env tsx
/**
 * snapshot-tle.ts — downloads the globe's satellite TLE groups from CelesTrak
 * into public/_tle/ so the browser reads them from our own origin.
 *
 * Why: the globe used to fetch celestrak.org from every visitor's browser.
 * CelesTrak answers a repeat download from the same IP within two hours with
 * a 403 and leaves some requests hanging, which the page logged as one CORS
 * error per group on every globe view (review 2026-12, F-06). One download
 * per site deploy is well inside CelesTrak's usage policy, and day-old TLEs
 * are plenty for drawing orbits.
 *
 * Run by deploy.yml before `npm run build`. The output is gitignored: it is
 * part of the published site, not of the repository.
 *
 * Usage:
 *   npx tsx scripts/snapshot-tle.ts                 # writes public/_tle/
 *   npx tsx scripts/snapshot-tle.ts --out <dir>
 *   npx tsx scripts/snapshot-tle.ts --strict        # exit 1 if any group failed
 *
 * Never fails a deploy by default: a group that cannot be fetched is left
 * out (the globe names it as unavailable in the layer status) and reported
 * with a ::warning:: line, and an empty snapshot is a warning too. A body
 * that is not TLE data — an HTML error page, CelesTrak's plain-text "please
 * limit requests" notice served with 200 — is refused rather than published.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { TLE_GROUPS, TLE_SNAPSHOT_DIR, countTleRecords, type TleGroup } from '../src/lib/tle-groups';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');

export interface GroupResult {
  group: string;
  ok: boolean;
  records: number;
  bytes: number;
  error?: string;
}

export interface TleManifest {
  fetchedAt: string;
  source: 'CelesTrak';
  groups: GroupResult[];
}

type FetchLike = (url: string, init?: RequestInit) => Promise<Response>;

/** Fetch one group with a timeout and a single retry. Never throws. */
export async function fetchGroup(
  g: TleGroup,
  fetchImpl: FetchLike = fetch,
  { timeoutMs = 30_000, attempts = 2, sleep = (ms: number) => new Promise(r => setTimeout(r, ms)) } = {},
): Promise<{ result: GroupResult; body?: string }> {
  let lastError = 'unknown error';
  for (let attempt = 1; attempt <= attempts; attempt++) {
    try {
      const res = await fetchImpl(g.celestrakUrl, {
        signal: AbortSignal.timeout(timeoutMs),
        headers: { 'User-Agent': 'watchboard-tle-snapshot (+https://watchboard.dev/sources/)' },
      });
      const text = await res.text();
      if (!res.ok) {
        lastError = `HTTP ${res.status}: ${text.slice(0, 120).replace(/\s+/g, ' ').trim()}`;
      } else {
        const records = countTleRecords(text);
        if (records === 0) {
          lastError = `no TLE records in a ${text.length}-byte response: ${text.slice(0, 120).replace(/\s+/g, ' ').trim()}`;
        } else {
          return { result: { group: g.group, ok: true, records, bytes: text.length }, body: text };
        }
      }
    } catch (err) {
      lastError = err instanceof Error ? `${err.name}: ${err.message}` : String(err);
    }
    if (attempt < attempts) await sleep(5_000);
  }
  return { result: { group: g.group, ok: false, records: 0, bytes: 0, error: lastError } };
}

export async function snapshotTle(outDir: string, fetchImpl: FetchLike = fetch, now = new Date(), opts?: Parameters<typeof fetchGroup>[2]): Promise<TleManifest> {
  mkdirSync(outDir, { recursive: true });
  const groups: GroupResult[] = [];
  for (const g of TLE_GROUPS) {
    // Sequential on purpose: CelesTrak asks for gentle clients.
    const { result, body } = await fetchGroup(g, fetchImpl, opts);
    if (body !== undefined) writeFileSync(resolve(outDir, `${g.group}.tle`), body);
    groups.push(result);
  }
  const manifest: TleManifest = { fetchedAt: now.toISOString(), source: 'CelesTrak', groups };
  writeFileSync(resolve(outDir, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n');
  return manifest;
}

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const outIdx = args.indexOf('--out');
  const outDir = resolve(ROOT, outIdx >= 0 ? args[outIdx + 1] : `public/${TLE_SNAPSHOT_DIR}`);
  const strict = args.includes('--strict');

  const manifest = await snapshotTle(outDir);
  for (const g of manifest.groups) {
    if (g.ok) console.log(`[tle] ${g.group}: ${g.records} records (${g.bytes} bytes)`);
    else console.log(`::warning title=TLE snapshot::${g.group} not fetched — the globe will show it as unavailable. ${g.error}`);
  }
  const ok = manifest.groups.filter(g => g.ok).length;
  console.log(`[tle] ${ok}/${manifest.groups.length} groups written to ${outDir}`);
  if (ok === 0) console.log('::warning title=TLE snapshot::no satellite group could be fetched; the satellites layer will be empty until the next deploy');
  if (strict && ok < manifest.groups.length) process.exit(1);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch(err => {
    // Never take the deploy down over satellites.
    console.log(`::warning title=TLE snapshot::${err instanceof Error ? err.message : String(err)}`);
  });
}
