/**
 * coverage/outlets.ts — the outlet registry (src/data/outlets.json): who an
 * outlet is, where it is based, what language it writes in, who owns it and,
 * only where an open source records it with a reference, its political lean.
 * Pure: the build script (scripts/coverage/build-outlets.ts) fetches Wikidata
 * (CC0) and writes the file; pages and the coverage job only read it.
 *
 * Honesty rules (W10):
 *  - Ownership comes from Wikidata's "instance of" (P31) and "owned by"
 *    (P127) labels, by fixed word lists below; nothing matched = unknown.
 *  - Lean comes only from Wikidata "political alignment" (P1387) statements
 *    that carry a reference. It is shown as "as recorded by Wikidata",
 *    relative to the outlet's own country, and an outlet without one is
 *    "unrated". Watchboard never assigns a lean of its own, and no rating
 *    from a commercial bias-rating service is imported (licence).
 *  - Tier is never stored here: it is the fixed table's
 *    (src/lib/source-tiers.ts), applied by whoever reads an item.
 */
import { z } from 'zod';
import { fold } from './text';

export const OWNERSHIP = ['state', 'state-funded', 'public-broadcaster', 'private', 'nonprofit', 'unknown'] as const;
export type Ownership = (typeof OWNERSHIP)[number];

export const LEANS = ['far-left', 'left', 'centre-left', 'centre', 'centre-right', 'right', 'far-right'] as const;
export type Lean = (typeof LEANS)[number];

export const OutletLeanSchema = z.object({
  position: z.enum(LEANS),
  /** Wikidata's label for the value, as recorded ("centre-left"). */
  label: z.string(),
  qid: z.string(),
  /** Where the position comes from: always "Wikidata P1387" here. */
  source: z.string(),
  /** References on the statement (only referenced statements are kept). */
  references: z.number().int().min(1),
});
export type OutletLean = z.infer<typeof OutletLeanSchema>;

export const OutletRecordSchema = z.object({
  id: z.string().regex(/^[a-z0-9][a-z0-9.-]*$/),
  name: z.string().min(1),
  /** Hosts the outlet publishes on (lowercase, no www). */
  domains: z.array(z.string()),
  /** Lowercased, diacritic-folded names it appears under (Google News tails, source names). */
  names: z.array(z.string()),
  /** ISO 3166-1 alpha-2, null when unknown or international. */
  country: z.string().length(2).nullable(),
  /** ISO 639-1, null when unknown or several. */
  language: z.string().min(2).max(3).nullable(),
  ownership: z.enum(OWNERSHIP),
  /** The P31/P127 labels the ownership was decided from (audit trail on the page's tooltip). */
  ownershipBasis: z.string().optional(),
  wikidata: z.string().regex(/^Q\d+$/).nullable(),
  lean: OutletLeanSchema.nullable(),
  /** "wikidata" (matched automatically), "override" (a person's edit in ontology/outlets/overrides.json). */
  origin: z.enum(['wikidata', 'override', 'seen']),
});
export type OutletRecord = z.infer<typeof OutletRecordSchema>;

export const OutletRegistrySchema = z.object({
  version: z.literal(1),
  generatedAt: z.string(),
  license: z.string(),
  outlets: z.array(OutletRecordSchema),
});
export type OutletRegistry = z.infer<typeof OutletRegistrySchema>;

export const nameKey = (s: string): string => fold(s.toLowerCase()).replace(/^the\s+/, '').replace(/[^a-z0-9]+/g, ' ').trim();

export function hostKey(host: string): string {
  return host.toLowerCase().replace(/^(www|m|amp|edition|english|en)\./, '').replace(/\.$/, '');
}

// ── Ownership from labels ──────────────────────────────────────────────────

const STATE_ITEM = /\b(state media|state-owned|state owned|government-owned|government owned|state news agency|state broadcaster|state television|state radio|official newspaper|government newspaper|propaganda)\b/i;
const PUBLIC_ITEM = /\b(public broadcast\w*|public service broadcast\w*|public television|public radio|public-service)\b/i;
const NONPROFIT_ITEM = /\b(non-?profit|not-for-profit|charitable|foundation|cooperative)\b/i;
const STATE_OWNER = /\b(sovereign state|country|government|ministry|state-owned|state owned|state enterprise|republic|kingdom|communist party|federal agency|state agency|public body|statutory corporation)\b/i;
const NONPROFIT_OWNER = /\b(non-?profit|not-for-profit|charit\w+|foundation|trust|cooperative|public benefit)\b/i;
const PRIVATE_OWNER = /\b(company|business|enterprise|corporation|conglomerate|holding|human|family|group|publisher|media company|limited|subsidiary|public company|privately held)\b/i;

