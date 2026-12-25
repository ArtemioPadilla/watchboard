#!/usr/bin/env tsx
/**
 * send.ts — hand this week's issues to Resend as broadcasts, one per
 * (locale segment, topic). Run by .github/workflows/newsletter.yml.
 *
 * Usage: npx tsx scripts/newsletter/send.ts --mode dry-run|draft|send|setup [--out DIR] [--date YYYY-MM-DD]
 *
 *   dry-run  build and print, call nothing (needs no secret)
 *   setup    create the two segments and the topics the Worker and this script
 *            look up by name (src/lib/newsletter.ts), if missing. Run once.
 *   draft    create each broadcast unsent, for the owner to read and send in
 *            the Resend dashboard (the proposal's first four weeks)
 *   send     create and send
 *
 * Clean no-op with a visible warning, exit 0, while RESEND_API_KEY or
 * NEWSLETTER_POSTAL_ADDRESS is unset — the owner has not signed up yet.
 *
 * Verifies the artefact, not the exit code: every broadcast is read back and
 * must report `draft` (draft mode) or queued/scheduled/sending/sent (send
 * mode), or the run fails. A broadcast whose name already exists is skipped,
 * so re-running a week never sends twice.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  DEFAULT_NEWSLETTER_FROM,
  NEWSLETTER_LOCALES,
  NEWSLETTER_TOPICS,
  TOPIC_LABELS,
  resendSegmentName,
  resendSubjectName,
  resendTopicName,
  storyOfResendName,
} from '../../src/lib/newsletter.js';
import { resendClient, resolveByName, type FetchLike, type NamedResource } from '../../worker/lib/resend.js';
import { buildAllIssues, loadCorrectionsFile, loadIssueTrackers, parseNow, writeIssues } from './build.js';
import { issueProblems, type Issue } from './issue.js';

export type SendMode = 'dry-run' | 'draft' | 'send' | 'setup';

export interface SendEnv {
  RESEND_API_KEY?: string;
  NEWSLETTER_POSTAL_ADDRESS?: string;
  NEWSLETTER_FROM?: string;
}

export interface SendResult {
  status: 'ok' | 'skipped' | 'failed';
  reason?: string;
  created: Array<{ name: string; id: string; status: string }>;
  existing: string[];
  problems: string[];
}

export interface SendDeps {
  fetch?: FetchLike;
  log?: (line: string) => void;
  sleep?: (ms: number) => Promise<void>;
}

const SENT_STATES = new Set(['queued', 'scheduled', 'sending', 'sent']);
/** Resend allows 2 requests per second by default. */
const PAUSE_MS = 600;

export function warning(title: string, message: string): string {
  return `::warning title=${title}::${message}`;
}

async function listBroadcastNames(client: ReturnType<typeof resendClient>): Promise<Set<string>> {
  const names = new Set<string>();
  let after: string | undefined;
  for (let page = 0; page < 20; page++) {
    const q = `?limit=100${after ? `&after=${encodeURIComponent(after)}` : ''}`;
    const res = await client.request<{ data?: Array<{ id: string; name?: string | null }>; has_more?: boolean }>('GET', `/broadcasts${q}`);
    const data = Array.isArray(res.data) ? res.data : [];
    for (const b of data) if (b?.name) names.add(b.name);
    if (!res.has_more || data.length === 0) break;
    after = data[data.length - 1].id;
  }
  return names;
}

async function setup(client: ReturnType<typeof resendClient>, log: (s: string) => void): Promise<SendResult> {
  const created: SendResult['created'] = [];
  const segments = await client.listSegments();
  for (const name of resolveByName(segments, NEWSLETTER_LOCALES.map(resendSegmentName)).missing) {
    const r = await client.request<NamedResource>('POST', '/segments', { name });
    created.push({ name, id: r.id, status: 'segment' });
    log(`created segment ${name}`);
  }
  const topics = await client.listTopics();
  const topicNames = new Map(NEWSLETTER_TOPICS.map((t) => [resendTopicName(t), t]));
  for (const name of resolveByName(topics, [...topicNames.keys()]).missing) {
    const t = topicNames.get(name)!;
    const r = await client.request<NamedResource>('POST', '/topics', {
      name,
      // opt_out: only people who chose this topic get it. Cannot change later.
      default_subscription: 'opt_out',
      visibility: 'public',
      description: `${TOPIC_LABELS[t].en} — one short email on Sunday / ${TOPIC_LABELS[t].es} — un correo breve el domingo`.slice(0, 200),
    });
    created.push({ name, id: r.id, status: 'topic' });
    log(`created topic ${name}`);
  }
  if (created.length === 0) log('Resend already has every segment and topic.');
  return { status: 'ok', created, existing: [], problems: [] };
}

/** The single stories with a topic in the account: a reader confirmed each. None without the key. */
export async function chosenStories(env: SendEnv, fetch?: FetchLike): Promise<string[]> {
  const apiKey = env.RESEND_API_KEY?.trim();
  if (!apiKey) return [];
  return (await resendClient({ apiKey, fetch }).listTopics()).flatMap((r) => storyOfResendName(r.name) ?? []);
}

