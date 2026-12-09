/**
 * Read-only audit of the retired newsletter's subscriber records in the
 * Worker's KV namespace (PUSH_SUBSCRIPTIONS, keys `newsletter:<sha256(email)>`,
 * values `{ email, subscribedAt }` written between April and December 2026).
 *
 * The owner kept those records instead of deleting them (decision K1, review
 * 2026-12) and wants to know what is there before designing a real newsletter
 * (docs/proposals/newsletter.md). This script answers that with aggregates
 * only: how many keys, the range of `subscribedAt`, the names of the stored
 * fields, a per-month count. It NEVER prints, logs or writes an email address
 * or a key name (the key is a hash of the address, still personal data):
 *
 *   - values are read into memory, reduced to counts and dropped;
 *   - errors report HTTP status and Cloudflare error codes, never bodies;
 *   - every line that leaves the process goes through `assertNoEmailAddress`,
 *     which throws (and the run fails) rather than emit something that looks
 *     like an address.
 *
 * Without CLOUDFLARE_API_TOKEN and CLOUDFLARE_ACCOUNT_ID it warns and exits 0
 * having read nothing (the step summary says so).
 *
 * Usage: npx tsx scripts/ci/kv-newsletter-audit.ts
 * Env:   CLOUDFLARE_API_TOKEN, CLOUDFLARE_ACCOUNT_ID, GITHUB_STEP_SUMMARY,
 *        AUDIT_BY_MONTH ('false' drops the per-month table)
 *
 * Node built-ins only: the workflow runs it with `npx tsx` and no `npm ci`.
 */
import { appendFileSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

export const NEWSLETTER_PREFIX = 'newsletter:';
export const KV_BINDING = 'PUSH_SUBSCRIPTIONS';
const CF_API = 'https://api.cloudflare.com/client/v4';
/** Cloudflare's limit for one bulk read. */
const BULK_GET_MAX = 100;

// ---------------------------------------------------------------------------
// Redaction
// ---------------------------------------------------------------------------

/**
 * Anything shaped like `local@domain.tld`. Deliberately broad (no TLD list,
 * any non-space characters) because a false positive only fails the run,
 * while a false negative publishes an address in a public step summary.
 */
const EMAIL_LIKE = /[^\s@<>()[\]"'`,;:]+@[^\s@<>()[\]"'`,;:]+\.[^\s@<>()[\]"'`,;:]+/;

/** A 64-hex-char run: the shape of a `newsletter:` key suffix. */
const KEY_HASH_LIKE = /\b[0-9a-f]{64}\b/i;

export function containsEmailAddress(text: string): boolean {
  return EMAIL_LIKE.test(text);
}

/**
 * Throws if `text` contains something shaped like an email address or a
 * subscriber key hash. Called on every string the script emits.
 */
export function assertNoEmailAddress(text: string): string {
  if (EMAIL_LIKE.test(text)) {
    throw new Error('refusing to emit output that contains an email-like string');
  }
  if (KEY_HASH_LIKE.test(text)) {
    throw new Error('refusing to emit output that contains a subscriber key hash');
  }
  return text;
}

/** Field names come from our own code, but a corrupt value could carry anything. */
export function safeFieldName(name: string): string {
  if (name.length > 40 || /[^A-Za-z0-9_.-]/.test(name) || containsEmailAddress(name)) {
    return '(unexpected field name, not shown)';
  }
  return name;
}

// ---------------------------------------------------------------------------
// Pure summary
// ---------------------------------------------------------------------------

export interface NewsletterAuditSummary {
  keys: number;
  /** Keys whose value could be read as a JSON object. */
  parsed: number;
  /** Keys listed but whose value was missing (deleted between list and read). */
  missing: number;
  /** Values that were not a JSON object. */
  unparsable: number;
  /** Parsed values that have a non-empty `email` field (count only). */
  withEmail: number;
  /** Field name → number of records carrying it. */
  fields: Record<string, number>;
  /** Earliest / latest valid `subscribedAt` (ISO), null when none. */
  earliest: string | null;
  latest: string | null;
  /** Records without a parseable `subscribedAt`. */
  undated: number;
  /** YYYY-MM → count, from `subscribedAt`. */
  byMonth: Record<string, number>;
  /** Keys that carry a KV expiration. */
  withExpiration: number;
}

export interface KvRecord {
  /** Parsed JSON value (`undefined` when the key had no value any more). */
  value: unknown;
  expiration?: number;
}

export function summarize(records: KvRecord[]): NewsletterAuditSummary {
  const s: NewsletterAuditSummary = {
    keys: records.length, parsed: 0, missing: 0, unparsable: 0, withEmail: 0,
    fields: {}, earliest: null, latest: null, undated: 0, byMonth: {}, withExpiration: 0,
  };
  for (const r of records) {
    if (r.expiration) s.withExpiration++;
    if (r.value === undefined || r.value === null) { s.missing++; continue; }
    if (typeof r.value !== 'object' || Array.isArray(r.value)) { s.unparsable++; continue; }
    s.parsed++;
    const obj = r.value as Record<string, unknown>;
    for (const k of Object.keys(obj)) {
      const name = safeFieldName(k);
      s.fields[name] = (s.fields[name] ?? 0) + 1;
    }
    if (typeof obj.email === 'string' && obj.email.trim() !== '') s.withEmail++;
    const at = typeof obj.subscribedAt === 'string' ? Date.parse(obj.subscribedAt) : NaN;
    if (Number.isNaN(at)) { s.undated++; continue; }
    const iso = new Date(at).toISOString();
    if (!s.earliest || iso < s.earliest) s.earliest = iso;
    if (!s.latest || iso > s.latest) s.latest = iso;
    const month = iso.slice(0, 7);
    s.byMonth[month] = (s.byMonth[month] ?? 0) + 1;
  }
  return s;
}

export function renderSummary(s: NewsletterAuditSummary, opts: { byMonth?: boolean } = {}): string {
  const lines: string[] = [
    '### Newsletter records in KV (`PUSH_SUBSCRIPTIONS`, prefix `newsletter:`)',
    '',
    'Aggregates only. No address, key or value is printed by this workflow.',
    '',
    '| measure | value |',
    '| --- | --- |',
    `| keys | **${s.keys}** |`,
    `| readable records | ${s.parsed} |`,
    `| records with an \`email\` field | ${s.withEmail} |`,
    `| first \`subscribedAt\` | ${s.earliest ?? '—'} |`,
    `| last \`subscribedAt\` | ${s.latest ?? '—'} |`,
    `| records without a valid \`subscribedAt\` | ${s.undated} |`,
    `| listed but empty (deleted meanwhile) | ${s.missing} |`,
    `| not a JSON object | ${s.unparsable} |`,
    `| keys with a KV expiration | ${s.withExpiration} |`,
    '',
    '**Stored fields** (name → records carrying it):',
    '',
  ];
  const fieldNames = Object.keys(s.fields).sort();
  if (fieldNames.length === 0) lines.push('- (none)');
  for (const f of fieldNames) lines.push(`- \`${f}\`: ${s.fields[f]}`);
  if (opts.byMonth !== false) {
    lines.push('', '**Sign-ups by month** (from `subscribedAt`):', '', '| month | records |', '| --- | --- |');
    const months = Object.keys(s.byMonth).sort();
    if (months.length === 0) lines.push('| — | 0 |');
    for (const m of months) lines.push(`| ${m} | ${s.byMonth[m]} |`);
  }
  lines.push('');
  return assertNoEmailAddress(lines.join('\n'));
}