/**
 * Ownership from the outlet's P31 labels and its owners' P31 labels.
 * Checks run in a fixed order: state, public broadcaster, nonprofit, private.
 */
export function classifyOwnership(itemClasses: string[], ownerClasses: string[][]): { ownership: Ownership; basis: string } {
  const item = itemClasses.join('; ');
  if (STATE_ITEM.test(item)) return { ownership: 'state', basis: `instance of: ${itemClasses.find((l) => STATE_ITEM.test(l))}` };
  if (PUBLIC_ITEM.test(item)) return { ownership: 'public-broadcaster', basis: `instance of: ${itemClasses.find((l) => PUBLIC_ITEM.test(l))}` };
  const owners = ownerClasses.map((l) => l.join('; '));
  const stateOwner = owners.find((o) => STATE_OWNER.test(o));
  if (stateOwner) return { ownership: 'state', basis: `owned by: ${stateOwner}` };
  if (NONPROFIT_ITEM.test(item)) return { ownership: 'nonprofit', basis: `instance of: ${itemClasses.find((l) => NONPROFIT_ITEM.test(l))}` };
  const npOwner = owners.find((o) => NONPROFIT_OWNER.test(o));
  if (npOwner) return { ownership: 'nonprofit', basis: `owned by: ${npOwner}` };
  const privOwner = owners.find((o) => PRIVATE_OWNER.test(o));
  if (privOwner) return { ownership: 'private', basis: `owned by: ${privOwner}` };
  if (/\b(public company|business|enterprise|privately held|company)\b/i.test(item)) return { ownership: 'private', basis: `instance of: ${itemClasses.find((l) => /company|business|enterprise|privately/i.test(l))}` };
  return { ownership: 'unknown', basis: '' };
}

/** An item is a news outlet when one of its P31 labels says so. */
export const NEWS_CLASS = /\b(newspaper|news|broadcast\w*|television|tv|radio|magazine|agency|website|media|channel|journal|periodical|tabloid|publication|wire service|daily|weekly|publisher)\b/i;
export const isNewsItem = (classes: string[]): boolean => classes.some((l) => NEWS_CLASS.test(l));

/** Wikidata P1387 value label → position on the seven-point scale; null when it is not a left–right position. */
export function leanFromLabel(label: string): Lean | null {
  const l = fold(label.toLowerCase()).replace(/center/g, 'centre').replace(/[_\s]+/g, '-');
  if (/far-left|radical-left|extreme-left/.test(l)) return 'far-left';
  if (/far-right|radical-right|extreme-right/.test(l)) return 'far-right';
  if (/centre-left/.test(l)) return 'centre-left';
  if (/centre-right/.test(l)) return 'centre-right';
  if (/^left(-wing)?$/.test(l)) return 'left';
  if (/^right(-wing)?$/.test(l)) return 'right';
  if (/^(centre|centrism|radical-centre)$/.test(l)) return 'centre';
  return null;
}

// ── Registry merge and lookup ──────────────────────────────────────────────

export type OutletOverride = Partial<Omit<OutletRecord, 'id' | 'origin'>> & { id: string; drop?: boolean; reason: string };

/**
 * Apply a person's overrides on top of the automatic records: a field an
 * override sets wins; `drop` removes a wrong match; an override with no
 * automatic record adds one (it needs `name`). Output sorted by id.
 */
export function mergeRegistry(auto: OutletRecord[], overrides: OutletOverride[]): OutletRecord[] {
  const byId = new Map(auto.map((r) => [r.id, { ...r }]));
  for (const o of overrides) {
    const cur = byId.get(o.id);
    if (o.drop) { byId.delete(o.id); continue; }
    const { reason: _reason, drop: _drop, ...fields } = o;
    if (cur) {
      byId.set(o.id, { ...cur, ...fields, names: [...new Set([...(cur.names ?? []), ...(fields.names ?? [])])], domains: [...new Set([...(cur.domains ?? []), ...(fields.domains ?? [])])], origin: 'override' });
    } else if (o.name) {
      byId.set(o.id, { domains: [], names: [nameKey(o.name)], country: null, language: null, ownership: 'unknown', wikidata: null, lean: null, ...fields, name: o.name, id: o.id, origin: 'override' } as OutletRecord);
    }
  }
  return onePerOutlet([...byId.values()]).sort((a, b) => a.id.localeCompare(b.id));
}

