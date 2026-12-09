/**
 * Shock templates (D-03, owner decision D3 in #476): a ready tracker.json
 * skeleton per kind of breaking story, so a tracker can be opened within hours
 * of something big happening instead of being designed from nothing.
 *
 * The templates live in src/data/tracker-templates/<kind>.json, deliberately
 * outside trackers/: about 75 scripts and every workflow glob walk
 * trackers/*, and a directory there without a real tracker in it would be
 * read as one. Each file carries:
 *
 *   tracker             a complete TrackerConfig (it must pass the schema) whose
 *                       topic-specific fields hold placeholders: "FILL: …"
 *                       strings and whole-world bounds
 *   fill                the paths a topic has to supply; the config is refused
 *                       while any of them still equals the template's value
 *                       or still contains "FILL:"
 *   kpis                the KPI skeleton: ids, labels, colours and where a
 *                       sourced value comes from. Only calendar KPIs
 *                       (dayCounter) are written to kpis.json by the scaffold;
 *                       every other KPI needs a sourced value first, so the
 *                       skeleton is a brief for the agent, never data
 *   searchContextHints  query shapes for ai.searchContext and the seed
 *
 * Callers: scripts/ci/draft-tracker.ts (`scaffold`, `mark`) for the hourly
 * scan's new_tracker branch, and scripts/ci/tracker-template.ts for
 * init-tracker.yml. docs/runbooks/shock-tracker.md is the operator's view.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { z } from 'zod';
import { TrackerConfigSchema } from '../../src/lib/tracker-config.js';
import { computeDayCount } from '../../src/lib/day-count.js';

export const TEMPLATE_DIR = join('src', 'data', 'tracker-templates');

export const TRACKER_TEMPLATE_KINDS = ['war', 'disaster', 'election', 'political-crisis'] as const;
export type TemplateKind = (typeof TRACKER_TEMPLATE_KINDS)[number];

/** Marker every placeholder string starts with. */
export const FILL_MARKER = 'FILL:';

const TemplateKpiSchema = z
  .object({
    id: z.string().regex(/^[a-z0-9-]+$/),
    label: z.string().min(1),
    color: z.enum(['red', 'amber', 'blue', 'green']),
    hint: z.string().min(1),
    dayCounter: z.object({ from: z.literal('startDate') }).optional(),
  })
  .strict();

export const TrackerTemplateSchema = z
  .object({
    kind: z.enum(TRACKER_TEMPLATE_KINDS),
    version: z.number().int().positive(),
    label: z.string().min(1),
    summary: z.string().min(1),
    fill: z.array(z.object({ path: z.string().min(1), hint: z.string().min(1) }).strict()).min(1),
    kpis: z.array(TemplateKpiSchema).min(4),
    searchContextHints: z.array(z.string().min(1)).min(2),
    tracker: z.record(z.string(), z.unknown()),
  })
  .strict();

export type TrackerTemplate = z.infer<typeof TrackerTemplateSchema>;

export function isTemplateKind(v: unknown): v is TemplateKind {
  return typeof v === 'string' && (TRACKER_TEMPLATE_KINDS as readonly string[]).includes(v);
}

/** Value at a dotted path (`map.bounds`), or undefined. */
export function getPath(obj: unknown, path: string): unknown {
  let cur: unknown = obj;
  for (const key of path.split('.')) {
    if (!cur || typeof cur !== 'object' || Array.isArray(cur)) return undefined;
    cur = (cur as Record<string, unknown>)[key];
  }
  return cur;
}

function containsMarker(v: unknown): boolean {
  if (typeof v === 'string') return v.includes(FILL_MARKER);
  if (Array.isArray(v)) return v.some(containsMarker);
  if (v && typeof v === 'object') return Object.values(v).some(containsMarker);
  return false;
}

const sameJson = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

/**
 * Parse and check a template object: the file's own shape, the tracker
 * against TrackerConfigSchema, every `fill` path present in the tracker or
 * deliberately absent (region, country), and the slug reserved for templates.
 * Throws with every problem found.
 */
