#!/usr/bin/env tsx
/**
 * page-weight.ts — a ceiling on what each kind of page costs to open: its HTML,
 * and the scripts it runs without the reader doing anything, both compressed.
 *
 *   npx tsx scripts/ci/page-weight.ts dist                        # build-check.yml
 *   npx tsx scripts/ci/page-weight.ts https://watchboard.dev      # what is published
 *
 * Scripts are counted with all they import: the module scripts of the page and
 * the islands that start on load or when idle. An island that waits to come
 * into view (`client:visible`: the maps) is not part of opening the page.
 *
 * The limits are the weights of 24 Dec 2026 with a margin of about a quarter.
 * /topics/ went from 6 to 11 KB of scripts on 25 Dec: what you follow, areas
 * and the search by every name of a topic. The home page and the edition took 1 KB
 * more on 2 Jan 2027: the news of the last hours, minutes after its alert. That
 * day 2 KB of each page's HTML became files the pages share (assetsInlineLimit in
 * astro.config.mjs), and both limits moved with them.
 * Raising one is a decision: say in the pull request what the reader gets.
 */
import { existsSync, readdirSync, readFileSync, statSync, appendFileSync } from 'node:fs';
import { dirname, join, posix } from 'node:path';
import { pathToFileURL } from 'node:url';
import { gzipSync } from 'node:zlib';

export interface PageKind { kind: string; path: string; htmlKb: number; jsKb: number }

/** A real page of each kind; the topics are the heaviest ones of theirs. `*` = the last one of the folder. */
export const PAGE_KINDS: readonly PageKind[] = [
  { kind: 'home', path: '/', htmlKb: 88, jsKb: 15 },
  { kind: 'home, Spanish', path: '/es/', htmlKb: 100, jsKb: 15 },
  { kind: 'topic, open', path: '/iran-conflict/', htmlKb: 113, jsKb: 200 },
  { kind: 'topic, Spanish', path: '/es/ukraine-war/', htmlKb: 88, jsKb: 200 },
  { kind: 'topic, closed', path: '/world-war-2/', htmlKb: 58, jsKb: 200 },
  { kind: 'event', path: '/ukraine-war/events/*/', htmlKb: 18, jsKb: 14 },
  { kind: 'edition', path: '/today/', htmlKb: 19, jsKb: 17 },
  { kind: 'topics', path: '/topics/', htmlKb: 30, jsKb: 16 },
  { kind: 'globe', path: '/iran-conflict/globe/', htmlKb: 14, jsKb: 145 },
  { kind: 'embed', path: '/embed/iran-conflict/', htmlKb: 4, jsKb: 1 },
];

/** Reads a file of the site by its path, or null. */
export type Read = (path: string) => Promise<Buffer | null>;

const kb = (n: number) => Math.round(n / 102.4) / 10;
const gz = (b: Buffer | string) => gzipSync(b, { level: 9 }).length;

/** Script files a page runs by itself: `<script type="module" src>`, and islands that do not wait to be seen. */
export function entryScripts(html: string): string[] {
  const out = new Set<string>();
  for (const [tag] of html.matchAll(/<script\b[^>]*>/g)) {
    const src = /\bsrc="([^"]+)"/.exec(tag)?.[1];
    if (src?.startsWith('/')) out.add(src);
  }
  for (const [tag] of html.matchAll(/<astro-island\b[^>]*>/g)) {
    if (/\bclient="(?:visible|media)"/.test(tag)) continue;
    for (const attr of ['component-url', 'renderer-url', 'before-hydration-url']) {
      const src = new RegExp(`\\b${attr}="([^"]+)"`).exec(tag)?.[1];
      if (src) out.add(src);
    }
  }
  return [...out];
}

/** Static imports of a built chunk (`import"./x.js"`, `from"./x.js"`), never `import("./x.js")`. */
export function staticImports(code: string, from: string): string[] {
  return [...code.matchAll(/(?:\bfrom|\bimport)\s*["']([^"'()]+\.js)["']/g)]
    .map((m) => (m[1].startsWith('/') ? m[1] : posix.join(dirname(from), m[1])));
}

export async function weigh(html: string, read: Read): Promise<{ html: number; js: number; missing: string[] }> {
  // Inline scripts are in the HTML already.
  const queue = entryScripts(html);
  const seen = new Set(queue);
  const missing: string[] = [];
  let js = 0;
  for (let path = queue.shift(); path; path = queue.shift()) {
    const file = await read(path.split('?')[0]);
    if (!file) { missing.push(path); continue; }
    js += gz(file);
    for (const next of staticImports(file.toString('utf8'), path)) if (!seen.has(next)) { seen.add(next); queue.push(next); }
  }
  return { html: gz(html), js, missing };
}

function siteReader(root: string): { read: Read; last: (dir: string) => Promise<string | null> } {
  if (/^https?:/.test(root)) {
    const get: Read = async (p) => { const r = await fetch(new URL(p, root)); return r.ok ? Buffer.from(await r.arrayBuffer()) : null; };
    return {
      read: (p) => get(p),
      last: async (dir) => [...((await get(dir.replace(/events\/$/, '')))?.toString('utf8') ?? '').matchAll(new RegExp(`href="(${dir}[^"/]+/)"`, 'g'))].map((m) => m[1])[0] ?? null,
    };
  }
  return {
    read: async (p) => {
      const f = join(root, p.endsWith('/') ? `${p}index.html` : p);
      return existsSync(f) && statSync(f).isFile() ? readFileSync(f) : null;
    },
    last: async (dir) => { const d = join(root, dir); const n = existsSync(d) ? readdirSync(d).sort().at(-1) : null; return n ? `${dir}${n}/` : null; },
  };
}

async function main(root: string): Promise<void> {
  const { read, last } = siteReader(root);
  const rows: string[] = [];
  let over = 0;
  for (const k of PAGE_KINDS) {
    const path = k.path.includes('*') ? await last(k.path.split('*')[0]) : k.path;
    const page = path ? await read(path) : null;
    if (!page) {
      // A page that is gone would pass for ever: the list has to follow the site.
      console.log(`::error::page-weight: no page for "${k.kind}" (${k.path})`);
      over++;
      continue;
    }
    const w = await weigh(page.toString('utf8'), read);
    const bad = w.html > k.htmlKb * 1024 || w.js > k.jsKb * 1024 || w.missing.length > 0;
    if (bad) {
      over++;
      console.log(`::error::page-weight: ${k.kind} (${path}): HTML ${kb(w.html)} KB of ${k.htmlKb}, scripts ${kb(w.js)} KB of ${k.jsKb}${w.missing.length ? `, not found: ${w.missing.join(' ')}` : ''}`);
    }
    rows.push(`| ${k.kind} | ${path} | ${kb(w.html)} / ${k.htmlKb} | ${kb(w.js)} / ${k.jsKb} | ${bad ? 'over' : 'ok'} |`);
  }
  const table = ['### Page weight (KB, gzip)', '', '| Kind | Page | HTML / limit | Scripts / limit | |', '|---|---|---|---|---|', ...rows, ''].join('\n');
  console.log(table);
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${table}\n`);
  if (over) process.exitCode = 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main(process.argv[2] ?? 'dist').catch((err) => { console.error(err); process.exit(1); });
}
