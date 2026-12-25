/**
 * English left inside the translated tracker data (`trackers/{slug}/data-{es,fr,pt}/`).
 *
 * The 2026-12 review (docs/reviews/2026-12/audits/accesibilidad-traducciones.md
 * §B.2, items T4/T5; backlog T-03) found translated files that were English:
 * 17 Spanish and 17 Portuguese `meta.json` whose headline was the April English
 * word for word, Portuguese KPI labels in English ("Russian Military
 * Casualties"), and ~60 % of every locale's digest entries in English. They
 * were served as the translation, under `lang="es"`, and nothing said so: the
 * structural validation in `translate-data.yml` checks that a translation has
 * the English shape, not that it was translated.
 *
 * A translatable field counts as untranslated when either
 *   - it reads as English: at least five lowercase words of running prose
 *     (comma-separated lists of names are ignored), English function words
 *     present and outnumbering the target language's three to one; or
 *   - it is identical to a string of the same field in the current English
 *     file and has at least three words — short labels ("Inflation (IPCA)")
 *     and lists of place or outlet names stay legitimately the same.
 * `operationName` is never checked: operation names stay as declared.
 *
 * Spanish not in the house's form (scripts/lib/house-style.ts: two spellings of
 * a name, « », "e hieren", "dic.") is counted too and never fails: it has one
 * right answer, and scripts/translate/house-style.ts writes it.
 *
 *   npx tsx scripts/check-translations.ts            report; exit 1 on any untranslated field
 *   npx tsx scripts/check-translations.ts --purge    delete every file with one
 *   npx tsx scripts/check-translations.ts --max-lag-days 14   also fail on lag
 *
 * Purging is the remedy, not a hack: a missing locale file makes the site
 * fall back to the English (src/lib/locale-data.ts), and `translate-data.yml`
 * plans a missing file as pending whatever its recorded hash
 * (scripts/lib/translation-run.ts `pendingFiles`), so the next run translates
 * it from the current English.
 *
 * Lag is reported, not failed on, by default. Since #400 a translation older
 * than the English is not served, so a lagging locale shows English rather
 * than last season's news; and a check that fails every pull request because a
 * weekly job is behind blocks authors who cannot fix it.
 * `scripts/check-translation-freshness.ts` reports the same lag in the nightly.
 */
import { existsSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { TRANSLATABLE_FIELDS } from '../src/lib/translation-fields.js';
import { collectLags } from './check-translation-freshness.js';
import { applyHouseStyle } from './translate/house-style.js';

const ROOT = resolve(import.meta.dirname ?? '.', '..');
const TRACKERS = join(ROOT, 'trackers');

export const LOCALES = ['es', 'fr', 'pt'] as const;
export type CheckedLocale = (typeof LOCALES)[number];

/** Fields checked per file: the translation spec, plus digests, minus names. */
export const CHECKED_FIELDS: Record<string, string[]> = {
  ...Object.fromEntries(
    Object.entries(TRANSLATABLE_FIELDS).map(([file, specs]) => [file, specs.map((s) => s.path).filter((p) => p !== 'operationName')]),
  ),
  'digests.json': ['[].title', '[].summary'],
};

// Function words that are English and not also es/fr/pt words ("a", "as",
// "en", "no" are left out on purpose).
const EN_WORDS = new Set(
  ('the of and to in with after for on by is are was were has have had from at its their amid over into says said ' +
    'will be been this that which an against than more under while who would could amid during since').split(' '),
);
const TARGET_WORDS: Record<CheckedLocale, Set<string>> = {
  es: new Set('el la los las de del que y en con por para una un se su sus al es tras entre sobre como más fue han'.split(' ')),
  fr: new Set('le la les des du de et en un une pour dans sur avec au aux est qui après par plus été ont'.split(' ')),
  pt: new Set('o os de do da dos das em no na nos nas e com para por um uma ao após que mais foi foram'.split(' ')),
};
// Words that may join a proper name without making it prose ("Costs of War",
// "Stars and Stripes", "Ministère de la Défense").
const NAME_JOINERS = new Set('of and for the de del du des la le y e da do & on in at'.split(' '));

function isNameSegment(segment: string): boolean {
  const words = segment.trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) return true;
  return words.every((w) => /^[\p{Lu}\p{N}"'“‘$€£~+#&-]/u.test(w) || NAME_JOINERS.has(w.toLowerCase()));
}

/**
 * The running prose of a field: HTML stripped, and comma/paren/slash-separated
 * segments that are only names dropped. A source list ("Données issues de
 * UNAMA, Brown University Costs of War Project, …") keeps only its prose part.
 */
export function proseOf(text: string): string {
  return text
    .replace(/<[^>]+>/g, ' ')
    .split(/[,;()/]/)
    .filter((seg) => !isNameSegment(seg))
    .join(' ');
}

/** Does this field read as English prose rather than the target language? */
export function looksEnglish(text: string, locale: CheckedLocale): boolean {
  const words = proseOf(text).toLowerCase().match(/[\p{L}']+/gu) ?? [];
  if (words.length < 5) return false;
  let en = 0;
  let target = 0;
  for (const w of words) {
    if (EN_WORDS.has(w)) en++;
    if (TARGET_WORDS[locale].has(w)) target++;
  }
  return en >= 2 && en >= 3 * target;
}

function wordCount(text: string): number {
  return (text.match(/\p{L}{2,}/gu) ?? []).length;
}

/** A list of short names ("Jinotega, Matagalpa, Estelí, Siuna"). */
function isNameList(text: string): boolean {
  const parts = text.split(/[,;/]/);
  return parts.length > 1 && parts.every((p) => wordCount(p) <= 2);
}

/** Every string at a spec path (`[].events[].title`), with where it was found. */
export function stringsAt(data: unknown, path: string): Array<{ at: string; value: string }> {
  const out: Array<{ at: string; value: string }> = [];
  const steps = path.split('.').flatMap((step) => (step.endsWith('[]') ? [step.slice(0, -2), '[]'] : [step])).filter(Boolean);
  const walk = (node: unknown, i: number, at: string): void => {
    if (i === steps.length) {
      if (typeof node === 'string') out.push({ at: at || '(root)', value: node });
      return;
    }
    const step = steps[i];
    if (step === '[]') {
      if (Array.isArray(node)) node.forEach((v, k) => walk(v, i + 1, `${at}[${k}]`));
      return;
    }
    if (node && typeof node === 'object' && step in (node as Record<string, unknown>)) {
      walk((node as Record<string, unknown>)[step], i + 1, at ? `${at}.${step}` : step);
    }
  };
  walk(data, 0, '');
  return out;
}

export interface Untranslated {
  at: string;
  value: string;
  reason: 'reads as English' | 'identical to the English';
}

/** Untranslated fields of one locale file, against its English counterpart. */
export function findUntranslated(english: unknown, translated: unknown, fields: string[], locale: CheckedLocale): Untranslated[] {
  const found: Untranslated[] = [];
  for (const field of fields) {
    const englishValues = new Set(stringsAt(english, field).map((s) => s.value.trim()));
    for (const { at, value } of stringsAt(translated, field)) {
      const v = value.trim();
      if (!v) continue;
      if (looksEnglish(v, locale)) found.push({ at, value: v, reason: 'reads as English' });
      else if (englishValues.has(v) && wordCount(v) >= 3 && !isNameList(v)) found.push({ at, value: v, reason: 'identical to the English' });
    }
  }
  return found;
}

export interface FileFinding {
  slug: string;
  locale: CheckedLocale;
  /** Relative to `data-{locale}/`. */
  file: string;
  /** Absolute path of the translated file. */
  path: string;
  fields: Untranslated[];
}

function readJson(path: string): unknown {
  try {
    return JSON.parse(readFileSync(path, 'utf8'));
  } catch {
    return undefined;
  }
}

/** The spec key for a file under `data-{locale}/` (`events/2026-01-01.json` → `events/*.json`). */
function specFor(rel: string): string[] | undefined {
  if (/^events\/[^/]+\.json$/.test(rel)) return CHECKED_FIELDS['events/*.json'];
  return CHECKED_FIELDS[rel];
}

function localeFiles(dir: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.isFile() && entry.name.endsWith('.json')) out.push(entry.name);
    else if (entry.isDirectory() && entry.name === 'events') {
      for (const f of readdirSync(join(dir, 'events'))) if (f.endsWith('.json')) out.push(`events/${f}`);
    }
  }
  return out.sort();
}

/** Every translated file holding at least one untranslated field. */
export function scanTrackers(trackersDir = TRACKERS): FileFinding[] {
  const findings: FileFinding[] = [];
  for (const slug of readdirSync(trackersDir).sort()) {
    for (const locale of LOCALES) {
      const dir = join(trackersDir, slug, `data-${locale}`);
      if (!existsSync(dir)) continue;
      for (const file of localeFiles(dir)) {
        const fields = specFor(file);
        if (!fields) continue;
        const path = join(dir, file);
        const translated = readJson(path);
        if (translated === undefined) continue; // invalid JSON is the schema check's job
        const english = readJson(join(trackersDir, slug, 'data', file));
        const untranslated = findUntranslated(english, translated, fields, locale);
        if (untranslated.length) findings.push({ slug, locale, file, path, fields: untranslated });
      }
    }
  }
  return findings;
}

/** Report lines. Pure, for tests. */
export function summarize(findings: FileFinding[], examples = 3): string[] {
  if (findings.length === 0) return ['No untranslated text in trackers/*/data-{es,fr,pt}/.'];
  const lines: string[] = [];
  const byKey = new Map<string, number>();
  for (const f of findings) byKey.set(`${f.locale} ${f.file.startsWith('events/') ? 'events/*.json' : f.file}`, (byKey.get(`${f.locale} ${f.file.startsWith('events/') ? 'events/*.json' : f.file}`) ?? 0) + 1);
  lines.push(`${findings.length} translated file(s) still hold English:`);
  for (const [k, n] of [...byKey].sort()) lines.push(`  ${k}: ${n}`);
  lines.push('');
  for (const f of findings.slice(0, 40)) {
    lines.push(`trackers/${f.slug}/data-${f.locale}/${f.file} — ${f.fields.length} field(s)`);
    for (const u of f.fields.slice(0, examples)) lines.push(`    ${u.at} (${u.reason}): ${u.value.slice(0, 90)}`);
  }
  if (findings.length > 40) lines.push(`… and ${findings.length - 40} more`);
  lines.push('');
  lines.push('Fix: npx tsx scripts/check-translations.ts --purge');
  lines.push('(the site falls back to English and the next translate-data.yml run re-translates the file).');
  return lines;
}

function parseArgs(argv: string[]) {
  const purge = argv.includes('--purge');
  const i = argv.indexOf('--max-lag-days');
  const maxLag = i >= 0 ? Number(argv[i + 1]) : undefined;
  if (maxLag !== undefined && !Number.isFinite(maxLag)) throw new Error('--max-lag-days needs a number');
  return { purge, maxLag };
}

const invokedDirectly = process.argv[1] && resolve(process.argv[1]) === resolve(import.meta.filename ?? '');
if (invokedDirectly) {
  const { purge, maxLag } = parseArgs(process.argv.slice(2));
  let findings = scanTrackers();
  let failed = false;

  if (purge) {
    for (const f of findings) {
      rmSync(f.path);
      console.log(`deleted trackers/${f.slug}/data-${f.locale}/${f.file} (${f.fields.length} untranslated field(s))`);
    }
    console.log(`Purged ${findings.length} file(s).`);
    // Verify the artefact, not the loop: scan again.
    findings = scanTrackers();
  }

  for (const line of summarize(findings)) console.log(line);
  if (findings.length) failed = true;

  const style = applyHouseStyle(ROOT, { write: false });
  console.log('');
  console.log(style.changes.length
    ? `House style: ${style.changes.length} Spanish text(s) in ${style.files.length} file(s) are not in its form — npx tsx scripts/translate/house-style.ts --write`
    : 'House style: every Spanish text is in its form.');
  for (const c of style.changes.slice(0, 3)) console.log(`    ${c.where}: ${c.was.slice(0, 80)} → ${c.now.slice(0, 80)}`);

  const lags = collectLags();
  const threshold = maxLag ?? 14;
  const behind = lags.filter((l) => l.days > threshold);
  console.log('');
  console.log(`Lag: ${behind.length} tracker×locale pair(s) more than ${threshold} days behind the English` +
    (behind.length ? ` (${LOCALES.map((l) => `${l} ${behind.filter((b) => b.locale === l).length}`).join(', ')})` : '') +
    (maxLag === undefined ? ' — reported only; such translations are not served (src/lib/locale-data.ts).' : '.'));
  if (maxLag !== undefined && behind.length) failed = true;

  process.exit(failed ? 1 : 0);
}
