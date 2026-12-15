/**
 * Per-event OG card image generator.
 *
 * Produces a 1200x630 PNG per recent timeline event (see
 * src/lib/og-event-policy.ts) at build time using satori (SVG) and
 * @resvg/resvg-js (PNG). The card shows the event headline, tracker name +
 * initial circle, formatted date, source tier badges, and WATCHBOARD branding.
 *
 * IMPORTANT: satori requires every <div> to have explicit `display: 'flex'`.
 * The `el()` helper below enforces this constraint automatically.
 *
 * The PNG is rendered in a child process (src/lib/og-render-pool.ts), not in
 * the build process: a native crash in resvg retries the image once on a
 * fresh process and then emits `fallbackOgPng()` with a warning naming the
 * route, instead of aborting the build with exit 134/139 (docs/reviews/2026-12,
 * B-02).
 */
import type { APIRoute, GetStaticPaths } from 'astro';
import satori from 'satori';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { loadAllTrackers } from '../../../lib/tracker-registry';
import { loadTrackerData } from '../../../lib/data';
import { flattenTimelineEvents } from '../../../lib/timeline-utils';
import { eventToSlug } from '../../../lib/event-slug';
import { eventsWithOgImage } from '../../../lib/og-event-policy';
import type { TrackerConfig } from '../../../lib/tracker-config';
import { renderOgPng } from '../../../lib/og-render-pool';
import { fallbackOgPng } from '../../../lib/og-fallback-png';
import type { FlatEvent } from '../../../lib/timeline-utils';
import { SATORI_LEGACY_DEFAULTS } from '../../../lib/satori-defaults';

// ── Dimensions ──
const WIDTH = 1200;
const HEIGHT = 630;

// ── Colors ──
const BG_COLOR = '#0d1117';
const BG_SUBTLE = '#161b22';
const TEXT_PRIMARY = '#e6edf3';
const TEXT_SECONDARY = '#8b949e';
const BORDER_COLOR = '#30363d';
const BRANDING_COLOR = '#484f58';

// ── Tier colors ──
const TIER_COLORS: Record<number, string> = {
  1: '#f85149',
  2: '#58a6ff',
  3: '#d29922',
  4: '#8b949e',
};

const TIER_LABELS: Record<number, string> = {
  1: 'Official',
  2: 'Major Outlet',
  3: 'Institutional',
  4: 'Unverified',
};

// ── Font loader (cached across invocations) ──
let fontDataCache: ArrayBuffer | null = null;

function loadFont(): ArrayBuffer {
  if (fontDataCache) return fontDataCache;
  const fontPath = join(process.cwd(), 'public/fonts/JetBrainsMono-Regular.ttf');
  const buf = readFileSync(fontPath);
  fontDataCache = buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength);
  return fontDataCache;
}

// ── Date formatter ──
function formatDate(isoDate: string): string {
  const [year, month, day] = isoDate.split('-');
  const months = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];
  const monthLabel = months[parseInt(month, 10) - 1] ?? month;
  return `${monthLabel} ${parseInt(day, 10)}, ${year}`;
}

// ── Satori element factory ──
// Every div in satori MUST have display:'flex'. This helper enforces that.
type SatoriNode = Record<string, unknown>;

function el(
  style: Record<string, unknown>,
  children: SatoriNode[] | SatoriNode | string,
): SatoriNode {
  return {
    type: 'div',
    props: {
      style: { ...SATORI_LEGACY_DEFAULTS, ...style },
      children,
    },
  };
}

