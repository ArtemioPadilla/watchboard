/**
 * /metrics/ panel: how each kind of post does per channel, this week against
 * last week (owner decision 2026-12-15: measure each kind weekly and iterate).
 * It reads
 *   public/_metrics/social-engagement.json   scripts/metrics/social-engagement.ts (metrics-daily.yml)
 * at runtime, like the other observability files. A missing file says "not
 * collected yet"; a count the channel does not expose is a dash, never 0.
 */
import type { CSSProperties } from 'react';
import type { SocialEngagementFile, SocialEngagementRow, SocialPostRef } from '../../../lib/schemas';
import { Panel, cell, num, FONT_MONO, isStale } from './ObservabilityPanels';

type Channel = SocialEngagementRow['channel'];

export interface KindComparison {
  kind: string;
  cur: SocialEngagementRow | null;
  prev: SocialEngagementRow | null;
  /** The send record of this channel/kind began after last week ended. */
  prevNotRecorded: boolean;
}

/* ── Pure helpers (tested) ── */

/** The file's weeks, ascending: every measured week has a Bluesky highlight entry, even an empty one. */
export function weeksOf(file: Pick<SocialEngagementFile, 'rows' | 'highlights'>): string[] {
  return [...new Set([...file.highlights.map((h) => h.week), ...file.rows.map((r) => r.week)])].sort();
}

/** "This week" is the newest week in the file, "last week" the one before. */
export function currentWeeks(file: Pick<SocialEngagementFile, 'rows' | 'highlights'>): { cur: string | null; prev: string | null } {
  const w = weeksOf(file);
  return { cur: w.at(-1) ?? null, prev: w.at(-2) ?? null };
}

/**
 * True when a send record that began on `start` (ISO date) began after `week`
 * ended. Week keys compare as text ("2026-W50" < "2026-W51"). The ISO-week
 * arithmetic is repeated here because src/lib/triage-log.ts, which has it,
 * imports node:fs and cannot ship to the browser.
 */
export function weekStartsAfter(start: string | undefined, week: string): boolean {
  if (!start) return false;
  const d = new Date(`${start}T00:00:00Z`);
  if (Number.isNaN(d.getTime())) return false;
  const t = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
  t.setUTCDate(t.getUTCDate() + 4 - (t.getUTCDay() || 7));
  const yearStart = Date.UTC(t.getUTCFullYear(), 0, 1);
  const wk = Math.ceil(((t.getTime() - yearStart) / 86_400_000 + 1) / 7);
  const key = `${t.getUTCFullYear()}-W${String(wk).padStart(2, '0')}`;
  // A record starting mid-week covers only part of that week: treat the week
  // itself as recorded, the ones before it as not.
  return key > week;
}

/** One row per kind seen this week or last, most posts this week first. */
export function compareKinds(file: SocialEngagementFile, channel: Channel): KindComparison[] {
  const { cur, prev } = currentWeeks(file);
  const rows = file.rows.filter((r) => r.channel === channel);
  const curRows = new Map(rows.filter((r) => r.week === cur).map((r) => [r.kind, r]));
  const prevRows = new Map(rows.filter((r) => r.week === prev).map((r) => [r.kind, r]));
  const kinds = [...new Set([...curRows.keys(), ...prevRows.keys()])];
  return kinds
    .map((kind) => ({
      kind,
      cur: curRows.get(kind) ?? null,
      prev: prevRows.get(kind) ?? null,
      prevNotRecorded: !prevRows.has(kind) && prev != null && weekStartsAfter(file.coverageStart[`${channel}/${kind}`], prev),
    }))
    .sort((a, b) => (b.cur?.posts ?? 0) - (a.cur?.posts ?? 0) || (b.prev?.posts ?? 0) - (a.prev?.posts ?? 0) || a.kind.localeCompare(b.kind));
}

export const fmtRate = (v: number | null | undefined) => (v == null ? '—' : v.toFixed(2));

/** Change in interactions/post, said in words and a sign, never by colour alone. */
export function rateChange(c: KindComparison): string {
  const a = c.cur?.interactionsPerPost ?? null;
  const b = c.prev?.interactionsPerPost ?? null;
  if (a == null && b == null) return '—';
  if (b == null) return c.prevNotRecorded ? 'not recorded last week' : 'new this week';
  if (a == null) return 'none this week';
  const d = Math.round((a - b) * 100) / 100;
  if (d === 0) return 'same';
  return d > 0 ? `▲ up ${d.toFixed(2)}` : `▼ down ${Math.abs(d).toFixed(2)}`;
}

export function safeHref(url: string): string | null {
  return /^https:\/\/bsky\.app\//i.test(url) ? url : null;
}

/* ── Component ── */

const link: CSSProperties = { color: 'var(--accent-blue)', textDecoration: 'underline' };
const caption: CSSProperties = { textAlign: 'left', fontSize: '0.72rem', color: 'var(--text-muted)', paddingBottom: '0.4rem' };
const rowHead: CSSProperties = { ...cell, fontFamily: FONT_MONO, fontWeight: 400 };

function PostLine({ label, post, ties }: { label: string; post: SocialPostRef | null; ties?: number }) {
  if (!post) return <li><strong>{label}:</strong> no post had any interaction.</li>;
  const href = safeHref(post.url);
  return (
    <li style={{ marginBottom: '0.25rem' }}>
      <strong>{label}:</strong> {post.kind}, {post.interactions} interaction{post.interactions === 1 ? '' : 's'}
      {ties && ties > 1 ? ` (${ties} posts tied)` : ''} — {href ? <a href={href} target="_blank" rel="noopener noreferrer" style={link}>{post.text || 'open post'}</a> : post.text}
    </li>
  );
}

