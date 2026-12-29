/**
 * News as a list: day, topic and title, each one a link to its page. Given
 * the events themselves, or the rows of a node (`PagedEvents`), whose events
 * are fetched as the reader asks for more.
 */
import TierPill from '../shared/TierPill';
import { useEffect, useState } from 'react';
import type { ExplorerEvent } from '../../../lib/ontology/explorer';
import { eventText, trackerPagePath, type ExplorerLocale } from '../../../lib/ontology/explorer-view';
import { formatRowDay, xs } from '../../../lib/ontology/explorer-i18n';
import { getEvents } from './graph-data';

interface ListProps {
  events: ExplorerEvent[];
  locale: ExplorerLocale;
  basePath: string;
  asOf: string;
  topicName: (slug: string) => string;
  onOpenArc: (id: string) => void;
}

export default function EventList({ events, locale, basePath, asOf, topicName, onOpenArc }: ListProps) {
  return (
    <ol className="gx-events">
      {events.map((e) => {
        const text = eventText(e, locale, basePath);
        return (
          <li key={`${e.tr}/${e.id}`} className="gx-event">
            <p className="gx-event-meta">
              {e.d && <time dateTime={e.d}>{formatRowDay(e.d, locale, asOf)}</time>}
              <a href={trackerPagePath(e.tr, locale, basePath)}>{topicName(e.tr)}</a>
              {e.tier && <TierPill tier={e.tier} locale={locale} />}
              {e.u && <span className="gx-unverified">{xs('unverified', locale)}</span>}
            </p>
            {text.href ? <a className="gx-event-title" href={text.href} hrefLang={text.hrefLang} lang={text.lang}>{text.title}</a> : <span className="gx-event-title" lang={text.lang}>{text.title}</span>}
            {e.a && (
              <button type="button" className="wb-pill" onClick={() => onOpenArc(e.a!)}>
                {xs('inArc', locale)}<span className="sr-only">: {text.title}</span>
              </button>
            )}
          </li>
        );
      })}
    </ol>
  );
}

const STEP = 10;

interface PagedProps extends Omit<ListProps, 'events'> {
  /** Numbers of the events, in the order they are shown. */
  numbers: number[];
  /** The deploy the numbers belong to. */
  generated?: string;
  onRetry: () => void;
  /** How many before asking for more. */
  first?: number;
}

/** Mount it with a `key` that changes with the list, so a new one starts from its first page. */
export function PagedEvents({ numbers, generated, onRetry, first = STEP, ...list }: PagedProps) {
  const [shown, setShown] = useState(first);
  const [events, setEvents] = useState<ExplorerEvent[]>([]);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let live = true;
    getEvents(numbers.slice(0, shown), generated, list.basePath)
      .then((e) => live && setEvents(e))
      .catch(() => live && setFailed(true));
    return () => {
      live = false;
    };
  }, [numbers, shown, generated, list.basePath]);

  if (failed) return <LoadError locale={list.locale} onRetry={onRetry} />;
  const waiting = events.length < Math.min(shown, numbers.length);
  return (
    <>
      <EventList events={events} {...list} />
      {waiting && <p className="gx-note">{xs('loading', list.locale)}</p>}
      {!waiting && numbers.length > shown && (
        <button type="button" className="wb-pill" data-testid="graph-more-events" onClick={() => setShown((n) => n + STEP * 2)}>{xs('showMore', list.locale)}</button>
      )}
    </>
  );
}

export function LoadError({ locale, onRetry }: { locale: ExplorerLocale; onRetry: () => void }) {
  return (
    <div className="gx-error" role="alert">
      <p>{xs('loadError', locale)}</p>
      <button type="button" className="wb-pill" onClick={onRetry}>{xs('retry', locale)}</button>
    </div>
  );
}
