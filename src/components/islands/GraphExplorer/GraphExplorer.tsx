/**
 * The graph explorer (/graph/, /es/graph/): a person, a group, a place or a
 * topic, its strongest connections drawn first, on a phone too, and behind
 * each one the news that ties the two (plan 8.1, 8.2). The rest is one press
 * away: every connection, the filters, another name, the story arcs.
 *
 * Data comes from /api/v1/graph/explorer/ (written by generate-api through
 * src/lib/ontology/explorer-node.ts; graph-data.ts fetches it). The filters
 * look at every event of the node, not at the ones on the screen.
 *
 * URL state (explorer-view.ts): a new node, connection or view is a history
 * entry, so Back returns to the previous one; filters replace the current entry.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { ExplorerArc, ExplorerIndex, ExplorerSearchFile, Starter } from '../../../lib/ontology/explorer';
import {
  countedNeighbours,
  decodeExplorerState,
  DEFAULT_STATE,
  drawnNeighbours,
  entityPagePath,
  explorerUrl,
  isFiltered,
  isNavigation,
  labelIn,
  labelIsEnglish,
  matchingRows,
  nodeRefString,
  PERIODS,
  trackerPagePath,
  type ExplorerLocale,
  type ExplorerState,
  type NodeRef,
} from '../../../lib/ontology/explorer-view';
import { formatDay, strongestLine, xs, type ExplorerStringKey } from '../../../lib/ontology/explorer-i18n';
import SearchBox, { kindLabel } from './SearchBox';
import EgoNetwork from './EgoNetwork';
import ShareViewButton from '../shared/ShareViewButton';
import NeighbourList from './NeighbourList';
import Connection from './Connection';
import EventList, { LoadError, PagedEvents } from './EventList';
import TimelineStrip from './TimelineStrip';
import ArcsView from './ArcsView';
import { forget, getJson, getNode, getRows, type NodeFile, type RowsFile } from './graph-data';
import './graph-explorer.css';

interface Props {
  locale: ExplorerLocale;
  basePath: string;
  starters: Starter[];
  entityIndexPath: string;
}

type Load<T> = { status: 'idle' | 'loading' | 'error' } | { status: 'ready'; data: T };
const IDLE = { status: 'idle' } as const;
const dataOf = <T,>(l: Load<T>): T | null => (l.status === 'ready' ? l.data : null);

const PERIOD_KEY: Record<string, ExplorerStringKey> = { all: 'periodAll', '30d': 'period30d', '90d': 'period90d', '1y': 'period1y' };

/** Loads what `get` asks for whenever `key` changes; an empty key asks for nothing. */
function useLoad<T>(key: string, get: () => Promise<T>, attempt: number): Load<T> {
  const [state, setState] = useState<{ key: string; load: Load<T> }>({ key: '', load: IDLE });
  useEffect(() => {
    if (!key) return;
    let live = true;
    setState({ key, load: { status: 'loading' } });
    get()
      .then((data) => live && setState({ key, load: { status: 'ready', data } }))
      .catch(() => live && setState({ key, load: { status: 'error' } }));
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, attempt]);
  // What was loaded for another key is not an answer to this one.
  return !key ? IDLE : state.key === key ? state.load : { status: 'loading' };
}

