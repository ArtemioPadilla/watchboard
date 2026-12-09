/**
 * vote-tally.ts — counts the /vote votes (owner decision VT-01, issue #517;
 * audit docs/reviews/2026-12/audits/subsistemas.md §3, T-b and T-d).
 *
 * T-b: votes are found by the `vote-slug:` line in the issue body, not by the
 * `tracker-vote` label. GitHub drops `labels=` from a new-issue URL unless the
 * visitor has triage rights, so listing by label could only ever count the
 * maintainers. Listing every issue costs one request per hundred issues, which
 * is nothing at this repo's size; the search API would be one request but its
 * index lags and is not guaranteed to tokenise the marker, which is the
 * "green step, no work" failure this replaces. Only known candidates count,
 * so an issue that happens to carry the marker for an invented slug cannot
 * open a graduation issue.
 *
 * T-d: a recount that finds the same votes keeps the previous file byte for
 * byte, `lastUpdated` included, so the workflow has nothing to commit. It used
 * to write a fresh timestamp and commit "chore(votes): tally" every day with
 * zero votes. `lastUpdated` now means "the counts last changed".
 *
 * Failures are loud: a GitHub API error throws and the run fails without
 * writing anything. The old inline script swallowed every reactions/comments
 * error, which would have published a lower count as if it were real.
 */
import fs from 'node:fs';
import path from 'node:path';
import { VOTE_CANDIDATE_SLUGS, VOTE_LABEL, VOTE_THRESHOLD, extractVoteSlug } from '../../src/lib/vote.js';

export interface GhIssue {
  number: number;
  body?: string | null;
  user?: { login?: string } | null;
  labels?: Array<{ name?: string } | string>;
  pull_request?: unknown;
}

export interface VoteIssue {
  number: number;
  slug: string;
  author: string | null;
  hasLabel: boolean;
}

export interface VoteIssueActivity extends VoteIssue {
  /** Logins that reacted 👍 on the issue. */
  reactors: string[];
  /** Logins that commented "+1" or 👍. */
  plusOneCommenters: string[];
}

export interface TallyCandidate {
  slug: string;
  votes: number;
  voters: string[];
  /** Vote issues for this slug, oldest first; /vote links the first. */
  issues: number[];
}

export interface TallyFile {
  lastUpdated: string;
  totalVotes: number;
  threshold: number;
  candidates: TallyCandidate[];
}

const isBot = (login: string) => /\[bot\]$/i.test(login);

export const PLUS_ONE_RE = /(?:^|\s)\+1(?:\s|$)|👍/u;

/** Vote issues among `issues`, plus the marker slugs that are not candidates. */
export function selectVoteIssues(
  issues: readonly GhIssue[],
  known: ReadonlySet<string> = VOTE_CANDIDATE_SLUGS,
): { votes: VoteIssue[]; unknown: Array<{ number: number; slug: string }> } {
  const votes: VoteIssue[] = [];
  const unknown: Array<{ number: number; slug: string }> = [];
  for (const issue of issues) {
    if (issue.pull_request) continue;
    const slug = extractVoteSlug(issue.body);
    if (!slug) continue;
    if (!known.has(slug)) {
      unknown.push({ number: issue.number, slug });
      continue;
    }
    const labels = (issue.labels ?? []).map((l) => (typeof l === 'string' ? l : l.name ?? ''));
    votes.push({
      number: issue.number,
      slug,
      author: issue.user?.login ?? null,
      hasLabel: labels.includes(VOTE_LABEL),
    });
  }
  return { votes, unknown };
}

/** One voter = one GitHub account per candidate, across all its issues. */
export function computeTally(
  activity: readonly VoteIssueActivity[],
  opts: { now: Date; threshold?: number },
): TallyFile {
  const bySlug = new Map<string, { voters: Set<string>; issues: Set<number> }>();
  for (const a of activity) {
    const entry = bySlug.get(a.slug) ?? { voters: new Set<string>(), issues: new Set<number>() };
    bySlug.set(a.slug, entry);
    entry.issues.add(a.number);
    for (const login of [a.author, ...a.reactors, ...a.plusOneCommenters]) {
      if (login && !isBot(login)) entry.voters.add(login);
    }
  }
  const candidates = [...bySlug.entries()]
    .map(([slug, e]) => ({
      slug,
      votes: e.voters.size,
      voters: [...e.voters].sort(),
      issues: [...e.issues].sort((x, y) => x - y),
    }))
    .sort((a, b) => b.votes - a.votes || a.slug.localeCompare(b.slug));
  return {
    lastUpdated: opts.now.toISOString(),
    totalVotes: candidates.reduce((s, c) => s + c.votes, 0),
    threshold: opts.threshold ?? VOTE_THRESHOLD,
    candidates,
  };
}

/** The tally without its timestamp, for comparison. */
function substance(t: Partial<TallyFile> | null | undefined): string {
  if (!t) return '';
  const { lastUpdated: _ignored, ...rest } = t;
  return JSON.stringify(rest);
}

