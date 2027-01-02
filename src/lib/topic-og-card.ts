/**
 * topic-og-card.ts — the share card of a topic, in the language of the page
 * that names it (`/og/{slug}.png`, `/og/es/{slug}.png`): the ICE topic in
 * Spanish reached WhatsApp with a picture all in English (24 Dec 2026).
 *
 * Produces a 1200x630 PNG per non-draft tracker at build time using satori (SVG)
 * and @resvg/resvg-js (PNG). The card features an earth-texture background cropped
 * to the tracker's geographic region with its countries outlined (topic-region.ts), KPI panels, and WATCHBOARD branding on a
 * dark cinematic overlay. Every input is a file in this repository: the build
 * makes no network request here (see "No remote images" below).
 *
 * IMPORTANT: satori requires every <div> to have explicit `display: 'flex'`.
 * The `el()` helper below enforces this constraint automatically.
 *
 * ARCHITECTURE NOTE — process isolation (docs/reviews/2026-12, B-02):
 * @resvg/resvg-js is a native addon. A native fault in it — a segfault (exit
 * 139) or glibc aborting on a corrupted heap (exit 134, "malloc(): unaligned
 * tcache chunk") — used to kill the whole build. The PNG is rendered in a
 * child process by `renderOgPng()` (src/lib/og-render-pool.ts): a crashed
 * child is replaced, the image is retried once, and after that the route
 * emits `fallbackOgPng()` and a warning naming the image, so the build goes
 * on. A Worker thread, which this used before, shares the process heap and
 * did not contain the abort.
 */
import satori from 'satori';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import sharp from 'sharp';
import { loadTrackerData } from './data';
import { computeDayCount } from './day-count';
import type { TrackerConfig } from './tracker-config';
import { SATORI_LEGACY_DEFAULTS } from './satori-defaults';
import { renderOgPng } from './og-render-pool';
import { fallbackOgPng } from './og-fallback-png';
import { OG_HEIGHT as HEIGHT, OG_WIDTH as WIDTH, ogCardKpis, ogDayBadge, ogDescription, ogGradientStrips, ogKpiLabel, ogMapWindow } from './og-card';
import { regionOverlay, topicCountries, type CountryShapes } from './topic-region';
import { topicOpen } from './page-frame';
import { metaEnglish, NO_FALLBACK } from './fallback-lang';
import { localText, localValue, topicName } from './local-text';
import { topicStory } from './topic-stories';
import { domainName, plain, TOPIC_TEXT } from './topic-view';

