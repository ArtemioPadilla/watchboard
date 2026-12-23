/**
 * The graph explorer (/graph/, /es/graph/): search an entity or a tracker,
 * see its strongest connections with the evidence behind each, re-centre by
 * clicking, filter by topic, event type and period, read its latest events
 * and follow story arcs across trackers.
 *
 * Data comes from /api/v1/graph/explorer/ (written by generate-api through
 * src/lib/ontology/explorer-node.ts): the search index once, then one file
 * per node focused, cached for the session. No Cesium, no map library.
 *
 * URL state (explorer-view.ts): a new node or view is a history entry, so
 * Back returns to the previous node; filters replace the current entry.
 * Phones get the list view first (the network is one tap away).
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { ExplorerArc, ExplorerIndex, ExplorerNodeFile, ExplorerSearchFile, Starter } from '../../../lib/ontology/explorer';
import {
  availableFilters,
  decodeExplorerState,
  DEFAULT_STATE,
  explorerUrl,
  filterEvents,
  filterNeighbours,
  isNavigation,
  labelIn,
  labelIsEnglish,
  nodeDataPath,
  nodeRefString,
  PERIODS,
  type ExplorerLocale,
  type ExplorerState,
  type ExplorerView,
  type NodeRef,
} from '../../../lib/ontology/explorer-view';
import { xs, type ExplorerStringKey } from '../../../lib/ontology/explorer-i18n';
import SearchBox, { kindLabel } from './SearchBox';
import EgoNetwork from './EgoNetwork';
import NeighbourList from './NeighbourList';
import NodePanel from './NodePanel';
import ArcsView from './ArcsView';
import './graph-explorer.css';

interface Props {
  locale: ExplorerLocale;
  basePath: string;
  starters: Starter[];
  entityIndexPath: string;
}

type Load<T> = { status: 'idle' | 'loading' | 'error' } | { status: 'ready'; data: T };
type NodeFile = ExplorerNodeFile & { generated?: string };

const PERIOD_KEY: Record<string, ExplorerStringKey> = { all: 'periodAll', '30d': 'period30d', '90d': 'period90d', '1y': 'period1y' };
const MOBILE_QUERY = '(max-width: 720px)';

async function getJson<T>(url: string): Promise<T> {
  const res = await fetch(url, { headers: { Accept: 'application/json' } });
  if (!res.ok) throw new Error(`${res.status} ${url}`);
  return (await res.json()) as T;
}

export default function GraphExplorer({ locale, basePath, starters, entityIndexPath }: Props) {
  const base = basePath.endsWith('/') ? basePath : `${basePath}/`;
  // Server render and first client render use the default state; the URL is read after mount.
  const [state, setState] = useState<ExplorerState>(DEFAULT_STATE);
  const [index, setIndex] = useState<Load<ExplorerIndex>>({ status: 'idle' });
  const [search, setSearch] = useState<Load<ExplorerSearchFile>>({ status: 'idle' });
  const [node, setNode] = useState<Load<NodeFile>>({ status: 'idle' });
  const [arcs, setArcs] = useState<Load<ExplorerArc[]>>({ status: 'idle' });
  const [announce, setAnnounce] = useState('');
  const [retry, setRetry] = useState(0);
  const cache = useRef(new Map<string, NodeFile>());
  const headingRef = useRef<HTMLHeadingElement>(null);
  const focusPending = useRef(false);
  const stateRef = useRef(state);
  stateRef.current = state;

  // ── URL ↔ state ──
  useEffect(() => {
    const fromUrl = decodeExplorerState(window.location.search);
    if (!new URLSearchParams(window.location.search).has('view') && window.matchMedia?.(MOBILE_QUERY).matches) fromUrl.view = 'list';
    setState(fromUrl);
    const onPop = () => {
      focusPending.current = true;
      setState(decodeExplorerState(window.location.search));
    };
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, []);

  const update = useCallback((patch: Partial<ExplorerState>, opts: { focus?: boolean } = {}) => {
    const prev = stateRef.current;
    const next: ExplorerState = { ...prev, ...patch };
    for (const k of ['topic', 'type', 'arc'] as const) if (next[k] === undefined || next[k] === '') delete next[k];
    const url = explorerUrl(next, window.location);
    if (isNavigation(prev, next)) window.history.pushState(null, '', url);
    else window.history.replaceState(null, '', url);
    if (opts.focus) focusPending.current = true;
    setState(next);
  }, []);

  const focusNode = useCallback(
    (n: NodeRef) => update({ node: n, arc: undefined, view: stateRef.current.view === 'arcs' ? 'network' : stateRef.current.view }, { focus: true }),
    [update],
  );

  // ── Data ──
  useEffect(() => {
    let live = true;
    setIndex({ status: 'loading' });
    getJson<ExplorerIndex>(`${base}api/v1/graph/explorer/index.json`)
      .then((data) => live && setIndex({ status: 'ready', data }))
      .catch(() => live && setIndex({ status: 'error' }));
    return () => {
      live = false;
    };
  }, [base, retry]);

  // The search entries (~45 KB gzipped) come only when the reader starts searching.
  const loadSearch = useCallback(() => {
    setSearch((cur) => {
      if (cur.status === 'loading' || cur.status === 'ready') return cur;
      getJson<ExplorerSearchFile>(`${base}api/v1/graph/explorer/search.json`)
        .then((data) => setSearch({ status: 'ready', data }))
        .catch(() => setSearch({ status: 'error' }));
      return { status: 'loading' };
    });
  }, [base]);

  const nodeKey = state.node ? nodeRefString(state.node) : '';
  useEffect(() => {
    if (!state.node) {
      setNode({ status: 'idle' });
      return;
    }
    const hit = cache.current.get(nodeKey);
    if (hit) {
      setNode({ status: 'ready', data: hit });
      return;
    }
    let live = true;
    setNode({ status: 'loading' });
    getJson<NodeFile>(nodeDataPath(state.node, base))
      .then((data) => {
        cache.current.set(nodeKey, data);
        if (live) setNode({ status: 'ready', data });
      })
      .catch(() => live && setNode({ status: 'error' }));
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [nodeKey, base, retry]);

  const needArcs = state.view === 'arcs' || !!state.arc;
  useEffect(() => {
    if (!needArcs || arcs.status === 'ready' || arcs.status === 'loading') return;
    setArcs({ status: 'loading' });
    getJson<{ arcs: ExplorerArc[] }>(`${base}api/v1/graph/explorer/arcs.json`)
      .then((d) => setArcs({ status: 'ready', data: d.arcs }))
      .catch(() => setArcs({ status: 'error' }));
  }, [needArcs, arcs.status, base, retry]);

  const file = node.status === 'ready' ? node.data : null;
  const asOf = (file?.generated ?? (index.status === 'ready' ? index.data.asOf : '') ?? '').slice(0, 10) || new Date().toISOString().slice(0, 10);
  const filters = { topic: state.topic, type: state.type, period: state.period };
  const neighbours = useMemo(() => (file ? filterNeighbours(file, filters, asOf) : []), [file, state.topic, state.period, asOf]); // eslint-disable-line react-hooks/exhaustive-deps
  const events = useMemo(() => (file ? filterEvents(file, filters, asOf) : []), [file, state.topic, state.type, state.period, asOf]); // eslint-disable-line react-hooks/exhaustive-deps
  const available = useMemo(() => (file ? availableFilters(file) : { topics: [], types: [] }), [file]);

  useEffect(() => {
    if (!file) return;
    setAnnounce(xs('announce', locale, { label: labelIn(file.node, locale), connections: neighbours.length, events: events.length }));
    if (focusPending.current) {
      focusPending.current = false;
      headingRef.current?.focus();
    }
  }, [file]); // eslint-disable-line react-hooks/exhaustive-deps

  const topicLabel = (id: string) => {
    const t = index.status === 'ready' ? index.data.topics.find((x) => x.id === id) : undefined;
    return t ? t.label[locale] ?? t.label.en : id;
  };
  const typeLabel = (id: string) => {
    const t = index.status === 'ready' ? index.data.types.find((x) => x.id === id) : undefined;
    return t ? t.label[locale] ?? t.label.en : id;
  };
  const trackerNames = useMemo(() => {
    const out: Record<string, string> = {};
    if (index.status === 'ready') for (const [slug, t] of Object.entries(index.data.trackers)) out[slug] = locale === 'es' && t.es ? t.es : t.n;
    return out;
  }, [index, locale]);

  const views: ExplorerView[] = ['network', 'list', 'arcs'];
  const viewLabel: Record<ExplorerView, ExplorerStringKey> = { network: 'viewNetwork', list: 'viewList', arcs: 'viewArcs' };
  const filtered = !!(state.topic || state.type || state.period !== 'all');
  const explorerHref = (n: NodeRef) => explorerUrl({ ...DEFAULT_STATE, node: n }, { pathname: `${base}${locale === 'es' ? 'es/' : ''}graph/`, search: '' });

  return (
    <div className="gx" data-testid="graph-explorer" data-ready={index.status === 'ready' ? 'true' : 'false'}>
      <div className="gx-toolbar">
        <SearchBox locale={locale} nodes={search.status === 'ready' ? search.data.nodes : null} failed={search.status === 'error'} onNeedIndex={loadSearch} onSelect={focusNode} />
        <div className="gx-views" role="group" aria-label={xs('viewsLabel', locale)}>
          {views.map((v) => (
            <button key={v} type="button" className="gx-view-btn wb-pill" aria-pressed={state.view === v} onClick={() => update({ view: v })} data-view={v}>
              {xs(viewLabel[v], locale)}
            </button>
          ))}
        </div>
      </div>

      {state.node && (
        <fieldset className="gx-filters">
          <legend className="sr-only">{xs('filtersLabel', locale)}</legend>
          <label>
            <span>{xs('topic', locale)}</span>
            <select value={state.topic ?? ''} onChange={(e) => update({ topic: e.target.value || undefined })} data-filter="topic">
              <option value="">{xs('any', locale)}</option>
              {[...new Set([...available.topics, ...(state.topic ? [state.topic] : [])])].map((t) => (
                <option key={t} value={t}>{topicLabel(t)}</option>
              ))}
            </select>
          </label>
          <label>
            <span>{xs('type', locale)}</span>
            <select value={state.type ?? ''} onChange={(e) => update({ type: e.target.value || undefined })} data-filter="type">
              <option value="">{xs('any', locale)}</option>
              {[...new Set([...available.types, ...(state.type ? [state.type] : [])])].map((t) => (
                <option key={t} value={t}>{typeLabel(t)}</option>
              ))}
            </select>
          </label>
          <label>
            <span>{xs('period', locale)}</span>
            <select value={state.period} onChange={(e) => update({ period: e.target.value as ExplorerState['period'] })} data-filter="period">
              {PERIODS.map((p) => (
                <option key={p} value={p}>{xs(PERIOD_KEY[p], locale)}</option>
              ))}
            </select>
          </label>
          {filtered && (
            <button type="button" className="gx-clear wb-pill" onClick={() => update({ topic: undefined, type: undefined, period: 'all' })}>
              {xs('clearFilters', locale)}
            </button>
          )}
        </fieldset>
      )}

      {!state.node && state.view !== 'arcs' && (
        <section className="gx-start" aria-labelledby="gx-start-heading">
          <h2 id="gx-start-heading" className="gx-h3">{xs('startHere', locale)}</h2>
          <ul className="gx-starters">
            {starters.map((s) => (
              <li key={`${s.k}:${s.id}`}>
                <a
                  href={explorerHref({ k: s.k, id: s.id })}
                  className={`gx-starter gx-starter-${s.k}`}
                  data-node={`${s.k}:${s.id}`}
                  onClick={(e) => {
                    if (e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0) return;
                    e.preventDefault();
                    focusNode({ k: s.k, id: s.id });
                  }}
                >
                  <span lang={labelIsEnglish(s, locale) ? 'en' : undefined}>{labelIn(s, locale)}</span>
                  <span className="gx-starter-kind">{kindLabel(s.k, s.s, locale)}</span>
                </a>
              </li>
            ))}
          </ul>
        </section>
      )}

      {state.node && node.status === 'loading' && <p className="gx-loading">{xs('loading', locale)}</p>}
      {state.node && node.status === 'error' && (
        <div className="gx-error" role="alert">
          <p>{xs('loadError', locale)}</p>
          <p>
            <button type="button" onClick={() => setRetry((n) => n + 1)}>{xs('retry', locale)}</button>{' '}
            <a href={entityIndexPath}>{xs('entityIndex', locale)}</a>
          </p>
        </div>
      )}

      {(file || (state.view === 'arcs' && !state.node)) && (
        <div className={`gx-body gx-body-${state.view}`}>
          <div className="gx-main">
            {state.view === 'arcs' ? (
              <ArcsView
                arcs={arcs.status === 'ready' ? arcs.data : null}
                failed={arcs.status === 'error'}
                file={file}
                selected={state.arc}
                locale={locale}
                basePath={base}
                trackerNames={trackerNames}
                onSelect={(id) => update({ arc: id })}
                onRetry={() => {
                  setArcs({ status: 'idle' });
                  setRetry((n) => n + 1);
                }}
              />
            ) : file && state.view === 'network' ? (
              <>
                <EgoNetwork node={file.node} neighbours={neighbours} locale={locale} onFocusNode={focusNode} />
                <p className="gx-note">{xs('canvasHint', locale)}</p>
                <NeighbourList neighbours={neighbours} from={file.node.k} locale={locale} basePath={base} compact onFocusNode={focusNode} headingId="gx-connections" />
              </>
            ) : file ? (
              <NeighbourList neighbours={neighbours} from={file.node.k} locale={locale} basePath={base} onFocusNode={focusNode} headingId="gx-connections" />
            ) : null}
          </div>
          {file && (
            <NodePanel
              ref={headingRef}
              file={file}
              events={events}
              asOf={asOf}
              locale={locale}
              basePath={base}
              onOpenArc={(id) => update({ view: 'arcs', arc: id })}
            />
          )}
        </div>
      )}
      <p className="sr-only" role="status" aria-live="polite">{announce}</p>
    </div>
  );
}
