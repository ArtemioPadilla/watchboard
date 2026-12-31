/**
 * topic-files.ts — take a topic away: its figures and events as CSV, and the
 * page on paper (or PDF) whole. Browser side of static/TopicFiles.astro.
 *
 * On paper every fold is open and every chapter is written out, which the page
 * does not have in its HTML: they are built from the same data as the CSVs.
 * The styles are in styles/print.css.
 */
import { trackEvent } from './analytics';
import { eventWhen } from './chapters';
import { eventsCsv, figuresCsv, type CsvEcon } from './csv';
import { resolveEventDate } from './timeline-utils';
import { fetchTrackerData } from './tracker-data-client';
import type { TrackerDataPayload } from './tracker-data-payload';
import type { Locale } from '../i18n/translations';

function save(doc: Document, name: string, text: string): void {
  const url = URL.createObjectURL(new Blob([text], { type: 'text/csv;charset=utf-8' }));
  const a = doc.createElement('a');
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

/** The economy as the page shows it: it is all in its HTML (EconGrid.astro), so no file brings it again. */
export function economyOnPage(doc: Pick<Document, 'querySelectorAll'>): CsvEcon[] {
  return [...doc.querySelectorAll<HTMLElement>('.econ-card')].map((card) => {
    const text = (sel: string): string => card.querySelector(sel)?.textContent?.trim() ?? '';
    const url = card.querySelector<HTMLAnchorElement>('.econ-source a, .econ-curve a')?.href;
    const { day, checked, source = '' } = card.dataset;
    return {
      label: text('.econ-label'), value: text('.econ-value'), change: text('.econ-change').replace(/^[▲▼]\s*/, ''), source,
      ...(url ? { sourceUrl: url } : {}), ...(checked ? { lastUpdated: checked } : {}), ...(day ? { dataDate: day } : {}),
    };
  });
}

/** Every chapter with its events, a line each, for the paper. `names` are the ones of the page's own list. */
export function chaptersForPaper(doc: Document, data: Pick<TrackerDataPayload, 'timeline'>, names: readonly string[], locale: Locale): HTMLElement {
  const box = doc.createElement('div');
  box.className = 'print-chapters';
  data.timeline.forEach((era, i) => {
    if (names[i]) {
      const h = doc.createElement('h3');
      h.textContent = names[i];
      box.append(h);
    }
    const list = doc.createElement('ul');
    // The days still being filed read from today back, as on the page.
    const events = (era as { daily?: boolean }).daily ? [...era.events].reverse() : era.events;
    for (const ev of events) {
      const li = doc.createElement('li');
      const when = doc.createElement('b');
      when.textContent = eventWhen(ev.year, locale);
      li.append(when, ` ${ev.title}`);
      list.append(li);
    }
    box.append(list);
  });
  return box;
}

/** Synchronous on purpose: the browser takes the page as it is when `beforeprint` returns. */
function readNow(url: string): TrackerDataPayload | null {
  try {
    const xhr = new XMLHttpRequest();
    xhr.open('GET', url, false);
    xhr.send();
    return xhr.status === 200 ? JSON.parse(xhr.responseText) : null;
  } catch {
    return null;
  }
}

export function installTopicFiles(doc: Document, win: Window): void {
  const root = doc.querySelector<HTMLElement>('[data-topic-files]');
  if (!root) return;
  const url = root.dataset.topicFiles!;
  const slug = root.dataset.slug!;
  const locale = (doc.documentElement.lang || 'en') as Locale;
  let data: TrackerDataPayload | null = null;
  const status = root.querySelector<HTMLElement>('[role="status"]');

  root.addEventListener('click', async (e) => {
    const what = (e.target as Element).closest<HTMLElement>('[data-file]')?.dataset.file;
    if (!what) return;
    if (status) status.textContent = '';
    try {
      data ??= await fetchTrackerData(url);
    } catch {
      if (what !== 'print') {
        if (status) status.textContent = root.dataset.failed ?? '';
        return;
      }
    }
    trackEvent('topic_file', { tracker_slug: slug, kind: what });
    if (what === 'print') win.print();
    else if (what === 'figures') save(doc, `watchboard-${slug}-figures.csv`, figuresCsv(data!.kpis, economyOnPage(doc)));
    else save(doc, `watchboard-${slug}-events.csv`, eventsCsv(data!.timeline, resolveEventDate));
  });

  let opened: HTMLDetailsElement[] = [];
  let paper: HTMLElement | null = null;
  let ready = false;
  const before = () => {
    if (ready) return;
    ready = true;
    opened = [...doc.querySelectorAll<HTMLDetailsElement>('main details:not([open])')].filter((d) => !d.closest('.chap'));
    for (const d of opened) d.open = true;
    const section = doc.querySelector('[data-testid="topic-chapters"]')?.closest('section');
    data ??= section ? readNow(url) : null;
    if (!section || !data) return;
    const names = [...section.querySelectorAll('.chap-nav li button')].map((b) => [...b.querySelectorAll('.chap-name, .chap-when')].map((x) => x.textContent).join(', '));
    paper = chaptersForPaper(doc, data, names, locale);
    section.append(paper);
  };
  const after = () => {
    ready = false;
    for (const d of opened) d.open = false;
    opened = [];
    paper?.remove();
    paper = null;
  };
  win.addEventListener('beforeprint', before);
  win.addEventListener('afterprint', after);
  // Some browsers print without saying so first (`beforeprint`): History came out as a title over nothing.
  win.matchMedia?.('print').addEventListener('change', (e) => (e.matches ? before() : after()));
}
