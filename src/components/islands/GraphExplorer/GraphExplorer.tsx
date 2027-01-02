/**
 * The graph explorer (/graph/, /es/graph/), one screen (Stage.tsx): the whole
 * network or a part of it (GraphMap.tsx), a name chosen on it, the news that
 * tie two of them, and any name's own network (NetworkCanvas.tsx), one to
 * three steps out, with the ways between it and another. The days are under
 * the drawing (useDays.ts); what is chosen, beside it (AllPanel, NamePanel,
 * Ties).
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
  throughSubjects,
  type ExplorerLocale,
  type ExplorerState,
  type NodeRef,
} from '../../../lib/ontology/explorer-view';
import { rising, windowActivity } from '../../../lib/ontology/activity';
import { formatRowDay, xs, type ExplorerStringKey } from '../../../lib/ontology/explorer-i18n';
import { addDays } from '../../../lib/time-window';
import { arrange, hasMore, KINDS, kindOf, neighbourhood, readNetwork, regionsOf, ringLayout, routes, routesDrawing, routesLayout, refOf, scopeRefs, wayTo, windowDrawing, KIND_CLASS, type Depth, type Kind, type NetNode, type NetworkFile, type Region, type Scope } from '../../../lib/ontology/network';
import SearchBox, { kindLabel } from './SearchBox';
import Stage from './Stage';
import GraphMap from './GraphMap';
import GraphTime from './GraphTime';
import NetworkCanvas from './NetworkCanvas';
import AllPanel from './AllPanel';
import NamePanel from './NamePanel';
import ShareViewButton from '../shared/ShareViewButton';
import NeighbourList from './NeighbourList';
import Ties from './Ties';
import { LoadError, PagedEvents } from './EventList';
import TimelineStrip from './TimelineStrip';
import ArcsView from './ArcsView';
import { news as newsText } from './news-count';
import { useDays } from './useDays';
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
    for (const k of ['topic', 'type', 'arc', 'with', 'and', 'to', 'group'] as const) if (!next[k]) delete next[k];
    const url = explorerUrl(next, window.location);
    if (isNavigation(prev, next)) window.history.pushState(null, '', url);
    else window.history.replaceState(null, '', url);
    setState(next);
  }, []);

  const explore = useCallback((n: NodeRef) => {
    focusNext.current = 'node';
    // The distance and the kinds shown are how the reader looks at any network: they stay.
    update({ node: n, with: undefined, and: undefined, to: undefined, group: undefined, more: [], arc: undefined, view: 'network', topic: undefined, type: undefined, period: 'all' });
  }, [update]);
  const openConnection = useCallback((n: NodeRef) => {
    focusNext.current = 'with';
    update({ with: n, and: undefined });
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
  // The name in view: the centre of its own network, or the one chosen on the whole.
  const focus = state.node ?? (state.and ? undefined : state.with);
  const focusKey = focus ? nodeRefString(focus) : '';
  const node = useLoad<NodeFile>(focusKey, () => getNode(focus!, base), attempt);
  const rows = useLoad<RowsFile>(nodeKey && state.node!.k !== 'h' && filtered ? nodeKey : '', () => getRows(state.node!, base), attempt);
  const network = useLoad(mounted && (focusKey || state.view !== 'arcs') ? 'network' : '', () => getJson<NetworkFile>(`${base}api/v1/graph/explorer/network.json`).then(readNetwork), attempt);
  const arcs = useLoad<ExplorerArc[]>(state.view === 'arcs' ? 'arcs' : '', () => getJson<{ arcs: ExplorerArc[] }>(`${base}api/v1/graph/explorer/arcs.json`).then((d) => d.arcs), attempt);

  const names = dataOf(index);
  const seen = dataOf(node);
  /** The centre's, when there is one. */
  const file = state.node ? seen : null;
  const days = useDays(state, names, focusKey || undefined, update, base, attempt);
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
  // What the news of the days shown say of the centre, or of everybody.
  const { timed, got, day, long } = days;
  const activity = useMemo(() => (timed && got ? windowActivity(got.days, day, long, focusKey || undefined, !!state.node) : null), [timed, got, day, long, focusKey, !!state.node]); // eslint-disable-line react-hooks/exhaustive-deps
  const onlyDirect = filtered || !net?.links.get(nodeKey)?.length;
  const drawing = useMemo(() => {
    if (!centre || !net) return null;
    if (toKey) return ways.length ? routesDrawing(net, ways) : null;
    if (timed) return activity && windowDrawing(net, centre, activity, hidden);
    const first = onlyDirect ? neighbours.filter((n) => n.k !== 'h').sort((a, b) => b.w - a.w).map((n) => ({ node: asNet(n), n: n.w })) : undefined;
    return neighbourhood(net, centre, { depth: onlyDirect ? 1 : state.depth, hidden, expanded: onlyDirect ? [] : state.more, first });
  }, [centre, net, toKey, ways, onlyDirect, neighbours, asNet, state.depth, hidden, state.more, timed, activity]);
  const layout = useCallback((tall: boolean) => (toKey ? routesLayout(ways, tall) : ringLayout(drawing!)), [drawing, toKey, ways]);
  const ends = useMemo(() => [nodeKey, ...(toKey ? [toKey] : [])], [nodeKey, toKey]);
  const way = useMemo((): NetNode[] => {
    // A line between two others: only that step.
    const both = state.and && net ? [net.nodes.get(withKey), net.nodes.get(nodeRefString(state.and))] : [];
    if (both[0] && both[1]) return both as NetNode[];
    if (!centre || !withKey) return [];
    // Between two names, any one of a way opens the whole of it.
    const whole = ways.find((w) => w.includes(withKey));
    if (whole) return whole.map((r) => net!.nodes.get(r)!);
    const drawn = drawing?.nodes.some((n) => n.ref === withKey) ? wayTo(drawing, withKey).map((r) => drawing.nodes.find((n) => n.ref === r)!) : [];
    if (drawn.length) return drawn;
    const other = file?.neighbours.find((n) => nodeRefString(n) === withKey);
    const end = other ? asNet(other) : net?.nodes.get(withKey);
    return end ? [centre, end] : [];
  }, [centre, withKey, state.and, ways, drawing, file, net, asNet]);
  const lit = useMemo(() => way.map((n) => n.ref), [way]);

  useEffect(() => {
    if (!focusNext.current || !net || (state.node && !file)) return;
    const el = focusNext.current === 'with' ? withRef.current : headingRef.current;
    if (!el) return;
    focusNext.current = null;
    el.focus({ preventScroll: true });
  }, [file, net, state.node, withKey, lit]);

  // ── Names ──
  const fmt = (n: number) => n.toLocaleString(locale === 'es' ? 'es-MX' : 'en-US');
  const topicName = useCallback((slug: string) => {
    const t = names?.trackers[slug] ?? seen?.trackers[slug];
    return t ? (locale === 'es' && t.es ? t.es : t.n) : slug;
  }, [names, seen, locale]);
  const labelOf = (list: 'topics' | 'types', id: string) => {
    const t = names?.[list].find((x) => x.id === id);
    return t ? t.label[locale] ?? t.label.en : id;
  };
  const graphPath = { pathname: `${base}${locale === 'es' ? 'es/' : ''}graph/`, search: '' };
  const hrefOf = (s: Partial<ExplorerState>) => explorerUrl({ ...DEFAULT_STATE, ...(s.node ? { span: 'all' as const } : {}), ...s }, graphPath);
  const news = (n: number) => newsText(n, locale);
  const list = { locale, basePath: base, asOf, topicName, onOpenArc: openArc };
  const needSearch = () => setWantSearch(true);

  // ── All of it, or a part ──
  const regions = useMemo(() => (net ? regionsOf(net) : []), [net]);
  const text = useCallback((ref: string) => labelIn(net!.nodes.get(ref)!, locale), [net, locale]);
  const regionName = useCallback((r: Region) => r.names.map(text).join(' · '), [text]);
  const picks = useMemo(() => state.pick.filter((r) => net?.nodes.has(r)), [state.pick, net]);
  // `view=list` without a node is the reader's own list.
  const scope = useMemo((): Scope | null => (
    state.node ? null : state.view === 'list' && picks.length ? { k: 'pick', refs: picks } : state.group ? { k: 'group', ref: state.group } : state.topic ? { k: 'subject', topic: state.topic } : null
  ), [state.node, state.view, state.group, state.topic, picks]);
  const inside = useMemo(() => (net ? scopeRefs(net, scope, (slug) => names?.trackers[slug]?.topics ?? []) : null), [net, scope, names]);
  const part = inside ? scope : null;
  const places = useMemo(() => (inside && scope?.k === 'pick' ? arrange(net!, [...inside]) : undefined), [net, scope, inside]);
  const region = part?.k === 'group' ? regions[net!.nodes.get(part.ref)!.region] : undefined;
  const subjectList = useMemo(() => names?.topics.map((x) => ({ id: x.id, l: x.label[locale] ?? x.label.en })).sort((a, b) => a.l.localeCompare(b.l, locale)) ?? [], [names, locale]);
  const title = !part ? xs('whole', locale) : part.k === 'pick' ? xs('selection', locale) : region ? regionName(region) : subjectList.find((s) => s.id === state.topic)?.l ?? '';
  const chosen = !state.node && !state.and && withKey ? net?.nodes.get(withKey) : undefined;
  const pair = !state.node && way.length === 2 && state.and ? way : null;
  const everybody = useMemo(() => (timed && got ? (focusKey ? windowActivity(got.days, day, long) : activity) : null), [timed, got, day, long, focusKey, activity]);
  const grew = useMemo(() => (timed && got && net ? rising(got.days, day, long, (r) => net.nodes.has(r) && !hidden.has(net.nodes.get(r)!.kind) && (!inside || inside.has(r)), 6) : []), [timed, got, day, long, net, hidden, inside]);
  /** The strongest ties of what is shown, for the list beside it. */
  const strongest = useMemo(() => {
    const on = (r: string) => !!net?.nodes.has(r) && !hidden.has(net.nodes.get(r)!.kind) && (!inside || inside.has(r));
    if (timed) return (everybody?.ties ?? []).filter((l) => on(l.a) && on(l.b)).sort((x, y) => y.n - x.n).slice(0, 12);
    if (!net || !inside) return [];
    return [...inside].flatMap((a) => net.links.get(a)!.filter((l) => a < l.to && on(a) && on(l.to)).map((l) => ({ a, b: l.to, n: l.n }))).sort((x, y) => y.n - x.n).slice(0, 12);
  }, [timed, everybody, net, hidden, inside]);
  const shownCount = useMemo(() => (net ? [...net.nodes.values()].filter((n) => n.region >= 0 && !hidden.has(n.kind) && (!inside || inside.has(n.ref))) : []), [net, hidden, inside]);
  const tieCount = useMemo(() => {
    const on = new Set(shownCount.map((n) => n.ref));
    return shownCount.reduce((sum, n) => sum + net!.links.get(n.ref)!.filter((l) => n.ref < l.to && on.has(l.to)).length, 0);
  }, [shownCount, net]);
  const range = timed ? `${formatRowDay(addDays(day, 1 - long), locale, asOf)} – ${formatRowDay(day, locale, asOf)}` : '';

  // ── What a press does ──
  const toPart = (p: Partial<ExplorerState>) => update({ node: undefined, group: undefined, topic: undefined, type: undefined, period: 'all', to: undefined, more: [], view: 'network', with: undefined, and: undefined, ...p });
  const choose = useCallback((ref: string | undefined) => update({ with: ref ? refOf(ref) : undefined, and: undefined }), [update]);
  const openTie = useCallback((a: string, b: string) => update({ with: refOf(a), and: refOf(b) }), [update]);
  const openOwn = useCallback((ref: string) => explore(refOf(ref)), [explore]);
  const connect = (from: NodeRef, to: NodeRef) => {
    focusNext.current = 'node';
    update({ node: from, to, with: undefined, and: undefined, group: undefined, view: 'network', more: [], topic: undefined, type: undefined, period: 'all', span: 'all', date: undefined });
  };
  const find = (r: NodeRef) => {
    if (state.node) return explore(r);
    focusNext.current = 'node';
    const known = net?.nodes.get(nodeRefString(r));
    // A name no news ties to another is not on the drawing: straight to its own page of the explorer.
    if (!known || known.region < 0) return explore(r);
    const inPart = state.group && net!.nodes.get(state.group)?.region === known.region;
    update({ with: r, and: undefined, view: 'network', topic: undefined, ...(inPart ? {} : { group: undefined }), hide: state.hide.filter((k) => k !== known.kind) });
  };

  const n = file?.node;
  const own = !!state.node;
  const ready = own ? !!file && !!net && (timed ? !!activity : !(filtered && !matching)) : !!net;
  const name = n ? labelIn(n, locale) : '';
  const toNode = toKey ? net?.nodes.get(toKey) : undefined;
  const arcsOn = state.view === 'arcs';
  const all = own && state.view === 'list';

  // ── The bar ──
  const filtering = hidden.size + Number(own ? !timed && filtered : !!part) + Number(own && !timed && state.depth !== DEFAULT_STATE.depth);
  const filterPanel = (
    <>
      <div className="gx-pick" role="group" aria-label={xs('show', locale)}>
        {KINDS.map((k) => <button key={k} type="button" className={`wb-pill ${KIND_CLASS[k]}`} aria-pressed={!hidden.has(k)} data-kind={k} onClick={() => update({ hide: KINDS.filter((x) => (x === k ? !hidden.has(k) : hidden.has(x))), ...(own ? { with: undefined, and: undefined } : {}) })}><span className="gx-dot" aria-hidden="true" />{xs(KIND_KEY[k], locale)}</button>)}
      </div>
      {!own ? (
        <div className="gx-filters" role="group" aria-label={xs('scopeLabel', locale)}>
          <label><span>{xs('region', locale)}</span>
            <select data-part="group" value={region?.lead ?? ''} onChange={(e) => toPart({ group: e.target.value || undefined })}>
              <option value="">{xs('whole', locale)}</option>
              {regions.map((r) => <option key={r.lead} value={r.lead}>{regionName(r)}</option>)}
            </select>
          </label>
          <label><span>{xs('subject', locale)}</span>
            <select data-part="subject" value={part?.k === 'subject' ? state.topic : ''} onChange={(e) => toPart({ topic: e.target.value || undefined })}>
              <option value="">{xs('any', locale)}</option>
              {subjectList.map((s) => <option key={s.id} value={s.id}>{s.l}</option>)}
            </select>
          </label>
          {picks.length > 0 && <button type="button" className="wb-pill" aria-pressed={part?.k === 'pick'} data-part="pick" onClick={() => toPart({ view: 'list' })}>{xs('selection', locale)} <span className="wb-count">{picks.length}</span></button>}
        </div>
      ) : !timed && file && !toKey && !arcsOn && (
        <>
          <div className="gx-pick" role="group" aria-label={xs('distance', locale)}>
            {DEPTHS.map((d) => <button key={d} type="button" className="wb-pill" aria-pressed={(onlyDirect ? 1 : state.depth) === d} disabled={onlyDirect && d > 1} data-depth={d} onClick={() => update({ depth: d, with: undefined, and: undefined, more: [] })}>{xs(`distance${d}`, locale)}</button>)}
          </div>
          {file.facets.types.length > 0 && (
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
          {onlyDirect && filtered && <p className="gx-note">{xs('distanceFiltered', locale)}</p>}
        </>
      )}
      <p className="gx-actions">
        <button type="button" className="wb-pill" data-view={arcsOn ? 'network' : 'arcs'} onClick={() => update({ view: arcsOn ? 'network' : 'arcs', arc: undefined })}>{xs(arcsOn ? 'viewNetwork' : 'viewArcs', locale)}</button>
        <a className="wb-pill" href={entityIndexPath}>{xs('entityIndex', locale)}</a>
        {mounted && <ShareViewButton buildUrl={() => window.location.href} className="wb-pill" />}
      </p>
    </>
  );

  const here = (label: string) => <span aria-current="location">{label}</span>;
  const sep = <span aria-hidden="true">›</span>;
  const back = (label: string, press: () => void, id?: string) => <button type="button" data-testid={id} onClick={press}>{label}</button>;
  const inWhole = () => { focusNext.current = 'node'; toPart({ with: state.node!.k === 'h' ? undefined : state.node, group: undefined }); };
  const crumbs = (
    <>
      {own ? <span className="gx-brand">{back(xs('title', locale), () => toPart({}))}</span> : <h1>{xs('title', locale)}</h1>}
      {(own || part || withKey) && (
        <nav aria-label={xs('scopeLabel', locale)}>
          {own ? back(xs('crumbAll', locale), inWhole, 'graph-in-whole') : <button type="button" data-part="all" onClick={() => toPart({})}>{xs('crumbAll', locale)}</button>}
          {part && <>{sep}{withKey ? back(title, () => choose(undefined)) : here(title)}</>}
          {own && n && <>{sep}{withKey || toKey ? back(name, () => update({ with: undefined, and: undefined, to: undefined }), toKey ? 'graph-routes-back' : undefined) : here(name)}</>}
          {toNode && <>{sep}{here(labelIn(toNode, locale))}</>}
          {chosen && <>{sep}{here(labelIn(chosen, locale))}</>}
          {pair && <>{sep}{back(labelIn(pair[0], locale), () => choose(pair[0].ref))}{sep}{here(labelIn(pair[1], locale))}</>}
          {own && !toNode && way.length > 1 && <>{sep}{here(labelIn(way[way.length - 1], locale))}</>}
        </nav>
      )}
    </>
  );
  const search_ = <SearchBox locale={locale} label={xs(own ? 'searchLabel' : 'findLabel', locale)} nodes={dataOf(search)?.nodes ?? null} failed={search.status === 'error'} onNeedIndex={needSearch} onSelect={find} />;
  const time = names && !arcsOn && !toKey && state.node?.k !== 'h' && (
    <GraphTime span={state.span} day={day} last={days.last} daily={days.daily} kind={days.rows ? kindOf(focus!.k, seen?.node.s) : undefined} playing={days.playing} locale={locale} onSpan={days.setSpan} onDay={days.setDay} onPlay={days.play} />
  );
  const arcsView = (
    <div className="gx-scroll"><ArcsView arcs={focus && !seen && node.status !== 'error' ? null : dataOf(arcs)} failed={arcs.status === 'error'} file={seen} selected={state.arc} locale={locale} basePath={base} topicName={topicName} onSelect={(id) => update({ arc: id })} onRetry={retry} /></div>
  );
  const waiting = <div className="gx-net gx-canvas"><p className="gx-note">{xs('loading', locale)}</p></div>;
  const trouble = <div className="gx-scroll"><LoadError locale={locale} onRetry={retry} /></div>;
  const panel = {
    numbers: timed && days.numbers ? { list: days.numbers, generated: days.rows?.generated, key: `${focusKey}|${day}|${long}` } : null,
    timed, playing: days.playing, picks: state.pick, search: dataOf(search)?.nodes.filter((x) => net?.links.get(`${x.k}:${x.id}`)?.length) ?? null, searchFailed: search.status === 'error',
    onNeedSearch: needSearch, onPicks: (pick: string[]) => update({ pick }), onOpenPicks: () => toPart({ view: 'list' }), onRetry: retry, news, list, headingRef, file: seen,
  };
  /** With whom: in these days, or of all time. */
  const withWhom = (r: string, inOwn: boolean) => (timed
    ? [...(activity?.count ?? [])].filter(([x]) => x !== r && net!.nodes.has(x) && !hidden.has(net!.nodes.get(x)!.kind)).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, 8).map(([x, count]) => ({ n: net!.nodes.get(x)!, count }))
    : inOwn && filtered ? neighbours.filter((x) => x.k !== 'h').sort((a, b) => b.w - a.w).slice(0, 8).map((x) => ({ n: asNet(x), count: x.w }))
      : (net!.links.get(r) ?? []).filter((l) => !hidden.has(net!.nodes.get(l.to)!.kind)).slice(0, 8).map((l) => ({ n: net!.nodes.get(l.to)!, count: l.n })));
  const tiesPanel = way.length > 1 && (
    <Ties
      key={`${lit.join(' ')}|${withKey}|${days.range?.join() ?? ''}`}
      ref={withRef}
      way={way}
      start={toKey && !state.and ? Math.max(1, lit.indexOf(withKey)) : way.length - 1}
      matching={own && !timed && filtered && !state.and ? matching : null}
      days={toKey ? null : days.range}
      canExpand={own && !timed && !onlyDirect && !toKey && !state.and && !!drawing && !state.more.includes(withKey) && drawing.nodes.some((x) => x.ref === withKey) && hasMore(net!, drawing, withKey, hidden)}
      {...list}
      onExplore={explore}
      onExpand={() => update({ more: [...state.more, withKey] })}
      onClose={() => {
        focusNext.current = 'node';
        update({ with: undefined, and: undefined });
      }}
      onRetry={retry}
    />
  );
  const kinds = !arcsOn && (
    <ul className="gx-key" aria-label={xs('show', locale)}>
      {KINDS.filter((k) => !hidden.has(k)).map((k) => <li key={k} className={KIND_CLASS[k]}><span className="gx-dot" aria-hidden="true" />{xs(KIND_KEY[k], locale)}</li>)}
    </ul>
  );
  const stage = { kinds, locale, crumbs, search: search_, filters: filterPanel, filtering, time };
  const status = <p className="sr-only" role="status" aria-live="polite">{own && ready && n ? xs('announce', locale, { label: name, connections: neighbours.length }) : ''}</p>;

  if (!own) {
    const nameLink = (s: Starter) => (
      <a
        href={hrefOf({ node: { k: s.k, id: s.id } })}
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
    const lead = !part && timed && grew[0] ? net!.nodes.get(grew[0])! : undefined;
    const said = pair ? `${labelIn(pair[0], locale)} ${xs('and', locale)} ${labelIn(pair[1], locale)}` : chosen ? labelIn(chosen, locale)
      : part ? title : !timed || !got ? xs('whole', locale) : lead ? xs('grewMost', locale, { name: labelIn(lead, locale) }) : xs('calm', locale);
    const more = (
      <>
        {!part && (
          <div className="gx-more">
            <h2 id="gx-start-heading" className="gx-h2 gx-h2-next">{xs('startHere', locale)}</h2>
            <ul className="gx-starters">{starters.map((s) => <li key={nodeRefString(s)}>{nameLink(s)}</li>)}</ul>
            <h2 className="gx-h2 gx-h2-next">{xs('pairsHeading', locale)}</h2>
            <ul className="gx-starters gx-pairs">
              {pairs.map(([a, b]) => (
                <li key={nodeRefString(a) + nodeRefString(b)}><a href={hrefOf({ node: { k: a.k, id: a.id }, to: { k: b.k, id: b.id } })}>{labelIn(a, locale)} {xs('and', locale)} {labelIn(b, locale)}</a></li>
              ))}
            </ul>
          </div>
        )}
        <p className="gx-note gx-after">{xs(timed ? 'timeHint' : 'mapHint', locale)}</p>
        <p className="gx-note">{xs('aiLabel', locale)} {xs('method', locale)} <a href={entityIndexPath}>{xs('entityIndex', locale)}</a></p>
      </>
    );
    return (
      <div className="gx" data-testid="graph-explorer" data-ready={index.status === 'ready' && (!timed || !!got || days.failed) ? 'true' : 'false'}>
        <div className="gx-fill" data-testid="graph-whole" data-scope={part?.k ?? 'all'}>
          <Stage
            {...stage}
            view={`${scope?.k ?? ''}${state.group ?? ''}${state.topic ?? ''}|${withKey}|${state.and ? nodeRefString(state.and) : ''}|${state.view}`}
            tell={!arcsOn && <><p className="gx-told" data-testid="graph-told">{said}</p>{range && <p>{chosen && days.numbers ? `${news(days.numbers.length)} · ` : ''}{range}</p>}</>}
            side={(
              <>
                {days.failed && timed && <LoadError locale={locale} onRetry={retry} />}
                {pair ? tiesPanel
                  : chosen ? <NamePanel key={withKey} {...panel} n={chosen} own={false} ties={withWhom(chosen.ref, false)} onOwn={() => explore({ k: chosen.k, id: chosen.id })} onTie={(r) => openTie(chosen.ref, r)} onConnect={(to) => connect({ k: chosen.k, id: chosen.id }, to)} />
                    : net ? (
                      <AllPanel
                        net={net} part={part} title={lead ? `${xs('why', locale)}: ${labelIn(lead, locale)}` : title} inside={inside} hidden={hidden} picks={picks} timed={timed} loaded={!!got} grew={grew} count={everybody?.count ?? null}
                        ties={strongest} head={!part && lead ? got?.heads.get(day) : undefined} regions={regions} regionName={regionName} headingRef={headingRef} news={news}
                        note={timed ? range : xs(part ? 'partCount' : 'wholeCount', locale, { n: fmt(shownCount.length), ties: fmt(tieCount), k: regions.length })}
                        onName={choose} onTie={openTie} toPart={toPart} hrefOf={hrefOf} list={list}
                      >{more}</AllPanel>
                    ) : <>{!mounted && <p className="gx-intro">{xs('intro', locale)}</p>}{more}</>}
              </>
            )}
          >
            {arcsOn ? arcsView : network.status === 'error' ? trouble : !net ? waiting : (
              <>
                <GraphMap activity={activity} grew={grew} net={net} shown={inside} places={places} hidden={hidden} regions={regions} selected={chosen?.ref} tie={pair ? [pair[0].ref, pair[1].ref] : undefined} picked={picks} locale={locale} regionName={regionName} onSelect={choose} onRegion={(r) => toPart({ group: r })} onTie={openTie} onOwn={openOwn} />
                {!chosen && !pair && <p className="gx-hint">{xs('tapHint', locale)}</p>}
              </>
            )}
          </Stage>
        </div>
        {status}
      </div>
    );
  }

  return (
    <div className="gx" data-testid="graph-explorer" data-ready={index.status === 'ready' ? 'true' : 'false'}>
      <div className="gx-fill" data-testid={file ? 'graph-node' : undefined} data-node={nodeKey}>
        <Stage
          {...stage}
          view={`${nodeKey}|${withKey}|${state.and ? nodeRefString(state.and) : ''}|${toKey}|${state.view}`}
          tell={!arcsOn && n && (
            <>
              <h1 id="gx-node-heading" className="gx-told" tabIndex={-1} ref={headingRef} lang={labelIsEnglish(n, locale) ? 'en' : undefined}>{toNode ? xs('routesTitle', locale, { a: name, b: labelIn(toNode, locale) }) : name}</h1>
              <p>{toNode ? xs(ways.length === 1 ? 'routesCountOne' : 'routesCount', locale, { n: ways.length })
                : timed ? `${days.numbers ? `${news(days.numbers.length)} · ` : ''}${range}`
                  : n.k === 'h' ? xs('countsHappening', locale, { trackers: fmt(n.counts.trackers) })
                    : n.k === 't' ? xs('countsTracker', locale, { events: fmt(n.counts.events) })
                      : xs(n.counts.trackers === 1 ? 'countsEntityOne' : 'countsEntity', locale, { events: fmt(n.counts.events), trackers: fmt(n.counts.trackers) })}</p>
            </>
          )}
          side={node.status === 'error' ? <LoadError locale={locale} onRetry={retry} /> : !file || !n || !centre ? <p className="gx-note">{xs('loading', locale)}</p>
            : tiesPanel && !arcsOn ? tiesPanel
              : toKey && ways.length > 0 ? (
                <>
                  <ol className="gx-routes" data-testid="graph-routes">
                    {ways.map((w) => (
                      <li key={w.join(' ')}>
                        <p>{w.map((r, i) => <span key={r} lang={labelIsEnglish(net!.nodes.get(r)!, locale) ? 'en' : undefined}>{i > 0 && <span aria-hidden="true"> → </span>}{i > 0 && <span className="sr-only">, </span>}{labelIn(net!.nodes.get(r)!, locale)}</span>)}</p>
                        <button type="button" className="wb-pill" onClick={() => openConnection(refOf(w.length > 2 ? w[1] : w[w.length - 1]))}>{xs('routesOpen', locale)}</button>
                      </li>
                    ))}
                  </ol>
                  <p className="gx-note">{xs('routesHint', locale)}</p>
                </>
              ) : (
                <NamePanel key={nodeKey} {...panel} n={centre} own ties={net && !filtered ? withWhom(nodeKey, true) : net ? withWhom(nodeKey, true) : []} onOwn={() => undefined} onTie={(r) => openConnection(refOf(r))} onConnect={(to) => connect(state.node!, to)}>
                  {!timed && filtered && numbers && (
                    <section aria-labelledby="gx-filtered">
                      <h3 id="gx-filtered" className="gx-h3">{xs('filteredEvents', locale)}</h3>
                      <p className="gx-note" data-testid="graph-filter-count">{numbers.length ? xs('filteredCount', locale, { shown: fmt(numbers.length), total: fmt(n.counts.events) }) : xs('eventsNone', locale)}</p>
                      <PagedEvents key={`${nodeKey}|${state.topic}|${state.type}|${state.period}`} numbers={numbers} generated={rowsFile!.generated} onRetry={retry} {...list} />
                    </section>
                  )}
                  {!timed && <p className="gx-actions gx-after"><button type="button" className="wb-pill" data-view="list" aria-expanded={all} aria-controls="gx-all" onClick={() => update({ view: all ? 'network' : 'list' })}>{xs(all ? 'fewerConnections' : 'moreConnections', locale)}</button></p>}
                  {all && ready && <NeighbourList neighbours={neighbours} from={n.k} locale={locale} onOpen={openConnection} />}
                  {!timed && <TimelineStrip months={file.months} asOf={asOf} locale={locale} />}
                  <p className="gx-note">{xs('aiLabel', locale)} {xs('method', locale)}</p>
                </NamePanel>
              )}
        >
          {arcsOn ? arcsView : node.status === 'error' || rows.status === 'error' || network.status === 'error' && !net ? trouble : !ready ? waiting
            : drawing && drawing.nodes.length > 1 ? (
              <NetworkCanvas
                drawing={drawing}
                layout={layout}
                ends={ends}
                selected={withKey || undefined}
                way={lit}
                label={toNode ? xs('routesTitle', locale, { a: name, b: labelIn(toNode, locale) }) : xs('networkLabel', locale, { label: name })}
                locale={locale}
                onSelect={(r) => (r === nodeKey ? update({ with: undefined, and: undefined }) : openConnection(refOf(r)))}
                onTie={openTie}
                onOwn={openOwn}
              />
            ) : <div className="gx-net gx-canvas"><p className="gx-note">{xs(toKey ? 'routesNone' : timed ? 'quietNow' : 'connectionsNone', locale)}</p></div>}
        </Stage>
      </div>
      {status}
    </div>
  );
}