// ── KPI color map ──
const KPI_COLORS: Record<string, string> = {
  red: '#f85149',
  amber: '#d29922',
  blue: '#58a6ff',
  green: '#3fb950',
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

// ── Earth texture background processing ──
let shapes: CountryShapes | undefined;
const countryShapes = (): CountryShapes => (shapes ??= (JSON.parse(readFileSync(join(process.cwd(), 'src/data/country-shapes.json'), 'utf8')) as { shapes: CountryShapes }).shapes);

const bgCache = new Map<string, string>();

async function processEarthBackground(
  bounds: { lonMin: number; lonMax: number; latMin: number; latMax: number },
  topic: { slug: string; country?: string; color?: string },
): Promise<string> {
  // The topic too: its outline is part of the picture.
  const cacheKey = `${topic.slug}:${bounds.lonMin},${bounds.lonMax},${bounds.latMin},${bounds.latMax}`;
  if (bgCache.has(cacheKey)) return bgCache.get(cacheKey)!;

  const texturePath = join(process.cwd(), 'public/textures/earth-dark-blend-4k.webp');
  const metadata = await sharp(texturePath).metadata();
  const imgW = metadata.width!;
  const imgH = metadata.height!;

  // Equirectangular: one scale for both axes, so the window's shape is the card's.
  const win = ogMapWindow(bounds);
  const perDeg = imgW / 360;
  const cropW = Math.min(imgW, Math.round(WIDTH * win.degPerPx * perDeg));
  const cropH = Math.min(imgH, Math.round(HEIGHT * win.degPerPx * perDeg));
  const top = Math.min(imgH - cropH, Math.max(0, Math.round((90 - win.latTop) * perDeg)));
  const left = ((Math.round((win.lonLeft + 180) * perDeg) % imgW) + imgW) % imgW;

  // A window across the 180° meridian is two pieces of the texture side by side.
  const piece = (x: number, width: number) => sharp(texturePath).extract({ left: x, top, width, height: cropH });
  const beforeEdge = Math.min(cropW, imgW - left);
  let crop = piece(left, beforeEdge);
  if (beforeEdge < cropW) {
    const [a, b] = await Promise.all([crop.png().toBuffer(), piece(0, cropW - beforeEdge).png().toBuffer()]);
    crop = sharp(await sharp({ create: { width: cropW, height: cropH, channels: 3, background: '#000000' } })
      .composite([{ input: a, left: 0, top: 0 }, { input: b, left: beforeEdge, top: 0 }]).png().toBuffer());
  }

  const outline = regionOverlay(topicCountries(topic), countryShapes(), win, topic.color);
  const processed = await crop
    .linear(2.0, 0)
    .modulate({ brightness: 1.3 })
    .blur(1.0)
    .resize(WIDTH, HEIGHT, { fit: 'fill' })
    // sharp composites last, whatever the order here: on the resized picture.
    .composite(outline ? [{ input: Buffer.from(outline) }] : [])
    .png()
    .toBuffer();

  const dataUri = `data:image/png;base64,${processed.toString('base64')}`;
  bgCache.set(cacheKey, dataUri);
  return dataUri;
}

// ── No remote images ──
// This card used to download up to four event thumbnails per tracker from
// third-party hosts and decode them with sharp inside the build process:
// untrusted bytes into libvips/libheif in the main process, 5 s timeouts on
// slow hosts, and a card that depended on who answered. Three of the four CI
// builds that died with exit 134 (glibc heap corruption: "unaligned tcache
// chunk", "double free or corruption") died in this phase, two of them right
// after a thumbnail timed out — the probable cause (docs/reviews/2026-12,
// BX-01). The card is now built only from files in this repository: the earth
// texture below and the bundled font. Do not add a fetch here; if photos come
// back, they must come from a backfill that stores them in the repo.

// ── KPI data shape ──
interface KpiData {
  label: string;
  value: string;
  color: string;
}

// ── Card builder ──
function buildCardMarkup(
  config: TrackerConfig,
  kpis: KpiData[],
  bgDataUri: string | null,
  locale: CardLocale,
  about: string,
): SatoriNode {
  const accentColor = config.color || '#58a6ff';
  const isLive = topicOpen(config, new Date().toISOString().slice(0, 10));
  const titleText = topicName(config.slug, config.shortName || config.name, locale);
  // og-card.ts: cut at a word, only KPI values that fit their box.
  const descText = ogDescription(about, locale === 'en' ? undefined : 110);
  const topKpis = ogCardKpis(kpis, 3);

  const children: SatoriNode[] = [];

  // ── Background image (earth texture or solid) ──
  if (bgDataUri) {
    children.push(
      el(
        {
          position: 'absolute',
          top: '0',
          left: '0',
          width: '1200px',
          height: '630px',
          backgroundImage: `url(${bgDataUri})`,
          backgroundSize: 'cover',
          backgroundPosition: 'center',
        },
        [],
      ),
    );
  }

  // ── Overlay layers ──
  // Left dark panel (0-504px)
  children.push(
    el(
      {
        position: 'absolute',
        top: '0',
        left: '0',
        width: '504px',
        height: '630px',
        backgroundColor: 'rgba(13,17,23,0.92)',
      },
      [],
    ),
  );

  // Gradient transition zone (504-696px) — simulated with strips, since
  // satori does not support CSS gradients. They fade from the left panel's
  // 0.92 to the right overlay's 0.35 and stop where it begins: fading to 0
  // across 504-744 stacked two layers over 696-744 (a seam, audit round 3).
  for (const strip of ogGradientStrips()) {
    children.push(
      el(
        {
          position: 'absolute',
          top: '0',
          left: `${strip.left}px`,
          width: `${strip.width}px`,
          height: '630px',
          backgroundColor: `rgba(13,17,23,${strip.opacity})`,
        },
        [],
      ),
    );
  }

  // Right light overlay (696-1200px)
  children.push(
    el(
      {
        position: 'absolute',
        top: '0',
        left: '696px',
        width: '504px',
        height: '630px',
        backgroundColor: 'rgba(13,17,23,0.35)',
      },
      [],
    ),
  );

  // ── Top accent line ──
  children.push(
    el(
      {
        position: 'absolute',
        top: '0',
        left: '0',
        width: '1200px',
        height: '4px',
        backgroundColor: accentColor,
      },
      [],
    ),
  );

  // ── Left content panel ──
  const leftContentChildren: SatoriNode[] = [];

  // Title
  leftContentChildren.push(
    el(
      {
        fontSize: '42px',
        fontWeight: 700,
        color: '#ffffff',
        lineHeight: 1.15,
        maxWidth: '420px',
      },
      titleText,
    ),
  );

  // Day badge (live trackers whose count is a story's age; og-card.ts).
  // Same convention as every other surface (start date = day 1, day-count.ts).
  const dayBadge = ogDayBadge(config.temporal, computeDayCount(config.startDate, new Date(), config.endDate), locale);
  if (dayBadge) {
    leftContentChildren.push(
      el(
        {
          backgroundColor: accentColor,
          color: '#ffffff',
          fontSize: '18px',
          fontWeight: 700,
          padding: '4px 14px',
          borderRadius: '6px',
          marginTop: '8px',
          alignSelf: 'flex-start',
        },
        dayBadge,
      ),
    );
  }

  // Description
  leftContentChildren.push(
    el(
      {
        fontSize: '16px',
        color: '#c9d1d9',
        lineHeight: 1.4,
        marginTop: '8px',
        maxWidth: '420px',
      },
      descText,
    ),
  );

  // KPI stack
  if (topKpis.length > 0) {
    const kpiBoxes = topKpis.map((kpi, idx) =>
      el(
        {
          flexDirection: 'row',
          alignItems: 'center',
          backgroundColor: 'rgba(22,27,34,0.85)',
          borderRadius: '8px',
          padding: '12px 16px',
          width: '420px',
          height: '80px',
          borderLeft: idx === 0 ? `3px solid ${accentColor}` : '3px solid #30363d',
        },
        [
          el(
            {
              fontSize: '40px',
              fontWeight: 700,
              color: KPI_COLORS[kpi.color] || '#e6edf3',
              lineHeight: 1.1,
              flexShrink: 0,
              // Satori 0.26 (Yoga) wrapped a value wider than the box at the
              // box's width; since 0.37 (Taffy) a `flexShrink: 0` item keeps
              // its one-line width and runs off the card unless capped.
              maxWidth: '100%',
            },
            kpi.value,
          ),
          el(
            {
              fontSize: '14px',
              color: '#b0b8c4',
              textTransform: 'uppercase',
              marginLeft: '12px',
              flex: '1',
              lineHeight: 1.2,
            },
            kpi.label,
          ),
        ],
      ),
    );

    leftContentChildren.push(
      el(
        {
          flexDirection: 'column',
          marginTop: '20px',
          gap: '8px',
        },
        kpiBoxes,
      ),
    );
  }

  // Tags row
  const tags: SatoriNode[] = [];
  for (const tag of [domainName(config.domain, locale), isLive ? TOPIC_TEXT[locale].state.open : undefined]) {
    if (!tag) continue;
    tags.push(
      el(
        {
          fontSize: '14px',
          color: '#b0b8c4',
          backgroundColor: 'rgba(48,54,61,0.6)',
          padding: '4px 10px',
          borderRadius: '4px',
        },
        tag,
      ),
    );
  }
  if (tags.length > 0) {
    leftContentChildren.push(
      el(
        {
          flexDirection: 'row',
          marginTop: '12px',
          gap: '8px',
        },
        tags,
      ),
    );
  }

  children.push(
    el(
      {
        position: 'absolute',
        top: '0',
        left: '0',
        width: '504px',
        height: '575px',
        flexDirection: 'column',
        padding: '60px 0 0 48px',
      },
      leftContentChildren,
    ),
  );

  // ── Bottom bar ──
  children.push(
    el(
      {
        position: 'absolute',
        bottom: '0',
        left: '0',
        width: '1200px',
        height: '55px',
        backgroundColor: 'rgba(13,17,23,0.95)',
        padding: '0 48px',
        alignItems: 'center',
        justifyContent: 'space-between',
      },
      [
        el(
          {
            fontSize: '14px',
            color: '#6e7681',
          },
          `watchboard.dev/${locale === 'en' ? '' : `${locale}/`}${config.slug}`,
        ),
        el(
          {
            alignItems: 'center',
            gap: '8px',
          },
          [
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
                fontSize: '36px',
                fontWeight: 700,
                color: '#d0d7de',
                letterSpacing: '3px',
              },
              'WATCHBOARD',
            ),
          ],
        ),
      ],
    ),
  );

  // ── Root container ──
  return el(
    {
      position: 'relative',
      width: '1200px',
      height: '630px',
      backgroundColor: '#0d1117',
      fontFamily: 'JetBrains Mono',
    },
    children,
  );
}

