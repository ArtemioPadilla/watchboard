/**
 * The judge: rules, not the model, decide what reaches the screen — the same
 * stance as the social judge (scripts/lib/social-judge.ts), whose figure
 * check this reuses.
 *
 *   - every id the script names must exist in the context;
 *   - every figure it writes must be in the material it may draw from;
 *   - a quote must be the event's own words;
 *   - lengths fit the screen and the time.
 *
 * What it returns is a *plan*: the script's words plus everything resolved
 * from the data (coordinates, dates, KPI values, sources) — the model never
 * types a coordinate, a date on screen or a KPI value.
 *
 * Brief: a story whose text fails gets a deterministic version built from the
 * event itself (its title, its source), so a bad answer costs polish, never
 * the day. Deep dive: an optional scene that fails is dropped; if the hook,
 * the caveat or both the "where" and the timeline fail, the script is
 * rejected and nothing is published.
 */
import { geoCentroid, geoContains } from 'd3-geo';
import type { FeatureCollection } from 'geojson';
import { extractFigures, figureSet, isGrounded } from '../../../scripts/lib/social-judge.js';
import type { KpiRecord, SourceRef } from './data.js';
import type { BriefContext, DeepContext, StoryContext } from './context.js';
import { MONTHS, dataDate, dataDay, shortDate } from './dates.js';
import { saidTimes, spreadWords } from './timing.js';
import { BRIEF_CAPTION, BRIEF_MAP_CY, headlineBottom } from './beats.js';
import { countryAt, featureByName, fitCam, fitFeature, keepClear, offsetCam, POINT_CONTEXT_DEG, storyCam, toPlace, whereItHappened, worldName, type PlaceHit } from './places.js';
import { BRIEF_MAX, BRIEF_MIN } from './select.js';
import { strikeStated, type Side } from './strike.js';
import {
  AI_LABEL,
  BriefScriptSchema,
  DeepScriptSchema,
  type Arc,
  type BriefPlan,
  type BriefStory,
  type Cam,
  type DeepPlan,
  type DeepScene,
  type DeepScriptScene,
  type Kpi,
  type Place,
  type Source,
} from './types.js';

// ── Shared checks ────────────────────────────────────────────────────────────


/** "2026-12-14" → "December 14, 2026 14 Dec 2026" — the ways a date may be written, so its numbers are grounded. */
export function dateWords(iso: string): string {
  const m = iso.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return '';
  const month = MONTHS[Number(m[2]) - 1];
  const day = Number(m[3]);
  return `${month} ${day}, ${m[1]} ${day} ${month.slice(0, 3)} ${m[1]}`;
}

/** Figures in `text` that the grounding does not contain. */
export function ungrounded(text: string, grounding: string): string[] {
  const data = figureSet(grounding);
  return extractFigures(text).filter((f) => !isGrounded(f, data));
}