export function parseTemplate(raw: unknown, expectedKind?: string): TrackerTemplate {
  const t = TrackerTemplateSchema.parse(raw);
  const problems: string[] = [];
  if (expectedKind && t.kind !== expectedKind) problems.push(`kind "${t.kind}" in a file named ${expectedKind}.json`);
  const parsed = TrackerConfigSchema.safeParse(t.tracker);
  if (!parsed.success) {
    for (const i of parsed.error.issues.slice(0, 8)) problems.push(`tracker.${i.path.join('.')}: ${i.message}`);
  }
  if (t.tracker.slug !== `template-${t.kind}`) problems.push(`tracker.slug must be "template-${t.kind}"`);
  if (t.tracker.status !== 'draft') problems.push('tracker.status must be "draft"');
  if (t.tracker.template !== undefined) problems.push('tracker.template is set by the scaffold, not the file');
  if (!t.kpis.some(k => k.dayCounter)) problems.push('kpis: needs one dayCounter KPI');
  if (problems.length) throw new Error(`template ${t.kind}: ${problems.join('; ')}`);
  return t;
}

export function templatePath(root: string, kind: TemplateKind): string {
  return join(root, TEMPLATE_DIR, `${kind}.json`);
}

export function loadTemplate(kind: TemplateKind, root = process.cwd()): TrackerTemplate {
  return parseTemplate(JSON.parse(readFileSync(templatePath(root, kind), 'utf8')), kind);
}

// ── Picking a template for a triage proposal ──

const DISASTER_WORDS =
  /\b(earthquake|quake|tremor|tsunami|hurricane|typhoon|cyclone|tropical storm|flood(s|ing)?|flash flood|landslide|mudslide|wildfire|bushfire|forest fire|eruption|volcan(o|ic)|drought|heatwave|heat wave|blizzard|avalanche|sismo|terremoto|hurac[aá]n|inundaci[oó]n|incendio forestal|erupci[oó]n)\b/i;
const ELECTION_WORDS =
  /\b(elections?|electoral|ballot|runoff|run-off|referendum|plebiscite|polls? (open|close)|vote count|snap vote|elecci[oó]n(es)?|comicios|segunda vuelta|plebiscito|refer[eé]ndum)\b/i;
const CRISIS_WORDS =
  /\b(coup|putsch|impeach(ment|ed)?|martial law|state of emergency|no-confidence|no confidence|resign(s|ed|ation)?|ousted|unrest|uprising|protests?|mass protests?|political crisis|constitutional crisis|government crisis|government collapse|dissolv(e|es|ed) parliament|golpe|destituci[oó]n|juicio pol[ií]tico|protestas?|estado de excepci[oó]n|crisis pol[ií]tica)\b/i;
const WAR_WORDS =
  /\b(war|invasion|invade[sd]?|offensive|airstrikes?|air strikes?|missile strikes?|drone strikes?|shelling|artillery|clashes|armed conflict|insurgen(t|ts|cy)|militants?|front ?line|troops|ceasefire|cease-fire|guerra|invasi[oó]n|bombardeos?|ofensiva|enfrentamientos)\b/i;

/**
 * Which template fits a triage `newTrackers` entry, or null when none does (a
 * science or culture story stays a from-scratch tracker). Deterministic: an
 * explicit `template` field wins, then the hazard words (a flood is a
 * disaster whatever domain the model chose), then elections, then the
 * political-crisis words (a coup is not a war even under "conflict"), then
 * war by domain or words, then any remaining governance story as a crisis.
 */
