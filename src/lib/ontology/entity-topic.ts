/**
 * ontology/entity-topic.ts — what is going on in the topic an entity is most
 * in, for its profile (plan 8.3): the topic's own headline and the first
 * sentences of its summary. Build only: data.ts needs Vite.
 */
import type { Locale } from '../../i18n/translations';
import { loadTrackerData } from '../data';
import { fallbackLang } from '../fallback-lang';
import { topicName } from '../local-text';
import { topicOpen } from '../page-frame';
import { topicStory } from '../topic-stories';
import { plain, splitLead, SUMMARY_LEAD } from '../topic-view';
import { loadAllTrackers } from '../tracker-registry';

export interface EntityTopic {
  slug: string;
  name: string;
  headline?: string;
  summary: string;
  /** The topic's text has no version in the page's language. */
  lang?: string;
}

const memo = new Map<string, EntityTopic | null>();

export function entityTopic(slug: string, locale: Locale): EntityTopic | null {
  const key = `${slug}|${locale}`;
  const had = memo.get(key);
  if (had !== undefined) return had;
  const config = loadAllTrackers().find((t) => t.slug === slug && t.status !== 'draft');
  let out: EntityTopic | null = null;
  if (config) {
    const name = topicName(slug, config.shortName, locale);
    const story = topicOpen(config, new Date().toISOString().slice(0, 10)) ? undefined : topicStory(slug, locale);
    if (story) out = { slug, name, summary: story };
    else {
      const { meta, englishFallback } = loadTrackerData(slug, config.eraLabel, locale);
      const lang = fallbackLang(locale, englishFallback?.meta);
      out = { slug, name, headline: plain(meta.heroHeadline), summary: splitLead(meta.heroSubtitle ?? '', SUMMARY_LEAD).lead, ...(lang ? { lang } : {}) };
    }
  }
  memo.set(key, out);
  return out;
}
