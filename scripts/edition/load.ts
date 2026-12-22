/** What the edition is chosen from: the events of the last weeks of every active tracker, read from the files. */
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { EditionEvent, Upcoming } from '../../src/lib/edition.js';
import { daysBetween } from '../../src/lib/edition.js';
import { loadAllCoverage, storyKey } from '../../src/lib/coverage/coverage-node.js';
import { resolveTypeId } from '../../src/lib/ontology/event-types.js';
import { classifySource } from '../../src/lib/source-tiers.js';
import { resolveEventDate } from '../../src/lib/timeline-utils.js';
import type { TrackerConfig } from '../../src/lib/tracker-config.js';
import { loadUpcoming } from '../../src/lib/upcoming-node.js';
import { loadTrackerCorpus } from '../lib/new-events.js';

const readJson = <T>(p: string): T | null => {
  try { return JSON.parse(readFileSync(p, 'utf8')) as T; } catch { return null; }
};

/** Event → happening, of the months that can hold the window's events. */
export function happeningsByEvent(root: string): Map<string, string> {
  const out = new Map<string, string>();
  const dir = join(root, 'ontology/happenings');
  for (const f of existsSync(dir) ? readdirSync(dir).filter((x) => /^\d{4}-\d{2}\.json$/.test(x)).sort().slice(-3) : []) {
    const file = readJson<{ happenings?: unknown }>(join(dir, f));
    const list = Object.values((file?.happenings ?? {}) as Record<string, { id: string; members?: { tracker: string; event: string }[] }>);
    for (const h of list) for (const m of h.members ?? []) out.set(`${m.tracker}/${m.event}`, h.id);
  }
  return out;
}

type Raw = { id?: unknown; title?: unknown; detail?: unknown; year?: unknown; type?: unknown; status?: unknown; sources?: { name?: unknown; url?: unknown; tier?: unknown }[] };

/** Events filed in the last `days` days (by partition), with a page: their `year` resolves to a day. */
export function loadEditionEvents(root: string, trackers: readonly TrackerConfig[], today: string, days: number): EditionEvent[] {
  const coverage = loadAllCoverage(root);
  const happenings = happeningsByEvent(root);
  const out: EditionEvent[] = [];
  for (const t of trackers) {
    if (t.status !== 'active') continue;
    const dir = join(root, 'trackers', t.slug, 'data/events');
    if (!existsSync(dir)) continue;
    for (const f of readdirSync(dir)) {
      if (!/^\d{4}-\d{2}-\d{2}\.json$/.test(f)) continue;
      const ago = daysBetween(f.slice(0, 10), today);
      if (ago < 0 || ago > days) continue;
      for (const e of readJson<Raw[]>(join(dir, f)) ?? []) {
        const day = typeof e.year === 'string' ? resolveEventDate(e.year) : null;
        if (typeof e.id !== 'string' || typeof e.title !== 'string' || !day || !/^\d{4}-\d{2}-\d{2}$/.test(day)) continue;
        const key = storyKey(t.slug, e.id);
        const happening = happenings.get(key);
        out.push({
          tracker: t.slug,
          id: e.id,
          day,
          title: e.title.trim(),
          detail: typeof e.detail === 'string' ? e.detail.trim() : '',
          kind: resolveTypeId(e.type),
          ...(t.domain ? { domain: t.domain } : {}),
          ...(t.country ? { country: t.country } : {}),
          unverified: e.status === 'unverified',
          sources: (e.sources ?? []).flatMap((s) => {
            if (typeof s?.name !== 'string' || typeof s.url !== 'string') return [];
            // The table's tier for an outlet it lists, whatever the event says.
            const listed = classifySource(s);
            const tier = listed?.kind === 'major-outlet' ? listed.bestTier : Number(s.tier);
            return tier >= 1 && tier <= 4 ? [{ name: s.name.trim(), url: s.url, tier }] : [];
          }),
          outlets: (coverage.get(key)?.items ?? []).map((i) => i.name),
          ...(happening ? { happening } : {}),
        });
      }
    }
  }
  return out;
}

/** The dates each active topic keeps (`data/upcoming.json`) whose announcing event still exists: the edition links it. */
export function keptDates(root: string, trackers: readonly TrackerConfig[]): Upcoming[] {
  return trackers.filter((t) => t.status === 'active').flatMap((t) => {
    const rows = loadUpcoming(t.slug, root).filter((r) => r.eventId && r.date.length === 10);
    if (!rows.length) return [];
    const events = new Map(loadTrackerCorpus(root, t.slug).events.map((e) => [e.event.id, e.event as Raw]));
    return rows.flatMap((r) => {
      const e = events.get(r.eventId!);
      const eventDay = typeof e?.year === 'string' ? resolveEventDate(e.year) : null;
      if (!e || !eventDay || !/^\d{4}-\d{2}-\d{2}$/.test(eventDay)) return [];
      const sentence = `${r.title}${r.tentative ? ' (announced; the date may still move)' : ''}. Announced in: ${String(e.title)}`;
      return [{ day: r.date, tracker: t.slug, eventId: r.eventId!, eventDay, sentence }];
    });
  });
}
