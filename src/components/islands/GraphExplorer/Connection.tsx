/**
 * What ties two names (plan 8.2): the news that names both, each one a link.
 * It used to say "69 events in common" and there was no way to see them.
 */
import { forwardRef, useMemo } from 'react';
import type { ExplorerNeighbour, ExplorerNode, ExplorerRow } from '../../../lib/ontology/explorer';
import { entityPagePath, labelIn, labelIsEnglish, nodeRefString, rowsWith, trackerPagePath, type ExplorerLocale, type NodeRef } from '../../../lib/ontology/explorer-view';
import { xs } from '../../../lib/ontology/explorer-i18n';
import type { NodeFile, RowsFile } from './graph-data';
import EventList, { LoadError, PagedEvents } from './EventList';

interface Props {
  file: NodeFile;
  /** The other end; its own file when it is a fact, whose reports are what there is to read. */
  other: ExplorerNeighbour;
  fact: NodeFile | null;
  rows: RowsFile | null;
  matching: ExplorerRow[] | null;
  failed: boolean;
  filtered: boolean;
  asOf: string;
  locale: ExplorerLocale;
  basePath: string;
  topicName: (slug: string) => string;
  onExplore: (n: NodeRef) => void;
  onOpenArc: (id: string) => void;
  onClose: () => void;
  onRetry: () => void;
}

const nameOf = (n: ExplorerNode | ExplorerNeighbour, locale: ExplorerLocale) => ({ text: labelIn(n, locale), lang: labelIsEnglish(n, locale) ? 'en' : undefined });

const Connection = forwardRef<HTMLHeadingElement, Props>(function Connection(p, headingRef) {
  const { file, other, fact, rows, matching, locale, basePath } = p;
  const them = nameOf(other, locale);
  const list = { locale, basePath, asOf: p.asOf, topicName: p.topicName, onOpenArc: p.onOpenArc };
  const page = !other.page ? undefined : other.k === 't' ? trackerPagePath(other.id, locale, basePath) : entityPagePath(other.id, locale, basePath);
  const numbers = useMemo(() => (rows && matching ? rowsWith(rows, matching, other).map((r) => r[0]) : null), [rows, matching, other]);
  // A shared fact is itself the news: its reports, all of them or those of the topic pressed.
  const reports = other.k === 'h' ? fact?.events : file.node.k === 'h' ? file.events.filter((e) => other.k !== 't' || e.tr === other.id) : undefined;
  const isFact = other.k === 'h' || file.node.k === 'h';

  return (
    <section className="gx-with wb-panel" aria-labelledby="gx-with-heading" data-testid="graph-with" data-node={nodeRefString(other)}>
      <h2 id="gx-with-heading" className="gx-h2" tabIndex={-1} ref={headingRef}>
        {isFact ? <span lang={them.lang}>{them.text}</span> : xs('pair', locale, { a: nameOf(file.node, locale).text, b: them.text })}
      </h2>
      {p.failed ? (
        <LoadError locale={locale} onRetry={p.onRetry} />
      ) : isFact ? (
        reports ? <><p className="gx-note">{xs('pairFact', locale)}</p><EventList events={reports} {...list} /></> : <p className="gx-note">{xs('loading', locale)}</p>
      ) : !numbers ? (
        <p className="gx-note">{xs('loading', locale)}</p>
      ) : numbers.length === 0 ? (
        <p className="gx-note">{xs(p.filtered ? 'pairFilteredNone' : 'pairNone', locale)}</p>
      ) : (
        <>
          <p className="gx-note" data-testid="graph-with-count">{numbers.length === 1 ? xs('pairCountOne', locale) : xs('pairCount', locale, { n: numbers.length.toLocaleString(locale === 'es' ? 'es-MX' : 'en-US') })}</p>
          <PagedEvents key={`${nodeRefString(other)}|${numbers.length}|${numbers[0]}`} numbers={numbers} generated={rows!.generated} onRetry={p.onRetry} {...list} />
        </>
      )}
      <p className="gx-actions">
        <button type="button" className="wb-pill" data-testid="graph-explore-other" onClick={() => p.onExplore({ k: other.k, id: other.id })}>{other.k === 'h' ? xs('title', locale) : xs('explore', locale, { label: them.text })}</button>
        {page && <a className="wb-pill" href={page}>{xs(other.k === 't' ? 'openDashboard' : 'openEntityPage', locale)}<span className="sr-only">: {them.text}</span></a>}
        <button type="button" className="wb-pill wb-pill--text" onClick={p.onClose}>{xs('close', locale)}</button>
      </p>
    </section>
  );
});

export default Connection;
