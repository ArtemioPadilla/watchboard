/**
 * Source of truth for the public-facing /roadmap page and the markdown
 * mirror at docs/product-roadmap.md. When you ship/start/plan an item,
 * update its status here — the Astro page reads this file at build time.
 */

export type RoadmapStatus = 'shipped' | 'in-progress' | 'planned' | 'idea' | 'dropped';
export type RoadmapArea =
  | 'performance'
  | 'growth'
  | 'content'
  | 'accessibility'
  | 'infrastructure'
  | 'analytics'
  | 'ux'
  | 'reliability';
export type RoadmapPriority = 'P0' | 'P1' | 'P2' | 'P3';
export type RoadmapEffort = 'XS' | 'S' | 'M' | 'L' | 'XL';
/**
 * Horizons, not months.
 *
 * These were `M1 — April 2026` through `M4 — Q3 2026`. Calendar labels on a
 * roadmap rot on their own schedule, and these did: by October 2026 every one
 * was in the past, the one marked "next" held work that had shipped in May, and
 * the public page was advertising a May milestone as upcoming. The honest
 * chronology lives on each item's own `date`.
 */
export type RoadmapMilestone = 'done' | 'now' | 'next' | 'later' | 'dropped';

export interface RoadmapItem {
  id: string;
  title: string;
  description: string;
  status: RoadmapStatus;
  area: RoadmapArea;
  priority: RoadmapPriority;
  effort: RoadmapEffort;
  milestone: RoadmapMilestone;
  /** Closed PRs that delivered this item. */
  prs?: number[];
  /** Other item IDs this depends on. */
  dependsOn?: string[];
  /** Date in ISO yyyy-mm-dd. For shipped: when it shipped. For others: when last updated/added. */
  date: string;
  /** Optional one-line evidence or measured outcome. */
  outcome?: string;
}

export const MILESTONES: Record<RoadmapMilestone, { label: string; window: string; theme: string }> = {
  done:  { label: 'Shipped', window: 'live in production',    theme: 'What the site does today' },
  now:   { label: 'Now',     window: 'in flight',             theme: 'Being built, or waiting on one named decision or credential' },
  next:  { label: 'Next',    window: 'committed, not started',theme: 'The queue' },
  later: { label: 'Later',   window: 'no commitment',         theme: 'Captured so it is not forgotten' },
  dropped: { label: 'Not doing', window: 'decided',        theme: 'Left out for now, with the reason' },
};

/** Display order, shared by the /roadmap board and the generated markdown. */
export const MILESTONE_ORDER: RoadmapMilestone[] = ['now', 'next', 'later', 'done', 'dropped'];

/**
 * When the roadmap was last reconciled against the repository.
 *
 * It sat at PR #135 from 7 September to 18 October while 204 PRs merged, so
 * this is now a checked value: tests/roadmap.test.ts warns once it is more
 * than 45 days old, and the weekly self-review's `roadmap-drift` dimension
 * files an issue. It is deliberately not a hard CI failure — blocking an
 * unrelated PR over a stale document is how checks get switched off.
 */
export const ROADMAP_LAST_REVIEWED = '2026-12-25';

export const AREA_META: Record<RoadmapArea, { label: string; color: string; emoji: string }> = {
  performance:    { label: 'Performance',    color: 'var(--accent-blue,   #58a6ff)', emoji: '⚡' },
  growth:         { label: 'Growth',         color: 'var(--accent-green,  #2ecc71)', emoji: '📈' },
  content:        { label: 'Content',        color: 'var(--accent-amber,  #f39c12)', emoji: '📚' },
  accessibility:  { label: 'Accessibility',  color: 'var(--accent-purple, #a371f7)', emoji: '♿' },
  infrastructure: { label: 'Infrastructure', color: 'var(--text-muted,    #8b949e)', emoji: '🛠️' },
  analytics:      { label: 'Analytics',      color: 'var(--tier-2,        #58a6ff)', emoji: '📊' },
  ux:             { label: 'UX',             color: 'var(--accent-red,    #e74c3c)', emoji: '🎨' },
  reliability:    { label: 'Reliability',    color: 'var(--tier-3,        #f39c12)', emoji: '🛡️' },
};

export const STATUS_META: Record<RoadmapStatus, { label: string; color: string; description: string }> = {
  shipped:       { label: 'Shipped',     color: 'var(--accent-green, #2ecc71)', description: 'Live in production' },
  'in-progress': { label: 'In progress', color: 'var(--accent-amber, #f39c12)', description: 'Actively being built' },
  planned:       { label: 'Planned',     color: 'var(--accent-blue,  #58a6ff)', description: 'Committed, not started' },
  idea:          { label: 'Idea',        color: 'var(--text-muted,   #8b949e)', description: 'Captured, no commitment' },
  dropped:       { label: 'Not doing',   color: 'var(--text-muted,   #8b949e)', description: 'Decided against, for now' },
};

