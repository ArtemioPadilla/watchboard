/**
 * All of the graph, or a part of it: a region, a subject, or the names the
 * reader put together (their selection). The drawing on one side; on the other
 * what is on it: its regions, its most connected names, or the name chosen.
 */
import { useCallback, useEffect, useMemo, useState, type ComponentProps, type ReactNode, type Ref } from 'react';
import type { ExplorerIndex } from '../../../lib/ontology/explorer';
import { labelIn, labelIsEnglish, MAX_PICK, nodePage, nodeRefString, type ExplorerLocale, type ExplorerState, type NodeRef } from '../../../lib/ontology/explorer-view';
import { arrange, between, KIND_CLASS, mostTied, refOf, regionsOf, scopeRefs, type Kind, type Network, type NetNode, type Region, type Scope } from '../../../lib/ontology/network';
import { formatDay, xs } from '../../../lib/ontology/explorer-i18n';
import { kindLabel } from './SearchBox';
import GraphMap from './GraphMap';
import GraphTime from './GraphTime';
import FollowName from './FollowName';
import EventList, { LoadError, PagedEvents } from './EventList';
import { getActivity, getRows, type RowsFile } from './graph-data';
import { addDays, daysBetween } from '../../../lib/time-window';
import { toLocalePath } from '../../../lib/localized-paths';
import { ACTIVITY_START, monthsFor, monthsUntil, rising, SPAN_DAYS, windowActivity, type ActivityDays } from '../../../lib/ontology/activity';
import type { ExplorerEvent } from '../../../lib/ontology/explorer';
import { useMotionPreference } from '../shared/useMotionPreference';

interface Props {
  net: Network;
  state: ExplorerState;
  names: ExplorerIndex | null;
  locale: ExplorerLocale;
  basePath: string;
  headingRef: Ref<HTMLHeadingElement>;
  kinds: ReactNode;
  update: (patch: Partial<ExplorerState>) => void;
  /** To a name's own network. */
  explore: (n: NodeRef) => void;
  hrefOf: (state: Partial<ExplorerState>) => string;
  /** What every list of news needs. */
  list: Omit<ComponentProps<typeof EventList>, 'events'>;
}

/** Days a second while it plays, and what a page that keeps still does instead: a week at a time. */
const TICK_MS = 125;
const STILL_TICK_MS = 1200;

/** The months asked for so far, joined; what is on the screen stays while more arrives. */
function useActivity(base: string, months: string[], attempt: number) {
  const [got, setGot] = useState<{ days: ActivityDays; heads: ReadonlyMap<string, ExplorerEvent>; months: readonly string[] } | null>(null);
  const [failed, setFailed] = useState(false);
  const key = months.join(' ');
  useEffect(() => {
    if (!key) return;
    let live = true;
    setFailed(false);
    getActivity(key.split(' '), base).then((a) => live && setGot(a)).catch(() => live && setFailed(true));
    return () => { live = false; };
  }, [key, base, attempt]);
  return { got, failed };
}

