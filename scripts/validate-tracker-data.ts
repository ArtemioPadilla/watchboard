#!/usr/bin/env tsx
/**
 * Tracker data validator — single source of truth.
 *
 * Usage:
 *   tsx scripts/validate-tracker-data.ts             # JSON syntax + Zod schemas
 *   tsx scripts/validate-tracker-data.ts --syntax    # JSON syntax only (fast)
 *   tsx scripts/validate-tracker-data.ts --json      # machine-readable output
 *
 * Exit code:
 *   0 — all data files valid
 *   1 — at least one file invalid, or two events of one tracker share an ID
 *       (full report on stderr)
 *
 * Duplicate event IDs: an event's page and OG image live at
 * /{tracker}/events/{date}-{kebab(id)}, so two events whose IDs kebab to the
 * same string collide and Astro silently renders only one of them (196 events
 * had no page in December 2026). `scripts/dedupe-event-ids.ts` fixes them.
 *
 * Called by:
 *   - `npm run validate-data`                              (local dev)
 *   - .github/workflows/deploy.yml                         (pre-build gate)
 *   - .github/workflows/validate-data.yml                  (per-push check)
 *
 * Not called by update-data.yml or hourly-scan.yml: both validate with their
 * own inline Zod scripts, so a duplicate ID they write is only caught here,
 * by deploy.yml, after the data is already on main.
 */
import fs from 'node:fs';
import path from 'node:path';
import { z } from 'zod';
import * as S from '../src/lib/schemas.js';
import { collectEvents, findDuplicateEventIds, lineOfEvent } from './lib/event-ids.js';

type Issue = {
  tracker: string;
  file: string;
  kind: 'json' | 'schema' | 'duplicate';
  line?: number;
  field?: string;
  message: string;
};

const SCHEMA_MAP: Record<string, z.ZodTypeAny> = {
  'kpis.json': z.array(S.KpiSchema),
  'timeline.json': z.array(S.TimelineEraSchema),
  'map-points.json': z.array(S.MapPointSchema),
  'map-lines.json': z.array(S.MapLineSchema),
  'strike-targets.json': z.array(S.StrikeItemSchema),
  'retaliation.json': z.array(S.StrikeItemSchema),
  'assets.json': z.array(S.AssetSchema),
  'casualties.json': z.array(S.CasualtyRowSchema),
  'econ.json': z.array(S.EconItemSchema),
  'claims.json': z.array(S.ClaimSchema),
  'political.json': z.array(S.PolItemSchema),
  'meta.json': S.MetaSchema,
  'digests.json': z.array(S.DigestEntrySchema),
};
const EVENT_SCHEMA = z.array(S.TimelineEventSchema);

const SKIP_FILES = new Set(['review-manifest.json', 'update-log.json']);

function approxLineFromPosition(text: string, pos: number): number {
  return text.slice(0, pos).split('\n').length;
}

function parseJsonWithLine(file: string, raw: string): { ok: true; value: unknown } | { ok: false; line: number; message: string } {
  try {
    return { ok: true, value: JSON.parse(raw) };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    const match = message.match(/position (\d+)/);
    const line = match ? approxLineFromPosition(raw, Number(match[1])) : 1;
    return { ok: false, line, message };
  }
}

/** One issue per event whose ID (as it appears in the permalink) another event of the tracker already uses. */
function duplicateIdIssues(slug: string, dataDir: string): Issue[] {
  const out: Issue[] = [];
  const texts = new Map<string, string>();
  const where = (file: string, index: number[]) => {
    let text = texts.get(file);
    if (text === undefined) texts.set(file, (text = fs.readFileSync(path.join(dataDir, file), 'utf8')));
    return { file: path.relative(process.cwd(), path.join(dataDir, file)), line: lineOfEvent(text, file, index) };
  };
  for (const group of findDuplicateEventIds(collectEvents(dataDir))) {
    const [first, ...rest] = group.occurrences;
    const firstLoc = where(first.file, first.index);
    for (const occ of rest) {
      const loc = where(occ.file, occ.index);
      const same = occ.event.id === first.event.id ? '' : ` ("${first.event.id}" and "${occ.event.id}" make the same URL)`;
      out.push({
        tracker: slug,
        file: loc.file,
        kind: 'duplicate',
        line: loc.line,
        field: 'id',
        message:
          `Duplicate event ID "${occ.event.id}" — already used at ${firstLoc.file}:${firstLoc.line}${same}. ` +
          `Only one of them gets a page and an OG image. Fix: npx tsx scripts/dedupe-event-ids.ts --tracker ${slug}`,
      });
    }
  }
  return out;
}