// ---------------------------------------------------------------------------
// Cloudflare API (read-only)
// ---------------------------------------------------------------------------

export function namespaceIdFromWrangler(toml: string, binding = KV_BINDING): string | null {
  // [[kv_namespaces]] blocks: binding = "X" ... id = "Y" (either order).
  for (const block of toml.split(/^\s*\[\[kv_namespaces\]\]\s*$/m).slice(1)) {
    const body = block.split(/^\s*\[/m)[0];
    const b = body.match(/^\s*binding\s*=\s*"([^"]+)"/m)?.[1];
    const id = body.match(/^\s*id\s*=\s*"([0-9a-f]{32})"/m)?.[1];
    if (b === binding && id) return id;
  }
  return null;
}

type FetchLike = (url: string, init?: { method?: string; headers?: Record<string, string>; body?: string }) =>
  Promise<{ ok: boolean; status: number; json(): Promise<unknown> }>;

interface CfEnvelope<T> { success?: boolean; errors?: Array<{ code?: number }>; result?: T; result_info?: { cursor?: string } }

/** Status and error codes only: a Cloudflare error body is never echoed. */
function cfFailure(what: string, status: number, body: CfEnvelope<unknown> | null): Error {
  const codes = (body?.errors ?? []).map(e => e.code).filter(c => typeof c === 'number');
  return new Error(`${what} failed: HTTP ${status}${codes.length ? `, Cloudflare error code(s) ${codes.join(', ')}` : ''}`);
}

