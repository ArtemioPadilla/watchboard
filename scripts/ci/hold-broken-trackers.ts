#!/usr/bin/env tsx
/**
 * hold-broken-trackers.ts — one broken file costs its tracker one night, not
 * every tracker's data.
 *
 * On 2026-12-21 one missing quote in nato-us-tensions/data/meta.json held
 * back the data of 53 trackers (#761). The gates of the nightly were all or
 * nothing: any file under trackers/ that did not parse, or that still failed
 * Zod after the fix agent, skipped the commit of the whole run.
 *
 *   json     every JSON file the run changed (vs --base) is parsed; a slip
 *            with one reading is repaired (scripts/lib/json-repair.ts);
 *            a tracker with a file that is still broken is HELD.
 *   schema   every tracker is checked against the Zod schemas; one that fails
 *            is HELD. Runs after the fix agent had its turn.
 *
 *   data     what deploy.yml refuses and Zod does not see (validate-data:
 *            repeated KPI or event ids, a point off its place, two topics
 *            with two values for one figure...). Without it a green night put
 *            data on main that turned every later deploy red (#866). With
 *            --check-only nothing is restored: exit 1 when --tracker does not
 *            pass, for the jobs that write one tracker.
 *
 * HELD = the tracker's directory goes back to --base, whole: half an update
 * (events without their digest, a KPI pass without its meta) is worse than
 * none, and with its old `lastNightlyRun` the tracker is due again the next
 * night. What it had written is copied to --held-dir first, so nothing is
 * lost (the workflow uploads it for 14 days).
 *
 * Outputs (--output, normally $GITHUB_OUTPUT):
 *   valid     "true" when every file under trackers/ passes now. "false" only
 *             if --base itself is broken: going back to it repairs nothing
 *   held      space-separated slugs
 *   repaired  how many files were repaired
 *   cause     one line naming the file, line and problem. Only paths, numbers
 *             and this script's own words: never the text of the file, which
 *             came from web pages and goes on to a chat and an issue
 *
 * Usage:
 *   npx tsx scripts/ci/hold-broken-trackers.ts json   [--base HEAD] [--tracker <slug>] [--repair-only]
 *   npx tsx scripts/ci/hold-broken-trackers.ts schema [--base HEAD]
 *   npx tsx scripts/ci/hold-broken-trackers.ts data   [--base HEAD] [--tracker <slug> --check-only]
 *   common: [--held-dir <dir>] [--output <file>] [--summary <file>]
 *
 * Exit 0 when it could decide, whatever it decided (the caller reads
 * `valid`); 1 with --repair-only when a file is still broken; 2 on bad arguments.
 */
