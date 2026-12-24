/**
 * The clocks of a tracker's globe (`globe.clocks` in tracker.json): a place
 * and its IANA time zone. They held a fixed difference with UTC until
 * 2026-12-24, so Kyiv read an hour fast all winter and the same as Moscow.
 */

/** The zone of each place our clocks name. */
export const PLACE_ZONES: Record<string, string> = {
  'Abuja': 'Africa/Lagos',
  'Addis Ababa': 'Africa/Addis_Ababa',
  'Amman': 'Asia/Amman',
  'Ankara': 'Europe/Istanbul',
  'Baghdad': 'Asia/Baghdad',
  'Bamako': 'Africa/Bamako',
  'Bangkok': 'Asia/Bangkok',
  'Beijing': 'Asia/Shanghai',
  'Beirut': 'Asia/Beirut',
  'Berlin': 'Europe/Berlin',
  'Bogotá': 'America/Bogota',
  'Brasília': 'America/Sao_Paulo',
  'Brussels': 'Europe/Brussels',
  'Bucharest': 'Europe/Bucharest',
  'Buenos Aires': 'America/Argentina/Buenos_Aires',
  'Cairo': 'Africa/Cairo',
  'Calgary': 'America/Edmonton',
  'Cape Canaveral': 'America/New_York',
  'Caracas': 'America/Caracas',
  'CDMX': 'America/Mexico_City',
  'Chicago': 'America/Chicago',
  'Chisinau': 'Europe/Chisinau',
  'Culiacán': 'America/Mazatlan',
  'Damascus': 'Asia/Damascus',
  'Erbil': 'Asia/Baghdad',
  'Flores': 'Asia/Makassar',
  'Gaza': 'Asia/Gaza',
  'Guayaquil': 'America/Guayaquil',
  'Houston': 'America/Chicago',
  'Islamabad': 'Asia/Karachi',
  'Jakarta': 'Asia/Jakarta',
  'Jayapura': 'Asia/Jayapura',
  'Johannesburg': 'Africa/Johannesburg',
  'Kabul': 'Asia/Kabul',
  'Kampala': 'Africa/Kampala',
  'Kathmandu': 'Asia/Kathmandu',
  'Khartoum': 'Africa/Khartoum',
  'Kigali': 'Africa/Kigali',
  'Kinshasa': 'Africa/Kinshasa',
  'Kyiv': 'Europe/Kyiv',
  'Lagos': 'Africa/Lagos',
  'Lima': 'America/Lima',
  'London': 'Europe/London',
  'Los Angeles': 'America/Los_Angeles',
  'Madrid': 'Europe/Madrid',
  'Managua': 'America/Managua',
  'Manaus': 'America/Manaus',
  'Manila': 'Asia/Manila',
  'Miami': 'America/New_York',
  'Mogadishu': 'Africa/Mogadishu',
  'Moscow': 'Europe/Moscow',
  'Nairobi': 'Africa/Nairobi',
  'New Delhi': 'Asia/Kolkata',
  'New York': 'America/New_York',
  'Ottawa': 'America/Toronto',
  'Paris': 'Europe/Paris',
  'Phnom Penh': 'Asia/Phnom_Penh',
  'Port-au-Prince': 'America/Port-au-Prince',
  'Pyongyang': 'Asia/Pyongyang',
  'Quito': 'America/Guayaquil',
  'Riga': 'Europe/Riga',
  'Riyadh': 'Asia/Riyadh',
  'Sanaa': 'Asia/Aden',
  'Santiago': 'America/Santiago',
  'Seoul': 'Asia/Seoul',
  'Sydney': 'Australia/Sydney',
  'Taipei': 'Asia/Taipei',
  'Tehran': 'Asia/Tehran',
  'Tel Aviv': 'Asia/Jerusalem',
  'Tokyo': 'Asia/Tokyo',
  'Tripoli': 'Africa/Tripoli',
  'Tucson': 'America/Phoenix',
  'UTC': 'UTC',
  'Vancouver': 'America/Vancouver',
  'Warsaw': 'Europe/Warsaw',
  'Washington': 'America/New_York',
  'Yangon': 'Asia/Yangon',
};

const plain = (s: string) => s.normalize('NFD').replace(/\p{M}/gu, '').replace(/[_\s]+/g, ' ').toLowerCase();

/** Why a clock would show the wrong hour, or null. */
export function clockProblem(clock: { label: string; timeZone: string }): string | null {
  const known = Object.entries(PLACE_ZONES).find(([place]) => plain(place) === plain(clock.label));
  if (known) return known[1] === clock.timeZone ? null : `${clock.label} keeps ${known[1]}, not ${clock.timeZone}`;
  if (!formatter(clock.timeZone)) return `${clock.timeZone} is not a time zone`;
  return null;
}

/** A place no one has written above and whose zone has another name (Geneva, Europe/Zurich): it could not be checked. */
export function clockUnchecked(clock: { label: string; timeZone: string }): boolean {
  const names = [...Object.keys(PLACE_ZONES), clock.timeZone.split('/').pop()!];
  return !names.some(name => plain(name) === plain(clock.label));
}

const formatters = new Map<string, Intl.DateTimeFormat | null>();
function formatter(timeZone: string): Intl.DateTimeFormat | null {
  if (!formatters.has(timeZone)) {
    let f: Intl.DateTimeFormat | null = null;
    try {
      f = new Intl.DateTimeFormat('en-GB', { timeZone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
    } catch { /* a zone this browser does not know */ }
    formatters.set(timeZone, f);
  }
  return formatters.get(timeZone)!;
}

/** "15:37" there at that moment, summer time included; null when the browser does not know the zone (an old one and Europe/Kyiv). */
export function clockTime(ms: number, timeZone: string): string | null {
  return formatter(timeZone)?.format(ms) ?? null;
}
