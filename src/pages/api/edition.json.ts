/** The newest edition as a push notice; the Worker reads it to announce it once (worker/handlers/edition.ts). */
import type { APIRoute } from 'astro';
import { editionNotice, type EditionAlertLocale, type EditionNoticeFile } from '../../lib/edition-alerts';
import { buildEditionView, loadEditions } from '../../lib/edition-page';
import { editionPath } from '../../lib/edition-view';

export const GET: APIRoute = ({ site }) => {
  const latest = loadEditions()[0];
  const base = import.meta.env.BASE_URL || '/';
  const at = (path: string) => new URL(path, site).href;
  const notice = (locale: EditionAlertLocale) => {
    const stories = buildEditionView(latest, locale, base).stories;
    // The Spanish notice uses the headlines that are in Spanish. An English
    // lead stays on the page, marked as English; the phone notice does not mix.
    const titles = locale === 'es' ? stories.filter((s) => !s.title.lang).map((s) => s.title.text) : stories.map((s) => s.title.text);
    return editionNotice(
      titles.length ? titles : stories.map((s) => s.title.text),
      locale,
      `${at(editionPath(locale, base, latest.date))}?utm_source=push&utm_medium=edition`,
      at(`${base}og/${locale === 'es' ? 'hoy' : 'today'}/${latest.date}.png`),
      // Every story of the edition counts, also the ones whose headline is left out.
      stories.length,
    );
  };
  const file: EditionNoticeFile | null = latest ? { date: latest.date, en: notice('en'), es: notice('es') } : null;
  return new Response(JSON.stringify(file), { headers: { 'Content-Type': 'application/json' } });
};
