/**
 * scripts/newsletter/send.ts: a clean no-op with a warning until the owner
 * configures Resend, drafts by default, one broadcast per (segment, topic),
 * never twice for the same week, and a failure when the provider does not
 * report the broadcast in the expected state.
 */
import { describe, it, expect, vi } from 'vitest';
import path from 'node:path';
import { readFileSync } from 'node:fs';
import { buildAllIssues, loadCorrectionsFile, loadIssueTrackers, parseNow } from '../scripts/newsletter/build';
import { chosenStories, runSend, summaryMarkdown } from '../scripts/newsletter/send';
import { NEWSLETTER_TOPICS, resendSegmentName, resendStoryName, resendTopicName } from '../src/lib/newsletter';

const FIXTURE = path.resolve(__dirname, 'fixtures/newsletter');
const NOW = parseNow('2026-12-13');
const ADDRESS = 'Watchboard, PO Box 123, Mexico City';

function issues(postalAddress = ADDRESS) {
  return buildAllIssues(loadIssueTrackers(FIXTURE, NOW), { now: NOW, corrections: loadCorrectionsFile(FIXTURE), postalAddress });
}

function fakeResend(opts: { existingBroadcasts?: string[]; status?: string; topics?: boolean } = {}) {
  const created: Array<Record<string, unknown>> = [];
  const made: Array<{ path: string; body: Record<string, unknown> }> = [];
  const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status });
  const fetch = vi.fn(async (input: string, init?: RequestInit) => {
    const { pathname } = new URL(input);
    const method = init?.method ?? 'GET';
    const body = init?.body ? JSON.parse(String(init.body)) : undefined;
    if (method === 'GET' && pathname === '/segments') {
      return json(200, { data: [{ id: 'seg-en', name: resendSegmentName('en') }, { id: 'seg-es', name: resendSegmentName('es') }] });
    }
    if (method === 'GET' && pathname === '/topics') {
      return json(200, { data: opts.topics === false ? [] : NEWSLETTER_TOPICS.map((t) => ({ id: `top-${t}`, name: resendTopicName(t) })) });
    }
    if (method === 'GET' && pathname === '/broadcasts') {
      return json(200, { data: (opts.existingBroadcasts ?? []).map((name, i) => ({ id: `old-${i}`, name, status: 'sent' })), has_more: false });
    }
    if (method === 'POST' && pathname === '/broadcasts') {
      created.push(body);
      return json(200, { id: `b-${created.length}` });
    }
    if (method === 'GET' && pathname.startsWith('/broadcasts/')) {
      const sent = created[Number(pathname.split('-')[1]) - 1];
      return json(200, { id: pathname.split('/')[2], status: opts.status ?? (sent?.send ? 'queued' : 'draft') });
    }
    if (method === 'POST' && (pathname === '/segments' || pathname === '/topics')) {
      made.push({ path: pathname, body });
      return json(201, { id: `new-${made.length}`, name: body.name });
    }
    return json(404, {});
  });
  return { fetch, created, made };
}

const quiet = { log: () => {}, sleep: async () => {} };

describe('newsletter send — not configured', () => {
  it('without RESEND_API_KEY it warns, calls nothing and exits clean', async () => {
    const fetch = vi.fn();
    const lines: string[] = [];
    const r = await runSend('draft', issues(), {}, { fetch, log: (l) => lines.push(l), sleep: async () => {} });
    expect(r.status).toBe('skipped');
    expect(fetch).not.toHaveBeenCalled();
    expect(lines.join('\n')).toMatch(/^::warning title=Newsletter not configured::RESEND_API_KEY is not set/m);
  });

  it('setup without the key is the same no-op', async () => {
    const fetch = vi.fn();
    const r = await runSend('setup', [], {}, { fetch, ...quiet });
    expect(r.status).toBe('skipped');
    expect(fetch).not.toHaveBeenCalled();
  });

  it('without NEWSLETTER_POSTAL_ADDRESS it warns and sends nothing (CAN-SPAM)', async () => {
    const { fetch, created } = fakeResend();
    const lines: string[] = [];
    const r = await runSend('send', issues(''), { RESEND_API_KEY: 're_x' }, { fetch, log: (l) => lines.push(l), sleep: async () => {} });
    expect(r.status).toBe('skipped');
    expect(created).toHaveLength(0);
    expect(lines.join('\n')).toMatch(/::warning title=Newsletter not configured::NEWSLETTER_POSTAL_ADDRESS/);
  });

  it('dry-run needs no secret and calls nothing', async () => {
    const fetch = vi.fn();
    const r = await runSend('dry-run', issues(), {}, { fetch, ...quiet });
    expect(r.status).toBe('ok');
    expect(fetch).not.toHaveBeenCalled();
  });
});

