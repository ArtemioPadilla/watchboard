/**
 * The graph explorer (/graph/, /es/graph/): the whole graph as a map, or a
 * part of it (WholeGraph.tsx), and from any name its own: the network of a person, a group,
 * a place or a topic, one to three steps out, the ways between any two of
 * them, and behind each tie the news that names both (plan 8.1, 8.2; past the
 * first step since 2026-12-29). The rest is one press away: every connection,
 * the filters, another name, the story arcs.
 *
 * Data comes from /api/v1/graph/explorer/ (written by generate-api through
 * src/lib/ontology/explorer-node.ts; graph-data.ts fetches it). The filters
 * look at every event of the node, not at the ones on the screen.
 *
 * URL state (explorer-view.ts): a new node, connection or view is a history
 * entry, so Back returns to the previous one; filters replace the current entry.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { ExplorerArc, ExplorerIndex, ExplorerNeighbour, ExplorerSearchFile, Starter } from '../../../lib/ontology/explorer';
import {
  countedNeighbours,
  decodeExplorerState,
  DEFAULT_STATE,
  explorerUrl,
  isFiltered,
  isNavigation,
  labelIn,
  labelIsEnglish,
  matchingRows,
  nodeRefString,
  PERIODS,
  nodePage,
  throughSubjects,
  type ExplorerLocale,
  type ExplorerState,
  type NodeRef,
} from '../../../lib/ontology/explorer-view';
import { formatDay, xs, type ExplorerStringKey } from '../../../lib/ontology/explorer-i18n';
import { hasMore, KINDS, kindOf, neighbourhood, readNetwork, ringLayout, routes, routesDrawing, routesLayout, refOf, wayTo, KIND_CLASS, type Depth, type Kind, type NetNode, type NetworkFile } from '../../../lib/ontology/network';
import SearchBox, { kindLabel } from './SearchBox';
import NetworkCanvas from './NetworkCanvas';
import WholeGraph from './WholeGraph';
import FollowName from './FollowName';
import ShareViewButton from '../shared/ShareViewButton';
import NeighbourList from './NeighbourList';
import Ties from './Ties';
import EventList, { LoadError, PagedEvents } from './EventList';
import TimelineStrip from './TimelineStrip';
import ArcsView from './ArcsView';
import { forget, getJson, getNode, getRows, type NodeFile, type RowsFile } from './graph-data';
import './graph-explorer.css';

const EMPTY = readNetwork({ nodes: [], links: [] });

interface Props {
  locale: ExplorerLocale;
  basePath: string;
  starters: Starter[];
  pairs: Array<[Starter, Starter]>;
  /** Topic → the name it is about (tracker.json `subject`). */
  subjects: Record<string, string>;
  entityIndexPath: string;
}

type Load<T> = { status: 'idle' | 'loading' | 'error' } | { status: 'ready'; data: T };
const IDLE = { status: 'idle' } as const;
const dataOf = <T,>(l: Load<T>): T | null => (l.status === 'ready' ? l.data : null);

const KIND_KEY: Record<Kind, ExplorerStringKey> = { person: 'group_person', group: 'group_group', place: 'group_place', t: 'group_t' };
const DEPTHS: Depth[] = [1, 2, 3];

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

