#!/usr/bin/env tsx
/**
 * house-style.ts — the published Spanish brought to the style book
 * (scripts/lib/house-style.ts) without a model: one spelling per name, “ ”,
 * whole dates in sentences, "y hieren", "tema".
 *
 * New translations go through the same rules when they are accepted
 * (string-table.ts). This is for what was accepted before a rule existed, so
 * a person runs it again whenever the book gains a row.
 *
 *   npx tsx scripts/translate/house-style.ts                 report, writes nothing
 *   npx tsx scripts/translate/house-style.ts --sample 80     and shows 80 of the changes
 *   npx tsx scripts/translate/house-style.ts --write         the memory and data-es/
 *
 * The recorded hashes stand: they are of the English, which does not move.
 * Every change must pass the checks a new translation passes; one that does
 * not is left as it was and listed.
 */
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { currentTranslationHash, FIELD_SPECS, readHashes, specKeyFor, translatableSourceFiles } from '../lib/translation-run.js';
import { houseSpanish } from '../lib/house-style.js';
import { applyEdits, parseLocated, type JsonNode, type TextEdit } from '../lib/json-splice.js';
import { memoryPath, pairStrings, readMemory, rejectReason, serializeMemory, sha256 } from './string-table.js';

export interface StyleChange { where: string; english: string; was: string; now: string }
export interface StyleReport { changes: StyleChange[]; refused: { change: StyleChange; reason: string }[]; files: string[] }

/** The digits of a text; an ISO date whose month became a word and "últimas 24 horas" say the same as before. */
const figures = (s: string): string => (s.replace(/(\d{4})-\d\d-0?(\d)/g, '$1 $2').replace(/últimas 24 horas/g, '').match(/\d/g) ?? []).sort().join('');

/** The text in the house's form, or null when nothing changes or the result could not be accepted. */
function settle(report: StyleReport, where: string, was: string, english: string): string | null {
  const now = houseSpanish(was, english);
  if (now === was) return null;
  const change = { where, english, was, now };
  const reason = figures(was) !== figures(now) ? 'digits changed' : english ? rejectReason(english, now, 'es') : null;
  if (reason && !(english && rejectReason(english, was, 'es') === reason)) {
    report.refused.push({ change, reason });
    return null;
  }
  report.changes.push(change);
  return now;
}

/** Every string of the English data, by its hash: the memory keeps only hashes. */
function englishByHash(trackersDir: string): Map<string, string> {
  const out = new Map<string, string>();
  const walk = (v: unknown): void => {
    if (typeof v === 'string') { if (/\p{L}/u.test(v)) out.set(sha256(v), v); } else if (Array.isArray(v)) v.forEach(walk);
    else if (v && typeof v === 'object') Object.values(v).forEach(walk);
  };
  for (const slug of readdirSync(trackersDir)) {
    const files = [join(trackersDir, slug, 'tracker.json'), ...translatable(join(trackersDir, slug, 'data')).map((r) => join(trackersDir, slug, 'data', r))];
    for (const f of files) { try { walk(JSON.parse(readFileSync(f, 'utf8'))); } catch { /* the English's own checks answer for it */ } }
  }
  return out;
}
const translatable = (dir: string): string[] => (existsSync(dir) ? translatableSourceFiles(dir) : []);

export function applyHouseStyle(root: string, o: { write: boolean }): StyleReport {
  const report: StyleReport = { changes: [], refused: [], files: [] };
  const trackersDir = join(root, 'trackers');
  const save = (rel: string, text: string): void => {
    report.files.push(rel);
    if (o.write) writeFileSync(join(root, rel), text);
  };

  const memory = readMemory(root, 'es');
  const english = englishByHash(trackersDir);
  let touched = 0;
  for (const [hash, entry] of Object.entries(memory.entries)) {
    const now = settle(report, `memory ${hash.slice(0, 8)}`, entry.t, english.get(hash) ?? '');
    if (now !== null) { entry.t = now; touched++; }
  }
  if (touched) {
    report.files.push('i18n/memory/es.json');
    if (o.write) writeFileSync(memoryPath(root, 'es'), serializeMemory(memory));
  }

  for (const slug of readdirSync(trackersDir).sort()) {
    // Only what is served: a file behind its English waits for the write-back, and the validation
    // that follows records a changed file as today's (translation-run.ts processRun).
    const recorded = readHashes(join(trackersDir, slug)).locales.es?.hashes ?? {};
    for (const rel of translatable(join(trackersDir, slug, 'data-es'))) {
      const spec = specKeyFor(rel);
      const path = `trackers/${slug}/data-es/${rel}`;
      if (!spec || !recorded[rel] || recorded[rel] !== currentTranslationHash(join(trackersDir, slug), 'es', rel)) continue;
      const text = readFileSync(join(root, path), 'utf8');
      let pairs: Map<string, string>;
      let located: JsonNode;
      try {
        located = parseLocated(text);
        const en = JSON.parse(readFileSync(join(trackersDir, slug, 'data', rel), 'utf8')) as unknown;
        pairs = new Map(pairStrings(en, JSON.parse(text), FIELD_SPECS[spec].map((f) => f.path)).map((p) => [p.tr, p.en]));
      } catch { continue; }
      const edits: TextEdit[] = [];
      const walk = (n: JsonNode): void => {
        if (n.kind === 'array') n.items.forEach(walk);
        else if (n.kind === 'object') n.props.forEach((p) => walk(p.value));
        else if (typeof n.value === 'string' && pairs.has(n.value)) {
          const now = settle(report, path, n.value, pairs.get(n.value)!);
          if (now !== null) edits.push({ start: n.start, end: n.end, text: JSON.stringify(now) });
        }
      };
      walk(located);
      if (edits.length) save(path, applyEdits(text, edits));
    }
  }
  return report;
}

function main(argv: string[], root = resolve(import.meta.dirname, '..', '..')): number {
  const i = argv.indexOf('--sample');
  const sample = i >= 0 ? Number(argv[i + 1]) : 0;
  const write = argv.includes('--write');
  const r = applyHouseStyle(root, { write });
  const step = Math.max(1, Math.floor(r.changes.length / (sample || 1)));
  for (const c of sample ? r.changes.filter((_, k) => k % step === 0).slice(0, sample) : []) console.log(`${c.where}\n  EN ${c.english || '(not in today\'s data)'}\n  -  ${c.was}\n  +  ${c.now}`);
  for (const x of r.refused) console.log(`refused (${x.reason}) ${x.change.where}: ${x.change.was.slice(0, 120)}`);
  console.log(`[house-style] ${write ? 'wrote' : 'dry run:'} ${r.changes.length} text(s) in ${r.files.length} file(s); ${r.refused.length} left as they were`);
  return 0;
}

if (process.argv[1] && resolve(process.argv[1]) === resolve(import.meta.filename ?? '')) process.exitCode = main(process.argv.slice(2));
