#!/usr/bin/env tsx
/**
 * fetch-site-videos.ts — brings the recent videos into public/_videos/ before
 * the build (deploy.yml). video-formats.yml leaves them as artifacts that
 * expire on their own (7 days a brief, 14 an explainer).
 *
 * An artifact of any run can carry any name, a fork's pull request included,
 * so only those of runs on this repository's own main are taken, and of each
 * only files named and shaped as ours. Newest first up to MAX_BYTES: Pages
 * refuses a site over 1 GB, and videos must not be what gets it there.
 *
 * No artifacts is an ordinary state. Exits 1 only when the API or a download
 * fails; the deploy goes on without videos (continue-on-error).
 *
 * Env: GH_TOKEN (actions: read), GITHUB_REPOSITORY.
 */
import { execFileSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { SITE_VIDEO_ARTIFACTS, SITE_VIDEO_DIR, SiteVideoSchema, VIDEO_FILE, videoStem } from '../../src/lib/site-videos';

export const MAX_BYTES = 150_000_000;

export interface Artifact {
  id: number;
  name: string;
  expired: boolean;
  created_at: string;
  size_in_bytes: number;
  workflow_run?: { head_branch: string | null; head_repository_id: number; repository_id: number } | null;
}

/** Ours, not expired, newest first. */
export function pickArtifacts(all: readonly Artifact[]): Artifact[] {
  return all
    .filter((a) => (SITE_VIDEO_ARTIFACTS as readonly string[]).includes(a.name) && !a.expired)
    .filter((a) => a.workflow_run?.head_branch === 'main' && a.workflow_run.head_repository_id === a.workflow_run.repository_id)
    .sort((a, b) => b.created_at.localeCompare(a.created_at));
}

const starts = (file: string, at: number, bytes: string) => readFileSync(file).subarray(at, at + bytes.length).toString('latin1') === bytes;

/** The videos of a directory whose three files are there and are what their names say. */
export function goodStems(dir: string): string[] {
  return readdirSync(dir).filter((f) => VIDEO_FILE.test(f) && f.endsWith('.json')).map((f) => f.slice(0, -5)).filter((stem) => {
    const path = (ext: string) => join(dir, `${stem}.${ext}`);
    try {
      return videoStem(SiteVideoSchema.parse(JSON.parse(readFileSync(path('json'), 'utf8')))) === stem
        && starts(path('mp4'), 4, 'ftyp') && starts(path('jpg'), 0, '\xff\xd8\xff');
    } catch {
      return false;
    }
  });
}

/** Copies the good videos of `from` into `to`, keeping those already there (they are newer). Returns the bytes added. */
export function install(from: string, to: string, room: number): number {
  mkdirSync(to, { recursive: true });
  let added = 0;
  for (const stem of goodStems(from)) {
    if (existsSync(join(to, `${stem}.json`))) continue;
    const files = ['mp4', 'jpg', 'json'].map((ext) => `${stem}.${ext}`);
    const size = files.reduce((n, f) => n + statSync(join(from, f)).size, 0);
    if (added + size > room) continue;
    for (const f of files) copyFileSync(join(from, f), join(to, f));
    added += size;
  }
  return added;
}

async function main(): Promise<void> {
  const { GH_TOKEN: token, GITHUB_REPOSITORY: repo } = process.env;
  if (!token || !repo) throw new Error('GH_TOKEN and GITHUB_REPOSITORY are required');
  const get = async (url: string): Promise<Response> => {
    const res = await fetch(url, { headers: { authorization: `Bearer ${token}`, accept: 'application/vnd.github+json', 'x-github-api-version': '2022-11-28' }, signal: AbortSignal.timeout(60_000) });
    if (!res.ok) throw new Error(`${new URL(url).pathname}: HTTP ${res.status}`);
    return res;
  };
  const lists = await Promise.all(SITE_VIDEO_ARTIFACTS.map(async (name) =>
    ((await (await get(`https://api.github.com/repos/${repo}/actions/artifacts?name=${name}&per_page=50`)).json()) as { artifacts: Artifact[] }).artifacts));
  rmSync(SITE_VIDEO_DIR, { recursive: true, force: true });
  let total = 0;
  for (const a of pickArtifacts(lists.flat())) {
    const tmp = mkdtempSync(join(tmpdir(), 'site-video-'));
    try {
      const zip = join(tmp, 'a.zip');
      writeFileSync(zip, Buffer.from(await (await get(`https://api.github.com/repos/${repo}/actions/artifacts/${a.id}/zip`)).arrayBuffer()));
      const out = join(tmp, 'files');
      // -j: names only, so no entry can point outside the directory.
      execFileSync('unzip', ['-q', '-j', '-o', zip, '-d', out]);
      total += install(out, SITE_VIDEO_DIR, MAX_BYTES - total);
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  }
  const n = existsSync(SITE_VIDEO_DIR) ? readdirSync(SITE_VIDEO_DIR).filter((f) => f.endsWith('.mp4')).length : 0;
  console.log(`${n} video(s) for the site, ${(total / 1e6).toFixed(1)} MB`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((e: unknown) => {
    console.error(`::warning title=Site without its videos::fetch-site-videos: ${e instanceof Error ? e.message : String(e)}`);
    process.exit(1);
  });
}
