/**
 * ontology/statements-node.ts — load the dated statements (statements.ts)
 * and what reading them needs (the state and person catalogs, the subject
 * registry, the KPI map) from a repository root with node:fs, once per
 * process and root.
 *
 * Readers: PoliticalGrid (build), check-hero-freshness.ts and
 * check-kpi-contradictions.ts (monitors), statements-write.ts (the writer,
 * which reloads after it appends) and the prompt fragment
 * (scripts/prompts/statements.ts). A file that fails its schema throws: a
 * broken statement file must stop the build, not silently drop facts.
 */
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  KpiMapFileSchema,
  StatementFileSchema,
  SubjectFileSchema,
  currentPeriod,
  foldText,
  keyOf,
  reduceStatements,
  type KpiMapEntry,
  type Period,
  type Statement,
  type StatementProperty,
  type StatementSubject,
  type SubjectProperty,
} from './statements';
import { outletName } from '../outlet-name';
import { officeLine, politicalNote, type PoliticalNote } from './statements-display';
import { countryResolver, roleStatus, type PoliticalEntryLike, type RoleStatus } from './statements-roles';

export const STATEMENTS_DIR = 'ontology/statements';
export const INBOX_DIR = 'ontology/statements/inbox';
const MONTH_FILE = /^\d{4}-\d{2}\.json$/;

interface CatalogEntity {
  id: string;
  kind?: string;
  iso2?: string;
  labels: Record<string, string | undefined>;
  aliases?: Record<string, string[] | undefined>;
  demonyms?: Record<string, string[] | undefined>;
  countries?: string[];
}

function readJson(file: string): unknown {
  return JSON.parse(readFileSync(file, 'utf8'));
}

function catalog(root: string, file: string): CatalogEntity[] {
  const p = join(root, 'ontology', 'entities', file);
  if (!existsSync(p)) return [];
  const d = readJson(p) as { entities?: CatalogEntity[] };
  return Array.isArray(d.entities) ? d.entities : [];
}

/** Every statement on disk: the month files, then the inbox. */
export function readStatementFiles(root: string): { file: string; statements: Statement[] }[] {
  const out: { file: string; statements: Statement[] }[] = [];
  const dir = join(root, STATEMENTS_DIR);
  if (!existsSync(dir)) return out;
  const files = readdirSync(dir).filter((f) => MONTH_FILE.test(f)).sort().map((f) => join(STATEMENTS_DIR, f));
  const inbox = join(root, INBOX_DIR);
  if (existsSync(inbox)) files.push(...readdirSync(inbox).filter((f) => f.endsWith('.json')).sort().map((f) => join(INBOX_DIR, f)));
  for (const f of files) {
    const parsed = StatementFileSchema.safeParse(readJson(join(root, f)));
    if (!parsed.success) throw new Error(`${f}: ${parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ')}`);
    out.push({ file: f, statements: parsed.data.statements });
  }
  return out;
}

export interface StatementIndex {
  root: string;
  statements: Statement[];
  reduced: Map<string, SubjectProperty>;
  current: (subject: string, property: StatementProperty) => Period | null;
  subjects: StatementSubject[];
  kpiMap: KpiMapEntry[];
  states: CatalogEntity[];
  stateById: Map<string, CatalogEntity>;
  stateByIso: Map<string, CatalogEntity>;
  resolveCountry: (phrase: string) => string | null;
  person: (name: string) => { id: string; countries: string[]; label: string } | null;
  /** Human label of a subject (state or central bank). */
  subjectLabel: (subject: string, locale?: string) => string;
}

const cache = new Map<string, StatementIndex>();

export function loadStatementIndex(root: string = process.cwd(), opts: { fresh?: boolean } = {}): StatementIndex {
  if (!opts.fresh && cache.has(root)) return cache.get(root)!;
  const statements = readStatementFiles(root).flatMap((f) => f.statements);
  const reduced = reduceStatements(statements);
  const subjectsPath = join(root, STATEMENTS_DIR, 'subjects.json');
  const subjects = existsSync(subjectsPath) ? SubjectFileSchema.parse(readJson(subjectsPath)).subjects : [];
  const mapPath = join(root, STATEMENTS_DIR, 'kpi-map.json');
  const kpiMap = existsSync(mapPath) ? KpiMapFileSchema.parse(readJson(mapPath)).kpis : [];
  const states = catalog(root, 'states.json');
  // The daily discovery adds people the hand-built catalog lacks.
  const persons = [...catalog(root, 'persons.json'), ...catalog(root, 'discovered.json').filter((e) => e.kind === 'person')];
  const byName = new Map<string, CatalogEntity[]>();
  for (const p of persons) {
    const names = new Set<string>();
    for (const l of Object.values(p.labels)) if (l) names.add(foldText(l));
    for (const list of Object.values(p.aliases ?? {})) for (const a of list ?? []) if (a.includes(' ')) names.add(foldText(a));
    for (const n of names) (byName.get(n) ?? byName.set(n, []).get(n)!).push(p);
  }
  const stateById = new Map(states.map((s) => [s.id, s]));
  const subjectById = new Map(subjects.map((s) => [s.id, s]));
  const idx: StatementIndex = {
    root,
    statements,
    reduced,
    current: (subject, property) => currentPeriod(reduced.get(keyOf(subject, property))),
    subjects,
    kpiMap,
    states,
    stateById,
    stateByIso: new Map(states.filter((s) => s.iso2).map((s) => [s.iso2!, s])),
    resolveCountry: countryResolver(states),
    person: (name) => {
      const hits = byName.get(foldText(name.replace(/\(.*?\)/g, '')));
      if (!hits || hits.length !== 1) return null;
      return { id: hits[0].id, countries: hits[0].countries ?? [], label: hits[0].labels.en ?? name };
    },
    subjectLabel: (subject, locale = 'en') => {
      const s = stateById.get(subject) ?? subjectById.get(subject);
      const labels = (s?.labels ?? {}) as Record<string, string | undefined>;
      return labels[locale] ?? labels.en ?? subject;
    },
  };
  cache.set(root, idx);
  return idx;
}

