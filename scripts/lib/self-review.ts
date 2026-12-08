/**
 * self-review.ts — pure logic behind the periodic repo self-review.
 *
 * A bot that files suggestions without re-checking them makes the backlog
 * worse, not better. This repo has the evidence: #237 listed six trackers as
 * "verified uncovered" that all exist with 35-98 events each, and #238
 * asserted a tracker had "zero coverage" of an event it had carried since
 * July. Both were true when written and quietly stopped being true. Acting
 * on either would have burned roughly sixteen seed runs to add nothing.
 *
 * So the design is: rotate through dimensions so cost stays bounded, require
 * evidence that can be checked mechanically, dedupe against what is already
 * open, and — the part that matters — re-verify previously filed findings
 * every run and retire the ones that no longer hold.
 *
 * Everything here is pure. The clock, the filesystem check and the issue
 * list are injected, so the whole decision path is testable offline.
 */

export interface Dimension {
  id: string;
  title: string;
  enabled?: boolean;
  intervalDays?: number;
  maxFindings?: number;
  maxTurns?: number;
  why?: string;
  prompt: string;
}

export interface Registry {
  defaults?: { intervalDays?: number; maxFindings?: number; maxTurns?: number };
  dimensions: Dimension[];
}

/** Last run per dimension id, ISO timestamps. */
export type ReviewState = Record<string, string>;

export interface Finding {
  dimension: string;
  title: string;
  /** Repo-relative path the finding is about. Required: a finding with no
   *  checkable location cannot be re-verified later, and an unverifiable
   *  finding is exactly what this system exists to avoid producing. */
  file: string;
  line?: number;
  detail: string;
}

export const DAY_MS = 86_400_000;

export function resolved(d: Dimension, reg: Registry): Required<Pick<Dimension, 'intervalDays' | 'maxFindings' | 'maxTurns'>> {
  return {
    intervalDays: d.intervalDays ?? reg.defaults?.intervalDays ?? 14,
    maxFindings: d.maxFindings ?? reg.defaults?.maxFindings ?? 3,
    maxTurns: d.maxTurns ?? reg.defaults?.maxTurns ?? 30,
  };
}

/**
 * Slack on "due". The cron is weekly and a dimension's interval is often a
 * whole number of weeks, so a 7-day dimension stamped at 09:05 one Tuesday
 * would be 3 minutes short of due at 09:02 the next and skip a full week on
 * runner jitter alone.
 */
export const DUE_SLACK_MS = 12 * 3_600_000;

/**
 * Which dimensions are due, oldest-overdue first.
 *
 * `limit` caps how many run in one invocation. One at a time by default:
 * each is a full agent run against the whole repo, and six of those in
 * parallel is a lot of spend for a weekly cron — and would land six batches
 * of issues at once, which is how a helpful bot becomes noise.
 */
export function dueDimensions(reg: Registry, state: ReviewState, now: Date, limit = 1): Dimension[] {
  const t = now.getTime();
  return reg.dimensions
    .filter((d) => d.enabled !== false)
    .map((d) => {
      const last = state[d.id] ? Date.parse(state[d.id]) : NaN;
      const { intervalDays } = resolved(d, reg);
      // Never run: due immediately, and sorts ahead of everything else.
      const overdueBy = Number.isNaN(last) ? Infinity : t - last - intervalDays * DAY_MS;
      return { d, overdueBy };
    })
    .filter((x) => x.overdueBy + DUE_SLACK_MS >= 0)
    .sort((a, b) => b.overdueBy - a.overdueBy)
    .slice(0, limit)
    .map((x) => x.d);
}

/**
 * Stable identity for a finding: dimension + cited file, nothing worded.
 *
 * The title used to be part of it, and the agent words the same defect
 * differently every week: #374, #380 and #394 are one bug (self-review.yml
 * line 120-122) filed three times under three titles. Which finding *within*
 * a file is decided by `sameFinding` (line proximity, then title overlap),
 * because no wording-derived key survives a rephrase.
 */
export function fingerprint(f: Pick<Finding, 'dimension' | 'file'>): string {
  return `${f.dimension}|${normalizePath(f.file)}`;
}

