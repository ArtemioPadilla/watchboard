/**
 * One visual language for the three map surfaces: the homepage globe
 * (globe.gl), the tracker's 3D globe (Cesium) and its 2D map (Leaflet).
 *
 * Before this module each surface resolved a point's colour on its own, and
 * two of them fell back to the Iran tracker's categories ("US/Israel
 * Strikes", "Iranian Retaliation"): the 3D globe drew a blank icon for every
 * category but four, so 94 % of 6,788 points were invisible, and the 2D map
 * dropped every point or line whose category the tracker had not declared
 * (669 lines in 22 trackers) because its filter only knew declared ids.
 *
 * Rules here:
 * - A declared category keeps its tracker colour and label.
 * - An undeclared one is drawn, never dropped: it belongs to the "Other"
 *   group, in one neutral colour, and its id becomes its label.
 * - Every category has a family (kinetic, front, military, civilian,
 *   infrastructure, political, place) that decides its shape, so a strike
 *   looks like a strike in every tracker whatever its colour (ACLED colours
 *   by event type the same way: a few families, many subtypes).
 */

export interface MapCategoryDef {
  id: string;
  label: string;
  color: string;
  /** Set when `label` was translated (local-text.ts): the family is read from the words of the English one. */
  family?: CategoryFamily;
}

export type CategoryFamily =
  | 'kinetic'
  | 'front'
  | 'military'
  | 'civilian'
  | 'infrastructure'
  | 'political'
  | 'place';

export interface ResolvedCategory extends MapCategoryDef {
  /** The id the category filter uses: the category's own id, or OTHER_CATEGORY_ID. */
  filterId: string;
  declared: boolean;
  family: CategoryFamily;
}

/** Filter id of the group that holds every undeclared category. */
export const OTHER_CATEGORY_ID = '__other';
/** Neutral colour of undeclared categories: grey, readable on the dark map. */
export const OTHER_CATEGORY_COLOR = '#9aa0ad';

const FAMILY_WORDS: [CategoryFamily, RegExp][] = [
  // Order matters: the first family whose words match wins.
  ['civilian', /\b(civilian|humanitarian|refugee|displac\w*|aid|hostage|casualt\w*|famine|hospital|massacre|victim|idp|evacuat\w*)\b/],
  ['kinetic', /\b(strike|strikes|airstrike|air-strike|retaliation|attack|attacks|bomb\w*|shell\w*|missile|missiles|rocket|rockets|drone|drones|raid|assault|explosion|blast|artillery|terror|kinetic|ua-strike|houthi-strike|drone-strike|terror-attack)\b/],
  ['front', /\b(front|frontline|front-line|battle|battles|clash|clashes|combat|fighting|contested|advance|advances|offensive|siege|invasion|incursion|ground-op|ground-clash|conflict-zone|territorial|territory|loc)\b/],
  ['military', /\b(military|asset|assets|base|bases|naval|navy|army|troop\w*|nato|wagner|defen[cs]e|idf|saf|rsf|coalition|patrol|peacekeep\w*|militia|insurgent\w*|jnim|isgs|taliban|ttp|isis\w*|cia-op|contras|op|operation|operations|security)\b/],
  ['infrastructure', /\b(infrastructure|energy|oil|gas|pipeline|power|grid|port|ports|nuclear|nuclear-site|mining|mine|gigafactory|facility|facilities|storage|dam|cable|factory|plant|lab|launch|logistics)\b/],
  ['political', /\b(political|politics|government|governance|diplomatic|diplomacy|protest\w*|election\w*|summit|legal|policy|regulatory|ceasefire|coup|sanction\w*|embargo|court|institution|hearing|parliament|capital|vote|referendum|treaty|judicial|enforcement|us-relation|civil-rights|election-disruption)\b/],
];

/** Words of a category id or label, lower case, hyphens kept as word parts too. */
function wordsOf(text: string): string {
  const lower = text.toLowerCase();
  // "drone-strike" should match "drone-strike", "drone" and "strike".
  return `${lower} ${lower.replace(/[-_/]+/g, ' ')}`;
}