export function SocialEngagementPanel({ data, now = new Date() }: { data: SocialEngagementFile | null; now?: Date }) {
  if (!data) {
    return (
      <Panel testId="social-engagement-panel" title="Social posts by kind" subtitle="Not collected yet — public/_metrics/social-engagement.json is written daily by the Daily Metrics workflow.">
        <span />
      </Panel>
    );
  }
  const { cur, prev } = currentWeeks(data);
  const stale = isStale(data.generatedAt, now, 48);
  const bluesky = compareKinds(data, 'bluesky');
  const telegram = compareKinds(data, 'telegram');
  const lastWeek = data.highlights.find((h) => h.channel === 'bluesky' && h.week === prev);
  const problems = Object.entries(data.sources).filter(([, v]) => !v.startsWith('ok'));
  const curLabel = cur ? `${cur} (so far)` : 'this week';
  const prevLabel = prev ?? 'last week';

  return (
    <Panel
      testId="social-engagement-panel"
      title="Social posts by kind"
      subtitle={`This week against last week, per channel and kind of post. Bluesky: ${data.followers.bluesky ?? '—'} followers; Telegram: ${data.followers.telegram ?? '—'} members. Updated ${data.generatedAt.slice(0, 16).replace('T', ' ')} UTC${stale ? ' — stale' : ''}. A dash is "not measured", never zero.`}
    >
      <details style={{ fontSize: '0.75rem', color: 'var(--text-secondary)' }}>
        <summary style={{ cursor: 'pointer', minHeight: '24px' }}>Posts and interactions by kind, {curLabel} against {prevLabel}</summary>
      <div role="region" aria-label="Bluesky posts by kind" tabIndex={0} style={{ overflowX: 'auto', marginBottom: '1rem' }}>
        <table style={{ width: '100%', borderCollapse: 'collapse', color: 'var(--text-secondary)' }}>
          <caption style={caption}>Bluesky: posts, interactions (likes + reposts + replies + quotes) and interactions per post. A thread counts as one post.</caption>
          <thead>
            <tr>
              <th scope="col" style={cell}>Kind</th>
              <th scope="col" style={num}>Posts {curLabel}</th>
              <th scope="col" style={num}>Interactions {curLabel}</th>
              <th scope="col" style={num}>Per post {curLabel}</th>
              <th scope="col" style={num}>Posts {prevLabel}</th>
              <th scope="col" style={num}>Per post {prevLabel}</th>
              <th scope="col" style={cell}>Per post, change</th>
            </tr>
          </thead>
          <tbody>
            {bluesky.length === 0 && <tr><td colSpan={7} style={cell}>No Bluesky posts in either week.</td></tr>}
            {bluesky.map((c) => (
              <tr key={c.kind} data-kind={c.kind}>
                <th scope="row" style={rowHead}>{c.kind}</th>
                <td style={num}>{c.cur?.posts ?? 0}</td>
                <td style={num}>{c.cur?.interactions ?? (c.cur ? '—' : 0)}</td>
                <td style={num}>{fmtRate(c.cur?.interactionsPerPost)}</td>
                <td style={num}>{c.prev ? c.prev.posts : c.prevNotRecorded ? '—' : 0}</td>
                <td style={num}>{fmtRate(c.prev?.interactionsPerPost)}</td>
                <td style={{ ...cell, fontFamily: FONT_MONO }}>{rateChange(c)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <div role="region" aria-label="Telegram messages by kind" tabIndex={0} style={{ overflowX: 'auto' }}>
        <table style={{ width: '100%', borderCollapse: 'collapse', color: 'var(--text-secondary)' }}>
          <caption style={caption}>Telegram: messages sent. A bot cannot read views or reactions on a channel, so there is no engagement column.</caption>
          <thead>
            <tr>
              <th scope="col" style={cell}>Kind</th>
              <th scope="col" style={num}>Messages {curLabel}</th>
              <th scope="col" style={num}>Messages {prevLabel}</th>
            </tr>
          </thead>
          <tbody>
            {telegram.length === 0 && <tr><td colSpan={3} style={cell}>No Telegram messages recorded in either week.</td></tr>}
            {telegram.map((c) => (
              <tr key={c.kind} data-kind={c.kind}>
                <th scope="row" style={rowHead}>{c.kind}</th>
                <td style={num}>{c.cur?.posts ?? 0}</td>
                <td style={num}>{c.prev ? c.prev.posts : c.prevNotRecorded ? 'not recorded' : 0}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      </details>

      {lastWeek && (
        <ul data-testid="social-highlights" style={{ margin: '1rem 0 0', paddingLeft: '1.1rem', fontSize: '0.75rem', color: 'var(--text-secondary)' }}>
          <PostLine label={`Best Bluesky post of ${prevLabel}`} post={lastWeek.best} />
          <PostLine label={`Worst Bluesky post of ${prevLabel}`} post={lastWeek.worst} ties={lastWeek.worstTies} />
        </ul>
      )}

      <details style={{ marginTop: '1rem', fontSize: '0.72rem', color: 'var(--text-muted)' }}>
        <summary style={{ cursor: 'pointer' }}>How this is measured</summary>
        <ul>{data.notes.map((n) => <li key={n}>{n}</li>)}</ul>
        {problems.length > 0 && <ul>{problems.map(([k, v]) => <li key={k}>{k}: {v}</li>)}</ul>}
      </details>
    </Panel>
  );
}
