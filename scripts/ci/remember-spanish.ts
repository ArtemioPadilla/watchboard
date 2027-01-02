#!/usr/bin/env tsx
/**
 * remember-spanish.ts — files the Spanish an act session wrote with its event
 * (scripts/prompts/spanish-event.ts) in the translation memory, where the site
 * already looks for the headline, the event and its page before the next
 * translation run (src/lib/data.ts, seo-index.ts). No model.
 *
 * Right after the session: a text is filed under the exact English that is in
 * the file now, so if a later step edits that English the Spanish is not used.
 * A text stays out when the translators' own check refuses it, when it has a
 * figure the English has not, or when the memory already has one.
 *
 * Usage: npx tsx scripts/ci/remember-spanish.ts --tracker <slug>
 * Env:   STRUCTURED_OUTPUT, EXECUTION_FILE (the session's reply)
 */
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { memoryPath, readMemory, sha256, type Memory } from '../../src/lib/translation-memory.js';
import { houseSpanish } from '../lib/house-style.js';
import { extractFigures, figureSet, isGrounded } from '../lib/social-judge.js';
import { rejectReason, serializeMemory } from '../translate/string-table.js';
import { resolveStructuredOutput } from './structured-output.js';

interface Texts { title?: string; detail?: string; whyItMatters?: string }
const FIELDS = ['title', 'detail', 'whyItMatters'] as const;

/** Adds to `memory` what can be published; says what was left out and why. */
export function rememberSpanish(memory: Memory, english: ReadonlyMap<string, Texts>, said: unknown, day: string): { added: number; refused: string[] } {
  const refused: string[] = [];
  let added = 0;
  for (const row of Array.isArray(said) ? said : []) {
    const en = row && typeof row === 'object' ? english.get((row as { id?: string }).id ?? '') : undefined;
    if (!en) { refused.push(`${JSON.stringify((row as { id?: unknown } | null)?.id ?? null)}: no such event`); continue; }
    for (const f of FIELDS) {
      const from = en[f];
      const raw = (row as Texts)[f];
      if (!from || !raw || memory.entries[sha256(from)]) continue;
      const text = typeof raw === 'string' ? houseSpanish(raw.trim(), from) : raw;
      const known = figureSet(from);
      const why = rejectReason(from, text, 'es') ?? (extractFigures(text).some((x) => !isGrounded(x, known)) ? 'a figure the English has not' : null);
      if (why) { refused.push(`${(row as { id: string }).id}.${f}: ${why}`); continue; }
      memory.entries[sha256(from)] = { t: text, d: day };
      added++;
    }
  }
  return { added, refused };
}

/** The topic's texts as they are on disk, by event id; its opening under "meta". */
export function textsOf(dataDir: string): Map<string, Texts> {
  const out = new Map<string, Texts>();
  const dir = join(dataDir, 'events');
  for (const f of existsSync(dir) ? readdirSync(dir).filter((x) => x.endsWith('.json')).sort().slice(-10) : []) {
    try {
      const day: unknown = JSON.parse(readFileSync(join(dir, f), 'utf8'));
      for (const e of Array.isArray(day) ? (day as ({ id?: string } & Texts)[]) : []) if (e?.id) out.set(e.id, e);
    } catch (e) { console.log(`::warning::remember-spanish: ${f} not readable yet (${(e as Error).message})`); }
  }
  const meta = join(dataDir, 'meta.json');
  if (existsSync(meta)) {
    const m = JSON.parse(readFileSync(meta, 'utf8')) as { heroHeadline?: string; heroSubtitle?: string };
    out.set('meta', { title: m.heroHeadline, detail: m.heroSubtitle });
  }
  return out;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const slug = process.argv[process.argv.indexOf('--tracker') + 1] ?? '';
  if (!/^[a-z0-9][a-z0-9-]{0,59}$/.test(slug)) { console.log(`::error::remember-spanish: invalid tracker ${JSON.stringify(slug)}`); process.exit(1); }
  const exec = process.env.EXECUTION_FILE;
  const report = resolveStructuredOutput(process.env.STRUCTURED_OUTPUT, exec && existsSync(exec) ? readFileSync(exec, 'utf8') : null);
  const said = report.json ? (JSON.parse(report.json) as { spanish?: unknown }).spanish : undefined;
  const memory = readMemory('.', 'es');
  const { added, refused } = rememberSpanish(memory, textsOf(join('trackers', slug, 'data')), said, new Date().toISOString().slice(0, 10));
  if (added) writeFileSync(memoryPath('.', 'es'), serializeMemory(memory));
  console.log(`[remember-spanish] ${slug}: ${added} text(s) filed${refused.length ? `; left out: ${refused.join(' | ')}` : ''}`);
  if (!said) console.log('::notice::remember-spanish: the session returned no Spanish');
}
