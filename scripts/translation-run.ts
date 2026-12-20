#!/usr/bin/env tsx
/**
 * CLI for `.github/workflows/translate-data.yml`. Logic lives in
 * `scripts/lib/translation-run.ts`; this file only reads flags and writes
 * GitHub Actions outputs.
 *
 *   tsx scripts/translation-run.ts plan --locale es --slugs "a b c" --out plan.json
 *   tsx scripts/translation-run.ts validate --locale es --report report.json --stage stage.txt [--also written.txt]
 *   tsx scripts/translation-run.ts gate --report report.json --pending 12 --pushed true [--memory-added 340]
 *   tsx scripts/translation-run.ts inventory --locale es
 *   tsx scripts/translation-run.ts migrate [--history 400]   # rewrite every translation-hashes.json as version 3
 */
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { appendFileSync, existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import {
  buildPlan,
  gateVerdict,
  HASHES_FILE,
  processRun,
  readHashes,
  reportMarkdown,
  serializeHashes,
  type RunReport,
} from './lib/translation-run.js';

const ROOT = resolve(import.meta.dirname ?? '.', '..');
const TRACKERS = join(ROOT, 'trackers');

function flag(args: string[], name: string): string | undefined {
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? args[i + 1] : undefined;
}

function required(args: string[], name: string): string {
  const v = flag(args, name);
  if (v === undefined || v === '') {
    console.error(`missing --${name}`);
    process.exit(2);
  }
  return v;
}

function output(name: string, value: string | number): void {
  if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `${name}=${value}\n`);
  console.log(`${name}=${value}`);
}

function summary(lines: string[]): void {
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, lines.join('\n') + '\n');
}

