/**
 * ontology/statements.ts — dated statements: the one place where "who holds
 * an office" and "what a central bank's rate is" are recorded, with a date
 * and the sources that say so (plan phase 6, "hechos fechados").
 *
 * Why: the same fact lived in four free-text places that disagreed. On
 * 2026-12-20 Banxico's KPI said 6.50 % while the Nov 5 event said 6.25 %;
 * Netanyahu was "Prime Minister of Israel" in political.json of live trackers
 * ten days after the Eisenkot government was sworn in; 3,177 political.json
 * roles are prose nobody can check. A statement is small and checkable:
 *
 *   { subject: "Q801" (Israel), property: "headOfGovernment",
 *     value: { type: "item", id: "Q796885", label: "Gadi Eisenkot" },
 *     validFrom: "2026-12-10", sources: [the event's sources], … }
 *
 * Storage (scripts/ontology/statements-write.ts is the only writer):
 * `ontology/statements/YYYY-MM.json`, append-only, by the month of
 * `recordedAt`; the heavy scan's act jobs write one file per run under
 * `ontology/statements/inbox/` (parallel jobs never touch the same file) and
 * the nightly folds them into the month files. Nothing is ever rewritten in
 * place: a wrong statement is withdrawn by a later one that `retracts` it.
 *
 * The current value is not stored: `reduceStatements` computes it. Per
 * (subject, property) the statements are ordered by `validFrom`; a statement
 * with the same value confirms the period (its sources join it and
 * `confirmedAt` moves), one with another value closes the previous period on
 * its own `validFrom`. Two statements with the same `validFrom` and different
 * values: the later recorded one wins (a correction).
 *
 * Pure: no I/O. Node loader: `statements-node.ts`.
 */
import { z } from 'zod';
import { effectiveTier, sourceOrigin } from '../event-verification';

// ── Vocabulary ──

/** Subjects: a Wikidata QID (states come from ontology/entities/states.json) or a local id from ontology/statements/subjects.json. */
export const SUBJECT_RE = /^(?:Q[1-9]\d*|local:[a-z0-9]+(?:-[a-z0-9]+)*)$/;
export const QID_RE = /^Q[1-9]\d*$/;

/**
 * The closed property vocabulary. Small on purpose (owner decision
 * 2026-12-20: start with government offices and interest rates). Adding one
 * means: an entry here, a value type, and the extraction patterns that may
 * produce it (the seed of 2026-12-20) — never a free-form string.
 */
export const PROPERTIES = {
  /** A state's head of state (president, monarch). Value: a person. */
  headOfState: { value: 'item', subject: 'state' },
  /** A state's head of government (prime minister, premier, chancellor). Value: a person. */
  headOfGovernment: { value: 'item', subject: 'state' },
  /** A central bank's headline policy rate. Value: a percentage, or a range (Fed funds target). */
  policyRate: { value: 'quantity', subject: 'centralBank' },
} as const;
export type StatementProperty = keyof typeof PROPERTIES;
export const PROPERTY_IDS = Object.keys(PROPERTIES) as StatementProperty[];
export const PropertySchema = z.enum(PROPERTY_IDS as [StatementProperty, ...StatementProperty[]]);

export const PIPELINES = ['seed', 'nightly', 'hourly-scan', 'human'] as const;
export type StatementPipeline = (typeof PIPELINES)[number];

const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'YYYY-MM-DD');
const isoDateTime = z.string().regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z$/, 'ISO date-time in UTC');

export const ItemValueSchema = z.object({
  type: z.literal('item'),
  /** Wikidata QID when the person is in the catalog (ontology/entities/persons.json). */
  id: z.string().regex(QID_RE).optional(),
  label: z.string().trim().min(2).max(120),
});
export const QuantityValueSchema = z
  .object({
    type: z.literal('quantity'),
    amount: z.number().finite(),
    /** Upper bound of a target range ("3.75–4.00 %"). */
    upper: z.number().finite().optional(),
    unit: z.literal('percent'),
  })
  .refine((v) => v.upper === undefined || v.upper > v.amount, 'upper must be above amount');