function familyOfText(text: string): CategoryFamily | null {
  const words = wordsOf(text);
  for (const [family, re] of FAMILY_WORDS) {
    if (re.test(words)) return family;
  }
  return null;
}

/**
 * The shape family of a category: from its id first (the id is what the data
 * says), then from its label ("economic" + "Economic Infrastructure").
 */
export function categoryFamily(id: string, label?: string): CategoryFamily {
  return familyOfText(id) ?? (label ? familyOfText(label) : null) ?? 'place';
}

/** "military-movement" → "Military movement". */
export function humanizeCategoryId(id: string): string {
  const words = id.replace(/[-_]+/g, ' ').trim();
  if (!words) return id;
  return words.charAt(0).toUpperCase() + words.slice(1);
}

export interface CategoryIndex {
  declared: Map<string, MapCategoryDef>;
  resolve(id: string): ResolvedCategory;
}

const EMPTY: readonly MapCategoryDef[] = [];
const indexCache = new WeakMap<readonly MapCategoryDef[], CategoryIndex>();

/**
 * Index a tracker's declared categories once; resolve() is then O(1). The
 * index is cached per array, so render loops may call this for every point.
 */
export function buildCategoryIndex(categories: readonly MapCategoryDef[] | undefined): CategoryIndex {
  const key = categories ?? EMPTY;
  const cached = indexCache.get(key);
  if (cached) return cached;
  const index = createCategoryIndex(key);
  indexCache.set(key, index);
  return index;
}

function createCategoryIndex(categories: readonly MapCategoryDef[]): CategoryIndex {
  const declared = new Map<string, MapCategoryDef>();
  for (const c of categories) declared.set(c.id, c);
  const cache = new Map<string, ResolvedCategory>();
  return {
    declared,
    resolve(id: string): ResolvedCategory {
      const hit = cache.get(id);
      if (hit) return hit;
      const def = declared.get(id);
      const resolved: ResolvedCategory = def
        ? { ...def, filterId: def.id, declared: true, family: def.family ?? categoryFamily(def.id, def.label) }
        : {
            id,
            label: humanizeCategoryId(id),
            color: OTHER_CATEGORY_COLOR,
            filterId: OTHER_CATEGORY_ID,
            declared: false,
            family: categoryFamily(id),
          };
      cache.set(id, resolved);
      return resolved;
    },
  };
}

/**
 * The categories a filter offers: the declared ones that hold something (33
 * were declared and empty on 2026-12-24: a button that does nothing), then
 * "Other" when some item uses a category the tracker did not declare.
 */
export function filterCategories(
  categories: readonly MapCategoryDef[] | undefined,
  usedIds: Iterable<string>,
  otherLabel: string,
): MapCategoryDef[] {
  const used = new Set(usedIds);
  const known = new Set((categories ?? []).map(c => c.id));
  const offered = (categories ?? []).filter(c => used.has(c.id));
  if ([...used].some(id => !known.has(id))) offered.push({ id: OTHER_CATEGORY_ID, label: otherLabel, color: OTHER_CATEGORY_COLOR });
  return offered;
}

/** Category ids used by a tracker's map points and lines that it did not declare. */
export function undeclaredCategories(
  categories: readonly MapCategoryDef[] | undefined,
  items: Iterable<{ cat: string }>,
): Map<string, number> {
  const known = new Set((categories ?? []).map(c => c.id));
  const missing = new Map<string, number>();
  for (const it of items) {
    if (!known.has(it.cat)) missing.set(it.cat, (missing.get(it.cat) ?? 0) + 1);
  }
  return missing;
}

// ── Event-type groups (the globe's phone list) ──

/**
 * Colours of the event-type groups of ontology/event-types.json. The timeline
 * used four fixed types (military, diplomatic, humanitarian, economic), so
 * 55 % of 14,031 events were a grey tick; the ontology resolves 84.5 % of the
 * 247 raw types into one of these groups.
 */