function main(argv: string[]): number {
  const [cmd, ...args] = argv;
  switch (cmd) {
    case 'plan': {
      const locale = required(args, 'locale');
      const slugs = (flag(args, 'slugs') ?? '').split(/\s+/).filter(Boolean);
      const plan = buildPlan(TRACKERS, slugs, locale);
      writeFileSync(required(args, 'out'), JSON.stringify(plan, null, 2) + '\n');
      const phase1 = plan.trackers.filter((t) => t.files.includes('meta.json') || t.files.includes('kpis.json')).length;
      console.log(
        `${locale}: ${plan.pendingFiles} pending file(s) across ${plan.trackers.length} of ${slugs.length} tracker(s); ` +
          `${phase1} with meta.json or kpis.json pending`,
      );
      output('slugs', plan.trackers.map((t) => t.slug).join(' '));
      output('pending_files', plan.pendingFiles);
      output('pending_trackers', plan.trackers.length);
      return 0;
    }

    case 'validate': {
      const locale = required(args, 'locale');
      // Newline-separated repo-relative paths the string-table write-back
      // produced (scripts/translate/cli.ts apply), validated even when git
      // sees no change in them.
      const alsoPath = flag(args, 'also');
      const also = alsoPath && existsSync(alsoPath) ? readFileSync(alsoPath, 'utf8').split('\n').filter(Boolean) : [];
      const report = processRun({ root: ROOT, locale, now: new Date().toISOString(), also });
      writeFileSync(required(args, 'report'), JSON.stringify(report, null, 2) + '\n');
      // NUL-separated for `git add --pathspec-from-file --pathspec-file-nul`.
      writeFileSync(required(args, 'stage'), report.stage.map((p) => p + '\0').join(''));
      for (const t of report.published) console.log(`OK       ${t.slug}: ${t.files.join(', ')}`);
      for (const t of report.rejected) {
        console.log(`::error::translation rejected for ${t.slug} (${locale}) — changes undone`);
        for (const p of t.problems) console.log(`  ${p}`);
      }
      if (report.outOfScope.length) {
        console.log(`::warning::${report.outOfScope.length} change(s) outside data-${locale}/ undone: ${report.outOfScope.slice(0, 10).join(', ')}`);
      }
      summary(reportMarkdown(report));
      output('published', report.published.length);
      output('rejected', report.rejected.length);
      output('out_of_scope', report.outOfScope.length);
      return 0;
    }

    case 'gate': {
      const reportPath = required(args, 'report');
      const report: Pick<RunReport, 'published' | 'rejected'> = existsSync(reportPath)
        ? JSON.parse(readFileSync(reportPath, 'utf8'))
        : { published: [], rejected: [] };
      const verdict = gateVerdict(
        report,
        Number(flag(args, 'pending') ?? '0'),
        flag(args, 'pushed') === 'true',
        Number(flag(args, 'memory-added') ?? '0') || 0,
      );
      output('reason', verdict.reason);
      if (!verdict.ok) {
        console.log(`::error::${verdict.reason}`);
        return 1;
      }
      console.log(verdict.reason);
      return 0;
    }

    case 'inventory': {
      const locale = required(args, 'locale');
      console.log(`| Tracker | meta.json | kpis.json | Hashes (${locale}) | Last translated |`);
      console.log('|---|---|---|---|---|');
      for (const slug of readdirSync(TRACKERS).sort()) {
        const dir = join(TRACKERS, slug);
        const meta = existsSync(join(dir, `data-${locale}`, 'meta.json'));
        const kpis = existsSync(join(dir, `data-${locale}`, 'kpis.json'));
        if (!meta && !kpis) continue;
        const entry = readHashes(dir).locales[locale];
        const n = entry ? Object.keys(entry.hashes).length : 0;
        console.log(`| ${slug} | ${meta ? 'Yes' : '--'} | ${kpis ? 'Yes' : '--'} | ${n || '--'} | ${entry?.lastTranslated ?? '--'} |`);
      }
      return 0;
    }

    // Version 1/2 → 3. An entry whose English bytes are still on disk is
    // converted directly; with --history N (default 400) the English version
    // a stale entry was made from is looked up among the last N git versions
    // of the file, so a translation whose text is still current survives the
    // upgrade even when a value or date moved since. Entries found nowhere are
    // dropped (pending, as they already were). Needs a clone with that history.
    case 'migrate': {
      const depth = Number(flag(args, 'history') ?? '400');
      const git = (a: string[]) => execFileSync('git', ['--literal-pathspecs', ...a], { cwd: ROOT, maxBuffer: 1 << 30 });
      const blobCache = new Map<string, Buffer>();
      const history = (slug: string) => (rel: string, bytesHash: string): Buffer | null => {
        if (!(depth > 0)) return null;
        let blobs: string[];
        try {
          blobs = git(['log', '--format=', '--raw', '--no-abbrev', '-n', String(depth), '--', `trackers/${slug}/data/${rel}`])
            .toString('utf8').split('\n').map((l) => l.split(/\s+/)[3]).filter((b): b is string => !!b && !/^0+$/.test(b));
        } catch {
          return null;
        }
        for (const b of new Set(blobs)) {
          let buf = blobCache.get(b);
          if (!buf) {
            buf = git(['cat-file', 'blob', b]);
            blobCache.set(b, buf);
          }
          if (createHash('sha256').update(buf).digest('hex') === bytesHash) return buf;
        }
        return null;
      };
      let rewritten = 0;
      let kept = 0;
      let dropped = 0;
      for (const slug of readdirSync(TRACKERS).sort()) {
        const p = join(TRACKERS, slug, HASHES_FILE);
        if (!existsSync(p)) continue;
        const before = JSON.parse(readFileSync(p, 'utf8')) as { version?: number; locales?: Record<string, { hashes?: Record<string, string> }> };
        const upgraded = readHashes(join(TRACKERS, slug), history(slug));
        if (before.version !== 3) {
          for (const [locale, e] of Object.entries(before.locales ?? {})) {
            const n = Object.keys(e.hashes ?? {}).length;
            const m = Object.keys(upgraded.locales[locale]?.hashes ?? {}).length;
            kept += m;
            dropped += n - m;
          }
        }
        const next = serializeHashes(upgraded);
        if (readFileSync(p, 'utf8') !== next) {
          writeFileSync(p, next);
          rewritten++;
        }
      }
      console.log(`${rewritten} ${HASHES_FILE} file(s) rewritten as version 3; ${kept} entr(ies) upgraded, ${dropped} dropped (no English version found)`);
      return 0;
    }

    default:
      console.error('usage: translation-run.ts plan|validate|gate|inventory|migrate …');
      return 2;
  }
}

process.exit(main(process.argv.slice(2)));
