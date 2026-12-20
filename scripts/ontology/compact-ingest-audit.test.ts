import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { compact, COMPACTED } from './compact-ingest-audit';
import { acceptedLinks, formatAudit, loadIngestAudits, type IngestDecision } from './ingest-audit';

const dec = (event: string, outcome: 'accepted' | 'rejected', proposed = 'hp_20260901_aaaaaa'): IngestDecision => ({
  event, date: '2026-09-01', title: 't', proposed, outcome, rule: outcome === 'accepted' ? 'candidate-pair' : 'no-shared-article', target: 'happening', with: ['b/x'], articles: [], reason: 'r',
});
const audit = (at: string, decisions: IngestDecision[]) => formatAudit({ version: 1, pipeline: 'nightly', at, scope: 'nightly', method: 'm', decisions });

describe('compact-ingest-audit', () => {
  it('folds a past month into one file, keeps accepted links past retention, leaves the current month alone', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ingest-audit-'));
    const put = (rel: string, text: string) => { fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true }); fs.writeFileSync(path.join(root, rel), text); };
    put('ontology/ingest-audit/2026-09/2026-09-01T00-00-00Z-nightly.json', audit('2026-09-01T00:00:00Z', [dec('a/1', 'accepted'), dec('a/2', 'rejected')]));
    put('ontology/ingest-audit/2026-09/2026-09-02T00-00-00Z-iran.json', audit('2026-09-02T00:00:00Z', [dec('a/3', 'rejected')]));
    put('ontology/ingest-audit/2026-12/2026-12-19T00-00-00Z-nightly.json', audit('2026-12-19T00:00:00Z', [dec('a/9', 'rejected')]));
    const before = acceptedLinks(root);
    const r = compact(root, new Date('2026-12-20T00:00:00Z'));
    expect(r).toEqual({ months: ['2026-09'], filesRemoved: 2, decisionsDropped: 2 });
    expect(fs.readdirSync(path.join(root, 'ontology/ingest-audit/2026-09'))).toEqual([COMPACTED]);
    expect(fs.readdirSync(path.join(root, 'ontology/ingest-audit/2026-12'))).toHaveLength(1);
    expect(acceptedLinks(root)).toEqual(before);
    expect(loadIngestAudits(root).invalid).toEqual([]);
    // Idempotent.
    expect(compact(root, new Date('2026-12-20T00:00:00Z')).months).toEqual([]);
  });
});