export const EVENT_GROUP_COLORS: Record<string, string> = {
  conflict: '#e74c3c',
  diplomacy: '#3498db',
  politics: '#a569bd',
  legal: '#48c9b0',
  economy: '#2ecc71',
  humanitarian: '#f39c12',
  disaster: '#e67e22',
  health: '#ff8fb1',
  science: '#00bcd4',
  culture: '#f7dc6f',
  society: '#d5a6bd',
  other: '#7f8c8d',
};

export function eventGroupColor(groupId: string): string {
  return EVENT_GROUP_COLORS[groupId] ?? EVENT_GROUP_COLORS.other;
}

/**
 * "31.52°N, 34.45°E" — hemisphere letters, never a negative degree under a
 * fixed "°N"/"°E" (the 2D card printed Bogotá as "-74.07°E").
 */
export function formatLatLon(lat: number, lon: number, digits = 2): string {
  const ns = `${Math.abs(lat).toFixed(digits)}\u00b0${lat < 0 ? 'S' : 'N'}`;
  const ew = `${Math.abs(lon).toFixed(digits)}\u00b0${lon < 0 ? 'W' : 'E'}`;
  return `${ns}, ${ew}`;
}

// ── Tier as an outline (audit F2) ──

/**
 * How a point's source tier is drawn: by its outline, the same on the 2D map
 * and the globe. The 2D map used to pulse tier-1 points, so the best-sourced
 * points were the ones that moved, and the globe did not show tier at all.
 * Now: tier 1 a light ring, tiers 2–3 the category's own stroke (thinner for
 * 3), tier 4 (unverified) a dashed stroke and a paler fill.
 */
export interface TierOutline {
  /** Stroke width in CSS px. */
  weight: number;
  /** Stroke colour override; null keeps the category colour. */
  ring: string | null;
  /** SVG/Leaflet dash pattern, or undefined for a solid stroke. */
  dashArray?: string;
  /** Multiplier on the fill opacity. */
  fill: number;
}

const TIER_OUTLINES: Record<number, TierOutline> = {
  1: { weight: 2.5, ring: '#f4f6fa', fill: 1 },
  2: { weight: 1.5, ring: null, fill: 0.9 },
  3: { weight: 1, ring: null, fill: 0.8 },
  4: { weight: 1.2, ring: '#c9ccd6', dashArray: '2,3', fill: 0.55 },
};

export function tierOutline(tier: number | undefined): TierOutline {
  return TIER_OUTLINES[tier ?? 3] ?? TIER_OUTLINES[3];
}

// ── Weapons ──

/** Colour of a projectile and its trail by weapon type (globe and 2D). */
export const WEAPON_COLORS: Record<string, string> = {
  ballistic: '#ff4466',
  cruise: '#44bbff',
  drone: '#88ff44',
  drone_loitering: '#88ff44',
  drone_ucav: '#66dd66',
  drone_recon: '#44cc88',
  drone_fpv: '#aaff66',
  rocket: '#ffaa22',
  mixed: '#cc66ff',
  unknown: '#888888',
};

export function weaponColorHex(weaponType: string | undefined | null): string {
  return (weaponType && WEAPON_COLORS[weaponType]) || WEAPON_COLORS.unknown;
}

// ── Line styles ──

/**
 * Whether a line's family draws it as a kinetic trace (glow on the globe,
 * dashes on the 2D map). Decided by the category family, not by the ids
 * "strike" and "retaliation": gaza-war's "strike-paths" and ukraine's
 * "ua-strike" are kinetic too.
 */
export function isKineticFamily(family: CategoryFamily): boolean {
  return family === 'kinetic';
}

/**
 * The 2D dash pattern of a line, or undefined for a solid stroke. Only the
 * conflict profile dashes by family; elsewhere every line is one solid
 * stroke. An intercepted strike is dotted in every profile.
 */