export async function runSend(mode: SendMode, issues: readonly Issue[], env: SendEnv, deps: SendDeps = {}): Promise<SendResult> {
  const log = deps.log ?? ((s) => console.log(s));
  const sleep = deps.sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms)));
  const empty = { created: [], existing: [], problems: [] };

  const problems = issues.flatMap((i) => issueProblems(i).map((p) => `${i.name}: ${p}`));
  if (mode === 'dry-run') {
    for (const i of issues) log(`[dry-run] ${i.name} — ${i.subject} (${i.rows.length} trackers)`);
    return { status: problems.length ? 'failed' : 'ok', ...empty, problems };
  }

  const apiKey = env.RESEND_API_KEY?.trim();
  if (!apiKey) {
    const reason = 'RESEND_API_KEY is not set: the newsletter is not configured yet, nothing was sent. See docs/runbooks/secrets-and-variables.md.';
    log(warning('Newsletter not configured', reason));
    return { status: 'skipped', reason, ...empty };
  }
  const client = resendClient({ apiKey, fetch: deps.fetch });
  if (mode === 'setup') return setup(client, log);

  const address = env.NEWSLETTER_POSTAL_ADDRESS?.trim();
  if (!address) {
    const reason = 'NEWSLETTER_POSTAL_ADDRESS is not set: an issue without a postal address breaks CAN-SPAM, nothing was sent.';
    log(warning('Newsletter not configured', reason));
    return { status: 'skipped', reason, ...empty };
  }
  for (const i of issues) {
    if (!i.text.includes(address) || !i.html.includes(escape(address))) problems.push(`${i.name}: postal address missing from the footer`);
  }
  if (problems.length) {
    for (const p of problems) log(`::error title=Newsletter issue rejected::${p}`);
    return { status: 'failed', reason: 'issue checks failed', ...empty, problems };
  }
  if (issues.length === 0) {
    log('No tracker recorded news this week: no issue to send.');
    return { status: 'ok', ...empty };
  }

  const seg = resolveByName(await client.listSegments(), NEWSLETTER_LOCALES.map(resendSegmentName));
  const top = resolveByName(await client.listTopics(), [...new Set(issues.map((i) => resendSubjectName(i.topic)))]);
  const missing = [...seg.missing, ...top.missing];
  if (missing.length) {
    const reason = `missing in Resend: ${missing.join(', ')} — run the workflow once with mode=setup`;
    log(`::error title=Newsletter setup incomplete::${reason}`);
    return { status: 'failed', reason, ...empty };
  }

  const existingNames = await listBroadcastNames(client);
  const result: SendResult = { status: 'ok', created: [], existing: [], problems: [] };
  for (const issue of issues) {
    if (existingNames.has(issue.name)) {
      result.existing.push(issue.name);
      log(`${issue.name}: already created, skipped`);
      continue;
    }
    await sleep(PAUSE_MS);
    const created = await client.request<{ id: string }>('POST', '/broadcasts', {
      name: issue.name,
      segment_id: seg.ids.get(resendSegmentName(issue.locale)),
      topic_id: top.ids.get(resendSubjectName(issue.topic)),
      from: env.NEWSLETTER_FROM?.trim() || DEFAULT_NEWSLETTER_FROM,
      subject: issue.subject,
      html: issue.html,
      text: issue.text,
      send: mode === 'send',
    });
    await sleep(PAUSE_MS);
    const back = await client.request<{ id: string; status?: string }>('GET', `/broadcasts/${encodeURIComponent(created.id)}`);
    const status = back.status ?? 'unknown';
    const ok = mode === 'send' ? SENT_STATES.has(status) : status === 'draft';
    result.created.push({ name: issue.name, id: created.id, status });
    log(`${issue.name}: broadcast ${created.id} is ${status}`);
    if (!ok) {
      result.status = 'failed';
      result.problems.push(`${issue.name}: broadcast ${created.id} reports "${status}", expected ${mode === 'send' ? 'queued/sent' : 'draft'}`);
    }
  }
  return result;
}

function escape(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(name);
  return i >= 0 ? process.argv[i + 1] : undefined;
}

export function summaryMarkdown(mode: SendMode, issues: readonly Issue[], r: SendResult): string {
  const lines = [`## Newsletter — ${mode}`, '', `**Result:** ${r.status}${r.reason ? ` — ${r.reason}` : ''}`, ''];
  lines.push('| issue | trackers | figures | corrections | broadcast |', '| --- | --- | --- | --- | --- |');
  for (const i of issues) {
    const c = r.created.find((x) => x.name === i.name);
    const b = c ? `${c.id} (${c.status})` : r.existing.includes(i.name) ? 'already created' : '—';
    lines.push(`| ${i.name} | ${i.rows.map((x) => x.slug).join(', ')} | ${i.kpiLines.length} | ${i.corrections.length} | ${b} |`);
  }
  if (issues.length === 0) lines.push('| — | no tracker recorded news this week | | | |');
  for (const p of r.problems) lines.push('', `- ${p}`);
  return `${lines.join('\n')}\n`;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const mode = (arg('--mode') ?? 'dry-run') as SendMode;
  if (!['dry-run', 'draft', 'send', 'setup'].includes(mode)) {
    console.error(`unknown --mode ${mode}`);
    process.exit(2);
  }
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
  const now = parseNow(arg('--date'));
  const issues = mode === 'setup'
    ? []
    : buildAllIssues(loadIssueTrackers(root, now), {
        now,
        corrections: loadCorrectionsFile(root),
        postalAddress: process.env.NEWSLETTER_POSTAL_ADDRESS,
        stories: mode === 'dry-run' ? [] : await chosenStories({ RESEND_API_KEY: process.env.RESEND_API_KEY }),
      });
  const out = arg('--out');
  if (out) writeIssues(issues, out);
  const result = await runSend(mode, issues, {
    RESEND_API_KEY: process.env.RESEND_API_KEY,
    NEWSLETTER_POSTAL_ADDRESS: process.env.NEWSLETTER_POSTAL_ADDRESS,
    NEWSLETTER_FROM: process.env.NEWSLETTER_FROM,
  });
  if (process.env.GITHUB_STEP_SUMMARY) fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, summaryMarkdown(mode, issues, result));
  console.log(`newsletter ${mode}: ${result.status}${result.reason ? ` (${result.reason})` : ''}`);
  process.exit(result.status === 'failed' ? 1 : 0);
}
