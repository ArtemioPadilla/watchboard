/**
 * The dated statements on disk (ontology/statements/): every file parses,
 * ids are unique, sources meet the bar and subjects resolve (hard: only the
 * writer changes these files). Whether the cited events still carry those
 * sources, and whether mapped KPIs still exist, depends on what the bots do
 * to the trackers afterwards (an id merged by dedupe-event-ids, a KPI
 * renamed), so those are listed, not failed — like the other corpus tests.
 */
import { describe, expect, it } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { sourcesQualify } from '../src/lib/ontology/statements';
import { loadStatementIndex, readStatementFiles } from '../src/lib/ontology/statements-node';
import { trackerEvents } from '../scripts/ontology/statements-write';

const ROOT = process.cwd();

describe('ontology/statements on disk', () => {
  const files = readStatementFiles(ROOT);
  const idx = loadStatementIndex(ROOT, { fresh: true });

  it('has unique ids across files', () => {
    const ids = files.flatMap((f) => f.statements.map((s) => s.id));
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('every statement meets the bar; drift from the cited events is listed', () => {
    const events = new Map<string, ReturnType<typeof trackerEvents>>();
    const problems: string[] = [];
    for (const s of idx.statements) {
      expect(sourcesQualify(s.sources).ok, s.id).toBe(true);
      for (const src of s.sources) {
        if (!events.has(src.tracker)) events.set(src.tracker, trackerEvents(ROOT, src.tracker));
        const ev = events.get(src.tracker)!.get(src.eventId);
        if (!ev) problems.push(`${s.id}: ${src.tracker}/${src.eventId} not found`);
        else if (ev.status === 'unverified') problems.push(`${s.id}: ${src.tracker}/${src.eventId} is unverified`);
        else if (!ev.sources.some((x) => x.url === src.url)) problems.push(`${s.id}: ${src.url} no longer on ${src.eventId}`);
      }
    }
    if (problems.length) console.log(`[statements] ${problems.length} statement source(s) drifted from their events:\n  ${problems.join('\n  ')}`);
  });

  it('subjects resolve: states in the catalog, banks in subjects.json', () => {
    const banks = new Set(idx.subjects.map((s) => s.id));
    expect(banks.size).toBe(idx.subjects.length);
    for (const s of idx.statements) {
      if (s.property === 'policyRate') expect(banks.has(s.subject), s.id).toBe(true);
      else expect(idx.stateById.has(s.subject), s.id).toBe(true);
    }
  });

  it('lists KPIs in kpi-map.json that no longer exist', () => {
    const missing = idx.kpiMap.filter((m) => {
      const file = join(ROOT, 'trackers', m.tracker, 'data', 'kpis.json');
      if (!existsSync(file)) return true;
      return !(JSON.parse(readFileSync(file, 'utf8')) as Array<{ id: string }>).some((k) => k.id === m.kpiId);
    });
    if (missing.length) console.log(`[statements] kpi-map entries without a KPI: ${missing.map((m) => `${m.tracker}/${m.kpiId}`).join(', ')}`);
    expect(new Set(idx.kpiMap.map((m) => `${m.tracker}/${m.kpiId}`)).size).toBe(idx.kpiMap.length);
  });

  it('the 2026-12-20 seed holds what the events said (Eisenkot on Dec 10, Banxico 6.25 % on Nov 5)', () => {
    const periods = (s: string, p: string) => idx.reduced.get(`${s}|${p}`)?.periods ?? [];
    expect(periods('Q801', 'headOfGovernment').find((p) => p.validFrom === '2026-12-10')?.value).toMatchObject({ label: 'Gadi Eisenkot' });
    expect(periods('local:banxico', 'policyRate').find((p) => p.validFrom === '2026-11-05')?.value).toMatchObject({ amount: 6.25 });
  });
});
