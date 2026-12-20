/**
 * coverage/bullets.ts — the living summary of a story (W10): a short list of
 * bullets that grows as information arrives. Pure.
 *
 * Storage: trackers/<slug>/data/coverage/summary.json, one object per event
 * id. The nightly and hourly-scan agents append bullets there (their write
 * rule already covers trackers/<slug>/data/**), and the check below runs
 * right after each agent, against the committed file:
 *
 *  - a bullet already committed is never edited or removed: the check puts
 *    it back. A correction is a NEW bullet with `supersedes: <old id>`; the
 *    old one gets `supersededBy` and stays visible in "what changed";
 *  - a new bullet must name an event of the tracker, cite at least one of
 *    that event's source URLs, be one plain sentence of 20–280 characters,
 *    and every figure in it must appear in the event's own text or in the
 *    text of a cited source when the run has it;
 *  - the check, not the agent, stamps `id`, `addedAt` and `pipeline`.
 */
import { z } from 'zod';
import { urlKey } from './cluster';
import { shortHash, tokens } from './text';

export const BULLET_MIN_CHARS = 20;
export const BULLET_MAX_CHARS = 280;
export const MAX_NEW_PER_EVENT = 3;
export const MAX_PER_EVENT = 12;

export const BulletSchema = z.object({
  id: z.string().regex(/^b-[a-z0-9]+$/),
  text: z.string().min(BULLET_MIN_CHARS).max(BULLET_MAX_CHARS),
  sources: z.array(z.string().url()).min(1),
  addedAt: z.string(),
  pipeline: z.string(),
  supersededBy: z.string().optional(),
});
export type Bullet = z.infer<typeof BulletSchema>;

export const SummaryFileSchema = z.object({
  version: z.literal(1),
  events: z.record(z.string(), z.object({ bullets: z.array(BulletSchema) })),
});
export type SummaryFile = z.infer<typeof SummaryFileSchema>;

export const emptySummary = (): SummaryFile => ({ version: 1, events: {} });

export interface EventContext {
  title: string;
  detail?: string;
  sources: string[];
  /**
   * The other outlets the coverage clustering linked to this event
   * (ontology/coverage): a bullet may cite one of them, and its headline counts
   * as text the bullet's figures may come from. Before 2026-12-20 a bullet
   * could cite only the event's own sources, so it could never say what the
   * other outlets reported, and no agent wrote one.
   */
  coverage?: { url: string; headline: string | null }[];
}

export interface CheckContext {
  events: Map<string, EventContext>;
  /** Text of source pages the run read, by URL (optional: figures are then checked against it too). */
  sourceText?: Map<string, string>;
  now: string;
  pipeline: string;
}

export interface Rejection { eventId: string; text: string; reason: string }
export interface CheckResult {
  file: SummaryFile;
  accepted: { eventId: string; bullet: Bullet }[];
  rejected: Rejection[];
  /** Committed bullets the agent edited or removed, put back. */
  restored: number;
}

const FIGURE_RE = /\d[\d,.\u202f\u00a0]*\d|\d/g;
/** Figures of a text, normalised: thousands separators dropped, decimal comma → point. */
export function figuresOf(text: string): string[] {
  const out = new Set<string>();
  for (const m of text.match(FIGURE_RE) ?? []) {
    let f = m.replace(/[\u202f\u00a0]/g, '');
    if (/^\d{1,3}(,\d{3})+(\.\d+)?$/.test(f)) f = f.replace(/,/g, '');
    else if (/^\d{1,3}(\.\d{3})+(,\d+)?$/.test(f)) f = f.replace(/\./g, '').replace(',', '.');
    else f = f.replace(',', '.');
    f = f.replace(/\.$/, '');
    if (f) out.add(f);
  }
  return [...out];
}

const PIPELINE_WORDS = /\b(watchboard|tracker|this event|the event|logged|pipeline|light scan|heavy scan|triage|nightly|according to (the|our) (data|records))\b/i;