// ── Card builder ──
function buildCardMarkup(config: TrackerConfig, event: FlatEvent): SatoriNode {
  const accentColor = config.color || '#58a6ff';
  const trackerTitle = config.shortName || config.name;

  // Truncate headline to 3 lines worth (~120 chars)
  const headline =
    event.title.length > 120 ? event.title.slice(0, 117) + '...' : event.title;

  // Collect unique tiers from event sources (max 3)
  const seenTiers = new Set<number>();
  const tierBadges: number[] = [];
  for (const src of event.sources) {
    const t = src.tier as number;
    if (!seenTiers.has(t)) {
      seenTiers.add(t);
      tierBadges.push(t);
    }
    if (tierBadges.length >= 3) break;
  }

  const tierBadgeNodes: SatoriNode[] = tierBadges.map((tier) =>
    el(
      {
        alignItems: 'center',
        gap: '8px',
        backgroundColor: BG_SUBTLE,
        border: `1px solid ${BORDER_COLOR}`,
        borderRadius: '8px',
        padding: '8px 16px',
      },
      [
        el(
          {
            width: '10px',
            height: '10px',
            borderRadius: '50%',
            backgroundColor: TIER_COLORS[tier] ?? TEXT_SECONDARY,
            flexShrink: 0,
          },
          [],
        ),
        el(
          {
            fontSize: '14px',
            color: TIER_COLORS[tier] ?? TEXT_SECONDARY,
            letterSpacing: '0.5px',
          },
          `T${tier} · ${TIER_LABELS[tier] ?? 'Unknown'}`,
        ),
      ],
    ),
  );

  // Root container
  return el(
    {
      flexDirection: 'column',
      width: '100%',
      height: '100%',
      backgroundColor: BG_COLOR,
      padding: '48px 56px',
      fontFamily: 'JetBrains Mono',
    },
    [
      // Top accent bar
      el(
        {
          position: 'absolute',
          top: '0',
          left: '0',
          width: '100%',
          height: '4px',
          backgroundColor: accentColor,
        },
        [],
      ),

      // Header: tracker initial circle + tracker name (left), date badge (right)
      el(
        {
          alignItems: 'center',
          justifyContent: 'space-between',
          marginBottom: '32px',
        },
        [
          el(
            {
              alignItems: 'center',
              gap: '16px',
              flex: '1',
            },
            [
              // Colored initial circle
              el(
                {
                  width: '48px',
                  height: '48px',
                  borderRadius: '50%',
                  backgroundColor: accentColor,
                  color: '#ffffff',
                  fontSize: '22px',
                  fontWeight: 700,
                  alignItems: 'center',
                  justifyContent: 'center',
                  flexShrink: 0,
                },
                trackerTitle.charAt(0).toUpperCase(),
              ),
              el(
                {
                  fontSize: '20px',
                  color: TEXT_SECONDARY,
                  letterSpacing: '1px',
                  textTransform: 'uppercase',
                },
                trackerTitle,
              ),
            ],
          ),
          // Date badge
          el(
            {
              backgroundColor: BG_SUBTLE,
              border: `1px solid ${BORDER_COLOR}`,
              color: TEXT_SECONDARY,
              padding: '8px 20px',
              borderRadius: '8px',
              fontSize: '16px',
              letterSpacing: '1px',
              flexShrink: 0,
            },
            formatDate(event.resolvedDate),
          ),
        ],
      ),

      // Event headline (center, large)
      el(
        {
          flex: '1',
          alignItems: 'flex-start',
          justifyContent: 'center',
          flexDirection: 'column',
        },
        [
          el(
            {
              fontSize: '52px',
              fontWeight: 700,
              color: TEXT_PRIMARY,
              lineHeight: 1.2,
              maxWidth: '1080px',
            },
            headline,
          ),
        ],
      ),

      // Bottom bar: tier badges (left) + WATCHBOARD branding (right)
      el(
        {
          justifyContent: 'space-between',
          alignItems: 'flex-end',
          marginTop: '24px',
        },
        [
          // Tier badges
          el(
            {
              gap: '12px',
              alignItems: 'center',
              flexWrap: 'wrap',
            },
            tierBadgeNodes.length > 0 ? tierBadgeNodes : el({ display: 'flex' }, []),
          ),

          // WATCHBOARD branding
          el({ alignItems: 'center', gap: '8px' }, [
            el(
              {
                width: '10px',
                height: '10px',
                borderRadius: '50%',
                backgroundColor: '#f85149',
              },
              [],
            ),
            el(
              {
                fontSize: '18px',
                fontWeight: 700,
                color: BRANDING_COLOR,
                letterSpacing: '3px',
              },
              'WATCHBOARD',
            ),
          ]),
        ],
      ),
    ],
  );
}

// ── Static paths ──
/**
 * Only events inside each tracker's recent window get a card — see
 * `src/lib/og-event-policy.ts`. Every other event page points og:image at the
 * tracker card instead. Rendering all of them made 16,525 PNGs (695 MB) and
 * pushed the Pages artifact over its 1 GB limit (docs/reviews/2026-12, B-01).
 *
 * `OG_EVENT_LIMIT` additionally caps how many each tracker contributes, so a
 * build gate can exercise this endpoint — its getStaticPaths, its render, its
 * fonts — without paying for every card. Unset means every event the policy
 * keeps, which is what the deploy and the nightly use. A sampled build proves
 * the code compiles and renders; it does not prove that every kept event has
 * usable data, and the nightly's full build still does.
 */
const OG_EVENT_LIMIT = (() => {
  const raw = process.env.OG_EVENT_LIMIT;
  if (!raw) return Infinity;
  const n = Number(raw);
  return Number.isFinite(n) && n >= 0 ? n : Infinity;
})();

export const getStaticPaths: GetStaticPaths = () => {
  const trackers = loadAllTrackers();
  const paths: { params: { tracker: string; eventSlug: string }; props: { config: TrackerConfig; event: FlatEvent } }[] = [];

  for (const t of trackers.filter((t) => t.status !== 'draft')) {
    let data;
    try {
      data = loadTrackerData(t.slug, t.eraLabel);
    } catch {
      continue;
    }
    const flatEvents = eventsWithOgImage(flattenTimelineEvents(data.timeline));
    for (const ev of flatEvents.slice(0, OG_EVENT_LIMIT)) {
      paths.push({
        params: { tracker: t.slug, eventSlug: eventToSlug(ev.resolvedDate, ev.id) },
        props: { config: t, event: ev },
      });
    }
  }

  return paths;
};

// ── GET handler ──
export const GET: APIRoute = async ({ props, params }) => {
  const config = props.config as TrackerConfig;
  const event = props.event as FlatEvent;

  const fontData = loadFont();
  const markup = buildCardMarkup(config, event);

  const svg = await satori(markup as unknown as React.ReactNode, {
    width: WIDTH,
    height: HEIGHT,
    fonts: [
      {
        name: 'JetBrains Mono',
        data: fontData,
        weight: 400,
        style: 'normal',
      },
    ],
  });

  const route = `/og/${config.slug}/${params.eventSlug ?? eventToSlug(event.resolvedDate, event.id)}.png`;
  const pngBuffer = (await renderOgPng(svg, WIDTH, route)) ?? fallbackOgPng(config.color);

  return new Response(new Uint8Array(pngBuffer), {
    headers: {
      'Content-Type': 'image/png',
      'Cache-Control': 'public, max-age=86400',
    },
  });
};
