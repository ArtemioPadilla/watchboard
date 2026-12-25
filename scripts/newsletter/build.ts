#!/usr/bin/env tsx
/**
 * build.ts — read the trackers and build this week's newsletter issues
 * (scripts/newsletter/issue.ts) for every locale × topic. No model, no network.
 *
 * Usage:
 *   npx tsx scripts/newsletter/build.ts [--out DIR] [--date YYYY-MM-DD]
 *
 * With --out it writes <name>.html, <name>.txt and manifest.json there, so a
 * person can read exactly what would be sent (newsletter.yml uploads the
 * directory as an artifact). send.ts imports buildAllIssues() directly.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { ActivityEvent } from '../../src/lib/activity-index.js';
import { parseCorrections, type Correction } from '../../src/lib/corrections.js';
import { isLocaleFileUsable, isTranslationCurrent } from '../../src/lib/locale-data.js';
import { NEWSLETTER_LOCALES, NEWSLETTER_TOPICS, storySubject } from '../../src/lib/newsletter.js';
import { buildIssue, type Issue, type IssueDigest, type IssueKpi, type IssueTracker } from './issue.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const DAY_MS = 86_400_000;

function readJson(p: string): unknown {
  try {
    return JSON.parse(fs.readFileSync(p, 'utf8'));
  } catch {
    return null;
  }
}

function arr<T>(v: unknown): T[] {
  return Array.isArray(v) ? (v as T[]) : [];
}

/** Events of the daily partitions dated within `days` of `now` (file name = day). */
function recentEvents(dir: string, now: Date, days: number): ActivityEvent[] {
  if (!fs.existsSync(dir)) return [];
  const cutoff = new Date(now.getTime() - days * DAY_MS).toISOString().slice(0, 10);
  const today = now.toISOString().slice(0, 10);
  const out: ActivityEvent[] = [];
  for (const f of fs.readdirSync(dir)) {
    const m = /^(\d{4}-\d{2}-\d{2})\.json$/.exec(f);
    if (!m || m[1] < cutoff || m[1] > today) continue;
    for (const ev of arr<{ sources?: { tier: number }[] }>(readJson(path.join(dir, f)))) {
      out.push({ date: m[1], sources: Array.isArray(ev?.sources) ? ev.sources : [] });
    }
  }
  return out;
}

export function loadIssueTrackers(root: string, now: Date): IssueTracker[] {
  const dir = path.join(root, 'trackers');
  const out: IssueTracker[] = [];
  for (const slug of fs.existsSync(dir) ? fs.readdirSync(dir).sort() : []) {
    const cfg = readJson(path.join(dir, slug, 'tracker.json')) as
      | { status?: string; shortName?: string; name?: string; domain?: string; temporal?: string; updateIntervalDays?: number }
      | null;
    if (!cfg || cfg.status === 'draft') continue;
    const data = path.join(dir, slug, 'data');
    const digests = arr<IssueDigest>(readJson(path.join(data, 'digests.json')));
    if (digests.length === 0) continue;
    const kpis = arr<IssueKpi>(readJson(path.join(data, 'kpis.json')));
    const meta = readJson(path.join(data, 'meta.json')) as { breaking?: boolean } | null;

    let es: IssueTracker['es'];
    const esDir = path.join(dir, slug, 'data-es');
    const esMeta = readJson(path.join(esDir, 'meta.json'));
    if (esMeta && isTranslationCurrent(meta, esMeta)) {
      const esDigests = readJson(path.join(esDir, 'digests.json'));
      const esKpis = readJson(path.join(esDir, 'kpis.json'));
      es = {
        digests: isLocaleFileUsable('digests.json', digests, esDigests) ? arr<IssueDigest>(esDigests) : undefined,
        kpis: isLocaleFileUsable('kpis.json', kpis, esKpis) ? arr<IssueKpi>(esKpis) : undefined,
      };
    }

    out.push({
      slug,
      name: cfg.shortName ?? cfg.name ?? slug,
      domain: cfg.domain,
      status: cfg.status,
      temporal: cfg.temporal,
      updateIntervalDays: cfg.updateIntervalDays,
      breaking: !!meta?.breaking,
      digests,
      kpis,
      events: recentEvents(path.join(data, 'events'), now, 14),
      es,
    });
  }
  return out;
}

export function loadCorrectionsFile(root: string): Correction[] {
  return parseCorrections(readJson(path.join(root, 'src', 'data', 'corrections.json')) ?? []);
}

export function buildAllIssues(
  trackers: readonly IssueTracker[],
  opts: { now: Date; corrections: readonly Correction[]; postalAddress?: string; stories?: readonly string[] },
): Issue[] {
  const { stories = [], ...rest } = opts;
  const issues: Issue[] = [];
  for (const locale of NEWSLETTER_LOCALES) {
    // The single stories somebody chose (send.ts asks Resend which), after the overview and the fields.
    for (const topic of [...NEWSLETTER_TOPICS, ...stories.map(storySubject)]) {
      const issue = buildIssue(trackers, { ...rest, locale, topic });
      if (issue) issues.push(issue);
    }
  }
  return issues;
}

export function writeIssues(issues: readonly Issue[], outDir: string): void {
  fs.mkdirSync(outDir, { recursive: true });
  for (const i of issues) {
    fs.writeFileSync(path.join(outDir, `${i.name}.html`), i.html);
    fs.writeFileSync(path.join(outDir, `${i.name}.txt`), i.text);
  }
  const manifest = issues.map((i) => ({
    name: i.name,
    locale: i.locale,
    topic: i.topic,
    subject: i.subject,
    trackers: i.rows.map((r) => r.slug),
    kpis: i.kpiLines.length,
    corrections: i.corrections.length,
  }));
  fs.writeFileSync(path.join(outDir, 'manifest.json'), `${JSON.stringify(manifest, null, 2)}\n`);
}

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(name);
  return i >= 0 ? process.argv[i + 1] : undefined;
}

export function parseNow(date: string | undefined): Date {
  if (!date) return new Date();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new Error(`--date must be YYYY-MM-DD, got ${date}`);
  return new Date(`${date}T23:59:00Z`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const now = parseNow(arg('--date'));
  const trackers = loadIssueTrackers(ROOT, now);
  const issues = buildAllIssues(trackers, {
    now,
    corrections: loadCorrectionsFile(ROOT),
    postalAddress: process.env.NEWSLETTER_POSTAL_ADDRESS,
  });
  const out = arg('--out');
  if (out) writeIssues(issues, out);
  console.log(`${issues.length} issue(s) from ${trackers.length} trackers${out ? ` → ${out}` : ''}`);
  for (const i of issues) console.log(`  ${i.name}: ${i.rows.length} trackers, ${i.kpiLines.length} figures, ${i.corrections.length} corrections`);
}
