#!/usr/bin/env tsx
/**
 * prompts/statements.ts — the DATED STATEMENTS block of the nightly and
 * hourly-scan act prompts (plan phase 6). Rendered per tracker into a step
 * output (scripts/ci/set-output-file.sh), never inlined in the workflow:
 *
 *   1. the recorded current value of each statement that concerns the
 *      tracker (its country's offices, its mapped KPIs' rates, the offices
 *      its political.json names), with date and source;
 *   2. the political.json entries those statements contradict, so the agent
 *      fixes their role while it is there;
 *   3. the instruction to report a `statements` array when an event it
 *      writes changes an office or a rate, and the rules the check
 *      (scripts/ontology/statements-write.ts ingest) enforces.
 *
 * Usage: npx tsx scripts/prompts/statements.ts --slug <slug> --out <file>
 * A failure must not block the agent: the workflow step falls back to the
 * instruction block alone (`--instructions-only`).
 */
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { formatValue, type StatementProperty } from '../../src/lib/ontology/statements';
import { loadStatementIndex, politicalStatuses } from '../../src/lib/ontology/statements-node';

export const MAX_FACT_LINES = 12;

const PROPERTY_TEXT: Record<StatementProperty, string> = {
  headOfState: 'Head of state',
  headOfGovernment: 'Head of government',
  policyRate: 'Policy rate',
};

export const STATEMENTS_INSTRUCTIONS = `WHEN AN EVENT CHANGES AN OFFICE OR A RATE: if an event you write (or one already in this tracker's daily files) reports that someone was sworn in as / took office as president, prime minister, premier or chancellor of a country, or that a central bank set its policy rate (a cut, a hike or a hold), add to your final report a \`statements\` array with one object per fact:
  {"property": "headOfState" | "headOfGovernment" | "policyRate", "subject": "<the country's name for an office; the central bank's name for a rate>", "value": "<the person's full name, or the rate: \\"6.25%\\" or a range \\"3.75-4.00%\\">", "validFrom": "<YYYY-MM-DD the office or rate took effect>", "eventId": "<id of that event in this tracker>"}
A president is the head of state; a prime minister, premier or chancellor the head of government. The event must cite one tier 1-2 source or two independent tier 1-3 sources (tiers from the table), must not be marked unverified, and its title or detail must state the figure or the person's name and the office. Never for acting, designate or elect titles, deputies, vice presidents, party posts, regional offices or forecasts. A check drops any entry that breaks these rules; do not edit anything under ontology/ (the workflow records them). Omit the array when nothing changed.`;

export function buildStatementsPrompt(slug: string, root = process.cwd(), today = new Date().toISOString().slice(0, 10)): string {
  const idx = loadStatementIndex(root, { fresh: true });
  const lines: string[] = ['DATED STATEMENTS (checked facts with a date and a source; the site shows them next to political.json roles and writes mapped KPIs from them):'];
  let cfg: { country?: string } = {};
  try {
    cfg = JSON.parse(readFileSync(join(root, 'trackers', slug, 'tracker.json'), 'utf8'));
  } catch {
    /* unknown tracker: instructions only */
  }
  const keys = new Map<string, { subject: string; property: StatementProperty; note?: string }>();
  const add = (subject: string, property: StatementProperty, note?: string) => {
    const k = `${subject}|${property}`;
    if (!keys.has(k)) keys.set(k, { subject, property, note });
  };
  const own = cfg.country ? idx.stateByIso.get(cfg.country)?.id : undefined;
  if (own) {
    add(own, 'headOfState');
    add(own, 'headOfGovernment');
    for (const b of idx.subjects) if (b.country === own) add(b.id, 'policyRate');
  }
  for (const m of idx.kpiMap) if (m.tracker === slug) add(m.subject, m.property, `KPI ${m.kpiId} is written from it`);
  const statuses = politicalStatuses(slug, root, today);
  for (const st of statuses.values()) if (st.kind !== 'none') add(st.country, st.claim.property);
  const facts: string[] = [];
  for (const { subject, property, note } of keys.values()) {
    const p = idx.current(subject, property);
    if (!p) continue;
    const src = [...p.sources].sort((a, b) => a.tier - b.tier)[0];
    const confirmed = p.confirmedAt !== p.validFrom ? `, last confirmed ${p.confirmedAt}` : '';
    facts.push(`- ${PROPERTY_TEXT[property]} of ${idx.subjectLabel(subject)}: ${formatValue(p.value)} since ${p.validFrom}${confirmed} (${src?.name ?? 'source'})${note ? ` — ${note}` : ''}`);
  }
  if (facts.length) lines.push('Recorded now:', ...facts.slice(0, MAX_FACT_LINES));
  else lines.push('Recorded now: none for this tracker.');
  const contradicted: string[] = [];
  let entries: Array<{ id?: unknown; name?: unknown }> = [];
  const polPath = join(root, 'trackers', slug, 'data', 'political.json');
  if (existsSync(polPath)) {
    try {
      entries = JSON.parse(readFileSync(polPath, 'utf8'));
    } catch {
      entries = [];
    }
  }
  for (const [id, st] of statuses) {
    if (st.kind !== 'former' && st.kind !== 'conflict') continue;
    const name = String(entries.find((e) => e.id === id)?.name ?? id);
    contradicted.push(`- ${id} (${name}): its role says ${st.claim.office} of ${idx.subjectLabel(st.country)}, but ${formatValue(st.period.value)} holds that office since ${st.period.validFrom}.`);
  }
  if (contradicted.length) {
    lines.push(
      'political.json entries these contradict — rewrite their role this run (the office as former, with its end date; keep the rest), unless a source newer than that date says otherwise, in which case report the office change as a statement:',
      ...contradicted.slice(0, MAX_FACT_LINES),
    );
  }
  lines.push(STATEMENTS_INSTRUCTIONS);
  return lines.join('\n') + '\n';
}

function main(argv: string[]): number {
  const arg = (f: string) => (argv.indexOf(f) >= 0 ? argv[argv.indexOf(f) + 1] : undefined);
  const out = arg('--out');
  const slug = arg('--slug') ?? '';
  if (!out) {
    console.error('usage: statements.ts --slug <slug> --out <file> [--instructions-only]');
    return 2;
  }
  if (argv.includes('--instructions-only') || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug)) {
    writeFileSync(out, `DATED STATEMENTS: the recorded list is not available this run.\n${STATEMENTS_INSTRUCTIONS}\n`);
    return 0;
  }
  writeFileSync(out, buildStatementsPrompt(slug));
  return 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = main(process.argv.slice(2));
}
