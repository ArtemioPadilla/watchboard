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
        ? { ...def, filterId: def.id, declared: true, family: categoryFamily(def.id, def.label) }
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
 * The categories a filter offers: the declared ones, then "Other" when some
 * item uses a category the tracker did not declare.
 */
export function filterCategories(
  categories: readonly MapCategoryDef[] | undefined,
  usedIds: Iterable<string>,
  otherLabel: string,
): MapCategoryDef[] {
  const declared = [...(categories ?? [])];
  const known = new Set(declared.map(c => c.id));
  for (const id of usedIds) {
    if (!known.has(id)) {
      declared.push({ id: OTHER_CATEGORY_ID, label: otherLabel, color: OTHER_CATEGORY_COLOR });
      break;
    }
  }
  return declared;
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

// ── Event-type groups (timeline ticks, legend) ──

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