export const StatementValueSchema = z.union([ItemValueSchema, QuantityValueSchema]);
export type ItemValue = z.infer<typeof ItemValueSchema>;
export type QuantityValue = z.infer<typeof QuantityValueSchema>;
export type StatementValue = z.infer<typeof StatementValueSchema>;

export const StatementSourceSchema = z.object({
  url: z.string().url(),
  name: z.string().trim().min(1),
  tier: z.number().int().min(1).max(4),
  /** The tracker event the source was cited by (the statement's evidence). */
  tracker: z.string().regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/),
  eventId: z.string().min(1),
});
export type StatementSource = z.infer<typeof StatementSourceSchema>;

export const StatementSchema = z
  .object({
    id: z.string().regex(/^st-[0-9a-f]{12}$/),
    subject: z.string().regex(SUBJECT_RE, 'subject must be a QID or local:<id>'),
    property: PropertySchema,
    value: StatementValueSchema,
    validFrom: isoDate,
    validTo: isoDate.optional(),
    sources: z.array(StatementSourceSchema).min(1),
    recordedAt: isoDateTime,
    recordedBy: z.enum(PIPELINES),
    /** Ids of earlier statements this one withdraws (append-only correction). */
    retracts: z.array(z.string().regex(/^st-[0-9a-f]{12}$/)).optional(),
    note: z.string().max(300).optional(),
  })
  .superRefine((s, ctx) => {
    const want = PROPERTIES[s.property].value;
    if (s.value.type !== want) ctx.addIssue({ code: 'custom', path: ['value', 'type'], message: `${s.property} takes a value of type ${want}` });
    if (s.validTo && s.validTo <= s.validFrom) ctx.addIssue({ code: 'custom', path: ['validTo'], message: 'validTo must be after validFrom' });
  });
export type Statement = z.infer<typeof StatementSchema>;

export const StatementFileSchema = z.object({
  version: z.literal(1),
  statements: z.array(StatementSchema),
});
export type StatementFile = z.infer<typeof StatementFileSchema>;

/** ontology/statements/subjects.json: subjects that are not states (central banks). */
export const SubjectSchema = z.object({
  id: z.string().regex(SUBJECT_RE),
  kind: z.literal('centralBank'),
  /** The state it belongs to (QID), when there is one (the ECB has none). */
  country: z.string().regex(QID_RE).optional(),
  labels: z.object({ en: z.string(), es: z.string().optional(), fr: z.string().optional(), pt: z.string().optional() }),
  /** Names the bank goes by in titles ("Banxico", "Fed"). Case-sensitive when all upper case. */
  aliases: z.array(z.string().min(2)),
  /** What its policyRate is ("deposit facility rate"). */
  rateName: z.string(),
});
export const SubjectFileSchema = z.object({ version: z.literal(1), subjects: z.array(SubjectSchema) });
export type StatementSubject = z.infer<typeof SubjectSchema>;

/** ontology/statements/kpi-map.json: KPIs that are a statement's current value. */
export const KpiMapEntrySchema = z.object({
  tracker: z.string(),
  kpiId: z.string(),
  subject: z.string().regex(SUBJECT_RE),
  property: PropertySchema,
});
export const KpiMapFileSchema = z.object({ version: z.literal(1), kpis: z.array(KpiMapEntrySchema) });
export type KpiMapEntry = z.infer<typeof KpiMapEntrySchema>;

// ── Ids, values ──

/** FNV-1a 64-bit as 16 hex digits: deterministic, dependency-free, browser-safe. */
function fnv64(s: string): string {
  let h = 0xcbf29ce484222325n;
  const prime = 0x100000001b3n;
  for (const b of new TextEncoder().encode(s)) {
    h ^= BigInt(b);
    h = (h * prime) & 0xffffffffffffffffn;
  }
  return h.toString(16).padStart(16, '0');
}