export default function WholeGraph({ net, state, names, locale, basePath, headingRef, kinds, update, explore, hrefOf, list }: Props) {
  const num = (n: number) => n.toLocaleString(locale === 'es' ? 'es-MX' : 'en-US');
  const hidden = useMemo(() => new Set<Kind>(state.hide), [state.hide]);
  const regions = useMemo(() => regionsOf(net), [net]);
  const text = useCallback((ref: string) => labelIn(net.nodes.get(ref)!, locale), [net, locale]);
  const regionName = useCallback((r: Region) => r.names.map(text).join(' · '), [text]);
  const picks = useMemo(() => state.pick.filter((r) => net.nodes.has(r)), [state.pick, net]);
  // `view=list` without a node is the reader's own list.
  const scope = useMemo((): Scope | null => (
    state.view === 'list' && picks.length ? { k: 'pick', refs: picks } : state.group ? { k: 'group', ref: state.group } : state.topic ? { k: 'subject', topic: state.topic } : null
  ), [state.view, state.group, state.topic, picks]);
  const inside = useMemo(() => scopeRefs(net, scope, (slug) => names?.trackers[slug]?.topics ?? []), [net, scope, names]);
  const part = inside ? scope : null;
  const places = useMemo(() => (inside && scope?.k === 'pick' ? arrange(net, [...inside]) : undefined), [net, scope, inside]);
  const chosen = state.with ? net.nodes.get(nodeRefString(state.with)) : undefined;
  const region = part?.k === 'group' ? regions[net.nodes.get(part.ref)!.region] : undefined;

  const drawn = useMemo(() => [...net.nodes.values()].filter((n) => n.region >= 0 && !hidden.has(n.kind) && (!inside || inside.has(n.ref))), [net, inside, hidden]);
  const ties = useMemo(() => {
    const on = new Set(drawn.map((n) => n.ref));
    return drawn.reduce((sum, n) => sum + net.links.get(n.ref)!.filter((l) => n.ref < l.to && on.has(l.to)).length, 0);
  }, [drawn, net]);

  // ── Which days ──
  const last = names?.asOf ?? '';
  const timed = state.span !== 'all' && !!last;
  const long = state.span === 'all' ? 7 : SPAN_DAYS[state.span];
  const bounded = useCallback((d: string) => (d > last ? last : d < addDays(ACTIVITY_START, long - 1) ? addDays(ACTIVITY_START, long - 1) : d), [last, long]);
  const [moved, setMoved] = useState<string>();
  const [playing, setPlaying] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const { still } = useMotionPreference();
  const day = timed ? bounded(moved ?? state.date ?? last) : last;
  // Playing needs every month; a day needs its own and those it is compared with.
  const wanted = useMemo(() => (!timed ? [] : playing ? monthsUntil(last) : monthsFor(day, state.span as '7d' | '30d')), [timed, playing, last, day, state.span]);
  const { got, failed } = useActivity(list.basePath, wanted, attempt);
  const allHere = !!got && wanted.every((m) => got.months.includes(m));
  // The link follows once the reader has stopped: a film would write it eight times a second.
  useEffect(() => {
    if (moved === undefined || playing) return;
    const id = setTimeout(() => { update({ date: moved === last ? undefined : moved }); setMoved(undefined); }, 350);
    return () => clearTimeout(id);
  }, [moved, playing, last, update]);
  useEffect(() => {
    if (!playing || !allHere) return;
    const id = setTimeout(() => {
      const next = bounded(addDays(day, still ? 7 : 1));
      setMoved(next);
      if (next >= last) setPlaying(false);
    }, still ? STILL_TICK_MS : TICK_MS);
    return () => clearTimeout(id);
  }, [playing, allHere, day, still, last, bounded]);
  const play = () => {
    if (!playing && day >= last) setMoved(bounded(ACTIVITY_START));
    setPlaying(!playing);
  };
  const only = timed ? chosen?.ref : undefined;
  const activity = useMemo(() => (timed && got ? windowActivity(got.days, day, long, only) : null), [timed, got, day, long, only]);
  const grew = useMemo(() => (timed && got && !only ? rising(got.days, day, long, (r) => net.nodes.has(r) && !hidden.has(net.nodes.get(r)!.kind) && (!inside || inside.has(r)), 6) : []), [timed, got, day, long, only, net, hidden, inside]);
  const counted = useMemo(() => (activity ? windowActivity(got!.days, day, long).count : null), [activity, got, day, long]);
  const head = !part && !only ? got?.heads.get(day) : undefined;

  // A name's own days and news: every one it has, by number (rows files).
  const [own, setOwn] = useState<{ ref: string; file: RowsFile }>();
  const mine = own && own.ref === only ? own.file : null;
  useEffect(() => {
    if (!only) return;
    let live = true;
    getRows(refOf(only), list.basePath).then((file) => live && setOwn({ ref: only, file })).catch(() => undefined);
    return () => { live = false; };
  }, [only, list.basePath, attempt]);
  const epoch = Date.parse(`${ACTIVITY_START}T00:00:00Z`) / 864e5;
  const daily = useMemo(() => {
    if (!mine) return names?.daily ?? [];
    const out = new Array<number>(daysBetween(ACTIVITY_START, last) + 1).fill(0);
    for (const [, d] of mine.rows) if (d !== null && d - epoch in out) out[d - epoch]++;
    return out;
  }, [mine, names, last, epoch]);
  const numbers = useMemo(() => {
    const end = epoch + (last ? daysBetween(ACTIVITY_START, day) : 0);
    return mine?.rows.filter(([, d]) => d !== null && d <= end && d > end - long).map(([n]) => n) ?? null;
  }, [mine, day, long, last, epoch]);
  const range = timed ? `${formatDay(addDays(day, 1 - long), locale)} – ${formatDay(day, locale)}` : '';
  const again = () => setAttempt((n) => n + 1);

  const select = useCallback((ref: string | undefined) => update({ with: ref ? refOf(ref) : undefined }), [update]);
  const toPart = (p: Partial<ExplorerState>) => update({ group: undefined, topic: undefined, view: 'network', with: undefined, ...p });
  const nameButton = (n: NetNode, note: string) => (
    <li key={n.ref}>
      <button type="button" className={KIND_CLASS[n.kind]} data-node={n.ref} onClick={() => select(n.ref)}>
        <span className="gx-dot" aria-hidden="true" />
        <span className="gx-nb-name" lang={labelIsEnglish(n, locale) ? 'en' : undefined}>{labelIn(n, locale)}</span>
        <span className="gx-nb-evidence">{note}</span>
      </button>
    </li>
  );
  const subjects = names?.topics.map((t) => ({ id: t.id, l: t.label[locale] ?? t.label.en })).sort((a, b) => a.l.localeCompare(b.l, locale)) ?? [];
  const title = !part ? xs('whole', locale) : part.k === 'pick' ? xs('selection', locale) : region ? regionName(region) : subjects.find((s) => s.id === state.topic)?.l ?? '';

  return (
    <div className="gx-one" data-testid="graph-whole" data-scope={part?.k ?? 'all'}>
      <div className="gx-body">
        <div className="gx-main">
          <div className="gx-bar">
            <div className="gx-pick" role="group" aria-label={xs('scopeLabel', locale)}>
              <button type="button" className="wb-pill" aria-pressed={!part} data-part="all" onClick={() => toPart({})}>{xs('whole', locale)}</button>
              <select className="gx-select" aria-label={xs('region', locale)} data-part="group" data-on={!!region} value={region?.lead ?? ''} onChange={(e) => toPart({ group: e.target.value || undefined })}>
                <option value="">{xs('region', locale)}</option>
                {regions.map((r) => <option key={r.lead} value={r.lead}>{regionName(r)}</option>)}
              </select>
              <select className="gx-select" aria-label={xs('subject', locale)} data-part="subject" data-on={part?.k === 'subject'} value={part?.k === 'subject' ? state.topic : ''} onChange={(e) => toPart({ topic: e.target.value || undefined })}>
                <option value="">{xs('subject', locale)}</option>
                {subjects.map((s) => <option key={s.id} value={s.id}>{s.l}</option>)}
              </select>
              {picks.length > 0 && <button type="button" className="wb-pill" aria-pressed={part?.k === 'pick'} data-part="pick" onClick={() => toPart({ view: 'list' })}>{xs('selection', locale)} <span className="wb-count">{picks.length}</span></button>}
            </div>
            {kinds}
          </div>
          {timed && failed && <LoadError locale={locale} onRetry={again} />}
          <GraphMap activity={activity} grew={grew} when={timed ? formatDay(day, locale) : undefined} net={net} shown={inside} places={places} hidden={hidden} regions={regions} selected={chosen?.ref} picked={picks} locale={locale} regionName={regionName} onSelect={select} onRegion={(lead) => toPart({ group: lead })} />
          {last && <GraphTime span={state.span} day={day} last={last} daily={daily} kind={mine ? chosen?.kind : undefined} playing={playing} locale={locale} onSpan={(span) => { setPlaying(false); setMoved(undefined); update({ span, ...(span === 'all' ? { date: undefined } : {}) }); }} onDay={(d) => { setPlaying(false); setMoved(d); }} onPlay={play} />}
          {chosen && (
            <p className="gx-tip">
              <strong>{labelIn(chosen, locale)}</strong>
              <button type="button" className="wb-pill wb-pill--main" onClick={() => explore({ k: chosen.k, id: chosen.id })}>{xs('ownNetwork', locale)}</button>
              <button type="button" className="wb-pill wb-pill--text" onClick={() => select(undefined)}>{xs('close', locale)}</button>
            </p>
          )}
          <p className="gx-note gx-hint">{xs(timed ? 'timeHint' : 'mapHint', locale)}</p>
        </div>

        <aside className="gx-side" data-testid="graph-whole-side">
          {chosen ? chosenPanel(chosen) : (
            <section aria-labelledby="gx-part-heading">
              <h2 id="gx-part-heading" className="gx-h2" tabIndex={-1} ref={headingRef}>{title}</h2>
              <p className="gx-note" data-testid="graph-when">{timed ? range : part ? xs('partCount', locale, { n: num(drawn.length), ties: num(ties) }) : xs('wholeCount', locale, { n: num(drawn.length), ties: num(ties), k: regions.length })}</p>
              {part?.k === 'pick' && <p className="gx-note">{xs('pickHint', locale)}</p>}
              {timed && part?.k !== 'pick' ? (
                <>
                  <h3 className="gx-h3">{xs('grew', locale)}</h3>
                  {grew.length ? <ul className="gx-names gx-grew" data-testid="graph-grew">{grew.map((r) => nameButton(net.nodes.get(r)!, xs('newsCount', locale, { n: num(counted?.get(r) ?? 0) })))}</ul> : got && <p className="gx-note">{xs('grewNone', locale)}</p>}
                  {head && <div className="gx-why" data-testid="graph-why"><h3 className="gx-h3">{xs('why', locale)}</h3><EventList events={[head]} {...list} /></div>}
                </>
              ) : !part ? (
                <>
                  <h3 className="gx-h3">{xs('regionsHeading', locale)}</h3>
                  <ul className="gx-names">
                    {regions.map((r) => (
                      <li key={r.lead}><button type="button" data-region={r.lead} onClick={() => toPart({ group: r.lead })}><span className="gx-nb-name">{regionName(r)}</span><span className="gx-nb-evidence">{xs('regionSize', locale, { n: r.size })}</span></button></li>
                    ))}
                  </ul>
                </>
              ) : part.k === 'pick' ? pickedPanel() : (
                <>
                  <h3 className="gx-h3">{xs('mostTied', locale)}</h3>
                  <ul className="gx-names">{mostTied(net, inside, 12, hidden).map((n) => nameButton(n, xs('newsCount', locale, { n: num(n.events) })))}</ul>
                </>
              )}
              {part && <p className="gx-actions gx-after"><button type="button" className="wb-pill" onClick={() => toPart({})}>{xs('backToWhole', locale)}</button></p>}
            </section>
          )}
        </aside>
      </div>
    </div>
  );

  function chosenPanel(n: NetNode) {
    const own = net.links.get(n.ref)!;
    const now = activity?.ties.slice(0, 6) ?? [];
    const has = state.pick.includes(n.ref);
    const page = nodePage(n, locale, basePath);
    return (
      <section aria-labelledby="gx-chosen-heading" data-testid="graph-chosen" data-node={n.ref}>
        <p className="gx-kind">{kindLabel(n.k, n.s, locale)}</p>
        <h2 id="gx-chosen-heading" className="gx-h2" tabIndex={-1} ref={headingRef} lang={labelIsEnglish(n, locale) ? 'en' : undefined}>{labelIn(n, locale)}</h2>
        <p className="gx-note">{timed ? range : xs('tiesOf', locale, { events: num(n.events), ties: num(own.length) })}</p>
        <p className="gx-actions">
          <button type="button" className="wb-pill wb-pill--main" data-testid="graph-own-network" onClick={() => explore({ k: n.k, id: n.id })}>{xs('ownNetwork', locale)}</button>
          <button type="button" className="wb-pill" data-testid="graph-pick" disabled={!has && state.pick.length >= MAX_PICK} onClick={() => update({ pick: has ? state.pick.filter((r) => r !== n.ref) : [...state.pick, n.ref] })}>{xs(has ? 'pickRemove' : 'pickAdd', locale)}</button>
          {page && <FollowName id={n.k === 't' ? n.id : n.topic ?? n.id} name={labelIn(n, locale)} locale={locale} />}
          {page && <a className="wb-pill" href={page.href}>{xs(page.topic ? 'openDashboard' : 'openEntityPage', locale)}</a>}
          {page?.topic && <a className="wb-pill" href={`${basePath}${locale === 'es' ? 'es/' : ''}${toLocalePath('/map/', locale).slice(1)}?tracker=${n.k === 't' ? n.id : n.topic}`}>{xs('inMap', locale)}</a>}
          <button type="button" className="wb-pill wb-pill--text" onClick={() => select(undefined)}>{xs('close', locale)}</button>
        </p>
        {picks.length > 1 && part?.k !== 'pick' && <p className="gx-actions gx-after"><button type="button" className="wb-pill" onClick={() => toPart({ view: 'list' })}>{xs('pickOpen', locale, { n: picks.length })}</button></p>}
        {timed && got && numbers?.length === 0 && <p className="gx-note" data-testid="graph-quiet">{xs('quietNow', locale)}</p>}
        {timed && now.length > 0 && <h3 className="gx-h3">{xs('withNow', locale)}</h3>}
        {timed && <ul className="gx-names">{now.map((l) => net.nodes.get(l.a === n.ref ? l.b : l.a)).filter((x): x is NetNode => !!x).map((x) => nameButton(x, xs('newsCount', locale, { n: num(activity!.ties.find((l) => l.a === x.ref || l.b === x.ref)!.n) })))}</ul>}
        {timed && !playing && !!numbers?.length && (
          <div data-testid="graph-news-now">
            <h3 className="gx-h3">{xs('newsNow', locale)}</h3>
            <PagedEvents key={`${n.ref}|${day}|${long}`} numbers={numbers} generated={mine!.generated} onRetry={again} first={3} {...list} />
          </div>
        )}
        {!timed && own.length > 0 && <h3 className="gx-h3">{xs('strongestTies', locale)}</h3>}
        {!timed && <ul className="gx-names">{own.slice(0, 10).map((l) => nameButton(net.nodes.get(l.to)!, xs('newsCount', locale, { n: num(l.n) })))}</ul>}
      </section>
    );
  }

  function pickedPanel() {
    const pairs = picks.flatMap((a, i) => picks.slice(i + 1).flatMap((b) => net.links.get(a)!.filter((l) => l.to === b).map((l) => ({ a, b, n: l.n })))).sort((x, y) => y.n - x.n);
    const others = between(net, picks).slice(0, 8);
    return (
      <>
        <ul className="gx-names">
          {picks.map((r) => nameButton(net.nodes.get(r)!, xs('newsCount', locale, { n: num(net.nodes.get(r)!.events) })))}
        </ul>
        <p className="gx-actions gx-after"><button type="button" className="wb-pill wb-pill--text" onClick={() => toPart({ pick: [] })}>{xs('pickClear', locale)}</button></p>
        {picks.length > 1 && (
          <>
            <h3 className="gx-h3">{xs('pickTies', locale)}</h3>
            {pairs.length === 0 ? <p className="gx-note">{xs('pickNoTies', locale)}</p> : (
              <ul className="gx-names">
                {pairs.map((p) => (
                  <li key={p.a + p.b}><a href={hrefOf({ node: refOf(p.a), with: refOf(p.b), pick: state.pick })}><span className="gx-nb-name">{text(p.a)} {xs('and', locale)} {text(p.b)}</span><span className="gx-nb-evidence">{xs('newsCount', locale, { n: num(p.n) })}</span></a></li>
                ))}
              </ul>
            )}
            {others.length > 0 && <h3 className="gx-h3">{xs('pickBetween', locale)}</h3>}
            <ul className="gx-names">{others.map((r) => nameButton(net.nodes.get(r)!, xs('newsCount', locale, { n: num(net.nodes.get(r)!.events) })))}</ul>
          </>
        )}
      </>
    );
  }
}