function normalizePath(p: string): string {
  return p.trim().replace(/^\.\//, '');
}

/** Two findings in the same file within this many lines are the same one. */
export const LINE_WINDOW = 10;
/** Share of the shorter title's significant words the other must contain. */
export const TITLE_OVERLAP = 0.6;

const STOPWORDS = new Set([
  'the', 'and', 'for', 'but', 'not', 'are', 'was', 'were', 'has', 'have', 'had',
  'its', 'this', 'that', 'with', 'when', 'while', 'from', 'into', 'onto', 'than',
  'then', 'there', 'their', 'which', 'who', 'what', 'all', 'any', 'can', 'does',
  'did', 'only', 'also', 'still', 'out', 'off', 'over', 'under', 'per', 'via',
  'because', 'after', 'before', 'yet', 'ever', 'every', 'each',
]);

/** Significant words of a title, crudely stemmed so "commits"/"committed"
 *  and "files"/"file" meet. Numbers are dropped: they drift. */
export function titleTokens(title: string): Set<string> {
  const out = new Set<string>();
  for (const raw of title.toLowerCase().replace(/[`'"]/g, '').split(/[^a-z0-9._-]+/)) {
    const w = raw.replace(/^[._-]+|[._-]+$/g, '');
    if (w.length < 3 || /^\d+$/.test(w) || STOPWORDS.has(w)) continue;
    out.add(stem(w));
  }
  return out;
}

function stem(w: string): string {
  let s = w;
  if (s.length > 5 && s.endsWith('ing')) s = s.slice(0, -3);
  else if (s.length > 4 && s.endsWith('ed')) s = s.slice(0, -2);
  else if (s.length > 3 && s.endsWith('s') && !s.endsWith('ss')) s = s.slice(0, -1);
  return s.replace(/(.)\1$/, '$1');
}

/** |A ∩ B| / min(|A|, |B|) — how much of the shorter title the longer one says. */
export function titleOverlap(a: string, b: string): number {
  const A = titleTokens(a);
  const B = titleTokens(b);
  if (!A.size || !B.size) return 0;
  let common = 0;
  for (const w of A) if (B.has(w)) common++;
  return common / Math.min(A.size, B.size);
}

/** What dedupe compares: identity, optional line, wording. */
export interface FindingRef {
  fingerprint: string;
  line?: number;
  title: string;
}

export function findingRef(f: Finding): FindingRef {
  return { fingerprint: fingerprint(f), line: f.line, title: f.title };
}

/**
 * Same dimension and file, and either close in the file or saying the same
 * thing. Line proximity catches a rephrased title (#374 / #380 / #394, all at
 * lines 120-122); title overlap catches a finding whose line moved with edits.
 */
export function sameFinding(a: FindingRef, b: FindingRef): boolean {
  if (a.fingerprint !== b.fingerprint) return false;
  if (a.line != null && b.line != null && Math.abs(a.line - b.line) <= LINE_WINDOW) return true;
  const norm = (t: string) => t.toLowerCase().replace(/\s+/g, ' ').trim();
  return norm(a.title) === norm(b.title) || titleOverlap(a.title, b.title) >= TITLE_OVERLAP;
}

/** The marker written into an issue body so a later run can recognise it. */
export function fingerprintMarker(fp: string): string {
  return `<!-- self-review-fp: ${fp} -->`;
}

export function extractFingerprint(body: string): string | null {
  return body.match(/<!-- self-review-fp: (.+?) -->/)?.[1] ?? null;
}

export interface OpenIssue {
  number: number;
  title: string;
  body: string;
  createdAt?: string;
}

/**
 * Reads a filed finding back out of its issue. Issues filed before the
 * fingerprint dropped the title carry `dim|file|title`; only the first two
 * segments are identity, so old and new markers compare equal. The line
 * comes from the `**Location:**` line the filer writes.
 */
export function openFindingRef(issue: OpenIssue): (FindingRef & { number: number }) | null {
  const fp = extractFingerprint(issue.body ?? '');
  if (!fp) return null;
  const [dimension, file] = fp.split('|');
  if (!dimension || !file) return null;
  const loc = (issue.body ?? '').match(/\*\*Location:\*\*\s*`[^`]*?:(\d+)`/);
  return {
    number: issue.number,
    fingerprint: fingerprint({ dimension, file }),
    line: loc ? Number(loc[1]) : undefined,
    title: issue.title.replace(/^\[[^\]]*\]\s*/, ''),
  };
}

/**
 * Drops findings already open, and findings whose cited file does not exist.
 *
 * The file check is deliberately strict. A finding pointing at a path that
 * is not there is either hallucinated or already fixed, and either way
 * filing it costs a human the time to discover that.
 */
export function filterFindings(
  findings: Finding[],
  open: OpenIssue[],
  exists: (path: string) => boolean,
  max: number,
): { keep: Finding[]; dropped: Array<{ finding: Finding; reason: string }> } {
  const openRefs = open.map(openFindingRef).filter((r): r is NonNullable<typeof r> => r !== null);
  const keep: Finding[] = [];
  const kept: FindingRef[] = [];
  const dropped: Array<{ finding: Finding; reason: string }> = [];

  for (const f of findings) {
    const ref = findingRef(f);
    const filed = f.file?.trim() ? openRefs.find((o) => sameFinding(ref, o)) : undefined;
    if (!f.file || !f.file.trim()) {
      dropped.push({ finding: f, reason: 'no file cited — cannot be re-verified later' });
    } else if (!exists(f.file)) {
      dropped.push({ finding: f, reason: `cited file does not exist: ${f.file}` });
    } else if (filed) {
      dropped.push({ finding: f, reason: `already filed as #${filed.number} and still open` });
    } else if (kept.some((k) => sameFinding(ref, k))) {
      dropped.push({ finding: f, reason: 'duplicate within this run' });
    } else if (keep.length >= max) {
      dropped.push({ finding: f, reason: `over the per-run cap of ${max}` });
    } else {
      kept.push(ref);
      keep.push(f);
    }
  }
  return { keep, dropped };
}

/**
 * Open findings that duplicate an older open finding, paired with the issue
 * they duplicate. The oldest of a cluster is kept: it has the history, and
 * anyone already following the bug is following that one. Issues a human
 * filed (no marker) are never touched.
 */
export function duplicateIssues(open: OpenIssue[]): Array<{ issue: OpenIssue; of: number }> {
  const byNumber = [...open].sort((a, b) => a.number - b.number);
  const canon: Array<FindingRef & { number: number }> = [];
  const out: Array<{ issue: OpenIssue; of: number }> = [];
  for (const issue of byNumber) {
    const ref = openFindingRef(issue);
    if (!ref) continue;
    const of = canon.find((c) => sameFinding(ref, c));
    if (of) out.push({ issue, of: of.number });
    else canon.push(ref);
  }
  return out;
}

/**
 * Previously filed findings whose cited file has since disappeared.
 *
 * These are retired automatically: the thing they point at is gone, so the
 * finding cannot still be describing reality. Findings whose file still
 * exists are left alone — the file being present says nothing about whether
 * the problem was fixed, and guessing would close real work.
 */
export function retirableIssues(open: OpenIssue[], exists: (path: string) => boolean): OpenIssue[] {
  return open.filter((i) => {
    const ref = openFindingRef(i);
    if (!ref) return false;
    return !exists(ref.fingerprint.split('|')[1]);
  });
}

export function nextState(state: ReviewState, ran: Dimension[], now: Date): ReviewState {
  const out = { ...state };
  for (const d of ran) out[d.id] = now.toISOString();
  return out;
}

/** The dimension the following weekly run would pick, given today's state. */
export function nextDue(reg: Registry, state: ReviewState, now: Date, cadenceDays = 7): Dimension | null {
  return dueDimensions(reg, state, new Date(now.getTime() + cadenceDays * DAY_MS), 1)[0] ?? null;
}

export interface RunSummary {
  /** Dimension that ran; undefined when nothing was due. */
  dimension?: string;
  /** Outcome of the analysis step (success / failure / skipped). */
  agentOutcome?: string;
  filed: Array<{ title: string; url?: string }>;
  dropped: number;
  closed: Array<{ number: number; reason: string }>;
  /** null when the list could not be read: said so, never shown as zero. */
  open: OpenIssue[] | null;
  /** true: state.json reached main; false: it did not; undefined: no record step ran. */
  stateCommitted?: boolean;
  next?: string | null;
  now: Date;
}

/** Telegram's hard limit is 4096; leave room for the run URL ops-alert.sh appends. */
export const SUMMARY_MAX_CHARS = 3500;
const LIST_OPEN = 8;

/**
 * The weekly line for the private ops chat. Six findings sat open for weeks
 * with nobody commenting because the only output was issues in a label no one
 * watched; this puts the backlog, with ages, where alerts already get read.
 */
export function opsSummary(s: RunSummary): string {
  const days = (iso?: string) => {
    const t = iso ? Date.parse(iso) : NaN;
    return Number.isNaN(t) ? '?' : String(Math.max(0, Math.floor((s.now.getTime() - t) / DAY_MS)));
  };
  const lines: string[] = [];
  if (s.dimension) {
    lines.push(`Self-review weekly: ${s.dimension}`);
    lines.push(`Analysis ${s.agentOutcome || 'unknown'} · filed ${s.filed.length} · dropped ${s.dropped} · closed ${s.closed.length}`);
    for (const f of s.filed) lines.push(`+ ${f.title}${f.url ? ` ${f.url}` : ''}`);
    for (const c of s.closed) lines.push(`- closed #${c.number}: ${c.reason}`);
    if (s.stateCommitted === false) {
      lines.push('WARNING: self-review/state.json did not reach main, so the next run repeats this dimension.');
    }
  } else {
    lines.push('Self-review weekly: no dimension due this week');
    if (s.closed.length) lines.push(`Closed ${s.closed.length}: ${s.closed.map((c) => `#${c.number}`).join(', ')}`);
  }
  if (s.next) lines.push(`Next run: ${s.next}`);

  const open = [...(s.open ?? [])].sort((a, b) => a.number - b.number);
  if (s.open === null) {
    lines.push('Open self-review issues: unknown (the issue list could not be read)');
  } else if (!open.length) {
    lines.push('Open self-review issues: 0');
  } else {
    lines.push(`Open self-review issues: ${open.length} (oldest #${open[0].number}, ${days(open[0].createdAt)} d)`);
    for (const i of open.slice(0, LIST_OPEN)) lines.push(`#${i.number} (${days(i.createdAt)} d) ${i.title}`);
    if (open.length > LIST_OPEN) lines.push(`… and ${open.length - LIST_OPEN} more`);
  }
  const text = lines.join('\n');
  return text.length > SUMMARY_MAX_CHARS ? text.slice(0, SUMMARY_MAX_CHARS - 1) + '…' : text;
}