export function pickTemplateKind(entry: unknown): TemplateKind | null {
  const e = (entry && typeof entry === 'object' ? entry : {}) as Record<string, unknown>;
  const explicit = typeof e.template === 'string' ? e.template.trim().toLowerCase() : '';
  if (isTemplateKind(explicit)) return explicit;

  const str = (v: unknown) => (typeof v === 'string' ? v : '');
  const trigger = (e.triggerEvent && typeof e.triggerEvent === 'object' ? e.triggerEvent : {}) as Record<string, unknown>;
  const domain = str(e.suggestedDomain).trim().toLowerCase();
  const text = [str(e.suggestedName), str(e.suggestedSlug).replace(/-/g, ' '), str(trigger.summary)].join(' \n ');

  if (domain === 'disaster' || DISASTER_WORDS.test(text)) return 'disaster';
  if (ELECTION_WORDS.test(text)) return 'election';
  if (CRISIS_WORDS.test(text) && !(domain === 'conflict' && WAR_WORDS.test(text))) return 'political-crisis';
  if (domain === 'conflict' || WAR_WORDS.test(text)) return 'war';
  if (domain === 'governance') return 'political-crisis';
  return null;
}

// ── Instantiating ──

export interface InstantiateOptions {
  slug: string;
  /** YYYY-MM-DD */
  startDate: string;
  status: 'draft' | 'active';
}

/** The template's tracker with slug, start date, status and provenance set. Placeholders stay. */
export function instantiateTemplate(t: TrackerTemplate, opts: InstantiateOptions): Record<string, unknown> {
  if (!/^[a-z0-9][a-z0-9-]{0,59}$/.test(opts.slug)) throw new Error(`invalid slug ${JSON.stringify(opts.slug)}`);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(opts.startDate)) throw new Error(`invalid start date ${JSON.stringify(opts.startDate)}`);
  const config = structuredClone(t.tracker) as Record<string, unknown>;
  config.slug = opts.slug;
  config.startDate = opts.startDate;
  config.status = opts.status;
  config.template = { kind: t.kind, version: t.version };
  return config;
}

/**
 * The `fill` paths a config has not supplied yet: still equal to the
 * template's value (whole-world bounds, the placeholder preset), still
 * containing "FILL:", or missing where the template has no value to give.
 * Empty means the topic-specific part is done.
 */
export function unfilledFields(config: unknown, t: TrackerTemplate): string[] {
  const out: string[] = [];
  for (const { path } of t.fill) {
    const v = getPath(config, path);
    if (v === undefined || v === null || v === '' || sameJson(v, getPath(t.tracker, path)) || containsMarker(v)) {
      out.push(path);
    }
  }
  return out;
}

/** Any "FILL:" placeholder left anywhere in the config, by path. */
export function leftoverMarkers(config: unknown, prefix = ''): string[] {
  if (typeof config === 'string') return config.includes(FILL_MARKER) ? [prefix || '(root)'] : [];
  if (Array.isArray(config)) return config.flatMap((v, i) => leftoverMarkers(v, `${prefix}[${i}]`));
  if (config && typeof config === 'object') {
    return Object.entries(config).flatMap(([k, v]) => leftoverMarkers(v, prefix ? `${prefix}.${k}` : k));
  }
  return [];
}

/**
 * Throws when a config scaffolded from a template still carries placeholders.
 * A config without a `template` field is left alone (built from scratch).
 */
export function assertTemplateFilled(config: Record<string, unknown>, root = process.cwd()): void {
  const ref = config.template as { kind?: unknown } | undefined;
  if (!ref) return;
  if (!isTemplateKind(ref.kind)) throw new Error(`unknown template kind ${JSON.stringify(ref.kind)}`);
  const t = loadTemplate(ref.kind, root);
  const missing = [...new Set([...unfilledFields(config, t), ...leftoverMarkers(config)])];
  if (missing.length) {
    throw new Error(`still holds ${t.kind} template placeholders, fill: ${missing.join(', ')}`);
  }
}

// ── Scaffold files ──

/** The day-counter KPIs: pure calendar arithmetic, the only values a scaffold may write. */
export function calendarKpis(t: TrackerTemplate, startDate: string, now: Date): Record<string, unknown>[] {
  const day = computeDayCount(startDate, now) ?? 1;
  const since = new Date(`${startDate}T00:00:00Z`).toLocaleDateString('en-US', {
    month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC',
  });
  return t.kpis
    .filter(k => k.dayCounter)
    .map(k => ({
      id: k.id,
      dayCounter: { from: 'startDate' },
      label: k.label,
      value: String(Math.max(1, day)),
      color: k.color,
      source: `Since ${since}`,
      contested: false,
    }));
}