interface TrackerLike {
  status?: string;
  temporal?: string;
  country?: string;
  endDate?: string;
}

/**
 * Status of each English political.json entry of a tracker against the
 * statements, by entry id. Localized pages carry the same ids, so the
 * English role decides for every locale.
 */
export function politicalStatuses(slug: string, root: string = process.cwd(), today: string = new Date().toISOString().slice(0, 10)): Map<string, RoleStatus> {
  const out = new Map<string, RoleStatus>();
  const dir = join(root, 'trackers', slug);
  const polPath = join(dir, 'data', 'political.json');
  if (!existsSync(polPath)) return out;
  let entries: PoliticalEntryLike[];
  let cfg: TrackerLike;
  try {
    entries = readJson(polPath) as PoliticalEntryLike[];
    cfg = readJson(join(dir, 'tracker.json')) as TrackerLike;
  } catch {
    return out;
  }
  if (!Array.isArray(entries)) return out;
  const idx = loadStatementIndex(root);
  if (!idx.statements.length) return out;
  const ctx = {
    resolveCountry: idx.resolveCountry,
    person: idx.person,
    trackerCountry: cfg.country ? (idx.stateByIso.get(cfg.country)?.id ?? null) : null,
    live: cfg.temporal !== 'historical' && !cfg.endDate,
    current: idx.current,
    today,
  };
  for (const e of entries) {
    if (typeof e.id !== 'string') continue;
    const st = roleStatus(e, ctx);
    if (st.kind !== 'none') out.set(e.id, st);
  }
  return out;
}

/**
 * PoliticalGrid's notes for a tracker, by entry id (statements-display.ts).
 * Empty when there are no statements, so a tracker without any renders as before.
 */
export function politicalNotes(slug: string, locale: string, root: string = process.cwd()): Map<string, PoliticalNote> {
  const out = new Map<string, PoliticalNote>();
  const idx = loadStatementIndex(root);
  for (const [id, st] of politicalStatuses(slug, root)) {
    const note = politicalNote(st, locale, idx.subjectLabel);
    if (note) out.set(id, note);
  }
  return out;
}

/**
 * Who an office's value names: its Wikidata id, or, for a statement written
 * before the catalog held the person, the one person who answers to the label.
 */
function holderId(idx: StatementIndex, value: Period['value']): string | null {
  if (value.type !== 'item') return null;
  return value.id ?? idx.person(value.label)?.id ?? null;
}

/** An office with its date and source, for a person named on a page. */
export interface OfficeHeld {
  text: string;
  source?: { name: string; url: string };
}

/**
 * The offices a person held on `day`, by Wikidata id: an event page passes the
 * event's day (who they were when it happened), an entity page today.
 */
export function officesHeld(personId: string, day: string, locale: 'en' | 'es' = 'en', root: string = process.cwd()): OfficeHeld[] {
  const idx = loadStatementIndex(root);
  const out: OfficeHeld[] = [];
  for (const sp of idx.reduced.values()) {
    if (sp.property !== 'headOfState' && sp.property !== 'headOfGovernment') continue;
    const p = currentPeriod(sp, day);
    if (!p || holderId(idx, p.value) !== personId) continue;
    const source = [...p.sources].filter((s) => /^https?:/.test(s.url)).sort((a, b) => a.tier - b.tier)[0];
    out.push({
      text: officeLine({ property: sp.property, country: idx.subjectLabel(sp.subject, locale), since: p.validFrom }, locale),
      ...(source ? { source: { name: outletName(source.name), url: source.url } } : {}),
    });
  }
  return out;
}

/** English labels of the offices the explorer shows as "Current role". */
const ROLE_LABELS: Partial<Record<StatementProperty, string>> = {
  headOfState: 'Head of state',
  headOfGovernment: 'Head of government',
};

/**
 * Offices each catalogued person holds on `asOf`, by Wikidata id: the
 * head-of-state and head-of-government statements whose period is in force
 * and whose value names the person by QID. For the graph explorer's
 * "Current role" (src/lib/ontology/explorer-node.ts); a person the
 * statements do not name has no entry.
 */
export function currentRolesById(
  root: string = process.cwd(),
  asOf: string = new Date().toISOString().slice(0, 10),
): Map<string, Array<{ role: string; of: string; since: string; sourceUrl?: string }>> {
  const idx = loadStatementIndex(root);
  const out = new Map<string, Array<{ role: string; of: string; since: string; sourceUrl?: string }>>();
  for (const sp of idx.reduced.values()) {
    const role = ROLE_LABELS[sp.property];
    if (!role) continue;
    const p = currentPeriod(sp, asOf);
    const holder = p && holderId(idx, p.value);
    if (!p || !holder) continue;
    const list = out.get(holder) ?? [];
    const url = p.sources.find((s) => typeof s.url === 'string' && s.url)?.url;
    list.push({ role, of: idx.subjectLabel(sp.subject), since: p.validFrom, ...(url ? { sourceUrl: url } : {}) });
    out.set(holder, list);
  }
  return out;
}

