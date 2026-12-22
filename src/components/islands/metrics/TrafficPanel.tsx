/**
 * /metrics/ panel: where website visitors come from and what they do. Reads
 *   public/_metrics/traffic.json   scripts/metrics/traffic.ts (metrics-daily.yml)
 * at runtime, like the other observability files. A missing file says "not
 * collected yet"; a file written without the PostHog key says "not measured"
 * and shows no numbers; a value the project does not capture is a dash.
 */
import { useState, type CSSProperties, type ReactNode } from 'react';
import type { TrafficFile, WindowKey, WindowStats, NamedCount, Depth } from '../../../../scripts/metrics/traffic-core';
import { Panel, cell, num, FONT_MONO, isStale } from './ObservabilityPanels';

/* ── Pure helpers (tested) ── */

export const CHANNEL_LABELS: Record<string, string> = {
  direct: 'Direct / no referrer',
  search: 'Search engines',
  social: 'Social networks (organic links)',
  own: 'Our own posts and feeds (utm)',
  ai: 'AI assistants',
  referral: 'Other websites',
  campaign: 'Other campaigns (utm)',
  internal: 'Own domain (reload, new tab)',
};

export const PAGE_TYPE_LABELS: Record<string, string> = {
  home: 'Home (English)',
  'locale-home': 'Home (es / fr / pt)',
  tracker: 'Tracker dashboard',
  event: 'Event page',
  entity: 'Entity page',
  briefing: 'Daily briefing',
  embed: 'Embed',
  search: 'Search',
  about: 'Methodology, about and other site pages',
  other: 'Other',
};

export const pct = (v: number | null | undefined) => (v == null ? '—' : `${Math.round(v * 100)}%`);
export const fmtNum = (v: number | null | undefined) => (v == null ? '—' : v.toLocaleString('en-US'));
export const fmtPages = (v: number | null | undefined) => (v == null ? '—' : v.toFixed(v % 1 === 0 ? 0 : 2));

/** A file is usable when it has the shape the panel reads. */
export function isTrafficFile(v: unknown): v is TrafficFile {
  if (!v || typeof v !== 'object') return false;
  const o = v as Record<string, unknown>;
  return o.version === 1 && (o.status === 'ok' || o.status === 'not-measured') && typeof o.generatedAt === 'string' && typeof o.windows === 'object'
    && (o.site === null || (typeof o.site === 'object' && o.site !== null && '7d' in o.site && '30d' in o.site));
}

/* ── Component ── */

const caption: CSSProperties = { textAlign: 'left', fontSize: '0.75rem', color: 'var(--text-muted)', paddingBottom: '0.4rem' };
const rowHead: CSSProperties = { ...cell, fontWeight: 400 };
const subhead: CSSProperties = { fontSize: '0.85rem', color: 'var(--text-primary)', margin: '1.25rem 0 0.5rem' };

function Bar({ share }: { share: number | undefined }) {
  const w = Math.max(0, Math.min(1, share ?? 0)) * 100;
  return (
    <span aria-hidden="true" style={{ display: 'inline-block', width: '100%', maxWidth: '160px', height: '8px', background: 'var(--border)', borderRadius: '4px', verticalAlign: 'middle' }}>
      <span style={{ display: 'block', width: `${w}%`, minWidth: w > 0 ? '2px' : 0, height: '100%', background: 'var(--accent-blue)', borderRadius: '4px' }} />
    </span>
  );
}

function Scroll({ label, children }: { label: string; children: ReactNode }) {
  return <div role="region" aria-label={label} tabIndex={0} style={{ overflowX: 'auto', marginBottom: '0.75rem' }}>{children}</div>;
}