/** Why a candidate bullet is refused, or null when it passes. */
export function bulletProblem(raw: unknown, eventId: string, ctx: CheckContext): string | null {
  const b = raw as { text?: unknown; sources?: unknown };
  const ev = ctx.events.get(eventId);
  if (!ev) return 'unknown event id';
  if (typeof b?.text !== 'string') return 'no text';
  const text = b.text.trim();
  if (text.length < BULLET_MIN_CHARS || text.length > BULLET_MAX_CHARS) return `text must be ${BULLET_MIN_CHARS}-${BULLET_MAX_CHARS} characters`;
  if (/[\n\r]/.test(text) || /^[-*•]/.test(text)) return 'one plain sentence, no list markers or line breaks';
  if (/https?:\/\//.test(text)) return 'no URL in the text';
  if (PIPELINE_WORDS.test(text)) return 'pipeline wording';
  if (!Array.isArray(b.sources) || !b.sources.length) return 'no source URL';
  const headlineOf = new Map((ev.coverage ?? []).map((c) => [urlKey(c.url), c.headline ?? ''] as const));
  const own = new Set([...ev.sources.map((u) => urlKey(u)), ...headlineOf.keys()].filter(Boolean));
  const cited = b.sources.filter((u): u is string => typeof u === 'string');
  if (!cited.some((u) => own.has(urlKey(u)))) return 'cites no source URL of the event or of its coverage';
  const notOwn = cited.filter((u) => !own.has(urlKey(u)));
  if (notOwn.length) return `cites a URL neither the event nor its coverage has: ${notOwn[0]}`;
  const corpus = [ev.title, ev.detail ?? '', ...cited.map((u) => `${ctx.sourceText?.get(u) ?? ''} ${headlineOf.get(urlKey(u)) ?? ''}`)].join(' ');
  const known = new Set(figuresOf(corpus));
  const missing = figuresOf(text).filter((f) => !known.has(f));
  if (missing.length) return `figure ${missing[0]} is not in the event or its sources`;
  return null;
}

const near = (a: string, b: string): boolean => {
  const A = new Set(tokens(a));
  const B = tokens(b);
  if (!A.size || !B.length) return false;
  const common = B.filter((t) => A.has(t)).length;
  return common / Math.min(A.size, B.length) >= 0.8;
};

/**
 * Reconcile what the agent left in the file (`after`) with what is
 * committed (`before`): restore committed bullets, check and stamp new ones.
 */
export function checkSummary(before: SummaryFile, after: unknown, ctx: CheckContext): CheckResult {
  const out: SummaryFile = { version: 1, events: {} };
  const rejected: Rejection[] = [];
  const accepted: CheckResult['accepted'] = [];
  let restored = 0;
  for (const [id, e] of Object.entries(before.events)) out.events[id] = { bullets: e.bullets.map((b) => ({ ...b })) };

  const afterEvents = ((after as { events?: Record<string, { bullets?: unknown[] }> })?.events ?? {}) as Record<string, { bullets?: unknown[] }>;
  // Committed bullets the agent edited or dropped.
  for (const [id, e] of Object.entries(before.events)) {
    const now = afterEvents[id]?.bullets ?? [];
    for (const b of e.bullets) {
      const same = now.find((x) => (x as Bullet)?.id === b.id);
      if (!same || JSON.stringify(same) !== JSON.stringify(b)) restored++;
    }
  }

  for (const [eventId, e] of Object.entries(afterEvents).sort(([a], [b]) => a.localeCompare(b))) {
    const committed = new Set((before.events[eventId]?.bullets ?? []).map((b) => b.id));
    const fresh = (e?.bullets ?? []).filter((b) => !committed.has((b as Bullet)?.id));
    let added = 0;
    for (const raw of fresh) {
      const text = typeof (raw as Bullet)?.text === 'string' ? (raw as Bullet).text.trim() : String((raw as Bullet)?.text ?? '');
      const reject = (reason: string) => rejected.push({ eventId, text, reason });
      const problem = bulletProblem(raw, eventId, ctx);
      if (problem) { reject(problem); continue; }
      const list = out.events[eventId]?.bullets ?? [];
      if (list.length >= MAX_PER_EVENT) { reject(`event already has ${MAX_PER_EVENT} bullets`); continue; }
      if (added >= MAX_NEW_PER_EVENT) { reject(`more than ${MAX_NEW_PER_EVENT} new bullets in one run`); continue; }
      const sup = (raw as { supersedes?: unknown }).supersedes;
      const target = typeof sup === 'string' ? list.find((b) => b.id === sup) : undefined;
      if (sup !== undefined && (!target || target.supersededBy)) { reject('supersedes a bullet that does not exist or is already corrected'); continue; }
      if (list.some((b) => !b.supersededBy && b.id !== target?.id && near(b.text, text))) { reject('says what an existing bullet says'); continue; }
      const bullet: Bullet = {
        id: `b-${shortHash(`${eventId}|${text}`)}`,
        text,
        sources: [...new Set(((raw as Bullet).sources as string[]).filter((u) => typeof u === 'string'))],
        addedAt: ctx.now,
        pipeline: ctx.pipeline,
      };
      if (list.some((b) => b.id === bullet.id)) { reject('duplicate bullet'); continue; }
      if (target) target.supersededBy = bullet.id;
      out.events[eventId] = { bullets: [...list, bullet] };
      accepted.push({ eventId, bullet });
      added++;
    }
  }
  return { file: SummaryFileSchema.parse(out), accepted, rejected, restored };
}

/** Bullets as shown: current ones (not superseded) in order, and the full history newest first. */
export function summaryView(bullets: Bullet[]): { current: Bullet[]; history: Bullet[]; updatedAt: string | null } {
  const current = bullets.filter((b) => !b.supersededBy);
  const history = [...bullets].sort((a, b) => b.addedAt.localeCompare(a.addedAt) || a.id.localeCompare(b.id));
  return { current, history, updatedAt: history[0]?.addedAt ?? null };
}
