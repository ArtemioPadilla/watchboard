/**
 * edition-stale.ts — "this is not today's": the note under the day of the
 * edition, on its page and on the home page. The words come from the server
 * in the page's language (EditionStale.astro); only the reader's clock says
 * whether one of them is needed.
 */

/** Minutes between the workflow's start and the page being up. */
const PUBLISH_DELAY_MIN = 27;

/** Days between the edition and the reader's own day; around midnight UTC the reader's calendar decides. */
export function daysLate(edition: string, now: Date): number {
  return Math.max(0, Math.round((Date.UTC(now.getFullYear(), now.getMonth(), now.getDate()) - Date.parse(`${edition}T00:00:00Z`)) / 86_400_000)) || 0;
}

/**
 * When today's edition is up, in the reader's own clock; `null` once that hour
 * has passed. Today is the reader's: at 6 p.m. in Mexico it is tomorrow in UTC,
 * and the note promised for "6:10 a.m." an edition twelve hours late.
 */
export function publishTime(utc: string, now: Date): Date | null {
  const [h, m] = utc.split(':').map(Number);
  const at = new Date(Date.UTC(now.getFullYear(), now.getMonth(), now.getDate(), h, m + PUBLISH_DELAY_MIN));
  return at > now && at.toDateString() === now.toDateString() ? at : null;
}

export interface StaleWords { soon: string; late: string; since: string }

/** What to say, or null when the edition is of today. Past the hour, today's is late or was not made: promise nothing. */
export function staleNote(edition: string, publish: string, words: StaleWords, now: Date, lang: string): string | null {
  const days = daysLate(edition, now);
  if (!days) return null;
  if (days > 1) return words.since.replace('{n}', String(days));
  const at = publishTime(publish, now);
  // "12:10 p.m." ends in its own full stop.
  return at ? words.soon.replace('{time}', at.toLocaleTimeString(lang === 'es' ? 'es-MX' : lang === 'pt' ? 'pt-BR' : lang === 'en' ? undefined : lang, { hour: 'numeric', minute: '2-digit' })).replace(/\.\.$/, '.') : words.late;
}

export function installStaleNote(doc: Document, now: Date = new Date()): void {
  const note = doc.querySelector<HTMLElement>('[data-edition-stale]');
  if (!note) return;
  const { editionStale, publish, soon, late, since } = note.dataset;
  const text = staleNote(editionStale ?? '', publish ?? '', { soon: soon ?? '', late: late ?? '', since: since ?? '' }, now, doc.documentElement.lang);
  note.textContent = text;
  note.hidden = !text;
}