const EMPTY_ARRAY_FILES = [
  'timeline.json', 'map-points.json', 'map-lines.json', 'claims.json', 'political.json',
  'casualties.json', 'econ.json', 'strike-targets.json', 'retaliation.json', 'assets.json', 'digests.json',
];

/**
 * Files the scaffold writes, relative to the repo root. meta.json and
 * data/events/ are left to the agent (the headline and the first event must
 * come from the story; an empty events/ directory cannot be committed anyway). update-log.json has no
 * `lastRun`: a tracker nobody has updated yet is due at once, and the nightly
 * resolve skips one whose lastRun is under a day old.
 */
export function scaffoldFiles(
  t: TrackerTemplate,
  opts: InstantiateOptions,
  now = new Date(),
): Record<string, string> {
  const dir = join('trackers', opts.slug);
  const json = (v: unknown) => JSON.stringify(v, null, 2) + '\n';
  const files: Record<string, string> = {
    [join(dir, 'tracker.json')]: json(instantiateTemplate(t, opts)),
    [join(dir, 'data', 'kpis.json')]: json(calendarKpis(t, opts.startDate, now)),
    [join(dir, 'data', 'update-log.json')]: json({ tracker: opts.slug, sections: {} }),
  };
  for (const f of EMPTY_ARRAY_FILES) files[join(dir, 'data', f)] = '[]\n';
  return files;
}

/** Write the scaffold under `root`. Refuses to touch an existing tracker directory. */
export function writeScaffold(root: string, t: TrackerTemplate, opts: InstantiateOptions, now = new Date()): string[] {
  if (existsSync(join(root, 'trackers', opts.slug))) {
    throw new Error(`trackers/${opts.slug}/ already exists; a scaffold never overwrites a tracker`);
  }
  const written: string[] = [];
  for (const [rel, content] of Object.entries(scaffoldFiles(t, opts, now))) {
    const abs = join(root, rel);
    mkdirSync(dirname(abs), { recursive: true });
    writeFileSync(abs, content);
    written.push(rel);
  }
  return written;
}

/**
 * The prompt block for the agent that finishes a scaffolded tracker: what is
 * fixed, what to fill and with what, the KPI skeleton and the query shapes.
 */
export function renderTemplateBrief(t: TrackerTemplate, slug: string): string {
  const lines = [
    `TEMPLATE: ${t.kind} v${t.version} — ${t.label}. ${t.summary}`,
    '',
    `trackers/${slug}/tracker.json and the empty data files ALREADY EXIST, scaffolded from src/data/tracker-templates/${t.kind}.json.`,
    'Edit tracker.json in place; do not recreate it or the data files.',
    'KEEP as they are: slug, status, startDate, template, sections, navSections, militaryTabs, map.categories, eventTypes,',
    'ai.enabledSections, ai.updateIntervalDays, ai.updatePolicy, ai.backfillTargets. You may add one map category if the story needs it,',
    'and add tags, eraLabel, state, city or geoPath when they apply.',
    '',
    'FILL each of these (the workflow refuses the tracker while any still holds the template value or a "FILL:" placeholder):',
    ...t.fill.map(f => `- ${f.path}: ${f.hint}`),
    '',
    `KPI SKELETON for data/kpis.json (the calendar KPI ${t.kpis.filter(k => k.dayCounter).map(k => k.id).join(', ')} is already written).`,
    'Add one of these only with a value taken from a source you read, using this id, label and color; leave out any you cannot source. Never estimate:',
    ...t.kpis.filter(k => !k.dayCounter).map(k => `- ${k.id} "${k.label}" (${k.color}): ${k.hint}`),
    '',
    'SEARCH CONTEXT shapes for ai.searchContext and your own research (replace the <placeholders>):',
    ...t.searchContextHints.map(h => `- ${h}`),
  ];
  return lines.join('\n') + '\n';
}
