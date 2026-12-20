/**
 * stray-data-files.ts — files in a tracker's data directories that are not
 * data.
 *
 * `trackers/<slug>/data/` and its locale copies (`data-es/`, `data-fr/`,
 * `data-pt/`) hold JSON and nothing else; `.gitkeep` keeps an empty
 * `events/`. Anything else is a leftover: an editor's `2026-12-14.json.new`
 * (the rule started there, for `data/events/` only), or the three
 * `_update_*.py` an update agent that still had a shell wrote next to
 * myanmar-civil-war's data in September 2026 and that stayed committed for
 * three months because nothing looked outside `events/` (security audit
 * round 3, N12). The loaders read `*.json` only, so such a file changes
 * nothing a reader sees; it is still a script nobody reviewed sitting in the
 * repository, and the agents that write here may now only write `*.json`.
 *
 * A symbolic link is stray whatever its name: the loaders would follow it
 * out of the tracker, and nothing in this repository creates one there.
 */
import { lstatSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

/** `data`, or a locale copy such as `data-es`. */
export const DATA_DIR_RE = /^data(-[a-z]{2}(-[A-Za-z]{2})?)?$/;

/** Is a file of this name expected in a data directory? */
export function isDataFileName(name: string): boolean {
  return name.endsWith('.json') || name === '.gitkeep';
}

/**
 * Paths, relative to `trackerDir` with forward slashes and sorted, of every
 * file or symbolic link under its `data*` directories that is not `*.json`
 * or `.gitkeep`. Directories are walked without following links.
 */
export function strayDataFiles(trackerDir: string): string[] {
  const out: string[] = [];
  const walk = (rel: string) => {
    let names: string[];
    try {
      names = readdirSync(join(trackerDir, rel));
    } catch {
      return;
    }
    for (const name of names) {
      const p = `${rel}/${name}`;
      const st = lstatSync(join(trackerDir, p));
      if (st.isSymbolicLink()) out.push(p);
      else if (st.isDirectory()) walk(p);
      else if (!isDataFileName(name)) out.push(p);
    }
  };
  let top: string[];
  try {
    top = readdirSync(trackerDir);
  } catch {
    return [];
  }
  for (const name of top) {
    if (!DATA_DIR_RE.test(name)) continue;
    const st = lstatSync(join(trackerDir, name));
    if (st.isSymbolicLink()) out.push(name);
    else if (st.isDirectory()) walk(name);
  }
  return out.sort();
}
