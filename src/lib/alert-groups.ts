/**
 * alert-groups.ts — the topics of the alerts panel (PushSubscriptionManager.tsx)
 * in the order a reader needs them: the topic of the page and what they chose
 * first, then the rest by field. The panel opened in the middle of 130 names,
 * with the marked one under a button (31 Dec 2026). Pure.
 */
import { rank } from './match';

/** One topic in /api/push-trackers.json. A name in another language is there only when it is not the English one. */
export interface AlertTopic { slug: string; shortName: string; nameEs?: string; nameFr?: string; namePt?: string; icon?: string; domain?: string }

export interface AlertGroup { /** `yours`, or a field. */ id: string; items: AlertTopic[] }

export function alertName(t: AlertTopic, locale: string): string {
  return (locale === 'es' ? t.nameEs : locale === 'fr' ? t.nameFr : locale === 'pt' ? t.namePt : undefined) ?? t.shortName;
}

/** The languages a name differs in, for the file: most topics are called the same in one or two of them. */
export function namesApart(shortName: string, names: { nameEs: string; nameFr: string; namePt: string }): Pick<AlertTopic, 'nameEs' | 'nameFr' | 'namePt'> {
  return Object.fromEntries(Object.entries(names).filter(([, n]) => n !== shortName));
}

/**
 * `first`: the slugs that go on top, in their order. They are fixed when the
 * panel opens, so that a topic does not jump away under the finger that marks it.
 */
export function alertGroups(topics: readonly AlertTopic[], first: readonly string[], query = ''): AlertGroup[] {
  const q = query.trim();
  if (q) {
    const items = rank(topics, q, (t) => ({ names: [t.shortName, t.nameEs, t.nameFr, t.namePt, t.slug.replace(/-/g, ' ')].filter((n): n is string => !!n) })).map((r) => r.item);
    return items.length ? [{ id: 'found', items }] : [];
  }
  const bySlug = new Map(topics.map((t) => [t.slug, t]));
  const yours = [...new Set(first)].flatMap((s) => bySlug.get(s) ?? []);
  const groups = new Map<string, AlertTopic[]>();
  for (const t of topics) {
    if (yours.includes(t)) continue;
    const id = t.domain || 'other';
    groups.set(id, [...(groups.get(id) ?? []), t]);
  }
  return [...(yours.length ? [{ id: 'yours', items: yours }] : []), ...[...groups].map(([id, items]) => ({ id, items }))];
}