import { execFileSync, spawnSync } from 'node:child_process';
import { appendFileSync, cpSync, existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { jsonErrorOffset, repairJson } from '../lib/json-repair';

const SLUG = /^[a-z0-9][a-z0-9-]{0,79}$/;

export interface Problem {
  tracker: string;
  /** Path from the repository root. */
  file: string;
  line?: number;
  /** Our own words, never the file's. */
  what: string;
}

export interface HoldResult {
  valid: boolean;
  held: string[];
  repaired: { file: string; fixes: string }[];
  problems: Problem[];
  cause: string;
}

const git = (root: string, args: string[]): string =>
  execFileSync('git', args, { cwd: root, encoding: 'utf8', maxBuffer: 1 << 28, stdio: ['ignore', 'pipe', 'pipe'] });

const lineAt = (text: string, offset: number) => text.slice(0, offset).split('\n').length;

/** JSON files under trackers/ that differ from `base`, new ones included, deleted ones not. */
export function changedJson(root: string, base: string, tracker?: string): string[] {
  const scope = tracker ? `trackers/${tracker}` : 'trackers';
  const list = [
    ...git(root, ['diff', '--name-only', '-z', '--diff-filter=d', base, '--', scope]).split('\0'),
    ...git(root, ['ls-files', '-o', '--exclude-standard', '-z', '--', scope]).split('\0'),
  ];
  return [...new Set(list)].filter((f) => f.endsWith('.json') && existsSync(join(root, f))).sort();
}

/** Every data file of every tracker, the scope the nightly's old check had. */
function allDataJson(root: string, tracker?: string): string[] {
  const out: string[] = [];
  const walk = (rel: string) => {
    for (const e of readdirSync(join(root, rel), { withFileTypes: true })) {
      const p = `${rel}/${e.name}`;
      if (e.isDirectory()) walk(p);
      else if (e.isFile() && e.name.endsWith('.json') && e.name !== 'review-manifest.json') out.push(p);
    }
  };
  for (const slug of tracker ? [tracker] : readdirSync(join(root, 'trackers'))) {
    if (existsSync(join(root, 'trackers', slug, 'data'))) walk(`trackers/${slug}/data`);
  }
  return out;
}

function jsonProblem(root: string, file: string): Problem | null {
  const text = readFileSync(join(root, file), 'utf8');
  const at = jsonErrorOffset(text);
  return at === null ? null : { tracker: file.split('/')[1], file, line: lineAt(text, at), what: 'invalid JSON' };
}

/** The tracker's directory back to `base`, after copying what the run changed to `heldDir`. */
export function holdTracker(root: string, base: string, slug: string, heldDir?: string): void {
  if (!SLUG.test(slug)) throw new Error(`refusing to restore "${slug}": not a tracker slug`);
  const dir = `trackers/${slug}`;
  if (heldDir) {
    for (const f of changedJson(root, base, slug)) {
      const to = join(heldDir, f);
      mkdirSync(dirname(to), { recursive: true });
      cpSync(join(root, f), to);
    }
  }
  git(root, ['reset', '-q', base, '--', dir]);
  if (git(root, ['ls-tree', '--name-only', base, '--', dir]).trim()) git(root, ['checkout', '-q', base, '--', dir]);
  // Files the run created. Ignored ones (review-manifest.json) stay.
  git(root, ['clean', '-fdq', '--', dir]);
}

function describe(problems: Problem[]): string {
  const shown = problems.slice(0, 3).map((p) => `${p.file}${p.line ? `:${p.line}` : ''} (${p.what})`);
  return shown.join('; ') + (problems.length > 3 ? `; and ${problems.length - 3} more` : '');
}

export function checkJson(root: string, opts: { base: string; tracker?: string; heldDir?: string; repairOnly?: boolean }): HoldResult {
  const repaired: HoldResult['repaired'] = [];
  const problems: Problem[] = [];
  for (const file of changedJson(root, opts.base, opts.tracker)) {
    const problem = jsonProblem(root, file);
    if (!problem) continue;
    const fix = repairJson(readFileSync(join(root, file), 'utf8'));
    if (fix) {
      writeFileSync(join(root, file), fix.text);
      repaired.push({ file, fixes: fix.fixes.map((f) => `${f.kind} at line ${f.line}`).join(', ') });
    } else {
      problems.push(problem);
    }
  }
  const held = opts.repairOnly ? [] : [...new Set(problems.map((p) => p.tracker))];
  for (const slug of held) holdTracker(root, opts.base, slug, opts.heldDir);
  const left = opts.repairOnly ? problems : allDataJson(root, opts.tracker).flatMap((f) => jsonProblem(root, f) ?? []);
  return { valid: left.length === 0, held, repaired, problems: left.length && !opts.repairOnly ? [...left, ...problems] : problems, cause: describe(left.length ? left : problems) };
}

/** One problem per file that fails its Zod schema. The message of Zod can quote a value, so only the field is named. */
export async function schemaProblems(root: string): Promise<Problem[]> {
  const { SCHEMA_MAP, EVENT_SCHEMA } = await import('../validate-tracker-data');
  const out: Problem[] = [];
  for (const file of allDataJson(root)) {
    const [, tracker, , ...rest] = file.split('/');
    const name = rest.join('/');
    const schema = SCHEMA_MAP[name] ?? (rest.length === 2 && rest[0] === 'events' ? EVENT_SCHEMA : undefined);
    if (!schema) continue;
    let value: unknown;
    try {
      value = JSON.parse(readFileSync(join(root, file), 'utf8'));
    } catch {
      out.push(jsonProblem(root, file)!);
      continue;
    }
    const result = schema.safeParse(value);
    if (!result.success) {
      const field = result.error.issues[0].path.join('.').replace(/[^\w.-]/g, '');
      out.push({ tracker, file, what: `fails its schema at ${field || 'the root'}` });
    }
  }
  return out;
}

export async function checkSchema(root: string, opts: { base: string; heldDir?: string }): Promise<HoldResult> {
  const problems = await schemaProblems(root);
  const held = [...new Set(problems.map((p) => p.tracker))];
  for (const slug of held) holdTracker(root, opts.base, slug, opts.heldDir);
  const left = held.length ? await schemaProblems(root) : [];
  return { valid: left.length === 0, held, repaired: [], problems, cause: describe(left.length ? left : problems) };
}

/**
 * What the validator deploy.yml runs has to say, less the figures: deploy.yml
 * gives every topic the newest value itself (settle-figures.ts --build) before
 * it validates, and a job that writes one topic cannot touch the others that
 * show the old one (ebola-outbreak, 2026-12-30: its update was lost). Throws when it did not finish: that is not a pass. */
export function deployIssues(root: string): { tracker: string; file: string; kind: string; message: string }[] {
  const r = spawnSync('npx', ['tsx', 'scripts/validate-tracker-data.ts', '--json'], { cwd: root, encoding: 'utf8', maxBuffer: 1 << 28 });
  try {
    return (JSON.parse(r.stdout) as { issues: { tracker: string; file: string; kind: string; message: string }[] }).issues.filter((i) => i.kind !== 'figure');
  } catch {
    throw new Error(`validate-tracker-data did not finish (exit ${r.status})`);
  }
}

/** `iran` is not named by "iran-conflict". */
const names = (text: string, slug: string): boolean => new RegExp(`(^|[^a-z0-9-])${slug}($|[^a-z0-9-])`).test(text);

/**
 * Holds the trackers this run changed until deploy's validator has nothing to
 * say of them. A figure or an office two trackers share is reported on one of
 * them: when that one did not change, the changed tracker its message names is
 * the one held. What is left then was on the base already, and going back
 * repairs nothing: it is reported, and the night is not lost for it.
 */
export function checkData(root: string, opts: { base: string; heldDir?: string }, validate: (root: string) => ReturnType<typeof deployIssues> = deployIssues): HoldResult {
  const held: string[] = [];
  const problems: Problem[] = [];
  for (;;) {
    const issues = validate(root);
    const changed = [...new Set(changedJson(root, opts.base).map((f) => f.split('/')[1]))].filter((s) => !held.includes(s));
    const next = new Set<string>();
    const left: Problem[] = [];
    for (const i of issues) {
      const guilty = changed.includes(i.tracker) ? [i.tracker] : changed.filter((s) => names(i.message, s));
      const what = `fails the ${i.kind.replace(/[^a-z-]/g, '')} check of the deploy`;
      if (guilty.length) for (const slug of guilty) { next.add(slug); problems.push({ tracker: slug, file: i.file, what }); }
      else left.push({ tracker: i.tracker, file: i.file, what: `${what}, and did before this run` });
    }
    if (!next.size) return { valid: left.length === 0, held, repaired: [], problems: [...problems, ...left], cause: describe([...left, ...problems]) };
    for (const slug of next) { holdTracker(root, opts.base, slug, opts.heldDir); held.push(slug); }
  }
}

function arg(argv: string[], flag: string): string | undefined {
  const i = argv.indexOf(flag);
  return i >= 0 ? argv[i + 1] : undefined;
}

export async function main(argv: string[], root = process.cwd()): Promise<number> {
  const mode = argv[0];
  const tracker = arg(argv, '--tracker');
  if ((mode !== 'json' && mode !== 'schema' && mode !== 'data') || (tracker !== undefined && !SLUG.test(tracker))) {
    console.error('usage: hold-broken-trackers.ts json|schema|data [--base HEAD] [--tracker <slug>] [--repair-only] [--check-only] [--held-dir <dir>]');
    return 2;
  }
  const base = arg(argv, '--base') ?? 'HEAD';
  const heldDir = arg(argv, '--held-dir');
  const repairOnly = argv.includes('--repair-only');
  if (mode === 'data' && argv.includes('--check-only')) {
    const mine = deployIssues(root).filter((i) => !tracker || i.tracker === tracker || names(i.message, tracker));
    for (const i of mine) console.log(`::error file=${i.file}::fails the ${i.kind} check of the deploy: ${i.message.replace(/\s+/g, ' ')}`);
    console.log(`[hold-broken-trackers] data: ${mine.length} problem(s)${tracker ? ` in ${tracker}` : ''}`);
    return mine.length ? 1 : 0;
  }
  const r = mode === 'data' ? checkData(root, { base, heldDir }) : mode === 'json' ? checkJson(root, { base, tracker, heldDir, repairOnly }) : await checkSchema(root, { base, heldDir });

  for (const f of r.repaired) console.log(`::notice file=${f.file}::Repaired invalid JSON: ${f.fixes}`);
  for (const p of r.problems) {
    const level = r.valid ? 'warning' : 'error';
    console.log(`::${level} file=${p.file}${p.line ? `,line=${p.line}` : ''}::${p.what}`);
  }
  if (r.held.length) console.log(`Held back (their previous data stays): ${r.held.join(', ')}`);
  console.log(`[hold-broken-trackers] ${mode}: ${r.repaired.length} repaired, ${r.held.length} held, ${r.valid ? 'the rest is valid' : 'STILL INVALID'}`);

  const output = arg(argv, '--output') ?? process.env.GITHUB_OUTPUT;
  if (output) appendFileSync(output, `valid=${r.valid}\nheld=${r.held.join(' ')}\nrepaired=${r.repaired.length}\ncause=${r.cause}\n`);
  const summary = arg(argv, '--summary') ?? process.env.GITHUB_STEP_SUMMARY;
  if (summary && (r.held.length || r.repaired.length || !r.valid)) {
    const rows = [
      ...r.repaired.map((f) => `| \`${f.file}\` | repaired: ${f.fixes} |`),
      ...r.problems.map((p) => `| \`${p.file}${p.line ? `:${p.line}` : ''}\` | ${p.what}${r.held.includes(p.tracker) ? ', tracker held back' : ''} |`),
    ];
    appendFileSync(summary, `### Files that did not pass (${mode})\n\n| file | what happened |\n|---|---|\n${rows.join('\n')}\n\n`);
  }
  return repairOnly && !r.valid ? 1 : 0;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  main(process.argv.slice(2)).then((code) => process.exit(code));
}
