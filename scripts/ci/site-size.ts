#!/usr/bin/env tsx
/**
 * site-size.ts — how much the built site weighs, and where (deploy.yml).
 *
 * The Pages artifact grew from 0.59 GB (2026-12-12) to 0.70 GB (2026-12-17)
 * while nothing said which directory was growing, and the delivery canary
 * only fails at the 1 GB limit, when deploys already break. This step writes
 * the 15 heaviest directories of dist/ (one and two levels deep) to the step
 * summary and warns from WARN_BYTES of estimated artifact.
 *
 * The artifact is a zip of a tar of dist/, so its size is the compressed
 * size, about a fifth of dist/ on disk. deploy.yml passes an estimate,
 * `tar -cf - dist | gzip -1 | wc -c` (gzip -1 compresses less than the
 * upload's deflate, so the estimate errs high). The exact figure appears in
 * the delivery canary once the artifact exists.
 *
 * Usage: npx tsx scripts/ci/site-size.ts <dist> [--artifact-bytes N]
 * Never fails the build: a size report is not a gate.
 */
import { readdirSync, lstatSync, appendFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { pathToFileURL } from 'node:url';

export const WARN_BYTES = 850_000_000;
export const LIMIT_BYTES = 1_000_000_000;
export const TOP_N = 15;

export interface DirSize {
  path: string;
  bytes: number;
  files: number;
}

/** Bytes and files under every directory of `root` at depth 1 and 2, plus the total. */
export function measure(root: string): { total: DirSize; dirs: DirSize[] } {
  const dirs = new Map<string, DirSize>();
  const total: DirSize = { path: '.', bytes: 0, files: 0 };
  const walk = (dir: string) => {
    for (const name of readdirSync(dir)) {
      const p = join(dir, name);
      const st = lstatSync(p);
      if (st.isDirectory()) {
        walk(p);
        continue;
      }
      if (!st.isFile()) continue;
      total.bytes += st.size;
      total.files++;
      const parts = relative(root, p).split(/[\\/]/);
      for (let depth = 1; depth <= 2 && depth < parts.length; depth++) {
        const key = parts.slice(0, depth).join('/') + '/';
        const d = dirs.get(key) ?? { path: key, bytes: 0, files: 0 };
        d.bytes += st.size;
        d.files++;
        dirs.set(key, d);
      }
    }
  };
  walk(root);
  return { total, dirs: [...dirs.values()] };
}

const mb = (b: number) => `${(b / 1e6).toFixed(1)} MB`;
const gb = (b: number) => `${(b / 1e9).toFixed(2)} GB`;

/** Step-summary markdown and the warning line (if any) for a measurement. */
export function report(total: DirSize, dirs: DirSize[], artifactBytes: number | null): { markdown: string; warning: string | null } {
  const top = [...dirs].sort((a, b) => b.bytes - a.bytes).slice(0, TOP_N);
  const lines = [
    '### Site size',
    '',
    `dist/: ${gb(total.bytes)} in ${total.files.toLocaleString('en-US')} files` +
      (artifactBytes != null ? ` · estimated Pages artifact ${gb(artifactBytes)} (warn ${gb(WARN_BYTES)}, limit ${gb(LIMIT_BYTES)})` : ''),
    '',
    '| Directory | Size | Files | Share of dist/ |',
    '|---|---:|---:|---:|',
    ...top.map((d) => `| \`${d.path}\` | ${mb(d.bytes)} | ${d.files.toLocaleString('en-US')} | ${((d.bytes / Math.max(total.bytes, 1)) * 100).toFixed(1)} % |`),
  ];
  let warning: string | null = null;
  if (artifactBytes != null && artifactBytes >= WARN_BYTES) {
    warning =
      `::warning title=Pages artifact near the 1 GB limit::estimated artifact ${gb(artifactBytes)} ≥ ${gb(WARN_BYTES)}; ` +
      `heaviest: ${top.slice(0, 3).map((d) => `${d.path} ${mb(d.bytes)}`).join(', ')}. Deploys fail at ${gb(LIMIT_BYTES)}.`;
    lines.push('', `⚠️ ${warning.replace(/^::warning title=[^:]+::/, '')}`);
  }
  return { markdown: lines.join('\n') + '\n', warning };
}

function main() {
  const args = process.argv.slice(2);
  const root = args[0] ?? 'dist';
  const ai = args.indexOf('--artifact-bytes');
  const raw = ai !== -1 ? Number(args[ai + 1]) : NaN;
  const artifactBytes = Number.isFinite(raw) && raw > 0 ? raw : null;
  try {
    const { total, dirs } = measure(root);
    const { markdown, warning } = report(total, dirs, artifactBytes);
    console.log(markdown);
    if (warning) console.log(warning);
    if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, markdown);
  } catch (err) {
    console.log(`::warning::site-size: could not measure ${root}: ${String(err)}`);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main();
