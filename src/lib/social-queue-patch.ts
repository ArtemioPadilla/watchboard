/**
 * social-queue-patch.ts — how /social/ writes to a queue file.
 *
 * The dashboard used to PUT the whole queue it had on screen into
 * `queue-<today>.json`, whatever date was on screen, with a sha fetched just
 * before the PUT (audit 2026-12, SC-01 / subsistemas S1–S2):
 *   - approving something while looking at 5 December replaced *today's* file
 *     with 5 December's entries;
 *   - even on the right date, the copy on screen came from GitHub Pages (the
 *     last deploy), so whatever the posters, reslot and the nightly had written
 *     to main since then — `postedTo`, `tweetId`, new entries — was lost. A
 *     lost `postedTo.bluesky` makes the entry due again: a duplicate post.
 *
 * Now each action reads the file for the date on screen from the contents API
 * (content + sha, on main), changes only the entries it names, and PUTs with
 * that sha; a 409 (someone wrote in between) re-reads and retries. Nothing the
 * page holds is ever written back except the one field the action changes.
 *
 * Also here: which dates may be changed at all (the posters read yesterday's
 * and today's files; older ones are history) and the token check behind the
 * "AUTHENTICATED" badge (SC-02).
 */

export type QueueAction =
  | { kind: 'approve' }
  | { kind: 'reject' }
  | { kind: 'edit'; text: string };

type Platform = 'bluesky' | 'x';
const PLATFORMS: Platform[] = ['bluesky', 'x'];

/** The fields of a queue entry this module reads or writes. */
export interface PatchableEntry {
  id?: string;
  status?: string;
  text?: string;
  approval?: 'manual' | 'auto' | 'rules';
  postedTo?: Partial<Record<Platform, unknown>> | null;
  [key: string]: unknown;
}

function postedOn(e: PatchableEntry): Platform[] {
  if (e.status === 'posted' && !e.postedTo) return [...PLATFORMS]; // legacy: posted everywhere
  return PLATFORMS.filter((p) => Boolean(e.postedTo?.[p]));
}

/**
 * Apply one action to one entry in place. Returns null on success or the
 * reason it was refused. Never moves an entry back from `posted`: approving
 * an entry Bluesky already posted only records the human approval, so X (which
 * posts only manual approvals) may post it while Bluesky does not repeat it.
 */
export function applyAction(e: PatchableEntry, action: QueueAction): string | null {
  const done = postedOn(e);
  if (done.length === PLATFORMS.length) return 'already posted on every platform';
  switch (action.kind) {
    case 'approve':
      e.approval = 'manual';
      if (e.status !== 'posted') e.status = 'approved';
      return null;
    case 'reject':
      e.status = 'rejected';
      return null;
    case 'edit':
      if (done.length > 0 || e.status === 'posted') return 'already posted; editing would not change what went out';
      e.text = action.text;
      // The judge (and any auto-approval) assessed the old text.
      if (e.status === 'auto_approved') e.status = 'pending_review';
      return null;
  }
}

export interface ApplyResult<E> {
  entries: E[];
  applied: string[];
  skipped: Array<{ id: string; reason: string }>;
}

export function applyActions<E extends PatchableEntry>(entries: E[], actions: Record<string, QueueAction>): ApplyResult<E> {
  const applied: string[] = [];
  const skipped: Array<{ id: string; reason: string }> = [];
  const found = new Set<string>();
  for (const e of entries) {
    if (!e || !e.id || !(e.id in actions) || found.has(e.id)) continue;
    found.add(e.id);
    const why = applyAction(e, actions[e.id]);
    if (why) skipped.push({ id: e.id, reason: why });
    else applied.push(e.id);
  }
  for (const id of Object.keys(actions)) {
    if (!found.has(id)) skipped.push({ id, reason: 'not in the file on main any more' });
  }
  return { entries, applied, skipped };
}

// ── Dates ──

function utcDay(now: Date, back = 0): string {
  return new Date(now.getTime() - back * 86_400_000).toISOString().slice(0, 10);
}

/**
 * Files the posters still read (scripts/lib/social-due.ts queueDatesToRead):
 * yesterday's and today's. Older files are a record; changing them changes
 * nothing that will be posted, so the page does not offer it.
 */
export function isEditableQueueDate(date: string, now: Date): boolean {
  return date === utcDay(now, 0) || date === utcDay(now, 1);
}

// ── Base64 (UTF-8 safe, browser and Node) ──

export function decodeBase64Utf8(b64: string): string {
  const bin = atob(b64.replace(/\s+/g, ''));
  const bytes = Uint8Array.from(bin, (c) => c.charCodeAt(0));
  return new TextDecoder().decode(bytes);
}

export function encodeBase64Utf8(text: string): string {
  const bytes = new TextEncoder().encode(text);
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin);
}

// ── GitHub contents API ──

type FetchLike = (url: string, init?: RequestInit) => Promise<Response>;

