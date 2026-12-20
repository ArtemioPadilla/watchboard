#!/usr/bin/env tsx
/**
 * event-types.ts — the event-type vocabulary (ontology/event-types.json,
 * ON-01) as a prompt fragment, so the nightly and hourly agents choose a
 * type from the fixed list at write time instead of inventing a word that
 * resolves to `other` (18 % of the corpus on 2026-12-20).
 *
 *   npx tsx scripts/prompts/event-types.ts > /tmp/event-types.txt
 *
 * The workflows hand the text to the prompt as a step output
 * (scripts/ci/set-output-file.sh), never through `$(…)`. The linter
 * (scripts/lib/event-lint.ts `unmapped-type`) holds new events to the same
 * list: an id, or a word the vocabulary already aliases.
 */
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { EVENT_TYPES, OTHER_TYPE_ID, type EventTypesFile } from '../../src/lib/ontology/event-types';

/** How many raw words to offer per type. */
export const WORDS_PER_TYPE = 4;

/**
 * Raw words per type id, most used first: the aliases of the vocabulary
 * ranked by their event count in ontology/event-types-audit.json. The words
 * matter because the site still colours and labels events by the raw word
 * ("military", "diplomatic"…: TimelineSection, MapEventsPanel), so the agent
 * keeps writing the familiar words and each one resolves to the fixed type.
 */
export function wordsByType(vocab: EventTypesFile, counts: Map<string, number>): Map<string, string[]> {
  const out = new Map<string, string[]>();
  for (const [raw, id] of Object.entries(vocab.aliases)) {
    if (!/^[a-z][a-z-]*$/.test(raw) || raw === id) continue;
    out.set(id, [...(out.get(id) ?? []), raw]);
  }
  for (const [id, words] of out) {
    words.sort((a, b) => (counts.get(b) ?? 0) - (counts.get(a) ?? 0) || a.localeCompare(b));
    out.set(id, words.slice(0, WORDS_PER_TYPE));
  }
  return out;
}

export function auditCounts(file = path.join(process.cwd(), 'ontology', 'event-types-audit.json')): Map<string, number> {
  try {
    const a = JSON.parse(fs.readFileSync(file, 'utf8')) as { decisions?: { raw: string; count?: number }[] };
    return new Map((a.decisions ?? []).map((d) => [d.raw, d.count ?? 0]));
  } catch {
    return new Map();
  }
}

export function renderEventTypesPrompt(vocab: EventTypesFile = EVENT_TYPES, counts: Map<string, number> = auditCounts()): string {
  const words = wordsByType(vocab, counts);
  const lines = [
    'EVENT TYPE — every event\'s "type" must resolve to this fixed vocabulary. Write one of the words in',
    'brackets for the type that fits (the first is the usual one), or the type id itself. Never invent a',
    `new word; "${OTHER_TYPE_ID}" only when nothing fits. A type outside the vocabulary is a lint error on the run.`,
  ];
  for (const t of vocab.types) {
    if (t.id === OTHER_TYPE_ID) continue;
    const w = words.get(t.id) ?? [];
    lines.push(`- ${t.id}${w.length ? ` [${w.join(', ')}]` : ''}: ${t.definition}`);
  }
  lines.push(`- ${OTHER_TYPE_ID}: none of the above fits.`);
  const groups = vocab.groups.filter((g) => g.id !== OTHER_TYPE_ID && (words.get(g.id) ?? []).length);
  if (groups.length) {
    lines.push('Only when no single type of its group fits, a group word:');
    for (const g of groups) lines.push(`- ${g.id} [${words.get(g.id)!.join(', ')}]`);
  }
  return lines.join('\n') + '\n';
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) process.stdout.write(renderEventTypesPrompt());