async function main() {
  const args = new Set(process.argv.slice(2));
  const syntaxOnly = args.has('--syntax') || args.has('--syntax-only');
  const jsonOutput = args.has('--json');

  const issues: Issue[] = [];
  const trackersDir = path.resolve('trackers');

  if (!fs.existsSync(trackersDir)) {
    console.error(`No trackers/ directory at ${trackersDir}`);
    process.exit(1);
  }

  const slugs = fs
    .readdirSync(trackersDir)
    .filter((s) => fs.statSync(path.join(trackersDir, s)).isDirectory())
    .sort();

  let filesChecked = 0;

  for (const slug of slugs) {
    const dataDir = path.join(trackersDir, slug, 'data');
    if (!fs.existsSync(dataDir)) continue;

    const visit = (filePath: string) => {
      const base = path.basename(filePath);
      if (SKIP_FILES.has(base)) return;
      filesChecked++;
      const raw = fs.readFileSync(filePath, 'utf8');
      const parsed = parseJsonWithLine(filePath, raw);
      if (!parsed.ok) {
        issues.push({
          tracker: slug,
          file: path.relative(process.cwd(), filePath),
          kind: 'json',
          line: parsed.line,
          message: parsed.message,
        });
        return; // can't run Zod on unparseable JSON
      }

      if (syntaxOnly) return;

      const rel = path.relative(dataDir, filePath); // e.g. "events/2026-05-01.json" or "kpis.json"
      let schema: z.ZodTypeAny | undefined;
      if (rel.startsWith('events' + path.sep)) {
        schema = EVENT_SCHEMA;
      } else {
        schema = SCHEMA_MAP[base];
      }
      if (!schema) return; // no schema = ignore (e.g. tracker.json lives elsewhere)

      const result = schema.safeParse(parsed.value);
      if (!result.success) {
        for (const err of result.error.errors.slice(0, 5)) {
          issues.push({
            tracker: slug,
            file: path.relative(process.cwd(), filePath),
            kind: 'schema',
            field: err.path.join('.'),
            message: err.message,
          });
        }
      }
    };

    for (const f of fs.readdirSync(dataDir)) {
      const fp = path.join(dataDir, f);
      if (fs.statSync(fp).isFile() && f.endsWith('.json')) visit(fp);
    }
    const eventsDir = path.join(dataDir, 'events');
    if (fs.existsSync(eventsDir)) {
      for (const f of fs.readdirSync(eventsDir)) {
        if (f.endsWith('.json')) visit(path.join(eventsDir, f));
      }
    }

    if (!syntaxOnly) issues.push(...duplicateIdIssues(slug, dataDir));
  }

  if (jsonOutput) {
    console.log(JSON.stringify({ ok: issues.length === 0, filesChecked, issues }, null, 2));
  } else {
    if (issues.length === 0) {
      console.log(`✓ ${filesChecked} tracker data file(s) valid${syntaxOnly ? ' (JSON syntax only)' : ''}`);
    } else {
      console.error(`✗ ${issues.length} issue(s) across ${filesChecked} file(s):\n`);
      for (const issue of issues) {
        const loc = issue.line !== undefined ? `:${issue.line}` : '';
        const field = issue.field ? ` [${issue.field}]` : '';
        // GitHub Actions annotation format — picked up automatically by Actions UI.
        console.error(`::error file=${issue.file},line=${issue.line ?? 1}::${issue.kind.toUpperCase()}${field}: ${issue.message}`);
        console.error(`  ${issue.file}${loc}${field}`);
        console.error(`    ${issue.message}\n`);
      }
    }
  }

  // exitCode, not exit(): process.exit() drops whatever is still buffered for
  // a pipe, which cut `--json` (and the error list piped through npm) off at
  // 64 KB once a run had a few hundred issues.
  process.exitCode = issues.length === 0 ? 0 : 1;
}

main().catch((err) => {
  console.error('Validator crashed:', err);
  process.exitCode = 2;
});