export async function readNewsletterRecords(
  { token, accountId, namespaceId, fetchImpl }: { token: string; accountId: string; namespaceId: string; fetchImpl: FetchLike },
): Promise<KvRecord[]> {
  const base = `${CF_API}/accounts/${encodeURIComponent(accountId)}/storage/kv/namespaces/${encodeURIComponent(namespaceId)}`;
  const headers = { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' };

  const keys: Array<{ name: string; expiration?: number }> = [];
  let cursor: string | undefined;
  for (let page = 0; page < 1000; page++) {
    const qs = new URLSearchParams({ prefix: NEWSLETTER_PREFIX, limit: '1000' });
    if (cursor) qs.set('cursor', cursor);
    const res = await fetchImpl(`${base}/keys?${qs}`, { headers });
    const body = (await res.json().catch(() => null)) as CfEnvelope<Array<{ name: string; expiration?: number }>> | null;
    if (!res.ok || !body?.success || !Array.isArray(body.result)) throw cfFailure('listing keys', res.status, body);
    keys.push(...body.result);
    cursor = body.result_info?.cursor || undefined;
    if (!cursor) break;
  }

  const records: KvRecord[] = [];
  for (let i = 0; i < keys.length; i += BULK_GET_MAX) {
    const batch = keys.slice(i, i + BULK_GET_MAX);
    const res = await fetchImpl(`${base}/bulk/get`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ keys: batch.map(k => k.name), type: 'json' }),
    });
    const body = (await res.json().catch(() => null)) as CfEnvelope<{ values?: Record<string, unknown> }> | null;
    if (!res.ok || !body?.success) throw cfFailure('reading values', res.status, body);
    const values = body.result?.values ?? {};
    for (const k of batch) {
      records.push({ value: Object.prototype.hasOwnProperty.call(values, k.name) ? values[k.name] : undefined, expiration: k.expiration });
    }
  }
  return records;
}

// ---------------------------------------------------------------------------
// Entry point
// ---------------------------------------------------------------------------

export interface AuditDeps {
  env: Record<string, string | undefined>;
  fetchImpl: FetchLike;
  wranglerToml: string;
  /** Appends to the step summary (no-op locally). */
  writeSummary: (markdown: string) => void;
  log: (line: string) => void;
}

/** Returns the process exit code. */
export async function runAudit(deps: AuditDeps): Promise<number> {
  const out = (line: string) => deps.log(assertNoEmailAddress(line));
  const token = deps.env.CLOUDFLARE_API_TOKEN ?? '';
  const accountId = deps.env.CLOUDFLARE_ACCOUNT_ID ?? '';
  const missing = [!token && 'CLOUDFLARE_API_TOKEN', !accountId && 'CLOUDFLARE_ACCOUNT_ID'].filter(Boolean);
  if (missing.length > 0) {
    out(`::warning::KV newsletter audit NOT run: missing secret(s): ${missing.join(' ')}. Nothing was read. See docs/runbooks/secrets-and-variables.md.`);
    deps.writeSummary(assertNoEmailAddress(
      `### KV newsletter audit skipped\n\nMissing repo secret(s): \`${missing.join(' ')}\`. Nothing was read.\n`,
    ));
    return 0;
  }
  const namespaceId = namespaceIdFromWrangler(deps.wranglerToml);
  if (!namespaceId) {
    out(`::error::no [[kv_namespaces]] block with binding = "${KV_BINDING}" in wrangler.toml`);
    return 1;
  }
  try {
    const records = await readNewsletterRecords({ token, accountId, namespaceId, fetchImpl: deps.fetchImpl });
    const summary = summarize(records);
    const markdown = renderSummary(summary, { byMonth: deps.env.AUDIT_BY_MONTH !== 'false' });
    deps.writeSummary(markdown);
    out(`newsletter: keys=${summary.keys} readable=${summary.parsed} first=${summary.earliest ?? '-'} last=${summary.latest ?? '-'}`);
    return 0;
  } catch (err) {
    // Our own messages carry status and codes only; anything else is replaced.
    const msg = err instanceof Error ? err.message : 'unknown error';
    const safe = containsEmailAddress(msg) || KEY_HASH_LIKE.test(msg) ? 'error message withheld (it contained personal data)' : msg;
    out(`::error::KV newsletter audit failed: ${safe}`);
    return 1;
  }
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
  const summaryFile = process.env.GITHUB_STEP_SUMMARY;
  runAudit({
    env: {
      CLOUDFLARE_API_TOKEN: process.env.CLOUDFLARE_API_TOKEN,
      CLOUDFLARE_ACCOUNT_ID: process.env.CLOUDFLARE_ACCOUNT_ID,
      AUDIT_BY_MONTH: process.env.AUDIT_BY_MONTH,
    },
    fetchImpl: (url, init) => fetch(url, init),
    wranglerToml: readFileSync(path.join(root, 'wrangler.toml'), 'utf8'),
    writeSummary: md => { if (summaryFile) appendFileSync(summaryFile, md + '\n'); else process.stdout.write(md + '\n'); },
    log: line => console.log(line),
  }).then(code => process.exit(code));
}