/**
 * T-d: keep `previous` (timestamp included) when only the timestamp would
 * change, so the file on disk is untouched and nothing is committed.
 */
export function settleTally(
  previous: Partial<TallyFile> | null | undefined,
  computed: TallyFile,
): { changed: boolean; tally: TallyFile } {
  if (previous && substance(previous) === substance(computed)) {
    return { changed: false, tally: previous as TallyFile };
  }
  return { changed: true, tally: computed };
}

export function graduates(t: TallyFile): TallyCandidate[] {
  return t.candidates.filter((c) => c.votes >= t.threshold);
}

// ── GitHub REST ─────────────────────────────────────────────────────────────

export type FetchLike = (url: string, init?: { method?: string; headers?: Record<string, string>; body?: string }) => Promise<{
  ok: boolean;
  status: number;
  json(): Promise<unknown>;
  text(): Promise<string>;
}>;

export interface GhClient {
  repo: string;
  token?: string;
  fetch: FetchLike;
  apiBase?: string;
}

function headers(c: GhClient): Record<string, string> {
  const h: Record<string, string> = {
    Accept: 'application/vnd.github+json',
    'X-GitHub-Api-Version': '2022-11-28',
    'User-Agent': 'watchboard-vote-tally',
  };
  if (c.token) h.Authorization = `Bearer ${c.token}`;
  return h;
}

/** Every page of a list endpoint; throws on any non-2xx answer. */
export async function listAll<T>(c: GhClient, path: string): Promise<T[]> {
  const base = c.apiBase ?? 'https://api.github.com';
  const out: T[] = [];
  for (let page = 1; page <= 100; page++) {
    const sep = path.includes('?') ? '&' : '?';
    const url = `${base}/repos/${c.repo}/${path}${sep}per_page=100&page=${page}`;
    const res = await c.fetch(url, { headers: headers(c) });
    if (!res.ok) throw new Error(`GitHub API ${res.status} for ${url}: ${(await res.text()).slice(0, 200)}`);
    const batch = (await res.json()) as T[];
    if (!Array.isArray(batch)) throw new Error(`GitHub API returned a non-array for ${url}`);
    out.push(...batch);
    if (batch.length < 100) return out;
  }
  throw new Error(`GitHub API: more than 100 pages for ${path}`);
}

export async function fetchActivity(c: GhClient, v: VoteIssue): Promise<VoteIssueActivity> {
  const reactions = await listAll<{ content?: string; user?: { login?: string } | null }>(c, `issues/${v.number}/reactions`);
  const comments = await listAll<{ body?: string | null; user?: { login?: string } | null }>(c, `issues/${v.number}/comments`);
  return {
    ...v,
    reactors: reactions.filter((r) => r.content === '+1').map((r) => r.user?.login ?? '').filter(Boolean),
    plusOneCommenters: comments.filter((x) => PLUS_ONE_RE.test(x.body ?? '')).map((x) => x.user?.login ?? '').filter(Boolean),
  };
}

/** Adds the tracker-vote label to a vote issue a visitor opened without it. */
export async function addVoteLabel(c: GhClient, issue: number): Promise<void> {
  const base = c.apiBase ?? 'https://api.github.com';
  const url = `${base}/repos/${c.repo}/issues/${issue}/labels`;
  const res = await c.fetch(url, {
    method: 'POST',
    headers: { ...headers(c), 'Content-Type': 'application/json' },
    body: JSON.stringify({ labels: [VOTE_LABEL] }),
  });
  if (!res.ok) throw new Error(`GitHub API ${res.status} adding ${VOTE_LABEL} to #${issue}`);
}

// ── One run ─────────────────────────────────────────────────────────────────

export interface RunResult {
  scanned: number;
  votes: VoteIssue[];
  unknown: Array<{ number: number; slug: string }>;
  changed: boolean;
  tally: TallyFile;
}

/**
 * Recount and write `tallyPath` only when a count changed. With `write:
 * false` nothing touches the disk (--dry-run).
 */
export async function runTally(
  c: GhClient,
  opts: { tallyPath: string; now: Date; write: boolean },
): Promise<RunResult> {
  // Every issue, labelled or not (the list endpoint also returns PRs; they are skipped).
  const issues = await listAll<GhIssue>(c, 'issues?state=all');
  const { votes, unknown } = selectVoteIssues(issues);
  const activity: VoteIssueActivity[] = [];
  for (const v of votes) activity.push(await fetchActivity(c, v));

  let previous: Partial<TallyFile> | null = null;
  try {
    previous = JSON.parse(fs.readFileSync(opts.tallyPath, 'utf8'));
  } catch {
    previous = null;
  }
  const { changed, tally } = settleTally(previous, computeTally(activity, { now: opts.now }));
  if (changed && opts.write) {
    fs.mkdirSync(path.dirname(opts.tallyPath), { recursive: true });
    fs.writeFileSync(opts.tallyPath, JSON.stringify(tally, null, 2) + '\n');
  }
  return { scanned: issues.length, votes, unknown, changed, tally };
}