export default function GraphExplorer({ locale, basePath, starters, entityIndexPath }: Props) {
  const base = basePath.endsWith('/') ? basePath : `${basePath}/`;
  // Server render and first client render use the default state; the URL is read after mount.
  const [state, setState] = useState<ExplorerState>(DEFAULT_STATE);
  const [panel, setPanel] = useState<'search' | 'filters' | null>(null);
  const [wantSearch, setWantSearch] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [mounted, setMounted] = useState(false);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const withRef = useRef<HTMLHeadingElement>(null);
  const focusNext = useRef<'node' | 'with' | null>(null);
  const stateRef = useRef(state);
  stateRef.current = state;

  // ── URL ↔ state ──
  useEffect(() => {
    const read = () => {
      const s = decodeExplorerState(window.location.search);
      setState(s);
      if (isFiltered(s)) setPanel('filters');
    };
    read();
    setMounted(true);
    const onPop = () => {
      focusNext.current = 'node';
      read();
    };
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, []);

  const update = useCallback((patch: Partial<ExplorerState>) => {
    const prev = stateRef.current;
    const next: ExplorerState = { ...prev, ...patch };
    for (const k of ['topic', 'type', 'arc', 'with'] as const) if (!next[k]) delete next[k];
    const url = explorerUrl(next, window.location);
    if (isNavigation(prev, next)) window.history.pushState(null, '', url);
    else window.history.replaceState(null, '', url);
    setState(next);
  }, []);

  const explore = useCallback((n: NodeRef) => {
    focusNext.current = 'node';
    setPanel(null);
    update({ node: n, with: undefined, arc: undefined, view: 'network', topic: undefined, type: undefined, period: 'all' });
  }, [update]);
  const openConnection = useCallback((n: NodeRef) => {
    focusNext.current = 'with';
    update({ with: n });
  }, [update]);
  const openArc = useCallback((id: string) => update({ view: 'arcs', arc: id }), [update]);
  const retry = useCallback(() => {
    forget();
    setAttempt((n) => n + 1);
  }, []);

  // ── Data ──
  const filters = { topic: state.topic, type: state.type, period: state.period };
  const filtered = isFiltered(filters);
  const nodeKey = state.node ? nodeRefString(state.node) : '';
  const withKey = state.with ? nodeRefString(state.with) : '';
  const isFact = state.node?.k === 'h' || state.with?.k === 'h';

  const index = useLoad<ExplorerIndex>(mounted ? 'index' : '', () => getJson(`${base}api/v1/graph/explorer/index.json`), attempt);
  // The search entries (~45 KB gzipped) come only when the reader starts searching.
  const search = useLoad<ExplorerSearchFile>(wantSearch ? 'search' : '', () => getJson(`${base}api/v1/graph/explorer/search.json`), attempt);
  const node = useLoad<NodeFile>(nodeKey, () => getNode(state.node!, base), attempt);
  const rows = useLoad<RowsFile>(nodeKey && state.node!.k !== 'h' && (filtered || (withKey && !isFact)) ? nodeKey : '', () => getRows(state.node!, base), attempt);
  const fact = useLoad<NodeFile>(state.with?.k === 'h' ? withKey : '', () => getNode(state.with!, base), attempt);
  const arcs = useLoad<ExplorerArc[]>(state.view === 'arcs' ? 'arcs' : '', () => getJson<{ arcs: ExplorerArc[] }>(`${base}api/v1/graph/explorer/arcs.json`).then((d) => d.arcs), attempt);

  const names = dataOf(index);
  const file = dataOf(node);
  const rowsFile = dataOf(rows);
  const asOf = (file?.generated ?? names?.asOf ?? '').slice(0, 10) || new Date().toISOString().slice(0, 10);
  const matching = useMemo(
    () => (!rowsFile || (state.topic && !names) ? null : filtered ? matchingRows(rowsFile, filters, (slug) => names?.trackers[slug]?.topics ?? [], asOf) : rowsFile.rows),
    [rowsFile, names, state.topic, state.type, state.period, asOf], // eslint-disable-line react-hooks/exhaustive-deps
  );
  const numbers = useMemo(() => matching?.map((r) => r[0]) ?? null, [matching]);
  const neighbours = useMemo(
    () => (!file ? [] : !filtered ? file.neighbours : matching && rowsFile ? countedNeighbours(file.neighbours, rowsFile, matching) : []),
    [file, rowsFile, matching, filtered],
  );
  const other = file?.neighbours.find((n) => nodeRefString(n) === withKey);

  useEffect(() => {
    if (!file || !focusNext.current) return;
    const el = focusNext.current === 'with' ? withRef.current : headingRef.current;
    if (!el) return;
    focusNext.current = null;
    el.focus({ preventScroll: true });
    // The panel opens under the drawing, below the fold on a phone.
    el.scrollIntoView({ block: el === withRef.current ? 'start' : 'center' });
  }, [file, withKey]);

  // ── Names ──
  const fmt = (n: number) => n.toLocaleString(locale === 'es' ? 'es-MX' : 'en-US');
  const topicName = useCallback((slug: string) => {
    const t = names?.trackers[slug] ?? file?.trackers[slug];
    return t ? (locale === 'es' && t.es ? t.es : t.n) : slug;
  }, [names, file, locale]);
  const labelOf = (list: 'topics' | 'types', id: string) => {
    const t = names?.[list].find((x) => x.id === id);
    return t ? t.label[locale] ?? t.label.en : id;
  };
  const explorerHref = (n: NodeRef) => explorerUrl({ ...DEFAULT_STATE, node: n }, { pathname: `${base}${locale === 'es' ? 'es/' : ''}graph/`, search: '' });
  const list = { locale, basePath: base, asOf, topicName, onOpenArc: openArc };

  const searchBox = <SearchBox locale={locale} nodes={dataOf(search)?.nodes ?? null} failed={search.status === 'error'} autoFocus={panel === 'search'} onNeedIndex={() => setWantSearch(true)} onSelect={explore} />;
  const arcsView = (
    <ArcsView arcs={dataOf(arcs)} failed={arcs.status === 'error'} file={file} selected={state.arc} locale={locale} basePath={base} topicName={topicName} onSelect={(id) => update({ arc: id })} onRetry={retry} />
  );

  if (!state.node) {
    return (
      <div className="gx" data-testid="graph-explorer" data-ready={index.status === 'ready' ? 'true' : 'false'}>
        <header className="gx-head">
          <h1>{xs('title', locale)}</h1>
          <p className="gx-intro">{xs('intro', locale)}</p>
        </header>
        {searchBox}
        <p className="gx-actions">
          <button type="button" className="wb-pill" data-view={state.view === 'arcs' ? 'network' : 'arcs'} onClick={() => update({ view: state.view === 'arcs' ? 'network' : 'arcs', arc: undefined })}>{xs(state.view === 'arcs' ? 'viewNetwork' : 'viewArcs', locale)}</button>
          <a className="wb-pill" href={entityIndexPath}>{xs('entityIndex', locale)}</a>
        </p>
        {state.view === 'arcs' ? arcsView : (
          <section aria-labelledby="gx-start-heading">
            <h2 id="gx-start-heading" className="gx-h2">{xs('startHere', locale)}</h2>
            <ul className="gx-starters">
              {starters.map((s) => (
                <li key={nodeRefString(s)}>
                  <a
                    href={explorerHref(s)}
                    data-node={nodeRefString(s)}
                    onClick={(e) => {
                      if (e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0) return;
                      e.preventDefault();
                      explore({ k: s.k, id: s.id });
                    }}
                  >
                    <span lang={labelIsEnglish(s, locale) ? 'en' : undefined}>{labelIn(s, locale)}</span>
                    <span className="gx-kind">{kindLabel(s.k, s.s, locale)}</span>
                  </a>
                </li>
              ))}
            </ul>
          </section>
        )}
        <p className="gx-note">{xs('method', locale)}</p>
      </div>
    );
  }

  const n = file?.node;
  const ready = !!file && !(filtered && !matching);
  const drawn = drawnNeighbours(neighbours);
  const count = drawn.left.length + drawn.right.length;
  const desc = locale === 'es' ? n?.desc?.es : n?.desc?.en;
  const page = !n?.page ? undefined : n.k === 't' ? trackerPagePath(n.id, locale, base) : entityPagePath(n.id, locale, base);
  const all = state.view === 'list';

  return (
    <div className="gx" data-testid="graph-explorer" data-ready={index.status === 'ready' ? 'true' : 'false'}>
      {node.status === 'loading' && <p className="gx-note">{xs('loading', locale)}</p>}
      {node.status === 'error' && <LoadError locale={locale} onRetry={retry} />}
      {file && n && (
        <div className="gx-body" data-testid="graph-node" data-node={nodeKey}>
          <div className="gx-main">
            <header className="gx-head">
              <p className="gx-kind">{kindLabel(n.k, n.s, locale)}{n.date ? ` · ${formatDay(n.date, locale)}` : ''}</p>
              <h1 id="gx-node-heading" tabIndex={-1} ref={headingRef} lang={labelIsEnglish(n, locale) ? 'en' : undefined}>{labelIn(n, locale)}</h1>
              {desc && <p className="gx-desc">{desc}.</p>}
              {n.offices?.map((o) => (
                <p key={o.en} className="gx-desc" data-testid="graph-office">{locale === 'es' ? o.es : o.en}{o.source && <> · <a href={o.source.url} target="_blank" rel="noopener noreferrer">{o.source.name}</a></>}</p>
              ))}
              <p className="gx-counts">
                {n.k === 'h' ? xs('countsHappening', locale, { trackers: fmt(n.counts.trackers) })
                  : n.k === 't' ? xs('countsTracker', locale, { events: fmt(n.counts.events) })
                    : xs(n.counts.trackers === 1 ? 'countsEntityOne' : 'countsEntity', locale, { events: fmt(n.counts.events), trackers: fmt(n.counts.trackers) })}
                {state.view !== 'arcs' && count > 0 && ` ${strongestLine(count, locale)}`}
              </p>
            </header>

            {state.view === 'arcs' ? arcsView : rows.status === 'error' ? <LoadError locale={locale} onRetry={retry} /> : !ready ? <p className="gx-note">{xs('loading', locale)}</p>
              : count > 0 ? <EgoNetwork node={n} neighbours={neighbours} open={state.with} locale={locale} onOpen={openConnection} /> : <p className="gx-note">{xs('connectionsNone', locale)}</p>}

            <p className="gx-actions">
              {state.view === 'arcs'
                ? <button type="button" className="wb-pill wb-pill--main" data-view="network" onClick={() => update({ view: 'network', arc: undefined })}>{xs('viewNetwork', locale)}</button>
                : <button type="button" className="wb-pill wb-pill--main" data-view="list" aria-expanded={all} aria-controls="gx-all" onClick={() => update({ view: all ? 'network' : 'list' })}>{xs(all ? 'fewerConnections' : 'moreConnections', locale)}</button>}
              {file.facets.types.length > 0 && <button type="button" className="wb-pill" aria-expanded={panel === 'filters'} data-testid="graph-filter" onClick={() => setPanel(panel === 'filters' ? null : 'filters')}>{xs('filter', locale)}</button>}
              <button type="button" className="wb-pill" aria-expanded={panel === 'search'} data-testid="graph-search-toggle" onClick={() => setPanel(panel === 'search' ? null : 'search')}>{xs('searchAnother', locale)}</button>
              {state.view !== 'arcs' && file.arcs.length > 0 && <button type="button" className="wb-pill" data-view="arcs" onClick={() => update({ view: 'arcs' })}>{xs('viewArcs', locale)}</button>}
              <ShareViewButton buildUrl={() => window.location.href} className="wb-pill" />
            </p>

            {panel === 'search' && searchBox}
            {panel === 'filters' && (
              <fieldset className="gx-filters">
                <legend className="sr-only">{xs('filtersLabel', locale)}</legend>
                {([['topic', 'topics'], ['type', 'types']] as const).map(([key, facet]) => (
                  <label key={key}>
                    <span>{xs(key, locale)}</span>
                    <select value={state[key] ?? ''} onChange={(e) => update({ [key]: e.target.value || undefined })} data-filter={key}>
                      <option value="">{xs('any', locale)}</option>
                      {[...new Set([...file.facets[facet], ...(state[key] ? [state[key]] : [])])].map((id) => <option key={id} value={id}>{labelOf(facet, id)}</option>)}
                    </select>
                  </label>
                ))}
                <label>
                  <span>{xs('period', locale)}</span>
                  <select value={state.period} onChange={(e) => update({ period: e.target.value as ExplorerState['period'] })} data-filter="period">
                    {PERIODS.map((p) => <option key={p} value={p}>{xs(PERIOD_KEY[p], locale)}</option>)}
                  </select>
                </label>
                {filtered && <button type="button" className="wb-pill" onClick={() => update({ topic: undefined, type: undefined, period: 'all' })}>{xs('clearFilters', locale)}</button>}
              </fieldset>
            )}

            {other && state.view !== 'arcs' && (
              <Connection
                ref={withRef}
                file={file}
                other={other}
                fact={dataOf(fact)}
                rows={rowsFile}
                matching={matching}
                failed={rows.status === 'error' || fact.status === 'error'}
                filtered={filtered}
                {...list}
                onExplore={explore}
                onClose={() => {
                  focusNext.current = 'node';
                  update({ with: undefined });
                }}
                onRetry={retry}
              />
            )}
            {all && ready && <NeighbourList neighbours={neighbours} from={n.k} locale={locale} onOpen={openConnection} />}
          </div>

          <aside className="gx-side">
            <section aria-labelledby="gx-events-heading" data-testid="graph-events">
              <h2 id="gx-events-heading" className="gx-h2">{xs(filtered ? 'filteredEvents' : 'latestEvents', locale)}</h2>
              {!filtered ? <EventList events={file.events} {...list} /> : numbers && (
                <>
                  <p className="gx-note" data-testid="graph-filter-count">{numbers.length ? xs('filteredCount', locale, { shown: fmt(numbers.length), total: fmt(n.counts.events) }) : xs('eventsNone', locale)}</p>
                  <PagedEvents key={`${nodeKey}|${state.topic}|${state.type}|${state.period}`} numbers={numbers} generated={rowsFile!.generated} onRetry={retry} {...list} />
                </>
              )}
            </section>
            {page && <p className="gx-actions"><a className="wb-pill" href={page}>{xs(n.k === 't' ? 'openDashboard' : 'openEntityPage', locale)}</a></p>}
            <TimelineStrip months={file.months} asOf={asOf} locale={locale} />
            <p className="gx-note">{xs('aiLabel', locale)} {xs('method', locale)}</p>
          </aside>
        </div>
      )}
      <p className="sr-only" role="status" aria-live="polite">{ready && n ? xs('announce', locale, { label: labelIn(n, locale), connections: neighbours.length }) : ''}</p>
    </div>
  );
}