export default function GraphExplorer({ locale, basePath, starters, pairs, subjects, entityIndexPath }: Props) {
  const base = basePath.endsWith('/') ? basePath : `${basePath}/`;
  // Server render and first client render use the default state; the URL is read after mount.
  const [state, setState] = useState<ExplorerState>(DEFAULT_STATE);
  const [panel, setPanel] = useState<'search' | 'filters' | 'connect' | null>(null);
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
      const s = throughSubjects(decodeExplorerState(window.location.search), subjects);
      setState(s);
      if (s.node && isFiltered(s)) setPanel('filters');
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
    for (const k of ['topic', 'type', 'arc', 'with', 'to', 'group'] as const) if (!next[k]) delete next[k];
    const url = explorerUrl(next, window.location);
    if (isNavigation(prev, next)) window.history.pushState(null, '', url);
    else window.history.replaceState(null, '', url);
    setState(next);
  }, []);

  const explore = useCallback((n: NodeRef) => {
    focusNext.current = 'node';
    setPanel(null);
    // The distance and the kinds shown are how the reader looks at any network: they stay.
    update({ node: n, with: undefined, to: undefined, group: undefined, more: [], arc: undefined, view: 'network', topic: undefined, type: undefined, period: 'all' });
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

  const index = useLoad<ExplorerIndex>(mounted ? 'index' : '', () => getJson(`${base}api/v1/graph/explorer/index.json`), attempt);
  // The search entries (~45 KB gzipped) come only when the reader starts searching.
  const search = useLoad<ExplorerSearchFile>(wantSearch ? 'search' : '', () => getJson(`${base}api/v1/graph/explorer/search.json`), attempt);
  const node = useLoad<NodeFile>(nodeKey, () => getNode(state.node!, base), attempt);
  const rows = useLoad<RowsFile>(nodeKey && state.node!.k !== 'h' && filtered ? nodeKey : '', () => getRows(state.node!, base), attempt);
  const network = useLoad(mounted && (nodeKey || state.view !== 'arcs') ? 'network' : '', () => getJson<NetworkFile>(`${base}api/v1/graph/explorer/network.json`).then(readNetwork), attempt);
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

  // ── The drawing ──
  // Without the network (it failed, or a shared fact is in the centre) there is still the node's own list.
  const net = dataOf(network) ?? (network.status === 'error' ? EMPTY : null);
  const hidden = useMemo(() => new Set(state.hide), [state.hide]);
  const centre = useMemo((): NetNode | null => (!file ? null : net?.nodes.get(nodeKey) ?? {
    ref: nodeKey, k: file.node.k, id: file.node.id, l: file.node.l, ...(file.node.L?.es ? { L: { es: file.node.L.es } } : {}), s: file.node.s, kind: kindOf(file.node.k, file.node.s), events: file.node.counts.events, page: file.node.page, topic: file.node.topic, region: -1, x: 0, y: 0,
  }), [file, net, nodeKey]);
  const asNet = useCallback((n: ExplorerNeighbour): NetNode => net?.nodes.get(nodeRefString(n)) ?? {
    ref: nodeRefString(n), k: n.k, id: n.id, l: n.l, ...(n.L?.es ? { L: { es: n.L.es } } : {}), s: n.s, kind: kindOf(n.k, n.s), events: n.w, page: !!n.page, region: -1, x: 0, y: 0,
  }, [net]);
  const toKey = state.to ? nodeRefString(state.to) : '';
  const ways = useMemo(() => (net && toKey ? routes(net, nodeKey, toKey, hidden) : []), [net, nodeKey, toKey, hidden]);
  const onlyDirect = filtered || !net?.links.get(nodeKey)?.length;
  const drawing = useMemo(() => {
    if (!centre || !net) return null;
    if (toKey) return ways.length ? routesDrawing(net, ways) : null;
    const first = onlyDirect ? neighbours.filter((n) => n.k !== 'h').sort((a, b) => b.w - a.w).map((n) => ({ node: asNet(n), n: n.w })) : undefined;
    return neighbourhood(net, centre, { depth: onlyDirect ? 1 : state.depth, hidden, expanded: onlyDirect ? [] : state.more, first });
  }, [centre, net, toKey, ways, onlyDirect, neighbours, asNet, state.depth, hidden, state.more]);
  const layout = useCallback((tall: boolean) => (toKey ? routesLayout(ways, tall) : ringLayout(drawing!)), [drawing, toKey, ways]);
  const ends = useMemo(() => [nodeKey, ...(toKey ? [toKey] : [])], [nodeKey, toKey]);
  const way = useMemo((): NetNode[] => {
    if (!centre || !withKey) return [];
    // Between two names, any one of a way opens the whole of it.
    const whole = ways.find((w) => w.includes(withKey));
    if (whole) return whole.map((r) => net!.nodes.get(r)!);
    const drawn = drawing?.nodes.some((n) => n.ref === withKey) ? wayTo(drawing, withKey).map((r) => drawing.nodes.find((n) => n.ref === r)!) : [];
    if (drawn.length) return drawn;
    const other = file?.neighbours.find((n) => nodeRefString(n) === withKey);
    const end = other ? asNet(other) : net?.nodes.get(withKey);
    return end ? [centre, end] : [];
  }, [centre, withKey, ways, drawing, file, net, asNet]);
  const lit = useMemo(() => way.map((n) => n.ref), [way]);

  useEffect(() => {
    if (!focusNext.current || !(state.node ? file : net)) return;
    const el = focusNext.current === 'with' ? withRef.current : headingRef.current;
    if (!el) return;
    focusNext.current = null;
    el.focus({ preventScroll: true });
    // The panel opens under the drawing, below the fold on a phone.
    el.scrollIntoView({ block: el === withRef.current ? 'start' : 'center' });
  }, [file, net, state.node, withKey, lit]);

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
  const toggleKind = (k: Kind) => update({ hide: KINDS.filter((x) => (x === k ? !hidden.has(k) : hidden.has(x))), ...(state.node ? { with: undefined } : {}) });
  const kindButtons = (
    <div className="gx-pick" role="group" aria-label={xs('show', locale)}>
      {KINDS.map((k) => <button key={k} type="button" className={`wb-pill ${KIND_CLASS[k]}`} aria-pressed={!hidden.has(k)} data-kind={k} onClick={() => toggleKind(k)}><span className="gx-dot" aria-hidden="true" />{xs(KIND_KEY[k], locale)}</button>)}
    </div>
  );
  const list = { locale, basePath: base, asOf, topicName, onOpenArc: openArc };

  const searchBox = <SearchBox locale={locale} nodes={dataOf(search)?.nodes ?? null} failed={search.status === 'error'} autoFocus={panel === 'search'} onNeedIndex={() => setWantSearch(true)} onSelect={explore} />;
  const arcsView = (
    <ArcsView arcs={dataOf(arcs)} failed={arcs.status === 'error'} file={file} selected={state.arc} locale={locale} basePath={base} topicName={topicName} onSelect={(id) => update({ arc: id })} onRetry={retry} />
  );

  if (!state.node) {
    const part = !!(state.group || state.topic || state.with || state.pick.length);
    const nameLink = (s: Starter) => (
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
    );
    return (
      <div className="gx" data-testid="graph-explorer" data-ready={index.status === 'ready' ? 'true' : 'false'}>
        <header className="gx-head gx-head-whole">
          <div>
            <h1>{xs('title', locale)}</h1>
            {!part && <p className="gx-intro">{xs('intro', locale)}</p>}
          </div>
          <SearchBox
            locale={locale}
            label={xs('findLabel', locale)}
            nodes={dataOf(search)?.nodes ?? null}
            failed={search.status === 'error'}
            onNeedIndex={() => setWantSearch(true)}
            onSelect={(r) => {
              focusNext.current = 'node';
              const known = dataOf(network)?.nodes.get(nodeRefString(r));
              // A name no news ties to another is not on the drawing: straight to its page of the explorer.
              if (!known || known.region < 0) return explore(r);
              const inPart = state.group && dataOf(network)!.nodes.get(state.group)?.region === known.region;
              update({ with: r, view: 'network', topic: undefined, ...(inPart ? {} : { group: undefined }), hide: state.hide.filter((k) => k !== known.kind) });
            }}
          />
        </header>
        {state.view === 'arcs' ? arcsView
          : network.status === 'error' ? <LoadError locale={locale} onRetry={retry} />
            : network.status !== 'ready' ? <div className="gx-net gx-canvas"><p className="gx-note">{xs('loading', locale)}</p></div>
              : <WholeGraph net={network.data} state={state} names={names} locale={locale} basePath={base} headingRef={headingRef} kinds={kindButtons} list={list} update={update} explore={explore} hrefOf={(s) => explorerUrl({ ...DEFAULT_STATE, ...s }, { pathname: `${base}${locale === 'es' ? 'es/' : ''}graph/`, search: '' })} />}
        <p className="gx-actions">
          <button type="button" className="wb-pill" data-view={state.view === 'arcs' ? 'network' : 'arcs'} onClick={() => update({ view: state.view === 'arcs' ? 'network' : 'arcs', arc: undefined })}>{xs(state.view === 'arcs' ? 'viewNetwork' : 'viewArcs', locale)}</button>
          <a className="wb-pill" href={entityIndexPath}>{xs('entityIndex', locale)}</a>
          {mounted && <ShareViewButton buildUrl={() => window.location.href} className="wb-pill" />}
        </p>
        {state.view !== 'arcs' && (
          <section aria-labelledby="gx-start-heading">
            <h2 id="gx-start-heading" className="gx-h2">{xs('startHere', locale)}</h2>
            <ul className="gx-starters">{starters.map((s) => <li key={nodeRefString(s)}>{nameLink(s)}</li>)}</ul>
            <h2 className="gx-h2 gx-h2-next">{xs('pairsHeading', locale)}</h2>
            <ul className="gx-starters gx-pairs">
              {pairs.map(([a, b]) => (
                <li key={nodeRefString(a) + nodeRefString(b)}>
                  <a href={explorerUrl({ ...DEFAULT_STATE, node: { k: a.k, id: a.id }, to: { k: b.k, id: b.id } }, { pathname: `${base}${locale === 'es' ? 'es/' : ''}graph/`, search: '' })}>
                    {labelIn(a, locale)} {xs('and', locale)} {labelIn(b, locale)}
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
  const ready = !!file && !!net && !(filtered && !matching);
  const desc = locale === 'es' ? n?.desc?.es : n?.desc?.en;
  const page = n && nodePage(n, locale, base);
  const all = state.view === 'list';
  const name = n ? labelIn(n, locale) : '';
  const toNode = toKey ? net?.nodes.get(toKey) : undefined;
  const press = (p: typeof panel) => setPanel(panel === p ? null : p);

  return (
    <div className="gx" data-testid="graph-explorer" data-ready={index.status === 'ready' ? 'true' : 'false'}>
      {node.status === 'loading' && <p className="gx-note">{xs('loading', locale)}</p>}
      {node.status === 'error' && <LoadError locale={locale} onRetry={retry} />}
      {file && n && (
        <div className="gx-one" data-testid="graph-node" data-node={nodeKey}>
          <header className="gx-head">
            <p className="gx-kind">{kindLabel(n.k, n.s, locale)}{n.date ? ` · ${formatDay(n.date, locale)}` : ''}</p>
            <h1 id="gx-node-heading" className={toNode ? 'gx-h1-two' : undefined} tabIndex={-1} ref={headingRef} lang={labelIsEnglish(n, locale) ? 'en' : undefined}>{toNode ? xs('routesTitle', locale, { a: name, b: labelIn(toNode, locale) }) : name}</h1>
            {!toNode && desc && <p className="gx-desc">{desc}.</p>}
            {!toNode && n.offices?.map((o) => (
              <p key={o.en} className="gx-desc" data-testid="graph-office">{locale === 'es' ? o.es : o.en}{o.source && <> · <a href={o.source.url} target="_blank" rel="noopener noreferrer">{o.source.name}</a></>}</p>
            ))}
            <p className="gx-counts">
              {toNode ? xs(ways.length === 1 ? 'routesCountOne' : 'routesCount', locale, { n: ways.length }) : n.k === 'h' ? xs('countsHappening', locale, { trackers: fmt(n.counts.trackers) })
                : n.k === 't' ? xs('countsTracker', locale, { events: fmt(n.counts.events) })
                  : xs(n.counts.trackers === 1 ? 'countsEntityOne' : 'countsEntity', locale, { events: fmt(n.counts.events), trackers: fmt(n.counts.trackers) })}
            </p>
          </header>

          <div className="gx-body">
          <div className="gx-main">
            {state.view !== 'arcs' && (
              <div className="gx-bar">
                {!toNode && (
                  <div className="gx-pick" role="group" aria-label={xs('distance', locale)}>
                    {DEPTHS.map((d) => <button key={d} type="button" className="wb-pill" aria-pressed={(onlyDirect ? 1 : state.depth) === d} disabled={onlyDirect && d > 1} data-depth={d} onClick={() => update({ depth: d, with: undefined, more: [] })}>{xs(`distance${d}`, locale)}</button>)}
                  </div>
                )}
                {kindButtons}
              </div>
            )}

            {state.view === 'arcs' ? arcsView : rows.status === 'error' ? <LoadError locale={locale} onRetry={retry} /> : !ready ? <div className="gx-net gx-canvas"><p className="gx-note">{xs('loading', locale)}</p></div>
              : drawing && drawing.nodes.length > 1 ? (
                <NetworkCanvas
                  drawing={drawing}
                  layout={layout}
                  ends={ends}
                  selected={withKey || undefined}
                  way={lit}
                  label={toNode ? xs('routesTitle', locale, { a: name, b: labelIn(toNode, locale) }) : xs('networkLabel', locale, { label: name })}
                  locale={locale}
                  onSelect={(r) => (r === nodeKey ? update({ with: undefined }) : openConnection(refOf(r)))}
                />
              ) : <p className="gx-note">{xs(toKey ? 'routesNone' : 'connectionsNone', locale)}</p>}
            {state.view !== 'arcs' && <p className="gx-note gx-hint">{xs(toKey ? 'routesHint' : filtered ? 'distanceFiltered' : 'canvasHint', locale)}</p>}

            <p className="gx-actions">
              {state.view === 'arcs'
                ? <button type="button" className="wb-pill wb-pill--main" data-view="network" onClick={() => update({ view: 'network', arc: undefined })}>{xs('viewNetwork', locale)}</button>
                : toKey
                  ? <button type="button" className="wb-pill wb-pill--main" data-testid="graph-routes-back" onClick={() => update({ to: undefined, with: undefined })}>{xs('routesBack', locale, { label: name })}</button>
                  : n.k !== 'h' && <button type="button" className="wb-pill wb-pill--main" aria-expanded={panel === 'connect'} data-testid="graph-connect" onClick={() => press('connect')}>{xs('connectTo', locale)}</button>}
              {n.k !== 'h' && state.view !== 'arcs' && <button type="button" className="wb-pill" data-testid="graph-in-whole" onClick={() => { focusNext.current = 'node'; setPanel(null); update({ node: undefined, with: { k: n.k, id: n.id }, to: undefined, more: [], view: 'network', span: 'all', date: undefined, topic: undefined, type: undefined, period: 'all' }); }}>{xs('wholeBack', locale)}</button>}
              <button type="button" className="wb-pill" aria-expanded={panel === 'search'} data-testid="graph-search-toggle" onClick={() => press('search')}>{xs('searchAnother', locale)}</button>
              {!toKey && file.facets.types.length > 0 && <button type="button" className="wb-pill" aria-expanded={panel === 'filters'} data-testid="graph-filter" onClick={() => press('filters')}>{xs('filter', locale)}</button>}
              {!toKey && state.view !== 'arcs' && <button type="button" className="wb-pill" data-view="list" aria-expanded={all} aria-controls="gx-all" onClick={() => update({ view: all ? 'network' : 'list' })}>{xs(all ? 'fewerConnections' : 'moreConnections', locale)}</button>}
              {!toKey && state.view !== 'arcs' && file.arcs.length > 0 && <button type="button" className="wb-pill" data-view="arcs" onClick={() => update({ view: 'arcs' })}>{xs('viewArcs', locale)}</button>}
              <ShareViewButton buildUrl={() => window.location.href} className="wb-pill" />
            </p>

            {panel === 'search' && searchBox}
            {panel === 'connect' && !toKey && (
              <SearchBox
                locale={locale}
                label={xs('connectLabel', locale)}
                nodes={dataOf(search)?.nodes.filter((x) => net?.links.get(`${x.k}:${x.id}`)?.length) ?? null}
                failed={search.status === 'error'}
                autoFocus
                onNeedIndex={() => setWantSearch(true)}
                onSelect={(r) => {
                  focusNext.current = 'node';
                  setPanel(null);
                  update({ to: r, with: undefined, view: 'network', more: [], topic: undefined, type: undefined, period: 'all' });
                }}
              />
            )}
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

            {all && ready && <NeighbourList neighbours={neighbours} from={n.k} locale={locale} onOpen={openConnection} />}
          </div>

          <aside className="gx-side">
            {way.length > 1 && state.view !== 'arcs' ? (
              <Ties
                key={`${lit.join(' ')}|${withKey}`}
                ref={withRef}
                way={way}
                start={toKey ? Math.max(1, lit.indexOf(withKey)) : way.length - 1}
                matching={filtered ? matching : null}
                canExpand={!onlyDirect && !toKey && !!drawing && !state.more.includes(withKey) && drawing.nodes.some((x) => x.ref === withKey) && hasMore(net!, drawing, withKey, hidden)}
                {...list}
                onExplore={explore}
                onExpand={() => update({ more: [...state.more, withKey] })}
                onClose={() => {
                  focusNext.current = 'node';
                  update({ with: undefined });
                }}
                onRetry={retry}
              />
            ) : toKey && ways.length > 0 ? (
              <ol className="gx-routes" data-testid="graph-routes">
                {ways.map((w) => (
                  <li key={w.join(' ')}>
                    <p>{w.map((r, i) => <span key={r} lang={labelIsEnglish(net!.nodes.get(r)!, locale) ? 'en' : undefined}>{i > 0 && <span aria-hidden="true"> → </span>}{i > 0 && <span className="sr-only">, </span>}{labelIn(net!.nodes.get(r)!, locale)}</span>)}</p>
                    <button type="button" className="wb-pill" onClick={() => openConnection(refOf(w.length > 2 ? w[1] : w[w.length - 1]))}>{xs('routesOpen', locale)}</button>
                  </li>
                ))}
              </ol>
            ) : (
            <>
            {state.view !== 'arcs' && drawing && <p className="gx-note">{xs('selectHint', locale, { label: name })}</p>}
            <section aria-labelledby="gx-events-heading" data-testid="graph-events">
              <h2 id="gx-events-heading" className="gx-h2">{xs(filtered ? 'filteredEvents' : 'latestEvents', locale)}</h2>
              {!filtered ? <EventList events={file.events} {...list} /> : numbers && (
                <>
                  <p className="gx-note" data-testid="graph-filter-count">{numbers.length ? xs('filteredCount', locale, { shown: fmt(numbers.length), total: fmt(n.counts.events) }) : xs('eventsNone', locale)}</p>
                  <PagedEvents key={`${nodeKey}|${state.topic}|${state.type}|${state.period}`} numbers={numbers} generated={rowsFile!.generated} onRetry={retry} {...list} />
                </>
              )}
            </section>
            {page && <p className="gx-actions"><FollowName id={n.k === 't' ? n.id : n.topic ?? n.id} name={name} locale={locale} /><a className="wb-pill" href={page.href}>{xs(page.topic ? 'openDashboard' : 'openEntityPage', locale)}</a></p>}
            <TimelineStrip months={file.months} asOf={asOf} locale={locale} />
            </>
            )}
            <p className="gx-note">{xs('aiLabel', locale)} {xs('method', locale)}</p>
          </aside>
          </div>
        </div>
      )}
      <p className="sr-only" role="status" aria-live="polite">{ready && n ? xs('announce', locale, { label: labelIn(n, locale), connections: neighbours.length }) : ''}</p>
    </div>
  );
}
