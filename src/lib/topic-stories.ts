/**
 * topic-stories.ts — what a story that ended was, in two or three sentences
 * (plan 2.4). Its page used to open with whatever the nightly found last: the
 * Second World War with a pilot's plane found in 2026, Chernobyl with trenches
 * dug against Belarus. The text does not go out of date, so it is written once,
 * in the four languages, and lives in one file the pipelines do not touch; the
 * test keeps its figures inside what the topic's own data says.
 */
import STORIES from '../data/topic-stories.json';
import type { Locale } from '../i18n/translations';
import type { Provenance } from './schemas';

const { _provenance, ...stories } = STORIES;
export const TOPIC_STORIES: Record<string, Record<Locale, string>> = stories;
export const STORY_PROVENANCE = _provenance as Provenance;

export const topicStory = (slug: string, locale: Locale): string | undefined => TOPIC_STORIES[slug]?.[locale];
