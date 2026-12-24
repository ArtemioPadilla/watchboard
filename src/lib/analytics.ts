/**
 * analytics.ts — what a reader does, sent to PostHog without losing it.
 *
 * PostHog loads when the page is idle (BaseLayout.astro), and every event was
 * captured only if it was already there. In 30 days, 410 sessions entered the
 * site on a tracker page and `tracker_viewed` was recorded 36 times (plan 1.1,
 * 2026-12-22): the event fired during parse, found no PostHog and said nothing.
 * Now it waits in `window.__wbEvents` until PostHog exists, as csp-report.ts
 * already does, and every event keeps the page and the time it happened at.
 *
 * Nobody is identified: PostHog runs with `person_profiles: identified_only`
 * and nothing here calls `identify`. With Do Not Track on, nothing is queued.
 *
 * The events are typed (`ReaderEvents`), so a new surface declares what it
 * sends here and the metrics page can say what each one means.
 */

declare global {
  interface Window {
    posthog?: {
      capture: (event: string, properties?: Record<string, unknown>, options?: { timestamp?: Date }) => void;
    };
    /** Events waiting for PostHog. On `window`: bundled scripts and islands may each hold a copy of this module. */
    __wbEvents?: QueuedEvent[];
  }
}

/** Every event the site sends, with its properties. */
export interface ReaderEvents {
  // Pages (from the `data-view` marker of the page).
  tracker_viewed: { tracker_slug: string };
  globe_opened: { tracker_slug: string };
  event_viewed: { tracker_slug: string };
  storyline_viewed: { storyline: string };
  edition_opened: { edition: string };
  edition_finished: { edition: string };
  // What the reader does with the content.
  source_clicked: { host: string };
  tracker_followed: { tracker_slug: string; following: boolean; /** The map, or the page its button is on. */ from: string };
  view_shared: { path: string };
  citation_copied: { path: string };
  /** A topic's figures or events as CSV, or its page to print. */
  topic_file: { tracker_slug: string; kind: string };
  date_saved: { tracker_slug: string };
  term_explained: { term: string };
  /** Once per video and page: `brief-2026-12-24.es`. */
  video_played: { video: string };
  search_performed: { query_length: number };
  newsletter_subscribed: { topics: number };
  push_subscribed: { trackers: number; edition: boolean };
  // Maps, timelines, home.
  home_map_reached: Record<string, never>;
  timeline_event_expanded: { event_title: string; year: string };
  chapter_opened: { tracker_slug: string; chapter: number; of: number };
  map_filter_toggled: { category: string };
  map_point_selected: { category: string };
  map_replay_started: { steps: number; context: '2d' | '3d' };
  map_compare_started: { days: number };
  radio_layer_toggled: { enabled: boolean };
  broadcast_mode_toggled: { enabled: boolean };
}

export interface QueuedEvent {
  name: string;
  props: Record<string, unknown>;
  at: number;
}

/** Events kept while PostHog has not loaded; past this the oldest page view is worth more than the next click. */
export const MAX_QUEUED = 50;
/** How often the queue looks for PostHog, and for how long (a self-hosted build without a key never has one). */
export const FLUSH_INTERVAL_MS = 500;
export const FLUSH_WINDOW_MS = 60_000;

/** Our own hosts and the credits on a map: a click there is not a click on a source. */
const NOT_SOURCES = ['watchboard.dev', 'openstreetmap.org', 'carto.com', 'leafletjs.com', 'cesium.com', 'creativecommons.org'];
/** Platforms where a post can be a source, and where we also have an account or a share dialog. */
const PLATFORMS = /^(?:bsky\.app|x\.com|twitter\.com|t\.me|github\.com|instagram\.com|facebook\.com)$/;
const OURS = /^\/(?:intent|share|sharer|compose)\b|watchboard/i;

/** The host of a link that leads to a source, or `null` for our own pages, our channels and map credits. */
export function sourceHost(href: string, ownHost: string): string | null {
  let url: URL;
  try { url = new URL(href, `https://${ownHost}/`); } catch { return null; }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return null;
  const host = url.hostname.replace(/^www\./, '').toLowerCase();
  if (host === ownHost.replace(/^www\./, '').toLowerCase()) return null;
  if (NOT_SOURCES.some((d) => host === d || host.endsWith(`.${d}`))) return null;
  if (PLATFORMS.test(host) && OURS.test(url.pathname)) return null;
  return host;
}

