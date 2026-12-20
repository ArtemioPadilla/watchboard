#!/usr/bin/env tsx
/**
 * compact-ingest-audit.ts — keep ontology/ingest-audit/ (ON-07) bounded.
 *
 *   npx tsx scripts/ontology/compact-ingest-audit.ts            compact past months, apply retention
 *   npx tsx scripts/ontology/compact-ingest-audit.ts --dry-run  print what it would do
 *   options: --now <ISO>, --days <n> (default 90)
 *
 * ingest-accept.ts writes one file per run (the hourly act jobs commit in
 * parallel; a shared file would abort their rebases), which is ~100 files a
 * month kept forever. Once a month is over nobody writes it any more, so it
 * is folded into one file, `{YYYY-MM}/compacted.json`, decisions in their
 * original order (the reader, ingest-audit.ts `loadIngestAudits`, reads the
 * same schema; the latest decision per event still wins).
 *
 * Retention: a decision older than RETENTION_DAYS is dropped, unless it
 * accepted a link. Accepted links stay for good: build-happenings.ts and
 * ingest-graph.ts read them as the second signal of their pair, and
 * dropping one would dissolve a happening at the next rebuild.
 *
 * Runs in the weekly ontology refresh (its only caller): it never touches
 * the current month, which ingest-accept.ts is still writing.
 */
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { AUDIT_DIRNAME, formatAudit, IngestAuditFileSchema, type IngestAuditFile, type IngestDecision } from './ingest-audit';

export const RETENTION_DAYS = 90;
export const COMPACTED = 'compacted.json';

export interface CompactResult {
  months: string[];
  filesRemoved: number;
  decisionsDropped: number;
}

/** Fold one month's run files into one audit, dropping old non-accepted decisions. */
export function compactMonth(audits: { file: string; audit: IngestAuditFile }[], month: string, cutoff: string): { audit: IngestAuditFile; dropped: number } {
  const decisions: IngestDecision[] = [];
  let dropped = 0;
  const runs: string[] = [];
  for (const { audit } of audits) {
    runs.push(`${audit.at} ${audit.pipeline}/${audit.scope}`);
    for (const d of audit.decisions) {
      // A decision is as old as its run.
      if (audit.at < cutoff && d.outcome !== 'accepted') { dropped++; continue; }
      decisions.push(d);
    }
  }
  return {
    audit: {
      version: 1,
      pipeline: 'compacted',
      at: audits.map((a) => a.audit.at).sort().slice(-1)[0] ?? `${month}-01T00:00:00Z`,
      scope: month,
      method: `${audits.length} run files of ${month} folded in order (scripts/ontology/compact-ingest-audit.ts); decisions older than ${RETENTION_DAYS} days kept only when accepted. Runs: ${runs.join('; ')}`,
      decisions,
    },
    dropped,
  };
}

export function compact(root: string, now: Date, opts: { days?: number; dryRun?: boolean } = {}): CompactResult {
  const dir = path.join(root, AUDIT_DIRNAME);
  const res: CompactResult = { months: [], filesRemoved: 0, decisionsDropped: 0 };
  if (!fs.existsSync(dir)) return res;
  const current = now.toISOString().slice(0, 7);
  const cutoff = new Date(now.getTime() - (opts.days ?? RETENTION_DAYS) * 864e5).toISOString();
  for (const month of fs.readdirSync(dir).sort()) {
    const mdir = path.join(dir, month);
    if (!/^\d{4}-\d{2}$/.test(month) || month >= current || !fs.statSync(mdir).isDirectory()) continue;
    const files = fs.readdirSync(mdir).filter((f) => f.endsWith('.json')).sort();
    // compacted.json first: it holds the older decisions.
    files.sort((a, b) => (a === COMPACTED ? -1 : b === COMPACTED ? 1 : a.localeCompare(b)));
    const audits = files.map((f) => ({ file: f, audit: IngestAuditFileSchema.parse(JSON.parse(fs.readFileSync(path.join(mdir, f), 'utf8'))) }));
    const target = path.join(mdir, COMPACTED);
    let { audit, dropped } = compactMonth(audits, month, cutoff);
    if (files.length === 1 && files[0] === COMPACTED) {
      // Already folded: only retention can change it, and its record stays.
      if (!dropped) continue;
      audit = { ...audits[0].audit, decisions: audit.decisions };
    }
    const text = formatAudit(audit);
    res.months.push(month);
    res.decisionsDropped += dropped;
    res.filesRemoved += files.filter((f) => f !== COMPACTED).length;
    if (opts.dryRun) continue;
    fs.writeFileSync(target, text);
    for (const f of files) if (f !== COMPACTED) fs.rmSync(path.join(mdir, f));
  }
  return res;
}

function argValue(argv: string[], flag: string): string | undefined {
  const i = argv.indexOf(flag);
  return i >= 0 ? argv[i + 1] : undefined;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const argv = process.argv.slice(2);
  const r = compact(process.cwd(), argValue(argv, '--now') ? new Date(argValue(argv, '--now')!) : new Date(), {
    days: argValue(argv, '--days') ? Number(argValue(argv, '--days')) : undefined,
    dryRun: argv.includes('--dry-run'),
  });
  console.log(`[compact-ingest-audit] ${r.months.length ? `compacted ${r.months.join(', ')}` : 'nothing to compact'}: ${r.filesRemoved} run files folded, ${r.decisionsDropped} old non-accepted decisions dropped${argv.includes('--dry-run') ? ' (dry run)' : ''}`);
}
