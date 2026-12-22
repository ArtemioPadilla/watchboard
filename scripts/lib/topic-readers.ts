/**
 * topic-readers.ts — how many visits really read each topic in the last 30
 * days, for whoever decides what to translate, source or re-verify first.
 *
 * From the `readers` block of traffic-history.json (scripts/metrics/readers.ts),
 * which covers every topic and leaves programs out. Until the first run that
 * writes it, and where there is none, the 15 topics with most sessions of
 * traffic.json, programs included.
 */
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const list = (v: unknown, count: 'read' | 'sessions'): Map<string, number> => {
  const out = new Map<string, number>();
  for (const t of Array.isArray(v) ? v : []) {
    if (t && typeof t.slug === 'string' && typeof t[count] === 'number' && t[count] > 0) out.set(t.slug, t[count]);
  }
  return out;
};

export function topicReadersFrom(history: unknown, traffic: unknown): Map<string, number> {
  const topics = (history as { readers?: { topics?: unknown } } | null)?.readers?.topics;
  if (Array.isArray(topics)) return list(topics, 'read');
  const site = (traffic as { site?: Record<string, { topTrackers?: unknown }> } | null)?.site;
  return list(site?.['30d']?.topTrackers ?? site?.['7d']?.topTrackers, 'sessions');
}

export function topicReaders(root: string): Map<string, number> {
  const read = (name: string): unknown => {
    const p = join(root, 'public', '_metrics', name);
    try { return existsSync(p) ? JSON.parse(readFileSync(p, 'utf8')) : null; } catch { return null; }
  };
  return topicReadersFrom(read('traffic-history.json'), read('traffic.json'));
}
