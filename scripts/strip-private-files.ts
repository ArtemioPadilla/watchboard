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
 * public/_social/ (security audit round 3, N7) is published whole, on the
 * origin of /social/, and the CSP is a <meta> in each page, so a file there
 * that the browser renders (x.html, x.svg) would be a page of the site with
 * no CSP at all. The directory is written by bots, one of them an agent that
 * reads web-derived text. What the pipeline puts there is JSON (queues,
 * history, budget, post records) and one prompt as plain text; anything else
 * in dist/_social/, sub-directories and symlinks included, is removed.
 *
 * Usage: npx tsx scripts/strip-private-files.ts [distDir]   (default: dist)
 * Exits 1 if the dist directory is missing or a listed file survives.
 */
import { existsSync, lstatSync, readdirSync, rmSync } from 'fs';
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

/** The directory of dist/ that only ever holds the social pipeline's files. */
export const SOCIAL_DIST_DIR = '_social';

/**
 * Is `name` a file the social pipeline writes to public/_social/? JSON under
 * a plain name (served as application/json, never rendered), or the prompt.
 */
export function isExpectedSocialFile(name: string): boolean {
  return /^[A-Za-z0-9][A-Za-z0-9._-]*\.json$/.test(name) || name === 'prompt-latest.txt';
}

/**
 * Remove from `distDir/_social` every entry that is not a regular file the
 * pipeline writes there; returns what was removed, relative to dist/.
 */
export function stripUnexpectedSocialFiles(distDir: string): string[] {
  const dir = join(distDir, SOCIAL_DIST_DIR);
  if (!existsSync(dir)) return [];
  const removed: string[] = [];
  for (const name of readdirSync(dir)) {
    const abs = join(dir, name);
    // lstat: a symlink is never followed, whatever it is called.
    if (lstatSync(abs).isFile() && isExpectedSocialFile(name)) continue;
    rmSync(abs, { recursive: true, force: true });
    removed.push(`${SOCIAL_DIST_DIR}/${name}`);
  }
  return removed.sort();
}

/** Entries of `distDir/_social` that should not be there (empty after a strip). */
export function unexpectedSocialFiles(distDir: string): string[] {
  const dir = join(distDir, SOCIAL_DIST_DIR);
  if (!existsSync(dir)) return [];
  return readdirSync(dir)
    .filter((name) => !(lstatSync(join(dir, name)).isFile() && isExpectedSocialFile(name)))
    .map((name) => `${SOCIAL_DIST_DIR}/${name}`)
    .sort();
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
  const strays = stripUnexpectedSocialFiles(distDir);
  const left = unexpectedSocialFiles(distDir);
  if (left.length > 0) {
    console.error(`strip-private-files: still present in ${SOCIAL_DIST_DIR}/ after removal: ${left.join(', ')}`);
    process.exit(1);
  }
  if (strays.length > 0) {
    // Not what the pipeline writes there: say so where a person reads the build.
    console.log(`::warning title=Unexpected files in public/_social::not published: ${strays.join(', ')}`);
  }
}