const doNotTrack = () => {
  const n = navigator as Navigator & { msDoNotTrack?: string };
  return n.doNotTrack === '1' || n.doNotTrack === 'yes' || (window as unknown as { doNotTrack?: string }).doNotTrack === '1' || n.msDoNotTrack === '1';
};

let timer: ReturnType<typeof setInterval> | undefined;

/** Send what waits, if PostHog is there. Returns whether the queue is empty. */
export function flushEvents(): boolean {
  if (typeof window === 'undefined') return true;
  const queue = window.__wbEvents;
  if (!queue?.length) return true;
  const ph = window.posthog;
  if (typeof ph?.capture !== 'function') return false;
  for (const e of queue.splice(0)) ph.capture(e.name, e.props, { timestamp: new Date(e.at) });
  return true;
}

function waitForPosthog(): void {
  if (timer !== undefined) return;
  const stop = () => { clearInterval(timer); timer = undefined; };
  const until = Date.now() + FLUSH_WINDOW_MS;
  timer = setInterval(() => {
    if (flushEvents() || Date.now() > until) stop();
  }, FLUSH_INTERVAL_MS);
}

export function trackEvent<K extends keyof ReaderEvents>(name: K, props: ReaderEvents[K]): void {
  if (typeof window === 'undefined' || doNotTrack()) return;
  const queue = (window.__wbEvents ??= []);
  if (queue.length >= MAX_QUEUED) return;
  // The address is the one at the moment of the event: a view state written
  // later, or the next page, must not claim it. Its query can hold a position
  // on the map, never a person.
  queue.push({ name, props: { ...props, $current_url: window.location.href }, at: Date.now() });
  if (!flushEvents()) waitForPosthog();
}

const VIEWS = ['tracker_viewed', 'globe_opened', 'event_viewed'] as const;

/**
 * Once per page, from BaseLayout: the page's own view, from its
 * `<div hidden data-view="tracker_viewed" data-tracker-slug="iran-conflict">`,
 * and clicks on sources wherever they are.
 */
export function installPageAnalytics(doc: Document = document): void {
  const marker = doc.querySelector<HTMLElement>('[data-view]');
  const view = VIEWS.find((v) => v === marker?.dataset.view);
  const slug = marker?.dataset.trackerSlug;
  if (view && slug) trackEvent(view, { tracker_slug: slug });
  if (marker?.dataset.view === 'storyline_viewed' && marker.dataset.storyline) trackEvent('storyline_viewed', { storyline: marker.dataset.storyline });
  if (marker?.dataset.view === 'edition_opened' && marker.dataset.editionDate) trackEvent('edition_opened', { edition: marker.dataset.editionDate });

  const onClick = (e: Event) => {
    if ((e as MouseEvent).button > 1) return; // left and middle open it
    const link = (e.target as Element | null)?.closest?.<HTMLAnchorElement>('a[href]');
    if (!link || link.closest('footer, .leaflet-control-attribution')) return; // credits, not sources
    const date = /\/dates\/([a-z0-9-]+)\/[a-z0-9.-]+\.ics$/.exec(link.pathname);
    if (date) { trackEvent('date_saved', { tracker_slug: date[1] }); return; }
    const host = sourceHost(link.href, window.location.hostname);
    if (host) trackEvent('source_clicked', { host });
  };
  doc.addEventListener('click', onClick, { capture: true });
  doc.addEventListener('auxclick', onClick, { capture: true });
  // An acronym's note opened (GlossedText.astro): a popover's `toggle` does not bubble, so it is caught on the way down.
  doc.addEventListener('toggle', (e) => {
    const id = (e.target as Element | null)?.id;
    if (id?.startsWith('gloss-') && (e as ToggleEvent).newState === 'open') trackEvent('term_explained', { term: id.slice(6) });
  }, { capture: true });
  // A video of ours started (VideoPlayer.astro); `play` does not bubble either.
  const played = new Set<string>();
  doc.addEventListener('play', (e) => {
    const video = (e.target as HTMLElement | null)?.dataset?.video;
    if (!video || played.has(video)) return;
    played.add(video);
    trackEvent('video_played', { video });
  }, { capture: true });
  // SearchPage.astro is an inline script and cannot import this module; it says only the length.
  doc.addEventListener('wb:search', (e) => trackEvent('search_performed', { query_length: Number((e as CustomEvent).detail) || 0 }));
  // The last chance: PostHog keeps what it is given on pagehide.
  window.addEventListener('pagehide', () => { flushEvents(); });
}