export const ROADMAP_ITEMS: RoadmapItem[] = [
  // ─── M1 — Shipped April 2026 ───────────────────────────────────────
  {
    id: 'rm-onboarding-tour',
    title: 'Multi-step onboarding tour',
    description:
      '6-step desktop guided tour (hero → globe → sidebar → broadcast ticker → source-tier explainer → closing) and a 3-step mobile bottom-sheet, replacing the single-toast welcome. SVG-mask spotlight primitive, replayable via the ? menu.',
    status: 'shipped', area: 'ux', priority: 'P1', effort: 'L', milestone: 'done',
    prs: [122], date: '2026-04-25',
    outcome: 'New visitors learn the navigation surfaces and source-tier system without leaving the homepage',
  },
  {
    id: 'rm-defer-cesium',
    title: 'Defer Cesium parse past LCP',
    description:
      'Wrap the lazy GlobePanel import in a deferImport helper that yields to requestIdleCallback so Cesium\'s ~5s of CPU on mobile no longer competes with the homepage paint and React hydration.',
    status: 'shipped', area: 'performance', priority: 'P1', effort: 'S', milestone: 'done',
    prs: [123], date: '2026-04-26',
    outcome: 'vendor-globe long-task: 5018 ms → 178 ms (verified post-deploy)',
  },
  {
    id: 'rm-ssr-mobile-carousel',
    title: 'SSR mobile story carousel',
    description:
      'Render MobileStoryCarousel unconditionally so the LCP-critical text exists in the initial HTML; control visibility purely via CSS @media. Adds cc-mobile-tab-{live|trackers} root class to also CSS-drive the mobile sidebar (no pre-hydration flash).',
    status: 'shipped', area: 'performance', priority: 'P1', effort: 'M', milestone: 'done',
    prs: [124, 126], date: '2026-04-26',
    outcome: 'LCP-critical p.story-briefing-text element exists at first paint on mobile',
  },
  {
    id: 'rm-web-vitals',
    title: 'PostHog Web Vitals capture',
    description:
      'Enable capture_performance: { web_vitals: true } so we collect real-user LCP / INP / CLS / FCP / TTFB samples and stop relying on noisy synthetic Lighthouse runs.',
    status: 'shipped', area: 'analytics', priority: 'P1', effort: 'XS', milestone: 'done',
    prs: [125], date: '2026-04-26',
    outcome: 'Real-user perf samples flowing into PostHog → Insights → Web Vitals',
  },
  {
    id: 'rm-globe-double-spin',
    title: 'Fix globe double-spin on tracker click',
    description:
      'handleSelect was triggering two camera flights — broadcast.jumpTo() then GlobePanel\'s activeTracker useEffect. Skip the latter when broadcastMode is on.',
    status: 'shipped', area: 'ux', priority: 'P2', effort: 'XS', milestone: 'done',
    prs: [127], date: '2026-04-26',
  },
  {
    id: 'rm-docs-sync',
    title: 'Documentation sync',
    description:
      'Update CLAUDE.md, CHANGELOG.md, BACKLOG.md, posthog-setup.md to reflect the April 26 batch (onboarding, defer Cesium, SSR carousel, Web Vitals, hydration fix, globe spin fix) and register the deferred perf levers as BL-025/026/027.',
    status: 'shipped', area: 'infrastructure', priority: 'P2', effort: 'XS', milestone: 'done',
    prs: [128], date: '2026-04-26',
  },
  {
    id: 'rm-public-roadmap-page',
    title: 'Public /roadmap page',
    description:
      '33-item interactive roadmap (kanban + timeline + area filters + expandable cards) sourced from src/data/roadmap-items.ts and mirrored at docs/product-roadmap.md. Linked from About + footer.',
    status: 'shipped', area: 'growth', priority: 'P2', effort: 'M', milestone: 'done',
    prs: [129], date: '2026-04-26',
  },
  {
    id: 'rm-ci-hygiene',
    title: 'CI hygiene: action versions + nightly headroom',
    description:
      'Bump actions/checkout v4 → v5 and actions/setup-node v4 → v5 across all 14 workflow files (Node 20 deprecation 2026-06-02). Bump nightly finalize timeout-minutes 20 → 45 (Astro build + social queue was hitting the wall). Drop invalid timeout_minutes input from claude-code-action.',
    status: 'shipped', area: 'reliability', priority: 'P2', effort: 'S', milestone: 'done',
    prs: [130], date: '2026-04-27',
  },
  {
    id: 'rm-breaking-news-pipeline',
    title: 'Breaking-news pipeline redesign (light scan + per-tracker feeds + realtime + audit)',
    description:
      'Two-tier scan cadence (15-min light scan + 6h heavy scan) + per-tracker dynamic feeds (COUNTRY_FEEDS keyed by ISO codes + REGION_FEEDS + DOMAIN_FEEDS) + realtime sources (Bluesky firehose + Telegram public channels) + persistent triage audit log + public /breaking-news-audit/ page. Light scan uses deterministic keyword matching (no LLM cost); heavy scan keeps Sonnet triage. Adding a tracker auto-extends source coverage with no scan-script edits.',
    status: 'shipped', area: 'reliability', priority: 'P0', effort: 'XL', milestone: 'done',
    prs: [131], date: '2026-04-27',
    outcome:
      'Major-wire breaking news cadence: 6h → 15min. Mexican/Indian/Israeli trackers automatically pull native-language outlets. Every triage decision visible for tuning at /breaking-news-audit/.',
  },
  {
    id: 'rm-docs-sync-breaking-news',
    title: 'Docs sync — README / CHANGELOG / roadmap for the breaking-news pipeline',
    description:
      'Documents PR #131 across README (rewritten "Hourly Breaking News Scan" → two-tier flow with realtime + audit), CHANGELOG (full Added entry), product-roadmap.md (M1 shipped table + outcomes), and src/data/roadmap-items.ts (so the live /roadmap page stat counters and Kanban view include #132).',
    status: 'shipped', area: 'infrastructure', priority: 'P2', effort: 'XS', milestone: 'done',
    prs: [132], date: '2026-04-27',
  },
  {
    id: 'rm-freshness-badge',
    title: 'Consolidated freshness indicator (Header + audit page)',
    description:
      'Replaces Header.astro\'s vanilla-JS freshness span with a typed, SSR-safe React island (FreshnessBadge) that ticks every 60s and emits the static date during SSR to avoid React #418 hydration errors. Same strings, classes, and 30h staleness threshold as before. The audit page (/breaking-news-audit/) now also surfaces "Last scan: X ago" with tighter thresholds (1h fresh / 6h stale) since the light scan runs every 15 min. Implements the freshness slice of the long-pending data-freshness-indicators spec (P0, approved 2026-03-04).',
    status: 'shipped', area: 'ux', priority: 'P1', effort: 'S', milestone: 'done',
    prs: [133], date: '2026-04-27',
    outcome:
      '~38 lines of vanilla DOM mutation deleted. 9 unit tests lock down classifyFreshness boundaries + formatAgo buckets. Locale-aware "unknown" copy (en/es/fr/pt). Reusable for future pages that need at-a-glance freshness.',
  },
  {
    id: 'rm-docs-sync-freshness',
    title: 'Docs sync — extensive sync for #133 (freshness) + #132',
    description:
      'README, CHANGELOG, product-roadmap.md, CLAUDE.md, and src/data/roadmap-items.ts updated so that documentation, the live /roadmap page stat counters, and the Kanban view all reflect PR #132 and #133 (freshness consolidation). Mirrors the FreshnessBadge React island into the islands catalog; documents TriageLogBoard\'s "Last scan:" mount.',
    status: 'shipped', area: 'infrastructure', priority: 'P2', effort: 'XS', milestone: 'done',
    prs: [134], date: '2026-04-28',
  },
  {
    id: 'rm-light-scan-pending-fix',
    title: 'Light-scan high-score hits now reach tracker data',
    description:
      'Two bugs in the breaking-news pipeline silently swallowed every queued candidate. (1) hourly-light-scan.ts routed score ≥ 0.85 only to Telegram + audit log, never to pending-candidates.json — so the AI-triage heavy scan (which is what writes tracker JSON) never saw the candidate. The CJNG El Jardinero detention was the canary: detected 2× at 0.87 on 2026-04-27, posted to Telegram, but mencho-cjng/data/events/* unchanged. (2) hourly-scan.ts deduped pending entries against state.seen — but every pending URL was guaranteed to be in state.seen by the time the heavy scan ran, so all of them were filtered out. Fix: high-score branch also pushes to pending; pending-promotion extracted into testable helper that dedups only against the in-flight batch. 4 new unit tests, [hourly-scan] promoted N log line for observability.',
    status: 'shipped', area: 'reliability', priority: 'P0', effort: 'S', milestone: 'done',
    prs: [135], date: '2026-04-28',
    outcome:
      'Closes the alert→triage→data-update loop the original two-tier redesign assumed but never wired. High-confidence breaking news now lands in tracker events files within ~6 h instead of being lost.',
  },

  // ─── M2 — May 2026: Real-user perf + growth ─────────────────────────
  {
    id: 'rm-cloudflare-pages',
    title: 'Move from GitHub Pages to Cloudflare Pages',
    description:
      'Measured on 2026-10-19: about 100 ms of median TTFB to win, mostly in Europe (docs/perf-where-the-time-goes.md).',
    status: 'dropped', area: 'infrastructure', priority: 'P2', effort: 'S', milestone: 'dropped',
    date: '2026-12-25',
    outcome:
      'Not for now: the measured gain is too small for a move of host.',
  },
  {
    id: 'rm-cut-html-payload',
    title: 'Cut homepage HTML payload',
    description:
      'The home page used to serialise every topic into its HTML. It now opens with the edition of the day as plain HTML, carries no React island, and the map has a page of its own.',
    status: 'shipped', area: 'performance', priority: 'P1', effort: 'M', milestone: 'done',
    prs: [778, 825], date: '2026-12-24',
    outcome:
      'scripts/ci/page-weight.ts holds the home page under 90 KB gzipped and 12 KB of scripts in build-check.yml (it was 168 KB gzipped on 2026-10-19)',
  },
  {
    id: 'rm-og-meta-tags',
    title: 'OG meta tags / social sharing',
    description:
      'Twitter/X card previews + Open Graph tags per tracker so shared links render with hero image, headline, and tier-color accent. Highest effort-to-impact for organic reach.',
    status: 'shipped', area: 'growth', priority: 'P1', effort: 'S', milestone: 'done',
    prs: [288],
    date: '2026-04-26',
    outcome:
      'og:image and twitter:card per page in BaseLayout.astro, generated by src/pages/og/[tracker].png.ts and og-card.png.ts',
  },
  {
    id: 'rm-globe-cta',
    title: 'A way into the map and the 3D globe',
    description:
      'The map was the lower half of the home page and the globe was hard to find from the main entry.',
    status: 'shipped', area: 'ux', priority: 'P1', effort: 'XS', milestone: 'done',
    prs: [824], date: '2026-12-24',
    outcome:
      'Map is in the site menu of every page, the home page has a picture of the map that leads to /map/, and a topic with places to show links its 3D globe under its map',
  },
  {
    id: 'rm-error-boundaries',
    title: 'React error boundaries on all islands',
    description:
      'Every island mounted directly from a page or layout is wrapped in IslandErrorBoundary, so a runtime failure shows a named fallback instead of blanking its region. The two left out are deliberate: FreshnessBadge is a 20-pixel pill where a card-sized error notice would be worse than the pill disappearing, and IntelMapLoader only mounts IntelMap, which is wrapped already. DegradedSources takes a null fallback — it renders nothing when every source is healthy, so an error card there would announce a problem the reader cannot act on, in the one component whose job is reporting problems.',
    status: 'shipped', area: 'reliability', priority: 'P1', effort: 'S', milestone: 'done',
    prs: [344],
    date: '2026-04-26',
    outcome:
      '7 of 20 island files carried a boundary before this; 16 do now, covering every page-level mount. The title used to say "all islands", which was never the right criterion.',

  },
  {
    id: 'rm-data-freshness',
    title: 'Per-section dates',
    description:
      'Readers can see how recent each block of a topic is.',
    status: 'shipped', area: 'ux', priority: 'P0', effort: 'S', milestone: 'done',
    date: '2026-12-22',
    outcome:
      'Figures, casualty rows and economy cards show their own date (amber when old), events and military entries are dated, and the top of the page says when the topic was last updated. The who-is-who list has no check date of its own',
  },

  // ─── M3 — June 2026: Search + retention ─────────────────────────────
  {
    id: 'rm-search-filter',
    title: 'Cross-tracker search & filter',
    description:
      'Full-text search across every tracker and its events, with a client-side filter as a fallback when the index is unavailable. The ADR on cross-island state turned out to be unnecessary: the page is self-contained, which is also what ADR-0001 concluded for shareable view state.',
    status: 'shipped', area: 'ux', priority: 'P1', effort: 'XL', milestone: 'done',
    date: '2026-04-26', dependsOn: ['rm-data-freshness'],
    outcome:
      'Live at /search/ — Pagefind UI over the built site, indexed by the postbuild step, with a client-side tracker filter as fallback',
  },
  {
    id: 'rm-what-changed-today',
    title: '"What changed today" view',
    description:
      'Diff/changelog view for returning users showing what updated since their last visit. Uses daily event partitions + localStorage last-visit timestamp. Primary retention driver for a live tracker.',
    status: 'shipped', area: 'growth', priority: 'P1', effort: 'M', milestone: 'done',
    date: '2026-04-26',
    outcome:
      'Live at /briefing/{date}/ — per-day cross-tracker summary pages with provenance badges per digest',
  },
  {
    id: 'rm-shareable-deeplinks',
    title: 'Shareable deep links',
    description:
      'URL parameters for camera, zoom, layers, date, event and selected tracker so a link reopens the exact view on the globe, the 2D map and the homepage. Island-local per ADR-0001 (docs/adr/0001-url-view-state-is-island-local.md), so it no longer waits for cross-island search state.',
    status: 'shipped', area: 'growth', priority: 'P2', effort: 'S', milestone: 'done',
    prs: [269],
    date: '2026-09-07',
    outcome:
      'src/lib/view-state.ts is the one URL format for every surface; ADR-0001 records why it stayed island-local, so no cross-island state library was needed',
  },
  {
    id: 'rm-tree-shake-cesium',
    title: 'Reduce the Cesium bundle',
    description:
      'Cesium is loaded only by the 3D globe, after the page has painted.',
    status: 'dropped', area: 'performance', priority: 'P2', effort: 'L', milestone: 'dropped',
    date: '2026-12-25',
    outcome:
      'Not for now: it is already out of the way of opening a page.',
  },
  {
    id: 'rm-zod-ci-validation',
    title: 'Zod validation in CI workflow',
    description:
      'Nightly update workflow only runs JSON.parse(), not Zod schema checks. Schema-valid-but-corrupt data can break the build. Run Zod validation inside the update script before writing to disk.',
    status: 'shipped', area: 'reliability', priority: 'P0', effort: 'S', milestone: 'done',
    prs: [144, 214],
    date: '2026-04-26',
    outcome:
      'The nightly validates JSON and Zod, dispatches a fix agent on failure, re-validates, and gates on a build before committing; the vitest suite now runs on every PR',
  },
  {
    id: 'rm-build-fail-alerts',
    title: 'Build / nightly failure alerting',
    description:
      'Notify the maintainer when the nightly update or deploy fails so the site does not silently serve stale data for days.',
    status: 'shipped', area: 'reliability', priority: 'P0', effort: 'S', milestone: 'done',
    prs: [168, 170, 174, 175, 219],
    date: '2026-04-26',
    outcome:
      'Daily credential canary, a freshness alarm that judges each tracker against its own cadence, and ops alerts routed to the private chat with a guard against the public channel',
  },
  {
    id: 'rm-csp',
    title: 'Content Security Policy',
    description:
      'CSP meta tag allowlisting Cesium Ion, Carto, OpenSky, USGS, Open-Meteo, PostHog, Cloudflare. Defense in depth for AI-generated content.',
    status: 'shipped', area: 'reliability', priority: 'P2', effort: 'S', milestone: 'done',
    prs: [190, 196, 199, 218, 250, 322],
    date: '2026-04-26',
    outcome:
      'Enforced, with per-page SHA-256 hashes replacing \'unsafe-inline\' at postbuild and violations reported to PostHog — because report-uri is ignored in a meta element and Pages serves no CSP header',
  },

  // ─── M4 — Q3 2026: Accessibility + content depth ─────────────────────
  {
    id: 'rm-a11y-audit',
    title: 'Accessibility audit (WCAG)',
    description:
      'Keyboard paths on maps and panels, names and contrast, reduced motion, and a gate so what was fixed stays fixed.',
    status: 'shipped', area: 'accessibility', priority: 'P1', effort: 'L', milestone: 'done',
    prs: [536, 550], date: '2026-12-22',
    outcome:
      'e2e/a11y-axe.spec.ts (axe, WCAG 2.2 AA) fails on any new violation, e2e/a11y-keyboard.spec.ts checks what axe cannot; one known violation stays in the baseline (the scrolling ticker of the map)',
  },
  {
    id: 'rm-india-china-russia',
    title: 'Country trackers — India / China / Russia / Iran / Turkey / Saudi',
    description:
      'Tier 1 country trackers from tracker-roadmap.md. Each ships with full historical eras (e.g. Achaemenid Empire → Pezeshkian for Iran), maps, KPIs, claims, and political grids.',
    status: 'shipped', area: 'content', priority: 'P0', effort: 'XL', milestone: 'done',
    date: '2026-04-26',
    outcome:
      '125 active trackers including India, China, Russia, Iran, Turkey and Saudi Arabia; new ones take ~25 minutes via the init-tracker workflow',
  },
  {
    id: 'rm-data-export',
    title: 'Data export (CSV / JSON)',
    description:
      'Take a topic away as a spreadsheet.',
    status: 'shipped', area: 'growth', priority: 'P2', effort: 'S', milestone: 'done',
    prs: [825], date: '2026-12-24',
    outcome:
      'Every topic offers its figures and its events as CSV (src/lib/topic-files.ts) and links the JSON files and their terms at /api/',
  },
  {
    id: 'rm-bundle-analysis',
    title: 'Page weight limit in CI',
    description:
      'A change that makes pages heavy is caught before it is merged.',
    status: 'shipped', area: 'infrastructure', priority: 'P2', effort: 'S', milestone: 'done',
    prs: [825], date: '2026-12-24',
    outcome:
      'build-check.yml runs scripts/ci/page-weight.ts: a ceiling on the compressed HTML and scripts of each kind of page. No bundle visualiser or Lighthouse budget was added',
  },
  {
    id: 'rm-rss-feed-improvement',
    title: 'Per-tracker RSS / Atom feed redesign',
    description:
      'Per-tracker /feed.xml via @astrojs/rss with proper XML encoding for AI-generated content. Existing feeds work but lack rich item bodies.',
    status: 'shipped', area: 'growth', priority: 'P2', effort: 'S', milestone: 'done',
    prs: [188, 189],
    date: '2026-04-26',
    outcome:
      'Global, breaking, light-scan and per-tracker feeds, with an HTML index, a JSON list and an OPML bundle all discovered automatically from each endpoint\'s feedMeta export',
  },

  {
    id: 'rm-compare-page',
    title: 'Compare topics side by side',
    description:
      'Put two or more topics next to each other.',
    status: 'shipped', area: 'ux', priority: 'P3', effort: 'M', milestone: 'done',
    prs: [829], date: '2026-12-24',
    outcome:
      'On /map/, the compare panel (ComparePanel.tsx) sets topics side by side by what all of them have. It is a panel of the map, not a /compare address',
  },
  {
    id: 'rm-on-this-day',
    title: '"On This Day" view',
    description:
      'A daily view across the events of every topic by their anniversary.',
    status: 'dropped', area: 'content', priority: 'P3', effort: 'M', milestone: 'dropped',
    date: '2026-12-25',
    outcome:
      'Not for now.',
  },
  {
    id: 'rm-migration-corridors',
    title: 'Migration corridors globe layer',
    description:
      'Lines on the globe between linked migration topics.',
    status: 'dropped', area: 'content', priority: 'P3', effort: 'M', milestone: 'dropped',
    date: '2026-12-25',
    outcome:
      'Not for now.',
  },
  {
    id: 'rm-tracker-subscriptions',
    title: 'Per-topic alerts',
    description:
      'Hear about one topic when it moves.',
    status: 'shipped', area: 'growth', priority: 'P3', effort: 'S', milestone: 'done',
    date: '2026-12-22',
    outcome:
      'Web push per topic and a follow list are live; the newsletter is by domain. Per-topic email and Telegram were not built',
  },
  {
    id: 'rm-embed-widgets',
    title: 'Embeddable mini-trackers',
    description:
      'iframe-able mini-trackers for partner sites (newsrooms, NGOs). Needs a CSP-friendly embed mode and a per-embed analytics signal.',
    status: 'shipped', area: 'growth', priority: 'P3', effort: 'L', milestone: 'done',
    date: '2026-04-26',
    outcome:
      'Live at /embed/{tracker}/',
  },
  {
    id: 'rm-print-view',
    title: 'Print-friendly view',
    description:
      'Print any page, or save it as a PDF.',
    status: 'shipped', area: 'ux', priority: 'P3', effort: 'S', milestone: 'done',
    prs: [825], date: '2026-12-24',
    outcome:
      'src/styles/print.css on every page; a topic has a Print button and writes its chapters out on paper',
  },
  {
    id: 'rm-e2e-tests',
    title: 'E2E smoke tests (Playwright)',
    description:
      'Playwright on every pull request, covering the shareable-view surfaces, the globe and map, the dossier, alerts, interests, the mobile layout, /search and /roadmap. Flakes get fixed by finding the race — a hydration wait, a disabled camera, a retried interaction — never by raising a timeout. A dispatch-only single-spec workflow (#357) exists for the case a broad failure stops Playwright reaching the summary where it prints the errors, which is how six cancelled runs on the astro 7 branch produced durations and no reasons.',
    status: 'shipped', area: 'reliability', priority: 'P3', effort: 'M', milestone: 'done',
    prs: [214, 334, 340, 341, 343, 357],
    date: '2026-04-26',
    outcome:
      'A coverage test asserts every spec is run by the workflow, so a spec cannot exist without running — the defect that started this, 225 tests nothing executed.',
  },
  {
    id: 'rm-event-partition-scaling',
    title: 'Split the event files further',
    description:
      'Daily event files grow with time; the idea was to move to paginated content collections.',
    status: 'dropped', area: 'infrastructure', priority: 'P3', effort: 'M', milestone: 'dropped',
    date: '2026-12-25',
    outcome:
      'Not for now: the daily partitions still do the job.',
  },

  // ─── Shipped between the last roadmap sync (#135) and 2026-10-18 ─────
  // 204 PRs landed in this window with no roadmap entry. Grouped by the
  // thing they built rather than one row per PR.
  {
    id: 'rm-daily-video',
    title: 'Daily intelligence brief video',
    description:
      'A 30s vertical 1080×1920 brief rendered nightly with Remotion and posted to Telegram and Bluesky: breaking and progress cuts, a canvas globe, per-tracker slides, escalation-ranked selection, and a /videos archive page fed by video/state/daily-log.json. All typography and motion values live in slide-style.ts so Studio preview and production render identically.',
    status: 'shipped', area: 'growth', priority: 'P1', effort: 'XL', milestone: 'done',
    prs: [194, 227, 228, 229, 232, 301], date: '2026-10-18',
    outcome: 'Publishes unattended every night to Telegram and Bluesky, in English and Spanish; /videos/ plays them on the site',
  },
  {
    id: 'rm-video-narration',
    title: 'Spoken narration in two languages, news first',
    description:
      'ElevenLabs narration (replacing AWS Polly) mixed under the music in English and Spanish. The script now speaks up to three real headlines from breaking.json and says the brand exactly once, at the end; the earlier version opened with the brand and read tracker names instead of news. A missing API key ships the video silent with a warning rather than failing the render.',
    status: 'shipped', area: 'growth', priority: 'P2', effort: 'M', milestone: 'done',
    prs: [301, 333], date: '2026-10-18',
    outcome: 'Verified in production: 331 characters EN / 324 ES, three headlines, one brand mention at the end',
  },
  {
    id: 'rm-social-command-center',
    title: 'Social Command Center',
    description:
      'AI-curated posting queue with a judge (score, verdict, fact checks against tracker data), a $1/month budget, four daily slots, and a /social/ dashboard for approving or rejecting each entry. One voice and eight data-derived tweet types; hot takes and memes were removed after the April 2026 X suspension. Bluesky and X share one queue through per-platform state.',
    status: 'shipped', area: 'growth', priority: 'P1', effort: 'XL', milestone: 'done',
    prs: [166, 233, 306, 307], date: '2026-10-18',
  },
  {
    id: 'rm-social-proposal-alerts',
    title: 'Approval alerts for the social queue',
    description:
      'Every queue entry waiting on a human is announced once in the private ops chat with its type, tracker, judge score and verdict, the judge comment, a fact-check summary, its slot and a link to /social/. A failed send records nothing, so the next run retries rather than losing the proposal.',
    status: 'shipped', area: 'growth', priority: 'P1', effort: 'S', milestone: 'done',
    prs: [338], date: '2026-10-18',
    outcome: 'Measured before it existed: 0 posts a day reached X while 1-5 proposals a day waited unseen in the queue',
  },
  {
    id: 'rm-light-scan-hardening',
    title: 'Breaking-news scan hardening',
    description:
      'The two-tier scan kept losing work in ways that reported success: the pending queue sat in public/, duplicates slipped past the 0.6 ratio, state stopped committing, scores routed without substance, pushes conflicted, schema slips were discarded wholesale, and an agent out of turns threw away completed data. Each one is now a named fix with a test.',
    status: 'shipped', area: 'reliability', priority: 'P0', effort: 'L', milestone: 'done',
    prs: [154, 155, 211, 213, 215, 296, 319, 321, 323], date: '2026-10-18',
    outcome: 'Hourly Breaking News Scan failure rate 26% → 0 over three days',
  },
  {
    id: 'rm-observability',
    title: 'Credential canary, freshness alarm and alert routing',
    description:
      'A revoked token took seven workflows down for two weeks unnoticed. A daily canary now checks Telegram, Bluesky, Claude OAuth and PostHog liveness; a freshness alarm judges each tracker against its own cadence; and every infrastructure alert goes to the private ops chat, never the public channel, with a guard that refuses when the two ids match.',
    status: 'shipped', area: 'reliability', priority: 'P0', effort: 'M', milestone: 'done',
    prs: [168, 170, 174, 175, 187, 219, 289, 310], date: '2026-10-18',
  },
  {
    id: 'rm-self-hosting',
    title: 'Self-hosting: Docker image, GHCR publish, generated nginx headers',
    description:
      'Multi-stage Dockerfile (node build → nginx serving dist/ as a non-root user), docker-compose with CasaOS metadata, headers-to-nginx.ts so public/_headers is declared once, a smoke test that verifies routes and CORS/CSP headers on the running container, and a generated environment-variable table that CI checks against the code.',
    status: 'shipped', area: 'infrastructure', priority: 'P2', effort: 'L', milestone: 'done',
    prs: [270, 279, 280, 366], date: '2026-10-19',
    outcome:
      'A self-hosted instance had no PWA until #366. The page unregistered foreign service workers with `!reg.scope.includes(\'watchboard.dev\')` — the production hostname, hard-coded, in a project that ships an image for other people to run. On any other host every registration looked foreign, so the page unregistered its own worker on each load and lost offline support and push. Measured in a browser: the registered worker was `http://localhost:4321/` and the old predicate would have removed exactly that one.',
  },
  {
    id: 'rm-live-source-cache',
    title: 'One cache in front of every live feed, with visible status',
    description:
      'A shared TTL cache with in-flight dedupe, stale-on-error (last good data kept and reported as stale or rate-limited), 429 backoff on its own counter and a hard entry cap, plus a live-layer registry whose test fails CI when a feed host is missing from connect-src. Every globe and map hook exposes status, updatedAt and error, and source status chips surface degraded layers to the reader.',
    status: 'shipped', area: 'reliability', priority: 'P1', effort: 'L', milestone: 'done',
    prs: [268, 271, 272], date: '2026-10-18',
    outcome: 'A hook that swallows a failure is now a bug with a name: docs/silent-failure-patterns.md',
  },
  {
    id: 'rm-place-dossier',
    title: 'Place dossier on right-click',
    description:
      'Right-click or long-press anywhere on the globe, the 2D map or the homepage globe composes a dossier from Nominatim reverse geocoding, Wikidata country facts, a Wikipedia summary, the trackers covering that country and the events near the point. Every provider failure is isolated and named in a degraded list instead of hiding the panel.',
    status: 'shipped', area: 'ux', priority: 'P1', effort: 'XL', milestone: 'done',
    prs: [273], date: '2026-10-18',
  },
  {
    id: 'rm-geo-layers',
    title: 'Provenance-stamped geo layers',
    description:
      'DeepStateMAP frontlines (licence-gated), GDACS disaster alerts that also enter the pipeline as geo-tagged candidates, and curated static GeoJSON for nuclear plants, submarine cables and chokepoints — each with a provenance record and a licence file. Trackers opt in per layer; /sources/ lists everything from the registries.',
    status: 'shipped', area: 'content', priority: 'P1', effort: 'L', milestone: 'done',
    prs: [274], date: '2026-10-18',
  },
  {
    id: 'rm-gazetteer',
    title: 'Gazetteer geoparsing for scan candidates',
    description:
      'Every map-point label, tracker centre and country alias becomes a gazetteer entry (~5.4k) rebuilt at the start of each light scan. Candidate titles are geoparsed longest-match-first with stopword, common-word and non-place lists, so alerts carry coordinates and the homepage globe can show unverified candidates as dotted pins that disappear once a real event cites the same URL.',
    status: 'shipped', area: 'content', priority: 'P2', effort: 'L', milestone: 'done',
    prs: [276], date: '2026-10-18',
  },
  {
    id: 'rm-activity-index',
    title: 'Activity index with declared weights',
    description:
      'A 0-100 activity score per tracker computed from real data — events in the window, breaking flag, digest freshness, sections updated, KPI deltas, mean source tier — where every factor reports its value and contribution so a badge can say why. Live trackers use a 7-day window, historical ones twice their update interval. Consumed by the homepage, the sidebar sort, the public API, the MCP server and the video scorer.',
    status: 'shipped', area: 'ux', priority: 'P2', effort: 'L', milestone: 'done',
    prs: [277], date: '2026-10-18',
  },
  {
    id: 'rm-provenance-honesty',
    title: 'Provenance badges, degraded sources and thumbnail fingerprints',
    description:
      'Digests and tracker meta carry a provenance record (AI with model and date, editorial, or "no provenance recorded" — shown, never hidden). A collapsed block under the KPI strip lists live layers that are stale or erroring and digest gaps of three days or more. Media thumbnails carry a hash, ETag and length, and a nightly probe marks a changed one suspect so every surface degrades to the next fallback instead of pairing a confident caption with a photo nobody has seen.',
    status: 'shipped', area: 'reliability', priority: 'P1', effort: 'L', milestone: 'done',
    prs: [275], date: '2026-10-18',
  },
  {
    id: 'rm-radio-layers',
    title: 'Radio towers and stations, click to listen',
    description:
      'Transmitter and station layers for 22 conflict trackers plus a worldwide homepage layer, with per-country refresh, bounded and visible staleness, SVG icons and a visible failure state rather than an empty map.',
    status: 'shipped', area: 'content', priority: 'P2', effort: 'L', milestone: 'done',
    prs: [287, 290, 291, 293], date: '2026-10-18',
  },
  {
    id: 'rm-interests-relevance',
    title: 'Declared interests and relevance ranking',
    description:
      'Visitors declare domain and region interests that boost homepage relevance below an explicit follow, with an interests band in the sidebar, a one-time nudge for visitors who have set none, and a documented ranking design. Relevance is explicitly not freshness: activity and breaking outweigh recency, pinned by a unit test.',
    status: 'shipped', area: 'ux', priority: 'P2', effort: 'L', milestone: 'done',
    prs: [292, 294, 308], date: '2026-10-18',
  },
  {
    id: 'rm-i18n',
    title: 'Spanish, French and Portuguese locales',
    description:
      'Locale roots, translated UI strings and locale-aware freshness copy across the site, after a pass that restored twelve stripped diacritics and fixed locale roots that returned 404 while the homepage advertised 48 trackers it could not reach.',
    status: 'shipped', area: 'growth', priority: 'P2', effort: 'L', milestone: 'done',
    prs: [217, 245], date: '2026-10-18',
  },
  {
    id: 'rm-scout-lifecycle',
    title: 'Tracker scout and lifecycle',
    description:
      'A weekly scout proposes new trackers as labelled issues, deduped by the event and by what existing trackers actually cover rather than by slug, with a 60-day closure that keeps the backlog bounded and fails loudly if it cannot close. Labels are created rather than silently dropped, and the turn budget and structured output were fixed after the issue-creation step failed at runtime.',
    status: 'shipped', area: 'infrastructure', priority: 'P2', effort: 'L', milestone: 'done',
    prs: [165, 176, 202, 225, 320, 332, 339], date: '2026-10-18',
    outcome: 'Backlog arrival ~2/week against a 60-66 day lifetime, so it settles near 15-20 open instead of growing',
  },
  {
    id: 'rm-self-review',
    title: 'Weekly self-review with a retirement path',
    description:
      'One dimension per week by rotation, each traceable to a real defect in this repo, filing at most a few verified findings as issues and retiring findings whose cited file is gone before it analyses anything. Zero findings is a valid result. The first dry run proved the step could never authenticate and the job still reported success.',
    status: 'shipped', area: 'infrastructure', priority: 'P2', effort: 'M', milestone: 'done',
    prs: [330, 335], date: '2026-10-18',
  },
  {
    id: 'rm-type-ratchet',
    title: 'Type-check gate as a ratchet',
    description:
      'npm run build never type-checked and astro check runs out of memory on this project, so nothing in CI had ever looked at the types while CLAUDE.md claimed otherwise. tsc now runs in the Tests workflow against a baseline of the 56 pre-existing errors and fails on anything new; the count can shrink and never grow.',
    status: 'shipped', area: 'infrastructure', priority: 'P1', effort: 'M', milestone: 'done',
    prs: [337], date: '2026-10-18',
    outcome: 'Caught a real latent error on its first three runs: JSX.Element resolving only on machines where another dependency declared it',
  },
  {
    id: 'rm-secrets-runbook',
    title: 'Secrets and variables runbook',
    description:
      'Every secret and repository variable the workflows read, what breaks without each one, which are configured, and the rule that a missing secret is an empty string rather than an error — so a step goes green having done nothing. Written after discovering all eight repository variables were unset, which is why several features looked broken.',
    status: 'shipped', area: 'infrastructure', priority: 'P1', effort: 'S', milestone: 'done',
    prs: [327, 369], date: '2026-10-19',
    outcome:
      'Every secret and variable the workflows read has a row with what breaks without it.',
  },
  {
    id: 'rm-model-single-source',
    title: 'One place decides the model',
    description:
      'The model id had drifted across seven call sites, including a generation-old pin in the workflow with the worst failure history. A single variable with a current default now decides, overridable without a commit.',
    status: 'shipped', area: 'infrastructure', priority: 'P2', effort: 'S', milestone: 'done',
    prs: [324], date: '2026-10-18',
  },
  {
    id: 'rm-metrics-dashboard',
    title: 'Ingestion metrics dashboard',
    description:
      'Per-run JSON written by the nightly finalize phase and served as static assets, with a status page showing an uptime calendar, per-tracker health, an expandable run log and an error trend. Fetched at runtime so metrics from runs after the last deploy are still visible.',
    status: 'shipped', area: 'reliability', priority: 'P1', effort: 'M', milestone: 'done',
    date: '2026-10-18',
    outcome: 'Live at /metrics/ — src/components/islands/MetricsDashboard.tsx, public/_metrics/',
  },
  {
    id: 'rm-vote-page',
    title: 'Community vote on the tracker backlog',
    description:
      'Tier 2-4 backlog candidates with a pre-filled GitHub issue per candidate, a nightly tally that counts unique accounts across the author, reactions and +1 comments, and a graduation issue opened when a candidate first crosses the threshold.',
    status: 'shipped', area: 'growth', priority: 'P2', effort: 'M', milestone: 'done',
    date: '2026-10-18',
    outcome: 'Live at /vote/ — src/pages/vote.astro, .github/workflows/tally-tracker-votes.yml',
  },
  {
    id: 'rm-agent-surfaces',
    title: 'Machine-readable surfaces for agents',
    description:
      'A public JSON API, an MCP server, a /skill page describing how an agent should use the site, a feed index in HTML, JSON and OPML discovered automatically from each endpoint, and embeddable per-tracker pages.',
    status: 'shipped', area: 'growth', priority: 'P2', effort: 'L', milestone: 'done',
    date: '2026-10-18',
    outcome: 'Live at /api/, /skill/, /feeds/, /feeds.json, /feeds.opml and /embed/{tracker}/',
  },

  {
    id: 'rm-inline-script-data',
    title: 'Keep data-derived strings out of inline scripts',
    description:
      'Astro 5.18 has an XSS in `define:vars` from incomplete `</script>` sanitisation. Four of the five uses here pass only build-time values; the fifth put every tracker name and tag — written by the init-tracker agent from an operator-supplied topic — into an inline script body on /search. The list now rides in a data attribute, where escaping is not script context, and an e2e test asserts no tracker name appears inside a script element. The dead eleven-host image allowlist went at the same time.',
    status: 'shipped', area: 'reliability', priority: 'P1', effort: 'S', milestone: 'done',
    prs: [340], date: '2026-10-18',
    outcome:
      'Control: the new test fails against the unfixed page, naming the leaked tracker titles',
  },

  {
    id: 'rm-narration-sync',
    title: 'The daily brief\'s voice: silent on Telegram, and out of step with the picture',
    description:
      'Three faults in one feature. The public Telegram channel was sent the base render every night while Bluesky and Meta got the narrated cut — an asymmetry between two otherwise identical workflow jobs, with a comment claiming it was deliberate. The script was written to a fixed 420-character budget "because the brief is ~30s" when the render is 23.06 s, so the voice ran about 6.5 s long: it drifted behind the slides it was describing and `amix duration=first` truncated the closing brand line that #333 had just moved to the end. And the mix started the voice at frame 0, about 3 s ahead of every slide, although Video.tsx had wrapped its own narration in `<Sequence from={INTRO_FRAMES}>` all along — that path only runs when a narration file exists at render time, which in CI it never does. The budget is now derived from the duration the workflow ffprobes off the rendered MP4, over the window after the intro, and the voice is delayed into place; `VIDEO_CUT=hook` at 18.05 s is covered without another constant.',
    status: 'shipped', area: 'growth', priority: 'P1', effort: 'S', milestone: 'done',
    prs: [359], date: '2026-10-19',
    outcome:
      'Measured, not assumed, with the production filter over the real render. Overrun: a 29.6 s stand-in leaves its last 1.5 s at exactly the halved music floor (-34.1 dB against -28.2 dB of music alone) — none of the narration survives; the 20.7 s version sits 8 dB above it. Alignment: with the delay applied, the intro window stays at the music floor (-38 dB), the first slide carries the voice (-27.2 dB), the closing line lands inside the video (-26.4 dB) and the last second is clean (-43.5 dB). The cost is one headline at 23 s — three plus the call to action need about 20.5 s and the window after the intro is 20.06 s. The merge step now ffprobes its own output for an audio stream, because an amix that produced none still exits 0.',
  },

  {
    id: 'rm-x-restart',
    title: 'X posting',
    description:
      'Posting to X again after the April suspension, under stricter rules.',
    status: 'shipped', area: 'growth', priority: 'P1', effort: 'S', milestone: 'done',
    prs: [226, 306, 338], date: '2026-12-20', dependsOn: ['rm-social-proposal-alerts'],
    outcome:
      'Human approvals, and the judge approvals under scripts/lib/x-rules.ts, at most 3 a day. Paused until 2027-01-01 by the monthly spend cap of the X API',
  },
  {
    id: 'rm-video-publishing',
    title: 'Instagram, Facebook and YouTube video',
    description:
      'Publishing the videos to these three as well. The videos already go to Telegram and Bluesky; the Instagram and Facebook adapters stay written and switched off, YouTube is a stub.',
    status: 'dropped', area: 'growth', priority: 'P1', effort: 'M', milestone: 'dropped',
    prs: [306, 325, 350, 356], date: '2026-12-25',
    outcome:
      'Not for now: it needs accounts and credentials the owner has chosen not to set up.',
  },

  {
    id: 'rm-astro-7',
    title: 'Migrate astro 5 → 7',
    description:
      'Investigated to the end and the premise did not survive it. The wall was four separate things, three of them in this repo own harness: a comment terminator inside a JSX comment that 500d every page (fixed on main, #348); astro 7 daemonising `astro dev` on some machines and not others; a readiness poll that aborted at 2 s and so cancelled the 28 s cold compile it was waiting for; and one real config gap — `react-dom/client` is CommonJS and astro 7 Rolldown optimiser does not pre-bundle it when the only reference is an island dynamic import, so `createRoot` was missing and every island threw on hydrate. The site served perfect SSR HTML and no JavaScript ever took over. One line of `optimizeDeps.include` fixes it. Two earlier claims recorded here were wrong and are withdrawn: the e2e suite was never slow (it was failing), and nested zod 4 adds no type errors at all.',
    status: 'shipped', area: 'infrastructure', priority: 'P2', effort: 'L', milestone: 'done',
    prs: [348, 354, 355, 358],
    date: '2026-10-19', dependsOn: ['rm-type-ratchet'],
    outcome: 'Merged on astro 7.0 with the full suite green, playwright included: 20+ specs that had reported "element(s) not found" were islands that never hydrated, not markup that had moved',
  },
  {
    id: 'rm-type-debt',
    title: 'Ratchet the type baseline down',
    description:
      'Four passes, 56 errors to zero, and every pass found real defects rather than type noise. #342: `sidebar.sortBy` was defined twice in every locale so four translations were dead text. #346: `scripts/backfill.ts` called `.omit()` on a refined schema, which is not a function at runtime, so the line-backfill path threw as soon as a payload carried lines. The last pass found three more: the hourly poster recorded `voice: journalist` on every row it wrote, a register the account retired after the April 2026 suspension; `MissionPhase` was declared a second time in two components as `{ label, startTime, endTime }` while the schema every caller builds from says `{ id, label, start, end }`; and an aggregation test asserted on `econ[0].indicator`, a property no econ.json in the repo has, from fixtures cast with `as any`. The rest were honest typing gaps: one `Uint8Array`/`BufferSource` root cause behind six web-push errors, an unnarrowed `id` behind four in a geo-layer hook, Node Buffers handed to `new Response`, satori trees that are not `ReactNode`, and globe.gl called as a factory when 2.45 declares only a constructor.',
    status: 'shipped', area: 'infrastructure', priority: 'P2', effort: 'M', milestone: 'done',
    prs: [342, 346, 347, 355, 360], date: '2026-10-19', dependsOn: ['rm-type-ratchet'],
    outcome:
      '0 baselined errors, from 56. `types-baseline.json` is now an empty list, so the gate fails on the first error anyone adds rather than on the twenty-sixth. The homepage globe was rechecked in a real browser after the globe.gl change — canvas, texture, pins and atmosphere — because that one was a runtime call shape, not an annotation.',
  },
  {
    id: 'rm-legacy-updater',
    title: 'Repair or delete the legacy data updater',
    description:
      'Answered without needing the decision. The 14 baselined errors in scripts/update-data.ts were not 14 pieces of rot: they were one line — an `.omit()` call on the refined line schema, which is not a function there — plus thirteen errors downstream of it. The same line, copied, had already broken scripts/backfill.ts. Both are fixed, both now type-check, and a test refuses the misuse anywhere in src/, scripts/ or worker/. Whether the legacy updater should still exist is now a question about product surface rather than about cost: nothing in CI runs it, but `npm run update-data` is documented and it is the only path that works from a plain API key.',
    status: 'shipped', area: 'infrastructure', priority: 'P2', effort: 'S', milestone: 'done',
    prs: [347],
    date: '2026-10-18',
    outcome:
      'The repair cost one line. The delete decision stays open and no longer blocks anything.',

  },
  {
    id: 'rm-hook-vs-brief',
    title: 'Decide which cut the daily brief uses',
    description:
      'The logo-first brief against the hook-first cut.',
    status: 'shipped', area: 'growth', priority: 'P2', effort: 'S', milestone: 'done',
    prs: [228, 229, 353], date: '2026-12-09', dependsOn: ['rm-video-narration'],
    outcome:
      'Decided: the two alternate by ISO week (#243, video/src/select-cut.ts). Since then the daily brief comes from the new video formats, and those two cuts run only with VIDEO_FORMAT=legacy',
  },
  {
    id: 'rm-spanish-narration',
    title: 'Spanish narration reads Spanish',
    description:
      'The Spanish track used to read English headlines, and nothing published it.',
    status: 'shipped', area: 'growth', priority: 'P1', effort: 'S', milestone: 'done',
    prs: [364, 367, 368, 370], date: '2026-12-24',
    outcome:
      'The Spanish cut is a checked translation with its own voice, posted to the separate Spanish channels (public/_social/video-post-2026-12-24.json records bluesky-es)',
  },
  {
    id: 'rm-alerts-panel-flake',
    title: 'The alerts-panel e2e flake',
    description:
      'alerts-panel.spec.ts failed once and passed on retry. The spec was rewritten with the map and topic pages since.',
    status: 'shipped', area: 'reliability', priority: 'P2', effort: 'S', milestone: 'done',
    date: '2026-12-25',
    outcome:
      'No retried or failed test in the last six successful E2E runs on main as of 2026-12-25. The cause of the October failure was never identified',
  },
  {
    id: 'rm-cloudflare-token',
    title: 'Wire or revoke CLOUDFLARE_API_TOKEN',
    description:
      'The secret was set and no workflow read it.',
    status: 'shipped', area: 'infrastructure', priority: 'P2', effort: 'XS', milestone: 'done',
    date: '2026-12-15',
    outcome:
      'deploy-worker.yml deploys the Worker with it (and CLOUDFLARE_ACCOUNT_ID); kv-newsletter-audit.yml reads it too',
  },

  {
    id: 'rm-pr-build-gate',
    title: 'Gate the production build on pull requests',
    description:
      'No check on a pull request built the site: Playwright runs against the dev server, vitest does not build, and the type check does not emit — so the first real build of a change happened in the deploy workflow, after the merge. The reason it never existed was cost, and that turned out to be one endpoint: 15,583 per-event OG images at ~95 ms each are roughly 25 of a full build\'s 31 minutes. Capping them at two per tracker builds every page, layout and endpoint in 4m13s measured locally — cheaper than the Playwright job already running on every PR.',
    status: 'shipped', area: 'reliability', priority: 'P1', effort: 'S', milestone: 'done',
    prs: [352],
    date: '2026-10-18',
    outcome:
      'Full build ~31 min, sampled build 4m13s, same 18,316 pages. The job also asserts the artefact rather than the exit code: page count, a non-empty homepage, and that csp-hashes.ts actually removed unsafe-inline.',
  },

  {
    id: 'rm-subpackage-typecheck',
    title: 'Nothing compiled or ran video/ or mcp/',
    description:
      'Both are separate npm packages with their own package.json, tsconfig.json and build script, and their dependencies are installed by neither the root `npm ci` nor anything in CI — Remotion by `make video-prep`, the MCP SDK by nobody. The root type check excludes them for that reason: from there their imports are unresolvable and every error under them is an artefact of the missing types rather than a defect. The consequence is that a real type error in either would reach main unseen. A path-filtered matrix job installs each and runs its own `tsc`. Running it for the first time found nothing in mcp/, which compiles clean and always would have, and two things in video/: `src/components/Globe3D.tsx`, 317 lines imported by nothing and the only file pulling in three, @react-three/fiber and @remotion/three (deleted, with the dependencies); and a `rootDir` that only ever produced an error, because fetch-breaking.ts imports the parent repo activity-index from outside it. The same job now runs the 35 tests in video/ that no workflow had run either — the root vitest include is src, tests and scripts only. Those tests were deleting `video/state/tracker-history.json`, the committed file that stops the daily video repeating trackers two days running: they resolved the real path and rmSync-ed it in both hooks, so running them destroyed it silently.',
    status: 'shipped', area: 'infrastructure', priority: 'P2', effort: 'S', milestone: 'done',
    prs: [346, 361, 365], date: '2026-10-19', dependsOn: ['rm-type-ratchet'],
    outcome:
      'Both packages compile in CI, and video/ runs its own tests there. Getting the job green took three attempts and a git worktree with no root node_modules to reproduce what CI saw: the error named `../src/lib/activity-index.ts`, but the file that was missing is `astro/tsconfigs/strict`, which the ROOT tsconfig extends and only the root install provides.',
  },

  {
    id: 'rm-command-center-spec',
    title: 'Rewrite the parked command-center e2e spec',
    description:
      'e2e/command-center.spec.ts had been excluded from CI as "not yet known to pass" since before the E1 work, with 7 of its 8 tests failing against the current markup. The rewrite it was waiting for turned out to be one rename — the sidebar rows became `.cc-feed-row` when the feed buckets landed, so every test that began by clicking a row found nothing — plus two assertions pinned to things the site no longer does: the `/watchboard/` base path, and a language toggle located by a localised `title` that changes the moment the test clicks it. Writing it also turned up a dead `LanguageToggle.tsx` that nothing imported, duplicating a button rendered inline in SidebarPanel.',
    status: 'shipped', area: 'reliability', priority: 'P2', effort: 'S', milestone: 'done',
    prs: [346, 362], date: '2026-10-19',
    outcome:
      'All 7 tests pass and the spec runs in CI, so the EXCLUDED map in tests/e2e-workflow-coverage.test.ts is empty — which is the state worth keeping, since a spec parked there is a spec nobody runs.',
  },

  {
    id: 'rm-tauri-android',
    title: 'Android app',
    description:
      'A Trusted Web Activity of the site, as proposed in ADR-0003.',
    status: 'dropped', area: 'growth', priority: 'P3', effort: 'M', milestone: 'dropped',
    prs: [363, 366], date: '2026-12-25',
    outcome:
      'Not for now: the site already installs from the browser.',
  },

  {
    id: 'rm-triage-archive-may',
    title: 'Publish the May triage archive',
    description:
      'Three weeks of May 2026 triage entries that exist only outside the public audit page.',
    status: 'dropped', area: 'growth', priority: 'P3', effort: 'XS', milestone: 'dropped',
    date: '2026-12-25',
    outcome:
      'Not for now: they stay recoverable from git.',
  },
];

/** Convenience selectors for the page. */
export function itemsByStatus(status: RoadmapStatus): RoadmapItem[] {
  return ROADMAP_ITEMS.filter((i) => i.status === status);
}
export function itemsByMilestone(milestone: RoadmapMilestone): RoadmapItem[] {
  return ROADMAP_ITEMS.filter((i) => i.milestone === milestone);
}
export function counts() {
  return {
    shipped: ROADMAP_ITEMS.filter((i) => i.status === 'shipped').length,
    inProgress: ROADMAP_ITEMS.filter((i) => i.status === 'in-progress').length,
    planned: ROADMAP_ITEMS.filter((i) => i.status === 'planned').length,
    idea: ROADMAP_ITEMS.filter((i) => i.status === 'idea').length,
    dropped: ROADMAP_ITEMS.filter((i) => i.status === 'dropped').length,
    total: ROADMAP_ITEMS.length,
  };
}