/**
 * Two records of one outlet become one: the same Wikidata item (BBC under
 * bbc.com and bbc.co.uk), or the same name when one of them was never
 * matched (ABC News under abcnews.com, counted as "another outlet" beside
 * ABC News). A person's edit wins, then the matched record.
 */
export function onePerOutlet(records: OutletRecord[]): OutletRecord[] {
  const rank = (r: OutletRecord): number => (r.origin === 'override' ? 0 : r.wikidata ? 1 : 2);
  const out: OutletRecord[] = [];
  for (const r of [...records].sort((a, b) => rank(a) - rank(b) || a.id.localeCompare(b.id))) {
    const same = out.find((o) => (r.wikidata ? o.wikidata === r.wikidata : nameKey(o.name) === nameKey(r.name)));
    if (!same) { out.push({ ...r }); continue; }
    same.domains = [...new Set([...same.domains, ...r.domains])];
    same.names = [...new Set([...same.names, ...r.names])];
  }
  return out;
}

/**
 * This week's records with what the last registry knew: a matched outlet is
 * not forgotten because it was quoted less or its name was written another
 * way, and a name is not replaced by the bare host.
 */
export function withPrevious(previous: OutletRecord[], records: OutletRecord[]): OutletRecord[] {
  const keys = (r: OutletRecord): string[] => [r.id, ...r.domains];
  const matched = new Set(records.filter((r) => r.wikidata).flatMap((r) => [r.wikidata, ...keys(r)]));
  const kept = previous.filter((r) => r.wikidata && r.origin === 'wikidata' && !matched.has(r.id) && !matched.has(r.wikidata));
  const known = new Set(kept.flatMap(keys));
  const before = new Map(previous.map((r) => [r.id, r.name]));
  return [
    ...records.filter((r) => r.wikidata || !keys(r).some((k) => known.has(k))).map((r) => (r.name === r.id ? { ...r, name: before.get(r.id) ?? r.name } : r)),
    ...kept,
  ];
}

/** Two-letter endings sold to anyone: they say nothing about the country. */
const OPEN_TLDS = new Set(['ai', 'am', 'cc', 'co', 'eu', 'fm', 'gg', 'im', 'in', 'io', 'is', 'it', 'la', 'ly', 'me', 'sh', 'so', 'st', 'to', 'tv', 'vc', 'ws']);

/** 1News of New Zealand (1news.co.nz) is not the 1News Wikidata files under Malaysia. */
export function hostContradictsCountry(host: string, country: string | null | undefined): boolean {
  const tld = host.split('.').pop() ?? '';
  if (!country || tld.length !== 2 || OPEN_TLDS.has(tld)) return false;
  return (tld === 'uk' ? 'gb' : tld) !== country.toLowerCase();
}

export interface OutletIndex {
  byDomain: Map<string, OutletRecord>;
  byName: Map<string, OutletRecord>;
  all: OutletRecord[];
}

export function indexRegistry(outlets: OutletRecord[]): OutletIndex {
  const byDomain = new Map<string, OutletRecord>();
  const byName = new Map<string, OutletRecord>();
  for (const o of outlets) {
    for (const d of o.domains) if (!byDomain.has(hostKey(d))) byDomain.set(hostKey(d), o);
    for (const n of [o.name, ...o.names]) {
      const k = nameKey(n);
      if (k && !byName.has(k)) byName.set(k, o);
    }
  }
  return { byDomain, byName, all: outlets };
}

/** The record for a host (longest registered suffix) or a name; null when unknown. */
export function lookupOutlet(idx: OutletIndex, q: { host?: string | null; name?: string | null }): OutletRecord | null {
  if (q.host) {
    const parts = hostKey(q.host).split('.');
    for (let i = 0; i < parts.length - 1; i++) {
      const hit = idx.byDomain.get(parts.slice(i).join('.'));
      if (hit) return hit;
    }
  }
  if (q.name) {
    const k = nameKey(q.name);
    const hit = idx.byName.get(k) ?? idx.byName.get(k.replace(/\s+(com|news|online)$/, ''));
    if (hit) return hit;
  }
  return null;
}
