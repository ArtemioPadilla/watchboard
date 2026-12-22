/**
 * ingest-audit.ts — the audit of happening links proposed at ingestion
 * (ontology plan ON-07, owner decision O5: automatic curation, every
 * decision recorded, no human review).
 *
 * The nightly and the hourly act agents may set `"happening": "hp_…"` on an
 * event they write. scripts/ontology/ingest-accept.ts decides each proposal
 * with a fixed rule and writes one audit file per run:
 *
 *   ontology/ingest-audit/{YYYY-MM}/{run stamp}-{scope}.json
 *
 * One file per run, not one shared file: the hourly act jobs of several
 * trackers commit in parallel and rebase onto each other, and a new file
 * never conflicts where a shared one would abort the push
 * (scripts/ci/resolve-rebase-conflicts.sh has no policy for ontology/).
 *
 * Readers: build-happenings.ts confirms the accepted pairs at the weekly
 * refresh (so the link survives the rebuild and joins the happening file),
 * and tests/ontology-happenings.test.ts tolerates an accepted link that is
 * not in a happening file yet. To undo a run's links, delete its audit file
 * and run build-happenings.ts: the fields it can no longer confirm go.
 */
import fs from 'node:fs';
import path from 'node:path';
import { z } from 'zod';
import { HAPPENING_ID_RE } from '../../src/lib/ontology/schemas';

export const AUDIT_DIRNAME = path.join('ontology', 'ingest-audit');

export const IngestDecisionSchema = z.object({
  /** tracker/event id of the event that carries the proposal. */
  event: z.string().min(3),
  date: z.string().nullable(),
  title: z.string(),
  /** The id the model wrote. */
  proposed: z.string(),
  outcome: z.enum(['accepted', 'rejected']),
  /** Which fixed rule decided. */
  rule: z.enum(['candidate-pair', 'texts-agree', 'malformed-id', 'no-date', 'unknown-happening', 'tracker-already-member', 'outside-window', 'no-shared-article', 'rejected-override']),
  /** What the id named: a happening file entry, events already carrying it, or the id given in the context for one event. */
  target: z.enum(['happening', 'carried', 'context-id']).nullable(),
  /** tracker/event ids of the other members it was checked against. */
  with: z.array(z.string()),
  /** Article keys the event shares with them (accepted only). */
  articles: z.array(z.string()),
  reason: z.string(),
});
export type IngestDecision = z.infer<typeof IngestDecisionSchema>;

export const IngestAuditFileSchema = z.object({
  version: z.literal(1),
  pipeline: z.string(),
  at: z.string(),
  scope: z.string(),
  method: z.string(),
  decisions: z.array(IngestDecisionSchema),
});
export type IngestAuditFile = z.infer<typeof IngestAuditFileSchema>;

/** Every audit file under ontology/ingest-audit/, oldest first. Unreadable files are skipped and named. */
export function loadIngestAudits(root: string): { files: { file: string; audit: IngestAuditFile }[]; invalid: string[] } {
  const dir = path.join(root, AUDIT_DIRNAME);
  const files: { file: string; audit: IngestAuditFile }[] = [];
  const invalid: string[] = [];
  if (!fs.existsSync(dir)) return { files, invalid };
  for (const month of fs.readdirSync(dir).sort()) {
    const mdir = path.join(dir, month);
    if (!/^\d{4}-\d{2}$/.test(month) || !fs.statSync(mdir).isDirectory()) continue;
    for (const f of fs.readdirSync(mdir).sort()) {
      if (!f.endsWith('.json')) continue;
      const rel = path.join(AUDIT_DIRNAME, month, f);
      try {
        files.push({ file: rel, audit: IngestAuditFileSchema.parse(JSON.parse(fs.readFileSync(path.join(mdir, f), 'utf8'))) });
      } catch {
        invalid.push(rel);
      }
    }
  }
  return { files, invalid };
}

/**
 * Accepted links, latest decision per event: event key → the happening id
 * it was allowed to carry and the members it was checked against. A later
 * rejection of the same event (a new proposal) replaces an earlier accept.
 */
export function acceptedLinks(root: string): Map<string, { happening: string; with: string[] }> {
  const out = new Map<string, { happening: string; with: string[] }>();
  for (const { audit } of loadIngestAudits(root).files) {
    for (const d of audit.decisions) {
      if (d.outcome === 'accepted' && HAPPENING_ID_RE.test(d.proposed)) out.set(d.event, { happening: d.proposed, with: d.with });
      else out.delete(d.event);
    }
  }
  return out;
}

/** Sorted "a|b" pair keys of the accepted links, the form cluster() takes. */
export function acceptedPairKeys(root: string): Set<string> {
  const out = new Set<string>();
  for (const [k, { with: others }] of acceptedLinks(root)) for (const o of others) out.add([k, o].sort().join('|'));
  return out;
}

export function auditPath(root: string, at: Date, scope: string): string {
  const stamp = at.toISOString().replace(/\.\d{3}Z$/, 'Z').replace(/:/g, '-');
  return path.join(root, AUDIT_DIRNAME, stamp.slice(0, 7), `${stamp}-${scope}.json`);
}

/** One decision per line, so a diff of the file reads as a list. */
export function formatAudit(a: IngestAuditFile): string {
  IngestAuditFileSchema.parse(a);
  const head = `{\n  "version": 1,\n  "pipeline": ${JSON.stringify(a.pipeline)},\n  "at": ${JSON.stringify(a.at)},\n  "scope": ${JSON.stringify(a.scope)},\n  "method": ${JSON.stringify(a.method)},\n`;
  return `${head}  "decisions": [\n${a.decisions.map((d) => `    ${JSON.stringify(d)}`).join(',\n')}\n  ]\n}\n`;
}