/** Lower-case, accents and punctuation folded, spaces collapsed. */
export function foldText(s: string): string {
  return s
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

export function valueKey(v: StatementValue): string {
  if (v.type === 'item') return v.id ? `item:${v.id}` : `item:${foldText(v.label)}`;
  return `q:${v.amount}:${v.upper ?? ''}:${v.unit}`;
}

/**
 * Same statement → same id, so ingesting a report twice, or the seed and a
 * nightly finding the same event, records it once.
 */
export function statementId(s: Pick<Statement, 'subject' | 'property' | 'value' | 'validFrom'> & { eventKey: string }): string {
  return `st-${fnv64([s.subject, s.property, valueKey(s.value), s.validFrom, s.eventKey].join('|')).slice(0, 12)}`;
}

/** Surname of a person's name ("Benjamin Netanyahu" → "netanyahu"; particles kept: "da silva"). */
export function surnameOf(name: string): string {
  const parts = foldText(name.replace(/\(.*?\)/g, '')).split(' ').filter(Boolean);
  return parts[parts.length - 1] ?? '';
}

/**
 * Two people are the same when their QIDs agree; without both QIDs, when the
 * folded names are equal, or one name's words all occur in the other and the
 * surnames agree ("Lula" is not enough: "Luiz Inácio Lula da Silva" vs
 * "Lula da Silva" is).
 */
export function samePerson(a: { id?: string; label: string }, b: { id?: string; label: string }): boolean {
  if (a.id && b.id) return a.id === b.id;
  const fa = foldText(a.label);
  const fb = foldText(b.label);
  if (!fa || !fb) return false;
  if (fa === fb) return true;
  if (surnameOf(fa) !== surnameOf(fb) || surnameOf(fa).length < 3) return false;
  const wa = fa.split(' ');
  const wb = new Set(fb.split(' '));
  const wa2 = new Set(wa);
  return wa.every((w) => wb.has(w)) || [...wb].every((w) => wa2.has(w));
}

export function sameValue(a: StatementValue, b: StatementValue): boolean {
  if (a.type === 'item' && b.type === 'item') return samePerson(a, b);
  if (a.type === 'quantity' && b.type === 'quantity') return a.amount === b.amount && (a.upper ?? null) === (b.upper ?? null) && a.unit === b.unit;
  return false;
}

/** "6.25%", "3.75–4.00%": two decimals, as every mapped KPI already writes it. */
export function formatQuantity(v: QuantityValue): string {
  const f = (n: number) => n.toFixed(2);
  return v.upper === undefined ? `${f(v.amount)}%` : `${f(v.amount)}–${f(v.upper)}%`;
}

export function formatValue(v: StatementValue): string {
  return v.type === 'item' ? v.label : formatQuantity(v);
}

/**
 * The sourcing bar every statement meets (the event bar, src/lib/event-verification.ts):
 * one source of tier ≤ 2, or two independent sources (different publishers)
 * of tier ≤ 3, with tiers from the fixed table rather than as declared.
 */
export function sourcesQualify(sources: ReadonlyArray<{ url?: unknown; name?: unknown; tier?: unknown }>): { ok: boolean; reason: string } {
  const tiers = sources.map((s) => effectiveTier(s));
  const best = tiers.length ? Math.min(...tiers) : 5;
  if (best <= 2) return { ok: true, reason: `tier ${best} source` };
  const origins = new Set<string>();
  sources.forEach((s, i) => {
    if (tiers[i] > 3) return;
    const o = sourceOrigin(s);
    if (o) origins.add(o);
  });
  if (origins.size >= 2) return { ok: true, reason: `${origins.size} independent tier ≤ 3 sources` };
  return { ok: false, reason: `best source tier ${best > 4 ? 'none' : best}, ${origins.size} independent of tier ≤ 3: needs one tier ≤ 2 or two independent tier ≤ 3` };
}

// ── Reducer ──

export interface Period {
  subject: string;
  property: StatementProperty;
  value: StatementValue;
  validFrom: string;
  /** Closed by the next period's validFrom, or by a statement's explicit validTo. */
  validTo?: string;
  /** Latest validFrom of a statement that confirmed this value (a rate "held at"). */
  confirmedAt: string;
  statementIds: string[];
  sources: StatementSource[];
}

export interface SubjectProperty {
  subject: string;
  property: StatementProperty;
  /** Oldest first. */
  periods: Period[];
}

export const keyOf = (subject: string, property: string): string => `${subject}|${property}`;

/**
 * Current value and history of every (subject, property). Retracted
 * statements are ignored, so is a statement retracting itself.
 */
export function reduceStatements(statements: readonly Statement[]): Map<string, SubjectProperty> {
  const retracted = new Set<string>();
  for (const s of statements) for (const r of s.retracts ?? []) if (r !== s.id) retracted.add(r);
  const groups = new Map<string, Statement[]>();
  const seen = new Set<string>();
  for (const s of statements) {
    if (retracted.has(s.id) || seen.has(s.id)) continue;
    seen.add(s.id);
    const k = keyOf(s.subject, s.property);
    (groups.get(k) ?? groups.set(k, []).get(k)!).push(s);
  }
  const out = new Map<string, SubjectProperty>();
  for (const [k, list] of groups) {
    list.sort((a, b) => a.validFrom.localeCompare(b.validFrom) || a.recordedAt.localeCompare(b.recordedAt) || a.id.localeCompare(b.id));
    const periods: Period[] = [];
    for (const s of list) {
      let last = periods[periods.length - 1];
      // A correction: same day, another value, recorded later — it replaces.
      if (last && !sameValue(last.value, s.value) && last.validFrom === s.validFrom) {
        periods.pop();
        last = periods[periods.length - 1];
      }
      if (last && sameValue(last.value, s.value) && (!last.validTo || s.validFrom < last.validTo)) {
        if (s.validFrom > last.confirmedAt) last.confirmedAt = s.validFrom;
        last.statementIds.push(s.id);
        for (const src of s.sources) if (!last.sources.some((x) => x.url === src.url)) last.sources.push(src);
        // Prefer the QID-bearing form of the same person.
        if (last.value.type === 'item' && s.value.type === 'item' && !last.value.id && s.value.id) last.value = s.value;
        if (s.validTo) last.validTo = s.validTo;
        continue;
      }
      if (last && (!last.validTo || last.validTo > s.validFrom)) last.validTo = s.validFrom;
      periods.push({
        subject: s.subject,
        property: s.property,
        value: s.value,
        validFrom: s.validFrom,
        ...(s.validTo ? { validTo: s.validTo } : {}),
        confirmedAt: s.validFrom,
        statementIds: [s.id],
        sources: [...s.sources],
      });
    }
    out.set(k, { subject: list[0].subject, property: list[0].property, periods });
  }
  return out;
}

/** The value in force on `day` (default: the open period), or null. */
export function currentPeriod(sp: SubjectProperty | undefined, day?: string): Period | null {
  if (!sp || !sp.periods.length) return null;
  if (!day) {
    const last = sp.periods[sp.periods.length - 1];
    return last.validTo ? null : last;
  }
  for (let i = sp.periods.length - 1; i >= 0; i--) {
    const p = sp.periods[i];
    if (p.validFrom <= day && (!p.validTo || day < p.validTo)) return p;
  }
  return null;
}

// ── KPIs ──

/** The first percentage (or percentage range) a KPI value states: "3.75–4.00% (…)" → {amount 3.75, upper 4}. */
export function percentOf(text: string): { amount: number; upper?: number } | null {
  const m = text.match(/(\d+(?:\.\d+)?)\s*%?\s*(?:[–—-]|to)\s*(\d+(?:\.\d+)?)\s*%|(\d+(?:\.\d+)?)\s*%/);
  if (!m) return null;
  if (m[3] !== undefined) return { amount: Number(m[3]) };
  return { amount: Number(m[1]), upper: Number(m[2]) };
}

/** Does a KPI value state the statement's figure? Ranges must match as ranges. */
export function kpiAgrees(kpiValue: string, v: QuantityValue): boolean {
  const p = percentOf(kpiValue);
  if (!p) return false;
  const close = (a: number, b: number) => Math.abs(a - b) < 1e-9;
  if (!close(p.amount, v.amount)) return false;
  if ((p.upper === undefined) !== (v.upper === undefined)) return false;
  return p.upper === undefined || close(p.upper, v.upper!);
}
