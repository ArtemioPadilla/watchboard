/**
 * Event slug generation and permalink URL building.
 *
 * Slug format: {YYYY-MM-DD}-{kebab-id}
 * Permalink: /{trackerSlug}/events/{slug}/
 *
 * The trailing slash is the page's canonical form: GitHub Pages answers the
 * slash-less URL with a 301, so every link built without it cost a redirect
 * (55 on the pages audited on 2026-12-19, all 89 news-sitemap URLs).
 */

/** Convert an event's date + id into a URL-safe slug. */
export function eventToSlug(date: string, eventId: string): string {
  const kebabId = eventId
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return `${date}-${kebabId}`;
}

/** Build the full permalink path for an event, with its trailing slash. */
export function eventPermalink(
  trackerSlug: string,
  date: string,
  eventId: string,
  basePath = '/',
): string {
  const slug = eventToSlug(date, eventId);
  const base = basePath.endsWith('/') ? basePath : `${basePath}/`;
  return `${base}${trackerSlug}/events/${slug}/`;
}

/** `basePath` for the pages that exist in Spanish: `eventPermalink(…, spanishBase(base))`. */
export function spanishBase(basePath = '/'): string {
  return `${basePath.endsWith('/') ? basePath : `${basePath}/`}es/`;
}