/** Sessions, share (with bar) and depth per row: used for channels and entry page types. */
function DepthTable({ label, captionText, first, rows, labels }: { label: string; captionText: string; first: string; rows: (NamedCount & Depth)[]; labels: Record<string, string> }) {
  return (
    <Scroll label={label}>
      <table style={{ width: '100%', borderCollapse: 'collapse', color: 'var(--text-secondary)' }}>
        <caption style={caption}>{captionText}</caption>
        <thead>
          <tr>
            <th scope="col" style={cell}>{first}</th>
            <th scope="col" style={num}>Sessions</th>
            <th scope="col" style={cell}>Share</th>
            <th scope="col" style={num}>Pages / session (mean)</th>
            <th scope="col" style={num}>Median</th>
            <th scope="col" style={num}>Single-page</th>
          </tr>
        </thead>
        <tbody>
          {rows.length === 0 && <tr><td colSpan={6} style={cell}>No sessions in this window.</td></tr>}
          {rows.map((r) => (
            <tr key={r.name} data-row={r.name}>
              <th scope="row" style={rowHead}>{labels[r.name] ?? r.name}</th>
              <td style={num}>{fmtNum(r.sessions)}</td>
              <td style={{ ...cell, whiteSpace: 'nowrap' }}><Bar share={r.share} /> <span style={{ fontFamily: FONT_MONO }}>{pct(r.share)}</span></td>
              <td style={num}>{fmtPages(r.meanPages)}</td>
              <td style={num}>{fmtPages(r.medianPages)}</td>
              <td style={num}>{pct(r.singlePageShare)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </Scroll>
  );
}

function ListTable({ label, head, rows }: { label: string; head: [string, string]; rows: [string, string | number][] }) {
  return (
    <Scroll label={label}>
      <table style={{ width: '100%', borderCollapse: 'collapse', color: 'var(--text-secondary)' }}>
        <caption style={caption}>{label}</caption>
        <thead><tr><th scope="col" style={cell}>{head[0]}</th><th scope="col" style={num}>{head[1]}</th></tr></thead>
        <tbody>
          {rows.length === 0 && <tr><td colSpan={2} style={cell}>None.</td></tr>}
          {rows.map(([k, v]) => (
            <tr key={k}><td style={{ ...cell, fontFamily: FONT_MONO, wordBreak: 'break-all' }}>{k}</td><td style={num}>{typeof v === 'number' ? fmtNum(v) : v}</td></tr>
          ))}
        </tbody>
      </table>
    </Scroll>
  );
}

const counts = (list: NamedCount[] | null): [string, string][] => (list ?? []).map((c) => [c.name, `${fmtNum(c.sessions)} (${pct(c.share)})`]);

function WindowView({ w, file, win }: { w: WindowStats; file: TrafficFile; win: WindowKey }) {
  const tiles: [string, string, string?][] = [
    ['Sessions', fmtNum(w.sessions), `${fmtNum(w.pageviews)} pageviews`],
    ['Visitors', fmtNum(w.visitors), w.visitorsReturning == null ? 'new vs returning not measured' : `${fmtNum(w.visitorsNew)} new, ${fmtNum(w.visitorsReturning)} returning`],
    ['Pages / session', fmtPages(w.depth.meanPages), `median ${fmtPages(w.depth.medianPages)}`],
    ['Single-page sessions', pct(w.depth.singlePageShare)],
    ['Bot sessions excluded', fmtNum(w.bots.sessionsExcluded), `${fmtNum(w.bots.pageviewsWithoutSession)} pageviews without a session`],
  ];
  const range = `${file.windows[win].start} to ${file.windows[win].end} (end exclusive)`;
  return (
    <>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))', gap: '1px', background: 'var(--border)', marginBottom: '1rem' }}>
        {tiles.map(([label, value, sub]) => (
          <div key={label} style={{ background: 'var(--bg-card)', padding: '0.75rem' }}>
            <div style={{ fontFamily: FONT_MONO, fontSize: '0.75rem', letterSpacing: '0.1em', textTransform: 'uppercase', color: 'var(--text-muted)' }}>{label}</div>
            <div style={{ fontSize: '1.4rem', fontWeight: 700, color: 'var(--text-primary)' }}>{value}</div>
            {sub && <div style={{ fontSize: '0.75rem', color: 'var(--text-muted)' }}>{sub}</div>}
          </div>
        ))}
      </div>

      <DepthTable
        label="Sessions by channel"
        captionText={`Where sessions came from, ${range}: the entry pageview's referrer and utm_source. Depth shows how far each channel's visitors read.`}
        first="Channel" rows={w.channels} labels={CHANNEL_LABELS}
      />
      <details style={{ fontSize: '0.75rem', color: 'var(--text-secondary)', marginBottom: '0.75rem' }}>
        <summary style={{ cursor: 'pointer', minHeight: '24px' }}>Channels by source ({w.channelDetail.length})</summary>
        <ListTable label="Sessions by source within each channel" head={['Channel · source', 'Sessions']} rows={w.channelDetail.map((d) => [`${d.group} · ${d.name}`, d.sessions])} />
      </details>

      <details style={{ fontSize: '0.75rem', color: 'var(--text-secondary)' }}>
        <summary style={{ cursor: 'pointer', minHeight: '24px' }}>Entry pages, top trackers and pages, languages, devices and countries</summary>
      <DepthTable
        label="Sessions by entry page type"
        captionText="The kind of page each session started on."
        first="Entry page" rows={w.entryTypes} labels={PAGE_TYPE_LABELS}
      />

      <h3 style={subhead}>Top lists</h3>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 260px), 1fr))', gap: '1rem' }}>
        <ListTable label="Top entry pages" head={['Path', 'Sessions']} rows={w.topEntryPaths.map((p) => [p.path, p.sessions])} />
        <ListTable label="Top trackers (sessions that opened any of its pages; entered there)" head={['Tracker', 'Sessions']} rows={w.topTrackers.map((x) => [x.slug, `${fmtNum(x.sessions)} (${fmtNum(x.entrySessions)})`])} />
        <ListTable label="Top pages by pageviews" head={['Path', 'Pageviews']} rows={w.topPages.map((p) => [p.path, p.pageviews])} />
      </div>

      <h3 style={subhead}>Language, device and country</h3>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: '1rem' }}>
        <ListTable label="Page locale (entry path)" head={['Locale', 'Sessions']} rows={counts(w.locales)} />
        <ListTable label="Browser language" head={['Language', 'Sessions']} rows={counts(w.browserLanguages)} />
        <ListTable label="Device" head={['Device', 'Sessions']} rows={counts(w.devices)} />
        {w.countries
          ? <ListTable label="Country (GeoIP)" head={['Country', 'Sessions']} rows={counts(w.countries)} />
          : <p style={{ fontSize: '0.75rem', color: 'var(--text-muted)' }}>Country: not measured (no $geoip_country_code on events).</p>}
      </div>
      </details>
    </>
  );
}

