import fs from 'node:fs';
import path from 'node:path';

/**
 * What DESIGN.md asks of a file, counted. The map kept the look of a control
 * room while the reading pages were redone (Dec 2026) because nothing compared
 * the two: 247 colours written by hand in its files, 50 in theirs.
 */
export type DesignCount = { colors: number; mono: number; uppercase: number; transitionAll: number };
export type DesignBaseline = Record<string, Partial<DesignCount>>;

export const DESIGN_ROOTS = ['src/components', 'src/styles', 'src/pages', 'src/layouts'];
/** Where the tokens are defined: colours by hand belong there. */
const TOKEN_BLOCK = /:root\s*\{[^}]*\}/g;

const RULES: Record<keyof DesignCount, RegExp> = {
  // #rgb … #rrggbbaa not preceded by & (an HTML entity) or by a word or a slash (an anchor, a URL).
  colors: /(?<![&\w/])#(?:[0-9a-f]{8}|[0-9a-f]{6}|[0-9a-f]{3,4})\b|\b(?:rgb|hsl)a?\(\s*[\d.]+[^)]*\)/gi,
  mono: /JetBrains Mono|DM Mono|(?<!, ?)\bmonospace\b/g,
  uppercase: /text-?transform['"]?\s*:\s*['"]?uppercase/gi,
  transitionAll: /transition['"]?\s*:\s*['"`]?all\b/g,
};

export function countDesign(source: string): DesignCount {
  const text = source
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/^\s*\/\/.*$/gm, '')
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(TOKEN_BLOCK, '');
  const n = (r: RegExp) => (text.match(r) ?? []).length;
  return { colors: n(RULES.colors), mono: n(RULES.mono), uppercase: n(RULES.uppercase), transitionAll: n(RULES.transitionAll) };
}

function files(dir: string): string[] {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = path.posix.join(dir, e.name);
    if (e.isDirectory()) return files(p);
    return /\.(css|astro|tsx?)$/.test(e.name) && !/\.test\./.test(e.name) ? [p] : [];
  });
}

/** Every file with something to count, zeros left out. */
export function measureDesign(root = '.'): DesignBaseline {
  const out: DesignBaseline = {};
  const list = DESIGN_ROOTS.flatMap((d) => files(path.posix.join(root, d))).sort();
  for (const f of list) {
    const some = Object.entries(countDesign(fs.readFileSync(f, 'utf8'))).filter(([, n]) => n > 0);
    if (some.length) out[path.posix.relative(root, f)] = Object.fromEntries(some);
  }
  return out;
}

export type DesignDrift = { file: string; rule: keyof DesignCount; now: number; allowed: number };

/** `over` breaks the build; `under` is a baseline that can be lowered. */
export function compareDesign(now: DesignBaseline, baseline: DesignBaseline): { over: DesignDrift[]; under: DesignDrift[] } {
  const over: DesignDrift[] = [];
  const under: DesignDrift[] = [];
  for (const file of [...new Set([...Object.keys(now), ...Object.keys(baseline)])].sort()) {
    for (const rule of Object.keys(RULES) as (keyof DesignCount)[]) {
      const d = { file, rule, now: now[file]?.[rule] ?? 0, allowed: baseline[file]?.[rule] ?? 0 };
      if (d.now > d.allowed) over.push(d);
      else if (d.now < d.allowed) under.push(d);
    }
  }
  return { over, under };
}

export function totals(b: DesignBaseline): DesignCount {
  const t: DesignCount = { colors: 0, mono: 0, uppercase: 0, transitionAll: 0 };
  for (const c of Object.values(b)) for (const k of Object.keys(t) as (keyof DesignCount)[]) t[k] += c[k] ?? 0;
  return t;
}

/**
 * Custom properties a file reads with no fallback and nobody sets. The browser
 * says nothing: it drops the whole declaration, so a heading with a mistyped
 * size quietly loses its typeface too.
 */
export function undefinedTokens(sources: string[]): string[] {
  const set = new Set<string>();
  for (const s of sources) for (const m of s.matchAll(/(--[\w-]+)['"]?\]?\s*:|['"`](--[\w-]+)['"`]/g)) set.add(m[1] ?? m[2]);
  const missing = new Set<string>();
  for (const s of sources) for (const m of s.matchAll(/var\(\s*(--[\w-]+)\s*\)/g)) if (!set.has(m[1])) missing.add(m[1]);
  return [...missing].sort();
}