type CardLocale = 'en' | 'es';

export async function topicCardPng(config: TrackerConfig, locale: CardLocale = 'en'): Promise<Uint8Array> {
  const now = new Date();
  let about = locale === 'en' ? config.description : topicStory(config.slug, locale) ?? '';
  let kpis: KpiData[] = [];
  let bgDataUri: string | null = null;

  try {
    const data = loadTrackerData(config.slug, config.eraLabel, locale);
    const { fallback, live } = { fallback: data.englishFallback ?? NO_FALLBACK, live: topicOpen(config, now.toISOString().slice(0, 10)) };
    kpis = data.kpis.map((k) => ({ k, label: localText(k.label, locale, locale !== 'en' && fallback.kpis), value: localValue(k.value, locale) }))
      // A card half in Spanish is not a Spanish card: a figure without its name in the language stays out.
      .filter((x) => !x.label.lang && !x.value.lang)
      .map(({ k, label, value }) => ({ label: ogKpiLabel(label.text, k, now, live ? 'live' : 'historical', locale), value: value.text, color: k.color }));
    if (!about && !metaEnglish(fallback, 'headline')) about = plain(data.meta.heroHeadline);
  } catch {
    // Data loading failure is non-fatal; card renders without KPIs
  }

  if (!about) { const own = localText(config.description, locale); about = own.lang ? '' : own.text; }

  // Process earth texture background if tracker has map bounds
  const mapBounds = config.map?.bounds;
  if (mapBounds) {
    try {
      bgDataUri = await processEarthBackground({
        lonMin: mapBounds.lonMin,
        lonMax: mapBounds.lonMax,
        latMin: mapBounds.latMin,
        latMax: mapBounds.latMax,
      }, config);
    } catch {
      // Background processing failure is non-fatal; falls back to solid dark bg
    }
  }

  const fontData = loadFont();
  const fonts = [
    {
      name: 'JetBrains Mono',
      data: fontData,
      weight: 400 as const,
      style: 'normal' as const,
    },
  ];

  let markup = buildCardMarkup(config, kpis, bgDataUri, locale, about);

  let svg: string;
  try {
    svg = await satori(markup as unknown as React.ReactNode, {
      width: WIDTH,
      height: HEIGHT,
      fonts,
    });
  } catch (err) {
    // Fallback: render a minimal card without the background
    console.error(`[og] satori failed for ${config.slug}, retrying minimal:`, err);
    markup = buildCardMarkup(config, kpis, null, locale, about);
    svg = await satori(markup as unknown as React.ReactNode, {
      width: WIDTH,
      height: HEIGHT,
      fonts,
    });
  }

  // Rendered in a child process; null after a crash, a retry and a second
  // crash (or an SVG resvg rejects). renderOgPng has already logged a warning
  // naming this route.
  const pngBuffer = (await renderOgPng(svg, WIDTH, `/og/${locale === 'es' ? 'es/' : ''}${config.slug}.png`)) ?? fallbackOgPng(config.color);

  return new Uint8Array(pngBuffer);
}
