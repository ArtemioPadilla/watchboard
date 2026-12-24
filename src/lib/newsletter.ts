/**
 * newsletter.ts — the constants the relaunched newsletter shares between the
 * site form (/newsletter/, /es/newsletter/), the Worker that runs the double
 * opt-in (worker/handlers/newsletter.ts) and the weekly generator and sender
 * (scripts/newsletter/). See docs/proposals/newsletter.md.
 *
 * Provider: Resend (free tier). The list lives there, not here: Watchboard
 * keeps an address only while its confirmation is pending (at most
 * PENDING_TTL_SECONDS, under the `nl-pending:` KV prefix) and never touches the
 * `newsletter:` keys collected before the retirement in #409.
 *
 * Pure and dependency-free on purpose: the Worker bundles this file, so it
 * must not pull in zod or the tracker registry. A test keeps NEWSLETTER_DOMAINS
 * equal to DomainSchema in tracker-config.ts.
 */

export const NEWSLETTER_LOCALES = ['en', 'es'] as const;
export type NewsletterLocale = (typeof NEWSLETTER_LOCALES)[number];

/** Same values and order as DomainSchema (src/lib/tracker-config.ts). */
export const NEWSLETTER_DOMAINS = [
  'conflict',
  'security',
  'governance',
  'disaster',
  'human-rights',
  'science',
  'space',
  'economy',
  'culture',
  'history',
] as const;
export type NewsletterDomain = (typeof NEWSLETTER_DOMAINS)[number];

/**
 * What a reader can subscribe to. Each topic is one short email on Sunday:
 * `overview` is the week across every tracker, a domain is the week in that
 * domain. Resend sends a broadcast to one topic at a time, and a free account
 * has three segments, so one email per chosen topic is the honest version of
 * "subscription per domain" on this plan; the form says so.
 */
export const NEWSLETTER_TOPICS = ['overview', ...NEWSLETTER_DOMAINS] as const;
export type NewsletterTopic = (typeof NEWSLETTER_TOPICS)[number];

export const TOPIC_LABELS: Readonly<Record<NewsletterTopic, Readonly<Record<NewsletterLocale, string>>>> = {
  overview: { en: 'Weekly overview', es: 'Resumen semanal' },
  conflict: { en: 'Conflict', es: 'Conflictos' },
  security: { en: 'Security', es: 'Seguridad' },
  governance: { en: 'Governance', es: 'Gobernanza' },
  disaster: { en: 'Disasters', es: 'Desastres' },
  'human-rights': { en: 'Human rights', es: 'Derechos humanos' },
  science: { en: 'Science', es: 'Ciencia' },
  space: { en: 'Space', es: 'Espacio' },
  economy: { en: 'Economy', es: 'Economía' },
  culture: { en: 'Culture', es: 'Cultura' },
  history: { en: 'History', es: 'Historia' },
};

/**
 * Names the Worker and the sender look up in the Resend account (GET /topics,
 * GET /segments), so the owner configures no ids: `send.ts --setup` creates
 * them. Topic names are what Resend's unsubscribe page shows, hence both
 * languages. Changing a name orphans the existing topic — don't.
 */
export function resendTopicName(topic: NewsletterTopic): string {
  const l = TOPIC_LABELS[topic];
  return `Watchboard · ${l.en} / ${l.es}`;
}

/**
 * One story by itself ("Mexico", "Cancer breakthroughs"), for who does not
 * want a whole field (plan 4.3). Its topic is made in Resend when the first
 * reader confirms it, and the weekly sender writes an issue only for the ones
 * that exist there: nobody has to set up 139 of them.
 */
export type StorySubject = `topic:${string}`;
export type NewsletterSubject = NewsletterTopic | StorySubject;
const STORY_NAME = 'Watchboard topic: ';
/** Stories one address can ask for: each is an email of its own. */
export const MAX_NEWSLETTER_STORIES = 10;

export const storySubject = (slug: string): StorySubject => `topic:${slug}`;
export function storySlug(subject: NewsletterSubject): string | undefined {
  return subject.startsWith('topic:') ? subject.slice('topic:'.length) : undefined;
}
export const resendStoryName = (slug: string): string => `${STORY_NAME}${slug}`;
/** The slug of a topic of the Resend account, when it is one story's. */
export function storyOfResendName(name: string): string | undefined {
  return name.startsWith(STORY_NAME) ? name.slice(STORY_NAME.length) : undefined;
}
export function resendSubjectName(subject: NewsletterSubject): string {
  const slug = storySlug(subject);
  return slug === undefined ? resendTopicName(subject as NewsletterTopic) : resendStoryName(slug);
}
export function resendStoryTopic(slug: string): Record<string, string> {
  return {
    name: resendStoryName(slug),
    // opt_out: only people who chose this story get it.
    default_subscription: 'opt_out',
    visibility: 'public',
    description: 'One short email on Sunday, when there is news / Un correo breve el domingo, si hay noticias',
  };
}

export function resendSegmentName(locale: NewsletterLocale): string {
  return locale === 'es' ? 'Watchboard weekly (es)' : 'Watchboard weekly (en)';
}

/** Where the site form posts and reads the "configured?" flag from. */
export const NEWSLETTER_API_BASE = 'https://push.watchboard.dev/newsletter';

/** A pending confirmation lives this long (KV TTL, and checked explicitly). */
export const PENDING_TTL_SECONDS = 48 * 3600;

/** One confirmation email per address per this many seconds. */
export const RESEND_COOLDOWN_SECONDS = 3600;

/**
 * Confirmation emails per UTC day. Resend's free transactional plan allows 100
 * a day and 3,000 a month; this leaves room for the owner's own tests.
 */
export const DAILY_CONFIRMATION_CAP = 80;

/** Version of the privacy notice a subscriber accepted (the /privacy/ page's date). */
export const PRIVACY_NOTICE_VERSION = '2026-12-14';

/** Default sender; the domain must be verified in Resend. */
export const DEFAULT_NEWSLETTER_FROM = 'Watchboard <newsletter@watchboard.dev>';

/**
 * Resend replaces this with the contact's own one-click unsubscribe link in a
 * broadcast. Every issue must carry it; send.ts refuses an issue without it.
 */
export const RESEND_UNSUBSCRIBE_PLACEHOLDER = '{{{RESEND_UNSUBSCRIBE_URL}}}';

export function isNewsletterLocale(v: unknown): v is NewsletterLocale {
  return typeof v === 'string' && (NEWSLETTER_LOCALES as readonly string[]).includes(v);
}

export function isNewsletterTopic(v: unknown): v is NewsletterTopic {
  return typeof v === 'string' && (NEWSLETTER_TOPICS as readonly string[]).includes(v);
}

export function privacyPath(locale: NewsletterLocale): string {
  return locale === 'es' ? '/es/privacidad/' : '/privacy/';
}

export function newsletterPath(locale: NewsletterLocale): string {
  return locale === 'es' ? '/es/newsletter/' : '/newsletter/';
}