export function lineDashFor(
  family: CategoryFamily,
  styled: boolean,
  status?: string | null,
): string | undefined {
  if (status === 'intercepted') return '3,8';
  if (!styled) return undefined;
  if (family === 'kinetic') return '8,4';
  if (family === 'front') return '2,4';
  return '6,4';
}

// ── Colours that look alike ──

function hexToRgb(hex: string): [number, number, number] | null {
  const m = /^#?([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(hex.trim());
  if (!m) return null;
  const h = m[1].length === 3 ? m[1].split('').map(c => c + c).join('') : m[1];
  return [0, 2, 4].map(i => parseInt(h.slice(i, i + 2), 16)) as [number, number, number];
}

function rgbToLab([r, g, b]: [number, number, number]): [number, number, number] {
  const lin = (c: number) => {
    const v = c / 255;
    return v > 0.04045 ? ((v + 0.055) / 1.055) ** 2.4 : v / 12.92;
  };
  const [R, G, B] = [lin(r), lin(g), lin(b)];
  const f = (t: number) => (t > 0.008856 ? Math.cbrt(t) : 7.787 * t + 16 / 116);
  const X = f((R * 0.4124 + G * 0.3576 + B * 0.1805) / 0.95047);
  const Y = f(R * 0.2126 + G * 0.7152 + B * 0.0722);
  const Z = f((R * 0.0193 + G * 0.1192 + B * 0.9505) / 1.08883);
  return [116 * Y - 16, 500 * (X - Y), 200 * (Y - Z)];
}

/** CIE76 ΔE between two hex colours; Infinity when either does not parse. */
export function colorDistance(a: string, b: string): number {
  const A = hexToRgb(a);
  const B = hexToRgb(b);
  if (!A || !B) return Infinity;
  const [l1, a1, b1] = rgbToLab(A);
  const [l2, a2, b2] = rgbToLab(B);
  return Math.hypot(l1 - l2, a1 - a2, b1 - b2);
}

/**
 * Below this ΔE two categories are hard to tell apart as 10 px marks on the
 * dark basemap. At 12 the pair #e74c3c / #c0392b (ΔE 12.3) passed in twenty
 * topics, ukraine-war's strikes and front line among them.
 */
export const MIN_CATEGORY_COLOR_DISTANCE = 15;

/** Pairs of a tracker's categories whose colours look alike. */
export function similarCategoryColors(
  categories: readonly MapCategoryDef[] | undefined,
  min = MIN_CATEGORY_COLOR_DISTANCE,
): { a: MapCategoryDef; b: MapCategoryDef; distance: number }[] {
  const out: { a: MapCategoryDef; b: MapCategoryDef; distance: number }[] = [];
  const cats = categories ?? [];
  for (let i = 0; i < cats.length; i++) {
    for (let j = i + 1; j < cats.length; j++) {
      const distance = colorDistance(cats[i].color, cats[j].color);
      if (distance < min) out.push({ a: cats[i], b: cats[j], distance });
    }
  }
  return out;
}

/** Legend order of the families; undeclared categories ("Other") last. */
export type LegendFamily = CategoryFamily | 'other';
export const LEGEND_FAMILY_ORDER: readonly LegendFamily[] = [
  'kinetic', 'front', 'military', 'civilian', 'infrastructure', 'political', 'place', 'other',
];

/**
 * The category filters grouped by family (plan F2, after ACLED): the shape
 * comes from the family and the tracker's colour sits inside it, so the
 * legend reads by family. Declared order is kept inside a family; empty
 * families are left out.
 */
export function groupByFamily<T extends MapCategoryDef>(cats: readonly T[]): { family: LegendFamily; cats: T[] }[] {
  const by = new Map<LegendFamily, T[]>();
  for (const c of cats) {
    const family: LegendFamily = c.id === OTHER_CATEGORY_ID ? 'other' : c.family ?? categoryFamily(c.id, c.label);
    const list = by.get(family);
    if (list) list.push(c);
    else by.set(family, [c]);
  }
  return LEGEND_FAMILY_ORDER.filter(f => by.has(f)).map(f => ({ family: f, cats: by.get(f)! }));
}
