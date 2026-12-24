
// ── Date/time helpers ──

const DATE_LOCALES: Record<string, string> = { en: 'en-US', es: 'es-MX', fr: 'fr-FR', pt: 'pt-BR' };

/** "Nov 26, 2026" / "26 nov 2026": the timeline bar showed US dates on /es/ too (audit round 3, SEO #5f). */
export function formatDate(iso: string, locale: string = 'en'): string {
  const d = new Date(iso + 'T00:00:00Z');
  return d.toLocaleDateString(DATE_LOCALES[locale] ?? 'en-US', { timeZone: 'UTC', month: 'short', day: 'numeric', year: 'numeric' });
}

/**
 * The date of a map item. A place filed under a year has January 1 of it
 * ("1928-01-01"), and one from before our era 0001-01-01: the first shows the
 * year alone, the second nothing (its text says when). The banana massacre of
 * December 1928 read "Jan 1, 2026".
 */
export function formatPlaceDate(iso: string, locale: string = 'en'): string {
  if (iso.startsWith('0001-')) return '';
  return iso.endsWith('-01-01') ? String(Number(iso.slice(0, 4))) : formatDate(iso, locale);
}

/** "Dec 14 – 20, 2026": a window in one label (formatDate's style). */
export function formatDateRange(start: string, end: string, locale: string = 'en'): string {
  if (start === end) return formatDate(end, locale);
  const fmt = new Intl.DateTimeFormat(DATE_LOCALES[locale] ?? 'en-US', { timeZone: 'UTC', month: 'short', day: 'numeric', year: 'numeric' });
  const a = new Date(start + 'T00:00:00Z');
  const b = new Date(end + 'T00:00:00Z');
  const range = (fmt as Intl.DateTimeFormat & { formatRange?: (x: Date, y: Date) => string }).formatRange;
  return range ? range.call(fmt, a, b) : `${fmt.format(a)} – ${fmt.format(b)}`;
}

export function formatHHMM(minutes: number): string {
  return `${Math.floor(minutes / 60).toString().padStart(2, '0')}:${(minutes % 60).toString().padStart(2, '0')}`;
}

export function prevEventDate(current: string, dates: string[]): string {
  for (let i = dates.length - 1; i >= 0; i--) {
    if (dates[i] < current) return dates[i];
  }
  return current;
}

export function nextEventDate(current: string, dates: string[]): string {
  for (const d of dates) {
    if (d > current) return d;
  }
  return current;
}

// Tick and legend colours live in src/lib/map-style.ts (event groups, map
// categories), shared with the map and the globe.

// ── Stats interface ──

export interface StatsData {
  locations: number; vectors: number;
  /** What the 2D map draws, told apart: dated inside the window, standing bases, and fainter from before. Said instead of the two above. */
  onMap?: { inWindow: number; bases: number; earlier: number };
  sats?: number; fov?: number; flights?: number; flightStatus?: string;
  quakes?: number; wx?: number; nfz?: number;
  ships?: number; shipNoKey?: boolean;
  gpsJam?: number; internetBlackout?: number; groundTruth?: number;
  historical?: boolean;
}

// ── Speed presets ──

/** A mission's continuous clock (seconds of mission per second); every other tracker uses time-window.ts WINDOW_SPEEDS. */
export const SPEEDS_3D = [
  { label: '1x', value: 1 }, { label: '2x', value: 2 },
  { label: '5x', value: 5 }, { label: '10x', value: 10 },
  { label: '30x', value: 30 }, { label: '1m', value: 60 },
  { label: '5m', value: 300 }, { label: '10m', value: 600 },
  { label: '30m', value: 1800 }, { label: '1hr', value: 3600 },
  { label: '2hr', value: 7200 }, { label: '3hr', value: 10800 },
  { label: '5hr', value: 18000 }, { label: '10hr', value: 36000 },
  { label: '24hr', value: 86400 },
];
