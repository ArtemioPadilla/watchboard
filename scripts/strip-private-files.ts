/**
 * strip-private-files.ts — postbuild step that removes pipeline state from
 * dist/ so GitHub Pages and the Docker image do not serve it.
 *
 * Astro copies public/ into dist/ verbatim, and public/_hourly/ holds both
 * files the site fetches (alerts.json, gdacs.json, triage-log*.json) and the
 * light scan's own working state. state.json (~470 KB: every URL the scan has
 * seen, what it alerted, when) is read by the scan scripts from disk only —
 * nothing on the site fetches it — but it was public at /_hourly/state.json
 * (review item H-02).
 *
 * It cannot simply move out of public/: the path is shared by the scan
 * scripts and their workflows' commit steps. Removing it from the build output
 * keeps the file committed (the scan needs it on the next checkout) and stops
 * it being published.
 *
 * Usage: npx tsx scripts/strip-private-files.ts [distDir]   (default: dist)
 * Exits 1 if the dist directory is missing or a listed file survives.
 */
import { existsSync, rmSync } from 'fs';
import { join, resolve } from 'path';
import { pathToFileURL } from 'url';

/** Paths relative to dist/ that must never be published. */
export const PRIVATE_DIST_FILES: readonly string[] = [
  '_hourly/state.json',
  // The heavy scan's own state and the light → heavy queue (#376): committed
  // so the next run's checkout has them, read by the scan scripts only.
  '_hourly/heavy-state.json',
  '_hourly/pending-candidates.json',
];

/** Remove each listed file under `distDir`; returns the ones that existed. */
export function stripPrivateFiles(
  distDir: string,
  files: readonly string[] = PRIVATE_DIST_FILES,
): string[] {
  const removed: string[] = [];
  for (const rel of files) {
    const abs = join(distDir, rel);
    if (existsSync(abs)) {
      rmSync(abs, { force: true });
      removed.push(rel);
    }
  }
  return removed;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const distDir = resolve(process.argv[2] ?? 'dist');
  if (!existsSync(distDir)) {
    console.error(`strip-private-files: ${distDir} does not exist — run the build first`);
    process.exit(1);
  }
  const removed = stripPrivateFiles(distDir);
  // Verify the artefact, not the call: every listed file must be gone.
  const survivors = PRIVATE_DIST_FILES.filter((rel) => existsSync(join(distDir, rel)));
  if (survivors.length > 0) {
    console.error(`strip-private-files: still present after removal: ${survivors.join(', ')}`);
    process.exit(1);
  }
  console.log(
    removed.length > 0
      ? `strip-private-files: removed ${removed.join(', ')}`
      : 'strip-private-files: nothing to remove',
  );
}