const BANNED = /\b(breaking|shocking|stunning|bombshell|slams?|you won'?t believe|must[- ]see|jaw[- ]dropping)\b|[#!]|https?:\/\/|\p{Extended_Pictographic}/iu;

export function styleProblem(text: string): string | null {
  const m = text.match(BANNED);
  return m ? `banned wording "${m[0]}"` : null;
}

const sentences = (s: string) => s.split(/(?<=[.?!])\s+/).filter((x) => x.trim()).length;
const squash = (s: string) => s.toLowerCase().replace(/[‘’]/g, "'").replace(/[“”]/g, '"').replace(/\s+/g, ' ').trim();

export const TIER_ORDER = (a: SourceRef, b: SourceRef) => a.tier - b.tier;
export const bestSource = (sources: SourceRef[]): Source => {
  const s = [...sources].sort(TIER_ORDER)[0];
  return s ? { name: s.name.replace(/ \(Bluesky post\)$/, ' (Bluesky)'), tier: s.tier, ...(s.url ? { url: s.url } : {}) } : { name: 'Unattributed', tier: 4 };
};

/**
 * A KPI ready to draw: the tracker's display value verbatim, plus its number
 * when the value is one plain figure ("4,386", "~50", "-6.4%",
 * "1.2M", "$100B"). Anything else ("3 of 5", "Ongoing") is shown as is.
 */
export function toKpi(k: KpiRecord): Kpi {
  const of = dataDate(k.source, k.lastUpdated);
  const base: Kpi = {
    id: k.id,
    label: k.label,
    value: k.value,
    ...(of ? { asOf: dataDay(of, k.lastUpdated ?? of) } : k.lastUpdated ? { asOf: shortDate(k.lastUpdated.slice(0, 10)), checked: true } : {}),
    ...(k.source ? { source: k.source } : {}),
    ...(k.tier ? { tier: k.tier } : {}),
  };
  const m = k.value.trim().match(/^([~≈$€£+-]{0,2})\s?(\d{1,3}(?:,\d{3})+|\d+)(\.\d+)?\s?(%|[MBK]|bn|million|billion)?(\+)?$/);
  if (!m) return base;
  const num = Number((m[2] + (m[3] ?? '')).replace(/,/g, ''));
  if (!Number.isFinite(num)) return base;
  const sign = m[1].includes('-') ? -1 : 1;
  return {
    ...base,
    num: sign * num,
    prefix: m[1].replace('-', ''),
    suffix: `${m[4] && m[4].length > 1 ? ` ${m[4]}` : m[4] ?? ''}${m[5] ?? ''}`,
    decimals: m[3] ? m[3].length - 1 : 0,
  };
}

export interface Verdict<P> {
  plan: P | null;
  problems: string[];
}

// ── Brief ────────────────────────────────────────────────────────────────────

export const BRIEF_LIMITS = { headline: 90, context: 110, say: 280, sayMin: 30, caveat: 34, elsewhere: 84, kpiValue: 18 };

/**
 * The headline the brief publishes. A model line that stops in the middle of
 * the event title ("…at Kyiv an hour") is replaced by the title, cut only
 * when the title itself is longer than the brief allows.
 */
export function publishedHeadline(model: string | undefined, title: string): string {
  const full = title.replace(/\s*[.;:]+$/, '');
  if (!model) return shortHeadline(full);
  const clipped = full.startsWith(model) && model.length < full.length && /^[\s,;:]/.test(full.slice(model.length));
  const chosen = clipped ? full : model;
  return chosen.length <= BRIEF_LIMITS.headline ? chosen : shortHeadline(chosen, BRIEF_LIMITS.headline);
}

/** A long title cut at its last clause break before `max` ("…new government after violent protests" → "…new government"); unchanged when there is none. */
export function shortHeadline(title: string, max = 72): string {
  if (title.length <= max) return title;
  const head = title.slice(0, max);
  let cut = -1;
  for (const re of [/[,;:] /g, / (after|amid|as|following|while|with|despite|over|since|in a|in the wake of) /gi]) {
    for (const m of head.matchAll(re)) if (m.index! > 24) cut = Math.max(cut, m.index!);
  }
  return cut > 0 ? dropHangingTime(title.slice(0, cut), title.slice(cut)) : title;
}

/**
 * "Russia fires missiles at Kyiv an hour | after the truce ends": the time
 * belongs to the part cut off, so it goes with it ("…at Kyiv"). A duration of
 * its own ("Truce holds for two days | after…") stays.
 */
function dropHangingTime(kept: string, rest: string): string {
  if (!/^ (after|following)\b/i.test(rest)) return kept;
  const m = kept.match(
    /(\S+)((?:\s+(?:just|only|barely|nearly|almost|about|less than|more than))*\s+(?:(?:an?|one|two|three|four|five|six|seven|eight|nine|ten|several|a few|\d+)\s+)?(?:seconds?|minutes?|hours?|days?|weeks?|months?|years?)|\s+(?:just|shortly|soon|right|immediately))$/i,
  );
  if (!m || /^(for|in|within|over|of|to|by|lasts?|lasted|next|first|last|every|per)$/i.test(m[1])) return kept;
  return kept.slice(0, kept.length - m[2].length).replace(/[,;:]$/, '');
}

const outletKey = (name: string) =>
  name
    .toLowerCase()
    .replace(/\s*\([^)]*\)\s*/g, ' ')
    .replace(/^the\s+/, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();

/**
 * A title's closing attribution to one of the event's own outlets
 * (", Infobae reports", "…, according to Reuters") taken off: the source line
 * under the headline already names it. A claim attributed to anyone else
 * (", Russia says", ", Hamas reports") stays, or the claim would read as fact.
 */
export function dropOutletAttribution(title: string, sources: { name: string }[]): string {
  const keys = sources.map((x) => outletKey(x.name)).filter(Boolean);
  for (const re of [/,\s+([^,]{2,48}?)\s+(?:reports|reported)$/i, /,?\s+according to\s+([^,]{2,48})$/i]) {
    const m = title.match(re);
    if (m && keys.includes(outletKey(m[1]))) return title.slice(0, m.index).trim();
  }
  return title;
}

export function fallbackText(s: StoryContext): { headline: string; say: string; caveat?: string } {
  const src = bestSource(s.sources);
  const title = dropOutletAttribution(s.title.replace(/\s*[.;:]+$/, ''), s.sources);
  return {
    headline: shortHeadline(title),
    say: `${title}. Reported by ${src.name}.`,
    ...(s.publishers === 1 ? { caveat: 'Single source' } : {}),
  };
}

/** The date a text may give a figure: the data's own, and the check's only when the source states none. */
const kpiDay = (k: KpiRecord) => {
  const day = (dataDate(k.source, k.lastUpdated) ?? k.lastUpdated ?? '').slice(0, 10);
  return day.length === 7 ? `${MONTHS[Number(day.slice(5)) - 1]} ${day.slice(0, 4)}` : day && dateWords(day);
};

export function storyGrounding(s: StoryContext, kpi?: KpiRecord): string {
  return [s.title, s.detail, s.trackerName, ...s.sources.map((x) => x.name), dateWords(s.eventDate), kpi ? `${kpi.label} ${kpi.value} ${kpiDay(kpi)}` : ''].join('\n');
}

type BriefEntry = NonNullable<ReturnType<typeof BriefScriptSchema.safeParse>['data']>['stories'][number];

export function checkBriefEntry(s: StoryContext, e: BriefEntry): string[] {
  const p: string[] = [];
  const kpi = e.kpiId ? s.kpis.find((k) => k.id === e.kpiId) : undefined;
  if (e.kpiId && !kpi) p.push(`kpiId ${e.kpiId} is not one of the story's KPIs`);
  if (e.link && !s.places.some((x) => x.id === e.link!.placeId)) p.push(`link place ${e.link.placeId} is not listed`);
  if (e.headline.length < 12 || e.headline.length > BRIEF_LIMITS.headline) p.push(`headline is ${e.headline.length} characters`);
  if (e.headline === e.headline.toUpperCase() && /[A-Z]{4}/.test(e.headline)) p.push('headline in capitals');
  if (e.context && e.context.length > BRIEF_LIMITS.context) p.push(`context is ${e.context.length} characters`);
  if (e.say.length < BRIEF_LIMITS.sayMin || e.say.length > BRIEF_LIMITS.say) p.push(`say is ${e.say.length} characters`);
  if (sentences(e.say) > 3) p.push('say has more than 3 sentences');
  if (e.caveat && e.caveat.length > BRIEF_LIMITS.caveat) p.push(`caveat is ${e.caveat.length} characters`);
  const text = [e.headline, e.context ?? '', e.say, e.caveat ?? ''].join('\n');
  const style = styleProblem(text);
  if (style) p.push(style);
  const missing = ungrounded(text, storyGrounding(s, kpi));
  if (missing.length) p.push(`figures not in the event or its KPI: ${missing.join(', ')}`);
  return p;
}

const sideOf = (x: Place, world: FeatureCollection): Side => ({ name: x.name, country: worldName(x.name, world) ?? countryAt(x.lon, x.lat, world) });

/** A story is drawn where it happened, so a strike lands there: from the other place, and only when the event says that is who struck. */
function briefArcs(s: StoryContext, other: PlaceHit, kind: Arc['kind'], world: FeatureCollection): Arc[] {
  const [here, there] = [toPlace(s.place), toPlace(other)];
  if (kind !== 'strike') return [{ from: here, to: there, kind }];
  return strikeStated([s.title, s.detail], sideOf(there, world), sideOf(here, world), true) ? [{ from: there, to: here, kind }] : [];
}

export function briefStory(s: StoryContext, e: BriefEntry | null, world: FeatureCollection): BriefStory {
  const fb = fallbackText(s);
  // A value too long for its line ("~18% (front largely frozen since…)") is left out rather than run off the frame.
  const kpi = e?.kpiId ? s.kpis.find((k) => k.id === e.kpiId && k.value.length <= BRIEF_LIMITS.kpiValue) : undefined;
  const link = e?.link && !s.place.nowhere ? s.places.find((x) => x.id === e.link!.placeId) : undefined;
  const place = toPlace(s.place);
  const arcs = link ? briefArcs(s, link, e!.link!.kind, world) : [];
  const pts: [number, number][] = arcs.length ? arcs.flatMap((a) => [a.from, a.to]).map((x) => [x.lon, x.lat]) : [[place.lon, place.lat]];
  const feature = s.focus ? featureByName(s.focus, world) : null;
  const framed = offsetCam(arcs.length ? fitCam(pts, 1.5) : storyCam(s.place, feature), 0, 70);
  // Room for one more line of headline (the Spanish one is longer), and for the pin's fade above the captions.
  const cam = s.place.nowhere ? fitCam([[place.lon, place.lat]], Math.min(70, Math.max(POINT_CONTEXT_DEG, s.regionDeg ?? 70))) : keepClear(framed, pts, BRIEF_MAP_CY, headlineBottom(e?.headline ?? fb.headline) + 120, BRIEF_CAPTION.top - 70);
  // Whole titles only: a cut could drop who says so ("…, Houthis say") and leave a claim standing as fact.
  const row = (x: { date: string; title: string; sources: SourceRef[] }) => ({ date: x.date, text: dropOutletAttribution(x.title, x.sources), source: bestSource(x.sources) });
  const fits = (x: { text: string }) => x.text.length <= BRIEF_LIMITS.elsewhere;
  const elsewhere = (s.elsewhere ?? []).map((x) => ({ ...row(x), place: toPlace(x.place) })).filter(fits);
  const highlight = e?.highlight && e.headline.includes(e.highlight) ? e.highlight : undefined;
  return {
    slug: s.slug,
    tracker: s.tracker,
    eventId: s.eventId,
    eventDate: s.eventDate,
    headline: publishedHeadline(e?.headline, s.title),
    ...(highlight ? { highlight } : {}),
    ...(e?.context ? { context: e.context } : {}),
    say: e?.say ?? fb.say,
    place,
    ...(s.place.nowhere ? { nowhere: true } : {}),
    focus: s.focus ? [s.focus] : [],
    cam,
    arcs,
    ...(kpi ? { kpi: toKpi(kpi) } : {}),
    elsewhere,
    earlier: elsewhere.length ? [] : (s.earlier ?? []).map(row).filter(fits).slice(0, 2).sort((a, b) => b.date.localeCompare(a.date)),
    source: bestSource(s.sources),
    ...((e ? e.caveat ?? fb.caveat : fb.caveat) ? { caveat: (e ? e.caveat ?? fb.caveat : fb.caveat)! } : {}),
    ...(e ? {} : { fallback: true }),
  };
}

export const BRIEF_OUTRO = "That's the brief. Every story's timeline and sources are on watchboard dot dev.";
export const PROGRESS_OUTRO = "That's what went right. Every story's timeline and sources are on watchboard dot dev.";

export function judgeBrief(ctx: BriefContext, raw: unknown, world: FeatureCollection): Verdict<BriefPlan> & { fallbacks: string[] } {
  const problems: string[] = [];
  const fallbacks: string[] = [];
  const parsed = raw === undefined ? null : BriefScriptSchema.safeParse(raw);
  if (parsed && !parsed.success) problems.push(`script does not match the schema: ${parsed.error.issues.slice(0, 3).map((i) => `${i.path.join('.')}: ${i.message}`).join('; ')}`);
  if (raw === undefined) problems.push('no script: every story uses its deterministic text');
  const entries = parsed?.success ? parsed.data.stories : [];
  // The spare stories of the progress edition stand in for the ones the session, having read them whole, says are not good news.
  const progress = ctx.edition === 'progress';
  const told = ctx.stories.filter((s) => {
    const no = progress && entries.some((x) => x.eventId === s.eventId && x.notGoodNews);
    if (no) problems.push(`${s.eventId}: left out, not good news once read whole`);
    return !no;
  }).slice(0, BRIEF_MAX);
  const stories = told.map((s) => {
    const e = entries.find((x) => x.eventId === s.eventId) ?? null;
    const p = e ? checkBriefEntry(s, e) : ['no entry for this story'];
    if (p.length) {
      if (raw !== undefined) problems.push(...p.map((x) => `${s.eventId}: ${x}`));
      fallbacks.push(s.eventId);
      return briefStory(s, null, world);
    }
    return briefStory(s, e, world);
  });
  // Bad news under "progress" is worse than no video.
  if (progress && stories.length < BRIEF_MIN) return { plan: null, problems: [...problems, `${stories.length} good-news stor${stories.length === 1 ? 'y' : 'ies'} left (< ${BRIEF_MIN})`], fallbacks };
  return {
    plan: { format: 'brief', edition: ctx.edition ?? 'daily', date: ctx.date, stories, outro: { say: progress ? PROGRESS_OUTRO : BRIEF_OUTRO, trackers: ctx.trackers }, geo: [], lang: 'en', aiLabel: AI_LABEL },
    problems,
    fallbacks,
  };
}

// ── Deep dive ────────────────────────────────────────────────────────────────

export const DEEP_LIMITS = { sayScene: 320, totalMin: 380, totalMax: 1150, headline: 56, label: 32, line: 60, quote: 180, title: 70 };
const COLORS = { red: '#FF4D52', amber: '#FFB224', blue: '#4C8DFF', green: '#3DD68C' } as const;
const REQUIRED: DeepScriptScene['kind'][] = ['hook', 'caveat'];
const ORDER: DeepScene['kind'][] = ['hook', 'where', 'timeline', 'numbers', 'quote', 'list', 'caveat', 'next', 'outro'];

export const DEEP_OUTRO = 'Follow this story, with every source, on watchboard dot dev.';

/** What a deep dive can lose when it runs long, first to go first. */
const TRIM: DeepScriptScene['kind'][] = ['quote', 'list', 'numbers', 'next'];

/** The scenes to take out, one at a time and in order, for the narration to fit; each index is into the list left by the ones before. */
export function trimTo(scenes: readonly { kind: string; say: string }[], max: number): [number, string][] {
  const left = [...scenes];
  const out: [number, string][] = [];
  for (const kind of TRIM) {
    const total = left.reduce((n, s) => n + s.say.length, 0);
    if (total <= max) break;
    const i = left.findIndex((s) => s.kind === kind);
    if (i < 0) continue;
    left.splice(i, 1);
    out.push([i, `left out, the narration was ${total} characters (> ${max})`]);
  }
  return out;
}

export function deepGrounding(ctx: DeepContext): string {
  return [
    ctx.trackerName,
    ...ctx.events.map((e) => `${e.title}\n${e.detail}\n${dateWords(e.date)}\n${e.sources.map((s) => s.name).join(', ')}`),
    ...ctx.kpis.map((k) => `${k.label} ${k.value} ${k.source ?? ''} ${kpiDay(k)}`),
    dateWords(ctx.date),
  ].join('\n');
}

const textOf = (s: DeepScriptScene): string => {
  switch (s.kind) {
    case 'hook': return `${s.headline}\n${s.say}`;
    case 'where': return s.say;
    case 'timeline': return `${s.items.map((i) => i.label).join('\n')}\n${s.say}`;
    case 'numbers': return s.say;
    case 'quote': return `${s.text}\n${s.say}`;
    case 'list': return `${s.title}\n${s.items.join('\n')}\n${s.say}`;
    case 'caveat': return `${s.known.join('\n')}\n${s.unknown.join('\n')}\n${s.say}`;
    case 'next': return `${s.label}\n${s.say}`;
  }
};

export function homeCam(ctx: Pick<DeepContext, 'bounds' | 'center'>): Cam {
  const b = ctx.bounds;
  if (b) return fitCam([[b.lonMin, b.latMin], [b.lonMax, b.latMax], [b.lonMin, b.latMax], [b.lonMax, b.latMin]], 1.2);
  return fitCam([[ctx.center.lon, ctx.center.lat]], 2.5);
}

/** Problems with one scene; empty when it may be drawn. */
export function checkDeepScene(ctx: DeepContext, s: DeepScriptScene, grounding: string): string[] {
  const p: string[] = [];
  const ev = (id: string) => ctx.events.find((e) => e.id === id);
  const pl = (id: string) => ctx.places.find((x) => x.id === id);
  if (s.say.length < 20 || s.say.length > DEEP_LIMITS.sayScene) p.push(`say is ${s.say.length} characters`);
  if (sentences(s.say) > 3) p.push('say has more than 3 sentences');
  const style = styleProblem(textOf(s));
  if (style) p.push(style);
  const missing = ungrounded(textOf(s), grounding);
  if (missing.length) p.push(`figures not in the context: ${missing.join(', ')}`);
  switch (s.kind) {
    case 'hook':
      if (s.eventId !== ctx.anchorEventId) p.push('hook is not about the anchor event');
      if (s.headline.length > DEEP_LIMITS.headline) p.push(`headline is ${s.headline.length} characters`);
      break;
    case 'where':
      for (const id of s.placeIds) if (!pl(id)) p.push(`place ${id} is not listed`);
      for (const h of s.highlights) if (!ctx.countries.includes(h.country)) p.push(`country "${h.country}" is not listed`);
      for (const a of s.arcs) if (!pl(a.from) || !pl(a.to)) p.push(`arc ${a.from}→${a.to} names an unlisted place`);
      if (!s.placeIds.length && !s.highlights.length) p.push('nothing to show');
      break;
    case 'timeline':
      for (const i of s.items) {
        if (!ev(i.eventId)) p.push(`event ${i.eventId} is not listed`);
        if (i.label.length > DEEP_LIMITS.label) p.push(`label "${i.label}" is too long`);
      }
      if (new Set(s.items.map((i) => i.eventId)).size !== s.items.length) p.push('an event appears twice');
      break;
    case 'numbers':
      for (const id of s.kpiIds) if (!ctx.kpis.some((k) => k.id === id)) p.push(`kpi ${id} is not listed`);
      break;
    case 'quote': {
      const e = ev(s.eventId);
      if (!e) p.push(`event ${s.eventId} is not listed`);
      else if (!squash(`${e.title} ${e.detail}`).includes(squash(s.text.replace(/^["“]|["”]$/g, '')))) p.push('quote is not word for word from the event');
      if (s.text.length > DEEP_LIMITS.quote) p.push(`quote is ${s.text.length} characters`);
      break;
    }
    case 'list':
      if (!ev(s.eventId)) p.push(`event ${s.eventId} is not listed`);
      for (const i of s.items) if (i.length > DEEP_LIMITS.line) p.push(`item "${i.slice(0, 20)}…" is too long`);
      break;
    case 'caveat':
      for (const id of s.eventIds) if (!ev(id)) p.push(`event ${id} is not listed`);
      for (const l of [...s.known, ...s.unknown]) if (l.length > DEEP_LIMITS.line) p.push(`line "${l.slice(0, 20)}…" is too long`);
      break;
    case 'next': {
      const e = ev(s.eventId);
      if (!e) p.push(`event ${s.eventId} is not listed`);
      if (s.placeId && !pl(s.placeId)) p.push(`place ${s.placeId} is not listed`);
      if (s.label.length > DEEP_LIMITS.label + 8) p.push(`label is ${s.label.length} characters`);
      break;
    }
  }
  return p;
}

const sourcesOf = (ctx: DeepContext, ids: string[]): Source[] => {
  const seen = new Map<string, Source>();
  for (const id of ids) for (const s of ctx.events.find((e) => e.id === id)?.sources ?? []) {
    const key = s.name.toLowerCase();
    if (!seen.has(key) || seen.get(key)!.tier > s.tier) seen.set(key, { name: s.name, tier: s.tier });
  }
  return [...seen.values()].sort((a, b) => a.tier - b.tier).slice(0, 4);
};

/** Where an event of the deep dive happened (places.ts whereItHappened), or undefined rather than a guess. */
export function placeOfEvent(ctx: DeepContext, id: string, world: FeatureCollection): PlaceHit | undefined {
  const e = ctx.events.find((x) => x.id === id);
  return e && whereItHappened(e.title, e.detail, ctx.places, world);
}

/** The tracker's country as a place: its centre when that falls inside the country, else the country's own centroid. */
function homePlace(ctx: DeepContext, world: FeatureCollection): Place {
  const f = ctx.focus[0] ? featureByName(ctx.focus[0], world) : null;
  if (!f || geoContains(f, [ctx.center.lon, ctx.center.lat])) return { name: ctx.focus[0] ?? ctx.tracker, ...ctx.center };
  const [lon, lat] = geoCentroid(f);
  return { name: ctx.focus[0], lon, lat };
}

/** A stated date the event's own text carries ("December 31" for 2026-12-31). */
function dateStatedIn(iso: string, text: string): boolean {
  const m = iso.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return false;
  const month = MONTHS[Number(m[2]) - 1];
  const day = Number(m[3]);
  const re = new RegExp(`\\b(${month}|${month.slice(0, 3)})\\.?\\s+${day}\\b|\\b${day}\\s+(${month}|${month.slice(0, 3)})\\b`, 'i');
  return re.test(text);
}

export function buildDeepScene(ctx: DeepContext, s: DeepScriptScene, home: Cam, world: FeatureCollection): DeepScene {
  const pl = (id: string) => ctx.places.find((x) => x.id === id)!;
  const ev = (id: string) => ctx.events.find((e) => e.id === id)!;
  switch (s.kind) {
    case 'hook': {
      const e = ev(s.eventId);
      const at = placeOfEvent(ctx, s.eventId, world);
      const place = at ? toPlace(at) : homePlace(ctx, world);
      const country = at?.kind === 'country' ? worldName(at.name, world) : ctx.focus[0];
      const src = bestSource(e.sources);
      return {
        kind: 'hook',
        say: s.say,
        headline: s.headline,
        ...(s.highlight && s.headline.includes(s.highlight) ? { highlight: s.highlight } : {}),
        sub: `Reported ${shortDate(e.date).replace(/^(\w)(\w+)/, (_, a: string, b: string) => a + b.toLowerCase())} · ${src.name}`,
        place,
        cam: offsetCam(storyCam({ ...place, kind: at?.kind ?? 'center' }, country ? featureByName(country, world) : null), 0, 40),
      };
    }
    case 'where': {
      const places = s.placeIds.map((id) => toPlace(pl(id)));
      const texts = ctx.events.flatMap((e) => [e.title, e.detail]);
      const arcs: Arc[] = s.arcs
        .map((a) => ({ from: toPlace(pl(a.from)), to: toPlace(pl(a.to)), kind: a.kind }))
        .filter((a) => a.kind !== 'strike' || strikeStated(texts, sideOf(a.from, world), sideOf(a.to, world)));
      const pts: [number, number][] = [...places, ...arcs.flatMap((a) => [a.from, a.to])].map((p) => [p.lon, p.lat]);
      const highlightPts = s.highlights.flatMap((h) => {
        const f = featureByName(h.country, world);
        if (!f) return [];
        const c = fitFeature(f);
        return [[c.lon, c.lat] as [number, number]];
      });
      return {
        kind: 'where',
        say: s.say,
        places,
        highlights: s.highlights.map((h) => ({ name: h.country, color: h.color })),
        arcs,
        cam: fitCam([...pts, ...highlightPts].length ? [...pts, ...highlightPts] : [[home.lon, home.lat]], 1.6),
      };
    }
    case 'timeline': {
      const items = s.items
        .map((i) => {
          const at = placeOfEvent(ctx, i.eventId, world);
          return { date: ev(i.eventId).date, label: i.label, ...(at ? { place: toPlace(at) } : {}) };
        })
        .sort((a, b) => a.date.localeCompare(b.date));
      // Only what the voice names, or the picture runs ahead of it: "DEC 21" showed while it spoke of December 18 (2026-12-23).
      const times = saidTimes(spreadWords(s.say, 0, 10), items);
      const said = items.filter((_, k) => times[k] !== null);
      const from = items[0].date;
      const to = items[items.length - 1].date;
      const points = ctx.mapPoints
        .filter((p) => p.date! >= from && p.date! <= to)
        .slice(-80)
        .map((p) => ({ lon: p.lon, lat: p.lat, date: p.date!.slice(0, 10), color: p.color ?? '#8D97A8' }));
      const pts: [number, number][] = [...items.flatMap((i) => (i.place ? [[i.place.lon, i.place.lat] as [number, number]] : [])), ...points.map((p) => [p.lon, p.lat] as [number, number])];
      // Fewer than two places: the tracker's country, not the whole globe.
      const country = ctx.focus[0] ? featureByName(ctx.focus[0], world) : null;
      return { kind: 'timeline', say: s.say, items: said.length >= 2 ? said : items, points, cam: pts.length >= 2 ? fitCam(pts, 1.0) : country ? fitFeature(country, pts) : home };
    }
    case 'numbers':
      return { kind: 'numbers', say: s.say, kpis: s.kpiIds.map((id) => toKpi(ctx.kpis.find((k) => k.id === id)!)), cam: home };
    case 'quote': {
      const e = ev(s.eventId);
      return { kind: 'quote', say: s.say, text: s.text.replace(/^["“]|["”]$/g, ''), source: bestSource(e.sources), date: e.date, cam: home };
    }
    case 'list': {
      const e = ev(s.eventId);
      return { kind: 'list', say: s.say, title: s.title, items: s.items, source: bestSource(e.sources), cam: home };
    }
    case 'caveat':
      return { kind: 'caveat', say: s.say, known: s.known, unknown: s.unknown, sources: sourcesOf(ctx, s.eventIds), cam: home };
    case 'next': {
      const e = ev(s.eventId);
      const date = s.date && dateStatedIn(s.date, `${e.title} ${e.detail}`) && s.date >= ctx.date ? s.date : undefined;
      const days = date ? Math.round((Date.parse(`${date}T00:00:00Z`) - Date.parse(`${ctx.date}T00:00:00Z`)) / 86_400_000) : undefined;
      const place = s.placeId ? toPlace(pl(s.placeId)) : undefined;
      return {
        kind: 'next',
        say: s.say,
        label: s.label,
        ...(date ? { date, days } : {}),
        ...(place ? { place } : {}),
        cam: place ? offsetCam(storyCam({ ...place, kind: 'point' }, ctx.focus[0] ? featureByName(ctx.focus[0], world) : null), 0, 60) : home,
      };
    }
  }
}

export function judgeDeep(ctx: DeepContext, raw: unknown, world: FeatureCollection): Verdict<DeepPlan> & { dropped: string[] } {
  const problems: string[] = [];
  const dropped: string[] = [];
  const parsed = DeepScriptSchema.safeParse(raw);
  if (!parsed.success) {
    return { plan: null, problems: [`script does not match the schema: ${parsed.error.issues.slice(0, 4).map((i) => `${i.path.join('.')}: ${i.message}`).join('; ')}`], dropped };
  }
  const script = parsed.data;
  const grounding = deepGrounding(ctx);
  // A bad title costs the post its title, not the video: the hook's headline stands in.
  const titleProblem =
    script.title.length > DEEP_LIMITS.title ? `${script.title.length} characters` : styleProblem(script.title) ?? (ungrounded(script.title, grounding).length ? 'figures not in the context' : null);
  if (titleProblem) dropped.push(`title: ${titleProblem} — the hook headline is used`);

  const kept: DeepScriptScene[] = [];
  for (const s of script.scenes) {
    if (kept.some((k) => k.kind === s.kind)) {
      dropped.push(`${s.kind}: appears twice`);
      continue;
    }
    const p = checkDeepScene(ctx, s, grounding);
    if (p.length) {
      if (REQUIRED.includes(s.kind)) problems.push(...p.map((x) => `${s.kind}: ${x}`));
      else dropped.push(...p.map((x) => `${s.kind}: ${x}`));
      continue;
    }
    kept.push(s);
  }
  for (const k of REQUIRED) if (!kept.some((s) => s.kind === k) && !problems.some((p) => p.startsWith(`${k}:`))) problems.push(`${k}: missing`);
  if (!kept.some((s) => s.kind === 'where' || s.kind === 'timeline')) problems.push('neither a "where" nor a timeline scene survived');
  // Too long loses an optional scene, not the day's video: on 2026-12-22 nine characters too many rejected one.
  for (const [i, why] of trimTo(kept, DEEP_LIMITS.totalMax)) dropped.push(`${kept.splice(i, 1)[0].kind}: ${why}`);
  const total = kept.reduce((n, s) => n + s.say.length, 0);
  if (total < DEEP_LIMITS.totalMin) problems.push(`narration is ${total} characters (< ${DEEP_LIMITS.totalMin})`);
  if (total > DEEP_LIMITS.totalMax) problems.push(`narration is ${total} characters (> ${DEEP_LIMITS.totalMax})`);
  if (problems.length) return { plan: null, problems, dropped };

  const home = homeCam(ctx);
  const scenes: DeepScene[] = kept
    .sort((a, b) => ORDER.indexOf(a.kind) - ORDER.indexOf(b.kind))
    .map((s) => buildDeepScene(ctx, s, home, world));
  scenes.push({ kind: 'outro', say: DEEP_OUTRO, cam: { lon: home.lon, lat: home.lat - 8, scale: 520 } });
  return {
    plan: {
      format: 'deepdive',
      date: ctx.date,
      slug: ctx.slug,
      tracker: ctx.tracker,
      title: titleProblem ? (kept.find((k) => k.kind === 'hook') as { headline: string }).headline : script.title,
      anchorEventId: ctx.anchorEventId,
      focus: ctx.focus,
      home,
      scenes,
      geo: [],
      lang: 'en',
      aiLabel: AI_LABEL,
    },
    problems,
    dropped,
  };
}