describe('newsletter send — configured', () => {
  const env = { RESEND_API_KEY: 're_x', NEWSLETTER_POSTAL_ADDRESS: ADDRESS };

  it('draft mode creates one unsent broadcast per issue, segment and topic, and reads each back', async () => {
    const { fetch, created } = fakeResend();
    const all = issues();
    const r = await runSend('draft', all, env, { fetch, ...quiet });
    expect(r.status).toBe('ok');
    expect(created).toHaveLength(all.length);
    const es = created.find((b) => b.name === 'watchboard-weekly-2026-12-13-es-conflict')!;
    expect(es).toMatchObject({ segment_id: 'seg-es', topic_id: 'top-conflict', send: false, from: 'Watchboard <newsletter@watchboard.dev>' });
    expect(String(es.html)).toContain('{{{RESEND_UNSUBSCRIBE_URL}}}');
    expect(r.created.every((c) => c.status === 'draft')).toBe(true);
  });

  it('writes an issue for each single story somebody chose, and only for those (plan 4.3)', async () => {
    const slug = issues()[0].rows[0].slug;
    const json = (body: unknown) => new Response(JSON.stringify(body));
    const topics = [...NEWSLETTER_TOPICS.map((t) => ({ id: t, name: resendTopicName(t) })), { id: 'story', name: resendStoryName(slug) }];
    expect(await chosenStories(env, async () => json({ data: topics }))).toEqual([slug]);
    expect(await chosenStories({})).toEqual([]);

    const built = buildAllIssues(loadIssueTrackers(FIXTURE, NOW), { now: NOW, corrections: [], postalAddress: ADDRESS, stories: [slug] });
    const mine = built.filter((i) => i.topic === `topic:${slug}`);
    expect(mine.map((i) => i.name)).toEqual([`watchboard-weekly-2026-12-13-en-topic-${slug}`, `watchboard-weekly-2026-12-13-es-topic-${slug}`]);
    expect(mine.every((i) => i.rows.length === 1 && i.rows[0].slug === slug)).toBe(true);

    const { fetch, created } = fakeResend();
    const withStory = async (input: string, init?: RequestInit) => (new URL(input).pathname === '/topics' ? json({ data: topics }) : fetch(input, init));
    expect((await runSend('draft', mine, env, { fetch: withStory, ...quiet })).status).toBe('ok');
    expect(created.map((b) => b.topic_id)).toEqual(['story', 'story']);
  });

  it('send mode sends, and fails when the provider does not report the broadcast as queued/sent', async () => {
    const ok = fakeResend();
    expect((await runSend('send', issues(), env, { fetch: ok.fetch, ...quiet })).status).toBe('ok');
    expect(ok.created.every((b) => b.send === true)).toBe(true);

    const stuck = fakeResend({ status: 'draft' });
    const r = await runSend('send', issues(), env, { fetch: stuck.fetch, ...quiet });
    expect(r.status).toBe('failed');
    expect(r.problems[0]).toMatch(/reports "draft", expected queued\/sent/);
  });

  it('never creates a broadcast whose name already exists (re-runs are safe)', async () => {
    const all = issues();
    const { fetch, created } = fakeResend({ existingBroadcasts: [all[0].name] });
    const r = await runSend('send', all, env, { fetch, ...quiet });
    expect(r.existing).toEqual([all[0].name]);
    expect(created.map((b) => b.name)).not.toContain(all[0].name);
    expect(created).toHaveLength(all.length - 1);
  });

  it('fails with the names to create when the Resend account is not set up', async () => {
    const { fetch, created } = fakeResend({ topics: false });
    const r = await runSend('draft', issues(), env, { fetch, ...quiet });
    expect(r.status).toBe('failed');
    expect(r.reason).toMatch(/run the workflow once with mode=setup/);
    expect(created).toHaveLength(0);
  });

  it('refuses an issue that lost its unsubscribe link', async () => {
    const all = issues();
    all[0] = { ...all[0], html: all[0].html.replaceAll('{{{RESEND_UNSUBSCRIBE_URL}}}', '#') };
    const { fetch, created } = fakeResend();
    const r = await runSend('send', all, env, { fetch, ...quiet });
    expect(r.status).toBe('failed');
    expect(created).toHaveLength(0);
  });

  it('setup creates the missing segments and opt-out topics by name', async () => {
    const { fetch, made } = fakeResend({ topics: false });
    const r = await runSend('setup', [], { RESEND_API_KEY: 're_x' }, { fetch, ...quiet });
    expect(r.status).toBe('ok');
    expect(made.filter((m) => m.path === '/segments')).toHaveLength(0);
    const topics = made.filter((m) => m.path === '/topics');
    expect(topics.map((t) => t.body.name)).toEqual(NEWSLETTER_TOPICS.map(resendTopicName));
    expect(topics.every((t) => t.body.default_subscription === 'opt_out')).toBe(true);
    for (const t of topics) expect(String(t.body.name).length).toBeLessThanOrEqual(50);
  });

  it('the step summary lists every issue and its broadcast', async () => {
    const { fetch } = fakeResend();
    const all = issues();
    const r = await runSend('draft', all, env, { fetch, ...quiet });
    const md = summaryMarkdown('draft', all, r);
    expect(md).toContain('**Result:** ok');
    for (const i of all) expect(md).toContain(i.name);
  });
});

describe('newsletter workflow', () => {
  const wf = readFileSync(path.resolve(__dirname, '../.github/workflows/newsletter.yml'), 'utf8');

  it('runs the sender with the secret through env, read-only, drafts on schedule by default', () => {
    expect(wf).toContain('npx tsx scripts/newsletter/send.ts');
    expect(wf).toContain('RESEND_API_KEY: ${{ secrets.RESEND_API_KEY }}');
    expect(wf).toMatch(/permissions:\n\s+contents: read/);
    expect(wf).toContain('mode="${SCHEDULED_MODE:-draft}"');
    expect(wf).not.toMatch(/git (add|commit|push)/);
  });

  it('the weekly social digest still builds no newsletter', () => {
    const weekly = readFileSync(path.resolve(__dirname, '../.github/workflows/weekly-digest.yml'), 'utf8');
    expect(weekly).not.toMatch(/newsletter/i);
  });
});