export function TrafficPanel({ data, now = new Date() }: { data: TrafficFile | null; now?: Date }) {
  const [win, setWin] = useState<WindowKey>('7d');
  if (!data) {
    return (
      <Panel testId="traffic-panel" title="Website traffic" subtitle="Not collected yet — public/_metrics/traffic.json is written daily by the Daily Metrics workflow.">
        <span />
      </Panel>
    );
  }
  const stale = isStale(data.generatedAt, now, 48);
  const updated = `Updated ${data.generatedAt.slice(0, 16).replace('T', ' ')} UTC${stale ? ' — stale' : ''}.`;
  const problems = Object.entries(data.sources).filter(([, v]) => !v.startsWith('ok'));
  const w = data.site?.[win] ?? null;
  const btn = (k: WindowKey, label: string) => (
    <button
      key={k} type="button" aria-pressed={win === k} onClick={() => setWin(k)}
      style={{
        minHeight: '28px', minWidth: '28px', padding: '0.25rem 0.75rem', fontFamily: FONT_MONO, fontSize: '0.75rem', cursor: 'pointer',
        background: win === k ? 'var(--accent-blue)' : 'transparent', color: win === k ? 'var(--bg-primary, #000)' : 'var(--text-secondary)',
        border: '1px solid var(--accent-blue)', borderRadius: '4px',
      }}
    >{label}</button>
  );

  return (
    <Panel
      testId="traffic-panel"
      title="Website traffic"
      subtitle={data.status === 'ok'
        ? `Sessions (the visits of the chart above) from PostHog by channel, entry page and depth. ${updated} Likely automated visits are included here, and most desktop "search" visits are such; the chart above separates them. A dash is "not measured", never zero.`
        : `Not measured: ${data.reason ?? 'no PostHog numbers'}. ${updated}`}
    >
      {data.status === 'ok' && w && (
        <>
          <div role="group" aria-label="Time window" style={{ display: 'flex', gap: '0.5rem', marginBottom: '1rem' }}>
            {btn('7d', 'Last 7 days')}
            {btn('30d', 'Last 30 days')}
          </div>
          <WindowView w={w} file={data} win={win} />
        </>
      )}

      {(data.events || data.outboundClicks) && (
        <details style={{ fontSize: '0.75rem', color: 'var(--text-secondary)', marginTop: '0.75rem' }}>
          <summary style={{ cursor: 'pointer', minHeight: '24px' }}>What visitors do: custom events and outbound clicks</summary>
      {data.events && (
        <>
          <h3 style={subhead}>What visitors do (custom events)</h3>
          <ListTable label="Custom events, last 7 days / last 30 days" head={['Event', '7 d / 30 d']} rows={data.events.custom.map((e) => [e.event, `${fmtNum(e.d7)} / ${fmtNum(e.d30)}`])} />
        </>
      )}
      {data.outboundClicks && (
        <ListTable
          label={`Outbound link clicks (autocapture): ${fmtNum(data.outboundClicks.total.d7)} in 7 d, ${fmtNum(data.outboundClicks.total.d30)} in 30 d`}
          head={['Domain', '7 d / 30 d']}
          rows={data.outboundClicks.byDomain.map((d) => [d.domain, `${fmtNum(d.d7)} / ${fmtNum(d.d30)}`])}
        />
      )}
        </details>
      )}

      {data.githubRepo && (
        <details style={{ fontSize: '0.75rem', color: 'var(--text-secondary)', marginTop: '0.75rem' }}>
          <summary style={{ cursor: 'pointer', minHeight: '24px' }}>GitHub repository traffic (not the website), snapshot {data.githubRepo.snapshotDate}</summary>
          <p style={{ color: 'var(--text-muted)' }}>{data.githubRepo.label}. Views in the last 14 archived days: {fmtNum(data.githubRepo.viewsLast14d)}.</p>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 260px), 1fr))', gap: '1rem' }}>
            <ListTable label="Repository referrers (14 days)" head={['Referrer', 'Views (unique)']} rows={data.githubRepo.referrers.map((r) => [r.referrer, `${fmtNum(r.count)} (${fmtNum(r.uniques)})`])} />
            <ListTable label="Repository popular paths (14 days)" head={['Path', 'Views (unique)']} rows={data.githubRepo.paths.map((p) => [p.path, `${fmtNum(p.count)} (${fmtNum(p.uniques)})`])} />
          </div>
        </details>
      )}

      <details style={{ marginTop: '0.75rem', fontSize: '0.75rem', color: 'var(--text-muted)' }}>
        <summary style={{ cursor: 'pointer', minHeight: '24px' }}>How this is measured</summary>
        <p>{data.timezoneNote}</p>
        {data.entryMode && <p>Entry read from {data.entryMode === 'session' ? "PostHog's session entry fields (session.$entry_*)" : "the session's first $pageview in the window"}. Properties: {data.propertiesUsed.join(', ')}.</p>}
        <p>Bots excluded: {data.botRule}.</p>
        {data.truncated && <p>The session list hit its row cap: the 30-day numbers are truncated.</p>}
        {problems.length > 0 && <ul>{problems.map(([k, v]) => <li key={k}>{k}: {v}</li>)}</ul>}
        <p>Not measured: {data.notMeasured.join('; ')}.</p>
      </details>
    </Panel>
  );
}
