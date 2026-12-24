/**
 * channels.ts — where the site's own channels are, by the language of the
 * page. Spanish has its own Telegram channel and Bluesky account (15 Dec 2026)
 * and until the 24th every Spanish page sent its readers to the English ones.
 */
export interface Channels { telegram: string; bluesky: string; /** Language of what they post. */ lang: 'en' | 'es' }

const CHANNELS: Record<'en' | 'es', Channels> = {
  en: { telegram: 'https://t.me/watchboard_dev', bluesky: 'https://bsky.app/profile/watchboard.bsky.social', lang: 'en' },
  es: { telegram: 'https://t.me/watchboard_es', bluesky: 'https://bsky.app/profile/watchboard-es.bsky.social', lang: 'es' },
};

export const channelsFor = (locale: string | undefined): Channels => CHANNELS[locale === 'es' ? 'es' : 'en'];

/**
 * What the English Telegram group says of itself (setChatDescription, ≤ 255).
 * No count of topics: it said 51 when there were 140.
 */
export const TELEGRAM_DESCRIPTION_EN =
  'Verifiable context after the alert: live topics on conflicts, politics, disasters and science. AI-written from cited sources, each rated by tier. Automated. How it works: watchboard.dev/methodology · En español: t.me/watchboard_es';
