/**
 * social-links.ts — per-platform attribution on queue links.
 *
 * One queue entry is posted to Bluesky and (when a human approves it) to X,
 * but the model wrote a single link with `utm_source=x` in it, so every
 * Bluesky click was attributed to X (audit 2026-12, C-06). The queue now
 * stores the bare link and each poster stamps its own source here; a link
 * that already carries UTM parameters has `utm_source` replaced and the rest
 * kept.
 */
import type { SocialPlatformId } from './social-due.js';

export interface LinkContext {
  type?: string;
  /** ISO publishAt; its date becomes utm_campaign when the link has none. */
  publishAt?: string;
}

export function platformLink(link: string, platform: SocialPlatformId, ctx: LinkContext = {}): string {
  let url: URL;
  try {
    url = new URL(link);
  } catch {
    return link;
  }
  url.searchParams.set('utm_source', platform);
  if (!url.searchParams.get('utm_medium') && ctx.type) url.searchParams.set('utm_medium', ctx.type);
  const day = ctx.publishAt && /^\d{4}-\d{2}-\d{2}/.test(ctx.publishAt) ? ctx.publishAt.slice(0, 10) : null;
  if (!url.searchParams.get('utm_campaign') && day) url.searchParams.set('utm_campaign', day);
  return url.toString();
}

/**
 * The Spanish page for a link, when there is one: a tracker dashboard
 * (`https://watchboard.dev/<slug>/`) becomes `/es/<slug>/` (every non-draft
 * tracker has one). Event pages exist only in English, so they and anything
 * else stay as they are.
 */
export function toSpanishLink(link: string, site = 'https://watchboard.dev'): string {
  let url: URL;
  try { url = new URL(link); } catch { return link; }
  if (`${url.protocol}//${url.host}` !== site) return link;
  const m = /^\/([a-z0-9][a-z0-9-]*)\/?$/.exec(url.pathname);
  if (!m || m[1] === 'es' || m[1] === 'fr' || m[1] === 'pt') return link;
  url.pathname = `/es/${m[1]}/`;
  return url.toString();
}

/** The link without any utm_* parameters (what the queue stores). */
export function stripUtm(link: string): string {
  let url: URL;
  try {
    url = new URL(link);
  } catch {
    return link;
  }
  for (const k of [...url.searchParams.keys()]) if (k.startsWith('utm_')) url.searchParams.delete(k);
  return url.toString();
}
