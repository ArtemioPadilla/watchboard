/**
 * What the dashboard says about a frozen tracker (scripts/lib/freezer.ts).
 *
 * A frozen tracker stays `active` and keeps its pages, but nothing updates it
 * automatically until new coverage thaws it, so the header must not call it
 * ACTIVE with a pulsing live dot. Pure: the dashboard and its tests import it.
 */
import type { Locale } from '../i18n/translations';

export interface PausableConfig {
  status: string;
  frozen?: { since: string; reason?: string };
}

/** The `since` date when the tracker is frozen, otherwise null. */
export function pausedSince(c: PausableConfig): string | null {
  return c.status === 'active' && c.frozen && /^\d{4}-\d{2}-\d{2}$/.test(c.frozen.since) ? c.frozen.since : null;
}

/** Header status word, in place of ACTIVE. */
export const PAUSED_STATUS: Record<Locale, string> = {
  en: 'PAUSED',
  es: 'EN PAUSA',
  fr: 'EN PAUSE',
  pt: 'EM PAUSA',
};

const DATE_LOCALE: Record<Locale, string> = { en: 'en-GB', es: 'es-MX', fr: 'fr-FR', pt: 'pt-BR' };

export function formatPausedDate(since: string, locale: Locale): string {
  return new Intl.DateTimeFormat(DATE_LOCALE[locale], { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' })
    .format(new Date(`${since}T00:00:00Z`));
}

/** One sentence for the header tooltip: since when, why, and what ends it. */
export function pausedNote(since: string, locale: Locale): string {
  const d = formatPausedDate(since, locale);
  switch (locale) {
    case 'es':
      return `Actualizaciones automáticas en pausa desde el ${d}, porque la historia dejó de tener novedades. Se reanudan solas cuando aparece cobertura nueva.`;
    case 'fr':
      return `Mises à jour automatiques en pause depuis le ${d}, faute d’actualité sur ce sujet. Elles reprennent d’elles-mêmes dès qu’une nouvelle couverture paraît.`;
    case 'pt':
      return `Atualizações automáticas em pausa desde ${d}, porque a história ficou sem novidades. Elas voltam sozinhas quando surgir cobertura nova.`;
    default:
      return `Automatic updates paused since ${d} because this story went quiet. They resume on their own when new reporting appears.`;
  }
}
