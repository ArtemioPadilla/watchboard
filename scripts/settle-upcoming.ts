#!/usr/bin/env tsx
/**
 * settle-upcoming.ts — keeps `data/upcoming.json` honest (plan 4.2).
 *
 * A row a run added or changed stays only if somebody really said that day:
 * the page of one of its sources names it, or an event of the same topic that
 * cites that page does. Its title may say no figure or name that the page, the
 * event or the topic does not. What fails goes back to what it was on --base,
 * or out. Tiers come from the fixed table, and one tier 1-2 source or two
 * independent tier 3 ones are needed, as for a high-impact event.
 *
 * A row nobody touched is never read again, except for its day: once over, the
 * row waits GRACE_DAYS for the nightly to record what happened (its prompt
 * lists the rows that wait: scripts/prompts/upcoming.ts) and then leaves. The
 * site never shows a day that has passed.
 *
 * Usage: npx tsx scripts/settle-upcoming.ts [--base HEAD] [--tracker <slug>]
 *          [--budget-seconds 90] [--dry-run]
 * Exit 0 whatever it finds. Nightly finalize and act job, before Zod.
 */
import { appendFileSync, existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { sourceOrigin } from '../src/lib/event-verification';
import { UPCOMING_TITLE_MAX, UpcomingSchema, type UpcomingItem } from '../src/lib/schemas';
import { classifySource, isAggregatorHost, hostOf } from '../src/lib/source-tiers';
import { lastDay } from '../src/lib/upcoming';
import { englishProblem, spanishProblem } from './edition/judge';
import { namesDate } from './lib/date-named';
import { houseSpanish } from './lib/house-style';
import { loadTrackerCorpus, readAtRef } from './lib/new-events';
import { fetchPage, type Fetcher } from './settle-evidence';
import { contextAround } from './settle-why';

/** Days a past row waits for the event that tells what happened. */
export const GRACE_DAYS = 3;
/** Nobody schedules news further than this; a treaty of 2050 is not a date to wait for. */
export const MAX_AHEAD_DAYS = 3 * 366;
const TITLE = { min: 12, max: UPCOMING_TITLE_MAX };
const DAY = 86_400_000;

export interface UpcomingOutcome { tracker: string; id: string; did: 'kept' | 'out' | 'restored' | 'over'; reason?: string }
type Raw = Record<string, unknown>;
const str = (v: unknown): string => (typeof v === 'string' ? v : '');

function rowsOf(text: string | null): Raw[] | null {
  try {
    const v: unknown = JSON.parse(text ?? '[]');
    return Array.isArray(v) ? v.filter((r): r is Raw => Boolean(r) && typeof r === 'object') : null;
  } catch {
    return null;
  }
}

/** The row with the table's tiers, or why nobody trustworthy says it. */
function sourced(row: UpcomingItem): UpcomingItem | string {
  const sources = row.sources.flatMap((s) => {
    const c = classifySource(s);
    return isAggregatorHost(hostOf(s.url) ?? '') ? [] : [{ ...s, tier: Math.max(s.tier, c.bestTier) as 1 | 2 | 3 | 4 }];
  });
  const origins = new Set(sources.filter((s) => s.tier <= 3).map((s) => sourceOrigin(s)));
  if (!sources.some((s) => s.tier <= 2) && origins.size < 2) return 'no tier 1-2 source and no two independent ones';
  return { ...row, sources };
}

export async function judgeRow(raw: Raw, o: { today: string; read: Fetcher; ownEvents: readonly { id: string; text: string; urls: readonly string[] }[]; context: () => string }): Promise<{ row: UpcomingItem } | { reason: string }> {
  const parsed = UpcomingSchema.safeParse(raw);
  if (!parsed.success) return { reason: parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ').slice(0, 160) };
  const row = sourced(parsed.data);
  if (typeof row === 'string') return { reason: row };
  if (lastDay(row) < o.today) return { reason: 'the day has passed' };
  if (Date.parse(`${row.date.slice(0, 7)}-01`) - Date.parse(o.today) > MAX_AHEAD_DAYS * DAY) return { reason: 'too far ahead' };

  const urls = new Set(row.sources.map((s) => s.url));
  const own = o.ownEvents.filter((e) => e.id === row.eventId || e.urls.some((u) => urls.has(u))).map((e) => e.text);
  let grounds = own.join('\n');
  const missing = (): string | null => {
    if (!namesDate(grounds, row.date)) return 'no source that could be read names the day';
    const p = englishProblem(row.title, `${grounds}\n${o.context()}`, TITLE);
    return p ? `title: ${p}` : null;
  };
  // The topic's own events first; a page only when they do not say it all.
  let problem = missing();
  const endUnsaid = (): boolean => !!row.until && !namesDate(grounds, row.until);
  for (const s of row.sources) {
    if (!problem && !endUnsaid()) break;
    try {
      const p = await o.read(s.url);
      if (p.status < 200 || p.status >= 300 || !p.text) continue;
      grounds += `\n${p.text}`;
      problem = missing();
    } catch { /* unreadable: it proves nothing */ }
  }
  if (problem) return { reason: problem };
  if (row.until && !namesDate(grounds, row.until)) delete row.until;
  row.title = row.title.replace(/(?<=[\p{L}\p{N})%])\.$/u, '');
  if (row.titleEs) row.titleEs = houseSpanish(row.titleEs, row.title);
  if (row.titleEs && spanishProblem(row.titleEs, `${row.title} ${row.date} ${row.until ?? ''}`, { min: 12, max: UPCOMING_TITLE_MAX + 30 })) delete row.titleEs;
  if (row.eventId && !o.ownEvents.some((e) => e.id === row.eventId)) delete row.eventId;
  return { row };
}

export async function settleUpcoming(root: string, o: { base: string; today: string; tracker?: string; dryRun?: boolean; read?: Fetcher; budgetMs?: number; clock?: () => number }): Promise<UpcomingOutcome[]> {
  const clock = o.clock ?? Date.now;
  const deadline = clock() + (o.budgetMs ?? 90_000);
  const read: Fetcher = (url) => (clock() > deadline ? Promise.reject(new Error('time budget spent')) : (o.read ?? fetchPage)(url));
  const gone = new Date(Date.parse(o.today) - GRACE_DAYS * DAY).toISOString().slice(0, 10);
  const out: UpcomingOutcome[] = [];
  for (const slug of o.tracker ? [o.tracker] : readdirSync(join(root, 'trackers')).sort()) {
    const rel = `trackers/${slug}/data/upcoming.json`;
    const path = join(root, rel);
    if (!existsSync(path)) continue;
    const text = readFileSync(path, 'utf8');
    const rows = rowsOf(text);
    if (!rows) continue; // hold-broken-trackers.ts answers for it
    const base = new Map((rowsOf(readAtRef(root, o.base, rel)) ?? []).map((r) => [str(r.id), r]));
    const events = () => loadTrackerCorpus(root, slug).events;
    let corpus: ReturnType<typeof events> | undefined;
    const next: Raw[] = [];
    const seen = new Set<string>();
    for (const r of rows) {
      const id = str(r.id);
      const was = base.get(id);
      if (seen.has(id)) { out.push({ tracker: slug, id, did: 'out', reason: 'the id is taken' }); continue; }
      seen.add(id);
      let row: Raw | undefined = r;
      if (JSON.stringify(r) !== JSON.stringify(was)) {
        corpus ??= events();
        const evs = corpus;
        const v = await judgeRow(r, {
          today: o.today, read,
          ownEvents: evs.map((e) => ({ id: str(e.event.id), text: `${str(e.event.title)}. ${str(e.event.detail)}`, urls: (Array.isArray(e.event.sources) ? e.event.sources as Raw[] : []).map((s) => str(s?.url)) })),
          context: () => contextAround(root, slug, evs, o.today, ''),
        });
        row = 'row' in v ? (v.row as unknown as Raw) : was;
        out.push({ tracker: slug, id, did: 'row' in v ? 'kept' : was ? 'restored' : 'out', ...('reason' in v ? { reason: v.reason } : {}) });
      }
      const p = row && UpcomingSchema.safeParse(row);
      if (p && p.success && lastDay(p.data) < gone) { out.push({ tracker: slug, id, did: 'over' }); continue; }
      if (row) next.push(row);
    }
    next.sort((a, b) => str(a.date).localeCompare(str(b.date)) || str(a.id).localeCompare(str(b.id)));
    if (!o.dryRun && JSON.stringify(next) !== JSON.stringify(rows)) writeFileSync(path, `${JSON.stringify(next, null, 2)}\n`);
  }
  return out;
}

async function main(argv: string[], root = process.cwd()): Promise<number> {
  const arg = (f: string) => (argv.includes(f) ? argv[argv.indexOf(f) + 1] : undefined);
  const tracker = arg('--tracker');
  if (tracker !== undefined && (!/^[a-z0-9][a-z0-9-]{0,79}$/.test(tracker) || !existsSync(join(root, 'trackers', tracker)))) {
    console.error('[upcoming] invalid --tracker');
    return 2;
  }
  const out = await settleUpcoming(root, {
    base: arg('--base') ?? 'HEAD', today: new Date().toISOString().slice(0, 10), tracker,
    dryRun: argv.includes('--dry-run'), budgetMs: Number(arg('--budget-seconds') ?? 90) * 1000,
  });
  // One line, no control characters: ids and reasons carry an agent's text.
  const cell = (s: string) => s.replace(/[\r\n]+/g, ' ').replace(/::/g, ': :').replace(/\|/g, '\\|').slice(0, 200);
  const line = (o: UpcomingOutcome) => `${o.did} ${o.tracker}/${cell(o.id)}${o.reason ? `: ${cell(o.reason)}` : ''}`;
  for (const o of out) console.log(`[upcoming] ${line(o)}`);
  if (process.env.GITHUB_STEP_SUMMARY && out.length) {
    appendFileSync(process.env.GITHUB_STEP_SUMMARY, `### Dates ahead: ${out.filter((o) => o.did === 'kept').length} kept, ${out.filter((o) => o.did === 'out' || o.did === 'restored').length} refused, ${out.filter((o) => o.did === 'over').length} over\n\n${out.filter((o) => o.did !== 'kept').map((o) => `- ${line(o)}\n`).join('')}\n`);
  }
  return 0;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) main(process.argv.slice(2)).then((c) => process.exit(c));
