/**
 * How the centre and the chosen name are connected (plan 8.2, and past the
 * first step since 2026-12-29): the way between them, and for each step the
 * news that names both, each one a link.
 */
import { forwardRef, useEffect, useMemo, useState } from 'react';
import type { ExplorerRow } from '../../../lib/ontology/explorer';
import { labelIn, labelIsEnglish, nodeRefString, rowsWith, nodePage, type ExplorerLocale, type NodeRef } from '../../../lib/ontology/explorer-view';
import type { NetNode } from '../../../lib/ontology/network';
import { xs } from '../../../lib/ontology/explorer-i18n';
import { getNode, getRows, type NodeFile, type RowsFile } from './graph-data';
import EventList, { LoadError, PagedEvents } from './EventList';

interface Props {
  /** From one end to the other, both included. */
  way: NetNode[];
  /** The step whose news are open first: the one that ends in `way[start]`. */
  start: number;
  /** News of the centre that passes the filters; null when nothing is filtered. */
  matching: ExplorerRow[] | null;
  /** First and last day shown (days since 1970), when it is not all time. */
  days?: [number, number] | null;
  /** The last of the way has connections that are not drawn. */
  canExpand: boolean;
  asOf: string;
  locale: ExplorerLocale;
  basePath: string;
  topicName: (slug: string) => string;
  onExplore: (n: NodeRef) => void;
  onExpand: () => void;
  onOpenArc: (id: string) => void;
  onClose: () => void;
  onRetry: () => void;
}

type Found = { fact: NodeFile; only?: string } | { rows: RowsFile; numbers: number[] };

/** The news that ties two names: what both rows files hold, or, for two topics, what either says of the other. */
async function tiesOf(a: NetNode, b: NetNode, base: string): Promise<Found> {
  if (a.k === 'h' || b.k === 'h') {
    const [fact, other] = a.k === 'h' ? [a, b] : [b, a];
    return { fact: await getNode(fact, base), only: a.k === 'h' && other.k === 't' ? other.id : undefined };
  }
  const [ra, rb] = await Promise.all([getRows(a, base), getRows(b, base)]);
  if (ra.generated !== rb.generated) throw new Error('the graph was published again');
  const inB = new Set(rb.rows.map((r) => r[0]));
  const numbers = a.k === 't' && b.k === 't'
    ? [...new Set([...rowsWith(ra, ra.rows, b), ...rowsWith(rb, rb.rows, a)].map((r) => r[0]))].sort((x, y) => x - y)
    : ra.rows.map((r) => r[0]).filter((n) => inB.has(n));
  return { rows: ra, numbers };
}

const Ties = forwardRef<HTMLHeadingElement, Props>(function Ties(p, headingRef) {
  const { way, matching, locale, basePath, days } = p;
  const last = way[way.length - 1];
  const key = way.map((n) => n.ref).join(' ');
  const [step, setStep] = useState(p.start - 1);
  const [found, setFound] = useState<{ key: string; got?: Found } | null>(null);
  const [a, b] = [way[step] ?? way[0], way[step + 1] ?? last];
  const pair = `${a.ref}|${b.ref}`;
  useEffect(() => {
    let live = true;
    tiesOf(a, b, basePath).then((got) => live && setFound({ key: pair, got })).catch(() => live && setFound({ key: pair }));
    return () => {
      live = false;
    };
  }, [pair, basePath]); // eslint-disable-line react-hooks/exhaustive-deps
  const here = found?.key === pair ? found : null;
  const numbers = useMemo(() => {
    if (!here?.got || !('numbers' in here.got)) return null;
    const pass = matching && new Set(matching.map((r) => r[0]));
    const when = days && new Map(here.got.rows.rows.map((r) => [r[0], r[1]]));
    return here.got.numbers.filter((n) => (!pass || pass.has(n)) && (!when || ((d) => d != null && d >= days![0] && d <= days![1])(when.get(n))));
  }, [here, matching, days]);

  const name = (n: NetNode) => <span lang={labelIsEnglish(n, locale) ? 'en' : undefined}>{labelIn(n, locale)}</span>;
  const list = { locale, basePath, asOf: p.asOf, topicName: p.topicName, onOpenArc: p.onOpenArc };
  const fact = here?.got && 'fact' in here.got ? here.got : null;
  const page = nodePage(last, locale, basePath);

  return (
    <section className="gx-with" aria-labelledby="gx-with-heading" data-testid="graph-with" data-node={nodeRefString(last)}>
      <h2 id="gx-with-heading" className="gx-h2" tabIndex={-1} ref={headingRef}>
        {last.k === 'h' || way[0].k === 'h' ? name(last) : <>{name(way[0])} {xs('and', locale)} {name(last)}</>}
      </h2>
      {way.length > 2 && (
        <>
          <p className="gx-note">{xs('stepsApart', locale, { n: way.length - 1 })} {xs('wayHint', locale)}</p>
          <ol className="gx-way" data-testid="graph-way" data-key={key}>
            {way.slice(1).map((n, i) => (
              <li key={n.ref}>
                <button type="button" className="wb-pill" aria-pressed={i === step} onClick={() => setStep(i)}>{name(way[i])} <span aria-hidden="true">→</span><span className="sr-only"> {xs('and', locale)} </span> {name(n)}</button>
              </li>
            ))}
          </ol>
        </>
      )}
      <p className="gx-actions">
        <button type="button" className="wb-pill" data-testid="graph-explore-other" onClick={() => p.onExplore({ k: last.k, id: last.id })}>{xs('networkOf', locale, { label: labelIn(last, locale) })}</button>
        {p.canExpand && <button type="button" className="wb-pill" data-testid="graph-expand" onClick={p.onExpand}>{xs('expand', locale)}</button>}
        {page && <a className="wb-pill" href={page.href}>{xs(page.topic ? 'openDashboard' : 'openEntityPage', locale)}<span className="sr-only">: {labelIn(last, locale)}</span></a>}
        <button type="button" className="wb-pill wb-pill--text" onClick={p.onClose}>{xs('close', locale)}</button>
      </p>
      {here && !here.got ? <LoadError locale={locale} onRetry={p.onRetry} />
        : fact ? <><p className="gx-note">{xs('pairFact', locale)}</p><EventList events={fact.fact.events.filter((e) => !fact.only || e.tr === fact.only)} {...list} /></>
          : !numbers ? <p className="gx-note">{xs('loading', locale)}</p>
            : numbers.length === 0 ? <p className="gx-note">{xs(days ? 'pairQuiet' : matching ? 'pairFilteredNone' : 'pairNone', locale)}</p>
              : (
                <>
                  <p className="gx-note" data-testid="graph-with-count">{numbers.length === 1 ? xs('pairCountOne', locale) : xs('pairCount', locale, { n: numbers.length.toLocaleString(locale === 'es' ? 'es-MX' : 'en-US') })}</p>
                  <PagedEvents key={`${pair}|${numbers.length}|${numbers[0]}`} numbers={numbers} generated={(here!.got as { rows: RowsFile }).rows.generated} onRetry={p.onRetry} {...list} />
                </>
              )}
    </section>
  );
});

export default Ties;
