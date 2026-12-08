import { describe, it, expect } from 'vitest';
import {
  patchQueueFile, applyAction, isEditableQueueDate, validateGithubToken, encodeBase64Utf8, decodeBase64Utf8,
} from './social-queue-patch';

/** A fake GitHub contents API holding several queue files on main. */
function fakeGithub(files: Record<string, unknown[]>, opts: { conflictsBeforeWrite?: number; onConflict?: () => void } = {}) {
  const shas: Record<string, number> = Object.fromEntries(Object.keys(files).map((k) => [k, 1]));
  const puts: Array<{ path: string; body: any }> = [];
  let conflicts = opts.conflictsBeforeWrite ?? 0;
  const fetchImpl = async (url: string, init?: RequestInit): Promise<Response> => {
    const path = decodeURIComponent(new URL(url).pathname.replace(/^\/repos\/o\/r\/contents\//, ''));
    if (!init?.method || init.method === 'GET') {
      if (!(path in files)) return new Response(JSON.stringify({ message: 'Not Found' }), { status: 404 });
      return new Response(JSON.stringify({
        sha: `sha${shas[path]}`, encoding: 'base64',
        content: encodeBase64Utf8(JSON.stringify(files[path])).replace(/(.{60})/g, '$1\n'),
      }), { status: 200 });
    }
    const body = JSON.parse(String(init.body));
    puts.push({ path, body });
    if (conflicts > 0) {
      conflicts--;
      opts.onConflict?.();
      shas[path]++;
      return new Response(JSON.stringify({ message: 'is at sha2 but expected sha1' }), { status: 409 });
    }
    if (body.sha !== `sha${shas[path]}`) return new Response(JSON.stringify({ message: 'sha mismatch' }), { status: 409 });
    files[path] = JSON.parse(decodeBase64Utf8(body.content));
    shas[path]++;
    return new Response(JSON.stringify({ content: { sha: `sha${shas[path]}` } }), { status: 200 });
  };
  return { fetchImpl, puts, files };
}

const q = (date: string) => `public/_social/queue-${date}.json`;
const base = { repo: 'o/r', token: 'github_pat_x', sleep: async () => {} };

describe('patchQueueFile (SC-01)', () => {
  it('approving while viewing another date writes that date\'s file and never touches today\'s', async () => {
    const today = [{ id: 't1', status: 'pending_review', text: 'today' }];
    const gh = fakeGithub({ [q('2026-12-08')]: today, [q('2026-12-07')]: [{ id: 'y1', status: 'pending_review' }] });
    await patchQueueFile({ ...base, fetchImpl: gh.fetchImpl, date: '2026-12-07', actions: { y1: { kind: 'approve' } } });
    expect(gh.puts.map((p) => p.path)).toEqual([q('2026-12-07')]);
    expect(gh.files[q('2026-12-08')]).toBe(today);
    expect(gh.files[q('2026-12-07')]).toEqual([{ id: 'y1', status: 'approved', approval: 'manual' }]);
  });

  it('a postedTo written on main since the page loaded survives an approval of another entry', async () => {
    // What /social/ had from Pages: no postedTo on "a". What main has now: posted to Bluesky.
    const remote = [
      { id: 'a', status: 'posted', approval: 'auto', postedTo: { bluesky: { id: 'at://1', at: 't' } }, tweetId: 'at://1' },
      { id: 'b', status: 'pending_review', text: 'b' },
      { id: 'c', status: 'auto_approved', text: 'added by the nightly after the deploy' },
    ];
    const gh = fakeGithub({ [q('2026-12-08')]: remote });
    const r = await patchQueueFile({ ...base, fetchImpl: gh.fetchImpl, date: '2026-12-08', actions: { b: { kind: 'approve' } } });
    const written = gh.files[q('2026-12-08')] as any[];
    expect(written[0]).toEqual(remote[0]);
    expect(written[1]).toMatchObject({ id: 'b', status: 'approved', approval: 'manual' });
    expect(written[2].id).toBe('c');
    expect(r.entries).toEqual(written);
  });

  it('re-reads and re-applies on 409, keeping what the other writer added', async () => {
    const files = { [q('2026-12-08')]: [{ id: 'b', status: 'pending_review' }] as any[] };
    const gh = fakeGithub(files, {
      conflictsBeforeWrite: 1,
      onConflict: () => { files[q('2026-12-08')] = [...files[q('2026-12-08')], { id: 'new', status: 'auto_approved' }]; },
    });
    await patchQueueFile({ ...base, fetchImpl: gh.fetchImpl, date: '2026-12-08', actions: { b: { kind: 'approve' } } });
    expect(gh.puts).toHaveLength(2);
    expect((gh.files[q('2026-12-08')] as any[]).map((e) => e.id)).toEqual(['b', 'new']);
  });

  it('gives up after maxAttempts conflicts with an error, and reports ids missing on main', async () => {
    const gh = fakeGithub({ [q('2026-12-08')]: [{ id: 'b', status: 'pending_review' }] }, { conflictsBeforeWrite: 5 });
    await expect(patchQueueFile({ ...base, fetchImpl: gh.fetchImpl, date: '2026-12-08', actions: { b: { kind: 'approve' } }, maxAttempts: 2 }))
      .rejects.toThrow(/409/);
    const gh2 = fakeGithub({ [q('2026-12-08')]: [] });
    const r = await patchQueueFile({ ...base, fetchImpl: gh2.fetchImpl, date: '2026-12-08', actions: { gone: { kind: 'approve' } } });
    expect(r.skipped[0].id).toBe('gone');
    expect(gh2.puts).toHaveLength(0);
  });

  it('round-trips non-ASCII text', () => {
    expect(decodeBase64Utf8(encodeBase64Utf8('Fils-Aimé — “Ñ” 🕊️'))).toBe('Fils-Aimé — “Ñ” 🕊️');
  });
});

describe('applyAction', () => {
  it('approving an entry Bluesky posted records the human approval without un-posting it', () => {
    const e: any = { id: 'a', status: 'posted', approval: 'auto', postedTo: { bluesky: { id: 'at://1' } } };
    expect(applyAction(e, { kind: 'approve' })).toBeNull();
    expect(e).toMatchObject({ status: 'posted', approval: 'manual' });
  });

  it('refuses to touch a legacy posted entry or edit a published one', () => {
    expect(applyAction({ id: 'a', status: 'posted' }, { kind: 'approve' })).toMatch(/already posted/);
    expect(applyAction({ id: 'a', status: 'posted', postedTo: { bluesky: {} } }, { kind: 'edit', text: 'x' })).toMatch(/already posted/);
  });

  it('an edit sends an auto-approved entry back to review', () => {
    const e: any = { id: 'a', status: 'auto_approved', text: 'old' };
    applyAction(e, { kind: 'edit', text: 'new' });
    expect(e).toMatchObject({ text: 'new', status: 'pending_review' });
  });
});

describe('isEditableQueueDate', () => {
  it('only the files the posters still read: yesterday and today', () => {
    const now = new Date('2026-12-08T10:00:00Z');
    expect(isEditableQueueDate('2026-12-08', now)).toBe(true);
    expect(isEditableQueueDate('2026-12-07', now)).toBe(true);
    expect(isEditableQueueDate('2026-12-05', now)).toBe(false);
  });
});

describe('validateGithubToken (SC-02)', () => {
  const answer = (status: number, body: unknown, headers: Record<string, string> = {}) =>
    async () => new Response(JSON.stringify(body), { status, headers });

  it('refuses classic tokens before sending them anywhere', async () => {
    let called = false;
    const r = await validateGithubToken('ghp_abc', 'o/r', async () => { called = true; return new Response('{}'); });
    expect(r.ok).toBe(false);
    expect(called).toBe(false);
  });

  it('refuses a token GitHub reports OAuth scopes for (classic)', async () => {
    const r = await validateGithubToken('tok', 'o/r', answer(200, { permissions: { push: true } }, { 'X-OAuth-Scopes': 'repo, workflow' }));
    expect(r).toMatchObject({ ok: false });
  });

  it('refuses an invalid token and one without write access', async () => {
    expect((await validateGithubToken('github_pat_bad', 'o/r', answer(401, { message: 'Bad credentials' }))).ok).toBe(false);
    expect((await validateGithubToken('github_pat_ro', 'o/r', answer(200, { permissions: { push: false } }))).ok).toBe(false);
  });

  it('accepts a fine-grained token that can write the repo', async () => {
    expect(await validateGithubToken('github_pat_ok', 'o/r', answer(200, { permissions: { push: true } }))).toEqual({ ok: true });
  });
});