export interface PatchOptions {
  repo: string;
  token: string;
  date: string;
  actions: Record<string, QueueAction>;
  fetchImpl?: FetchLike;
  maxAttempts?: number;
  sleep?: (ms: number) => Promise<void>;
  branch?: string;
}

async function apiError(res: Response, what: string): Promise<Error> {
  const data = (await res.json().catch(() => ({}))) as { message?: string };
  return new Error(`GitHub API error (${res.status}) ${what}: ${data.message ?? res.statusText}`);
}

/**
 * Read `public/_social/queue-<date>.json` from the API, apply `actions` to it
 * and write it back with the sha it was read at. Retries on 409. Returns the
 * file as written, which is what the page should show next.
 */
export async function patchQueueFile<E extends PatchableEntry = PatchableEntry>(opts: PatchOptions): Promise<ApplyResult<E>> {
  const doFetch: FetchLike = opts.fetchImpl ?? ((u, i) => fetch(u, i));
  const wait = opts.sleep ?? ((ms: number) => new Promise((r) => setTimeout(r, ms)));
  const branch = opts.branch ?? 'main';
  const attempts = opts.maxAttempts ?? 3;
  const path = `public/_social/queue-${opts.date}.json`;
  const url = `https://api.github.com/repos/${opts.repo}/contents/${path}`;
  const headers = {
    Authorization: `Bearer ${opts.token}`,
    Accept: 'application/vnd.github+json',
    'X-GitHub-Api-Version': '2022-11-28',
  };

  for (let attempt = 1; ; attempt++) {
    const getRes = await doFetch(`${url}?ref=${encodeURIComponent(branch)}`, { headers, cache: 'no-store' });
    if (!getRes.ok) throw await apiError(getRes, `reading ${path}`);
    const file = (await getRes.json()) as { content?: string; sha: string; encoding?: string };
    if (typeof file.content !== 'string' || (file.encoding && file.encoding !== 'base64')) {
      throw new Error(`GitHub API returned ${path} without inline content; refusing to overwrite it`);
    }
    const parsed: unknown = JSON.parse(decodeBase64Utf8(file.content));
    if (!Array.isArray(parsed)) throw new Error(`${path} on ${branch} is not a JSON array; refusing to overwrite it`);

    const result = applyActions(parsed as E[], opts.actions);
    if (result.applied.length === 0) return result; // nothing to write

    const ids = result.applied.length === 1 ? result.applied[0] : `${result.applied.length} entries`;
    const putRes = await doFetch(url, {
      method: 'PUT',
      headers: { ...headers, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        message: `chore(social): ${Object.values(opts.actions)[0]?.kind ?? 'update'} ${ids} in queue ${opts.date} via dashboard`,
        content: encodeBase64Utf8(`${JSON.stringify(result.entries, null, 2)}\n`),
        sha: file.sha,
        branch,
      }),
    });
    if (putRes.ok) return result;
    if (putRes.status === 409 && attempt < attempts) {
      await wait(500 * attempt);
      continue; // someone wrote the file since we read it: re-read, re-apply
    }
    throw await apiError(putRes, `writing ${path}`);
  }
}

// ── Token check (SC-02) ──

export type TokenCheck = { ok: true } | { ok: false; reason: string };

/**
 * A token is accepted only if it is fine-grained and can write this repo.
 * Classic tokens (`ghp_`, or any token GitHub answers with X-OAuth-Scopes)
 * carry account-wide scopes such as `repo` — every repository the user can
 * reach — and have no business being pasted into a public page.
 */
export async function validateGithubToken(token: string, repo: string, fetchImpl?: FetchLike): Promise<TokenCheck> {
  const t = token.trim();
  if (!t) return { ok: false, reason: 'empty token' };
  if (/^(ghp|gho|ghu|ghs|ghr)_/.test(t)) {
    return { ok: false, reason: 'classic or OAuth token: create a fine-grained token limited to this repository' };
  }
  const doFetch: FetchLike = fetchImpl ?? ((u, i) => fetch(u, i));
  let res: Response;
  try {
    res = await doFetch(`https://api.github.com/repos/${repo}`, {
      headers: { Authorization: `Bearer ${t}`, Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28' },
      cache: 'no-store',
    });
  } catch (err) {
    return { ok: false, reason: `could not reach GitHub (${err instanceof Error ? err.message : String(err)})` };
  }
  if (!res.ok) return { ok: false, reason: `GitHub answered ${res.status} for ${repo}: wrong token or no access to this repository` };
  const scopes = res.headers.get('X-OAuth-Scopes');
  if (scopes && scopes.trim()) {
    return { ok: false, reason: `classic token with scopes "${scopes}": create a fine-grained token limited to this repository` };
  }
  const data = (await res.json().catch(() => ({}))) as { permissions?: { push?: boolean } };
  if (data.permissions?.push !== true) {
    return { ok: false, reason: 'the token cannot write to this repository (needs Contents: Read and write)' };
  }
  return { ok: true };
}
