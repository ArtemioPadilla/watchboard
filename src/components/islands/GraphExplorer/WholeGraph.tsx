/**
 * All of the graph, or a part of it: a region, a subject, or the names the
 * reader put together (their selection). The drawing on one side; on the other
 * what is on it: its regions, its most connected names, or the name chosen.
 */
import { useCallback, useMemo, type ReactNode, type Ref } from 'react';
import type { ExplorerIndex } from '../../../lib/ontology/explorer';
import { entityPagePath, labelIn, labelIsEnglish, MAX_PICK, nodeRefString, trackerPagePath, type ExplorerLocale, type ExplorerState, type NodeRef } from '../../../lib/ontology/explorer-view';
import { arrange, between, KIND_CLASS, mostTied, refOf, regionsOf, scopeRefs, type Kind, type Network, type NetNode, type Region, type Scope } from '../../../lib/ontology/network';
import { xs } from '../../../lib/ontology/explorer-i18n';
import { kindLabel } from './SearchBox';
import GraphMap from './GraphMap';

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
}

export default function WholeGraph({ net, state, names, locale, basePath, headingRef, kinds, update, explore, hrefOf }: Props) {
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
          <GraphMap net={net} shown={inside} places={places} hidden={hidden} regions={regions} selected={chosen?.ref} picked={picks} locale={locale} regionName={regionName} onSelect={select} onRegion={(lead) => toPart({ group: lead })} />
          {chosen && (
            <p className="gx-tip">
              <strong>{labelIn(chosen, locale)}</strong>
              <button type="button" className="wb-pill wb-pill--main" onClick={() => explore({ k: chosen.k, id: chosen.id })}>{xs('ownNetwork', locale)}</button>
              <button type="button" className="wb-pill wb-pill--text" onClick={() => select(undefined)}>{xs('close', locale)}</button>
            </p>
          )}
          <p className="gx-note gx-hint">{xs('mapHint', locale)}</p>
        </div>

        <aside className="gx-side" data-testid="graph-whole-side">
          {chosen ? chosenPanel(chosen) : (
            <section aria-labelledby="gx-part-heading">
              <h2 id="gx-part-heading" className="gx-h2" tabIndex={-1} ref={headingRef}>{title}</h2>
              <p className="gx-note">{part ? xs('partCount', locale, { n: num(drawn.length), ties: num(ties) }) : xs('wholeCount', locale, { n: num(drawn.length), ties: num(ties), k: regions.length })}</p>
              {part?.k === 'pick' && <p className="gx-note">{xs('pickHint', locale)}</p>}
              {!part ? (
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
    const has = state.pick.includes(n.ref);
    const page = !n.page ? undefined : n.k === 't' ? trackerPagePath(n.id, locale, basePath) : entityPagePath(n.id, locale, basePath);
    return (
      <section aria-labelledby="gx-chosen-heading" data-testid="graph-chosen" data-node={n.ref}>
        <p className="gx-kind">{kindLabel(n.k, n.s, locale)}</p>
        <h2 id="gx-chosen-heading" className="gx-h2" tabIndex={-1} ref={headingRef} lang={labelIsEnglish(n, locale) ? 'en' : undefined}>{labelIn(n, locale)}</h2>
        <p className="gx-note">{xs('tiesOf', locale, { events: num(n.events), ties: num(own.length) })}</p>
        <p className="gx-actions">
          <button type="button" className="wb-pill wb-pill--main" data-testid="graph-own-network" onClick={() => explore({ k: n.k, id: n.id })}>{xs('ownNetwork', locale)}</button>
          <button type="button" className="wb-pill" data-testid="graph-pick" disabled={!has && state.pick.length >= MAX_PICK} onClick={() => update({ pick: has ? state.pick.filter((r) => r !== n.ref) : [...state.pick, n.ref] })}>{xs(has ? 'pickRemove' : 'pickAdd', locale)}</button>
          {page && <a className="wb-pill" href={page}>{xs(n.k === 't' ? 'openDashboard' : 'openEntityPage', locale)}</a>}
          <button type="button" className="wb-pill wb-pill--text" onClick={() => select(undefined)}>{xs('close', locale)}</button>
        </p>
        {picks.length > 1 && part?.k !== 'pick' && <p className="gx-actions gx-after"><button type="button" className="wb-pill" onClick={() => toPart({ view: 'list' })}>{xs('pickOpen', locale, { n: picks.length })}</button></p>}
        {own.length > 0 && <h3 className="gx-h3">{xs('strongestTies', locale)}</h3>}
        <ul className="gx-names">{own.slice(0, 10).map((l) => nameButton(net.nodes.get(l.to)!, xs('newsCount', locale, { n: num(l.n) })))}</ul>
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
