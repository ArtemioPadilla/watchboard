/**
 * event-card.ts — the share card of an event, 1200×630, in the language of
 * the page that names it (`/og/{topic}/{event}.png`, and `/og/es/…` for the
 * event pages in Spanish): the topic, the day, the headline and the tiers of
 * its sources. Which events have one is og-event-policy.ts.
 *
 * The PNG is drawn in a child process (og-render-pool.ts): a native crash in
 * resvg costs one image, never the build (docs/reviews/2026-12, B-02).
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import satori from 'satori';
import { clipAtWord } from './event-page';
import { eventToSlug } from './event-slug';
import { EVENT_TEXT, shortDay, type EventLocale } from './event-view';
import { fallbackOgPng } from './og-fallback-png';
import { renderOgPng } from './og-render-pool';
import { SATORI_LEGACY_DEFAULTS } from './satori-defaults';
import type { FlatEvent } from './timeline-utils';
import type { TrackerConfig } from './tracker-config';
import { trackerNameEs } from './tracker-names-es';

/** A type, not an interface: Astro wants the props of a path to be indexable. */
export type EventCardProps = { config: TrackerConfig; event: FlatEvent; locale: EventLocale };

/** Up to five lines of the smallest size: a headline that says who reports it often runs past 130 characters. */
const HEADLINE_MAX = 190;
const headlineSize = (length: number): string => (length > 140 ? '40px' : length > 105 ? '46px' : '52px');
const TIER_COLORS: Record<number, string> = { 1: '#f85149', 2: '#58a6ff', 3: '#d29922', 4: '#8b949e' };

export function eventCardPath(tracker: string, event: Pick<FlatEvent, 'id' | 'resolvedDate'>, locale: EventLocale): string {
  return `/og/${locale === 'es' ? 'es/' : ''}${tracker}/${eventToSlug(event.resolvedDate, event.id)}.png`;
}

/** What the card says. */
export function eventCardText({ config, event, locale }: EventCardProps): { topic: string; day: string; headline: string; tiers: { tier: number; name: string }[] } {
  const tiers = [...new Set(event.sources.map((s) => Number(s.tier)))].slice(0, 3);
  return {
    topic: (locale === 'es' ? trackerNameEs(config.slug) : null) ?? (config.shortName || config.name),
    day: shortDay(event.resolvedDate, locale),
    headline: clipAtWord(event.title, HEADLINE_MAX),
    tiers: tiers.map((tier) => ({ tier, name: EVENT_TEXT[locale].tierName[tier] ?? '' })),
  };
}

type Node = { type: string; props: Record<string, unknown> };
// satori wants an explicit `display: flex` on every div; the defaults carry it.
const el = (style: Record<string, unknown>, children: Node[] | string): Node => ({ type: 'div', props: { style: { ...SATORI_LEGACY_DEFAULTS, ...style }, children } });
const dot = (size: string, color: string): Node => el({ width: size, height: size, borderRadius: '50%', backgroundColor: color, flexShrink: 0 }, []);

let font: Buffer | null = null;

export async function eventCardPng(props: EventCardProps): Promise<Uint8Array> {
  font ??= readFileSync(join(process.cwd(), 'public/fonts/JetBrainsMono-Regular.ttf'));
  const accent = props.config.color || '#58a6ff';
  const c = eventCardText(props);
  const chip = { alignItems: 'center', backgroundColor: '#161b22', border: '1px solid #30363d', borderRadius: '8px' };
  const card = el({ flexDirection: 'column', width: '100%', height: '100%', backgroundColor: '#0d1117', padding: '48px 56px', fontFamily: 'JetBrains Mono' }, [
    el({ position: 'absolute', top: '0', left: '0', width: '1200px', height: '4px', backgroundColor: accent }, []),
    el({ alignItems: 'center', justifyContent: 'space-between', marginBottom: '32px' }, [
      el({ alignItems: 'center', gap: '16px', flex: '1' }, [
        el({ width: '48px', height: '48px', borderRadius: '50%', backgroundColor: accent, color: '#ffffff', fontSize: '22px', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }, c.topic.charAt(0).toUpperCase()),
        el({ fontSize: '22px', color: '#8b949e' }, c.topic),
      ]),
      el({ ...chip, color: '#8b949e', padding: '8px 20px', fontSize: '18px', flexShrink: 0 }, c.day),
    ]),
    el({ flex: '1', alignItems: 'flex-start', justifyContent: 'center', flexDirection: 'column' }, [
      el({ fontSize: headlineSize(c.headline.length), color: '#e6edf3', lineHeight: 1.2, maxWidth: '1080px' }, c.headline),
    ]),
    el({ justifyContent: 'space-between', alignItems: 'flex-end', marginTop: '24px' }, [
      el({ gap: '12px', alignItems: 'center', flexWrap: 'wrap' }, c.tiers.map(({ tier, name }) => el({ ...chip, gap: '8px', padding: '8px 16px' }, [
        dot('10px', TIER_COLORS[tier] ?? '#8b949e'),
        el({ fontSize: '16px', color: TIER_COLORS[tier] ?? '#8b949e' }, `T${tier} · ${name}`),
      ]))),
      el({ alignItems: 'center', gap: '8px' }, [dot('10px', '#f85149'), el({ fontSize: '18px', color: '#8b949e', letterSpacing: '3px' }, 'WATCHBOARD')]),
    ]),
  ]);
  const svg = await satori(card as never, { width: 1200, height: 630, fonts: [{ name: 'JetBrains Mono', data: font, weight: 400, style: 'normal' }] });
  return new Uint8Array((await renderOgPng(svg, 1200, eventCardPath(props.config.slug, props.event, props.locale))) ?? fallbackOgPng(props.config.color));
}

/**
 * How many cards each topic may contribute, from `OG_EVENT_LIMIT`: a build
 * gate exercises the route — its paths, its drawing, its font — without paying
 * for every card. Unset, as in the deploy and the nightly, is all of them.
 */
export function eventCardLimit(raw: string | undefined = process.env.OG_EVENT_LIMIT): number {
  const n = Number(raw);
  return raw && Number.isFinite(n) && n >= 0 ? n : Infinity;
}
