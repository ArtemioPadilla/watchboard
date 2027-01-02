/**
 * Which of a topic's events a phone tells as stories under the globe
 * (MobileStoryCarousel): recent ones, in the page's language. The six slides
 * of a topic went from today to September, and from Spanish to English.
 */
import type { TrackerCardDetail } from './tracker-directory-utils';

const RECENT_DAYS = 30;

type Story = TrackerCardDetail['stories'][number];

/** `asOf`: when the topic was last updated, so a page opened later tells the same. */
export function storiesToTell(stories: readonly Story[], locale: string, asOf: string): Story[] {
  const oldest = new Date(Date.parse(asOf) - RECENT_DAYS * 86_400_000).toISOString().slice(0, 10);
  return stories.filter((s) => s.day >= oldest && (locale === 'en' || Boolean(s.title[locale as 'es' | 'fr' | 'pt'])));
}
