/**
 * What the panel says while no name is chosen: of all of the network, why the
 * name that grew the most did, what else grew and the strongest ties; of a
 * part of it (a region, a subject, the reader's selection), who is in it.
 */
import type { ReactNode, Ref } from 'react';
import type { ExplorerEvent } from '../../../lib/ontology/explorer';
import { labelIn, type ExplorerState } from '../../../lib/ontology/explorer-view';
import { xs } from '../../../lib/ontology/explorer-i18n';
import { between, mostTied, refOf, type Kind, type Network, type NetNode, type Region, type Scope } from '../../../lib/ontology/network';
import EventList from './EventList';
import { NameButton, type ListProps } from './NamePanel';

interface Props {
  net: Network;
  part: Scope | null;
  title: string;
  inside: ReadonlySet<string> | null;
  hidden: ReadonlySet<Kind>;
  picks: readonly string[];
  timed: boolean;
  loaded: boolean;
  grew: readonly string[];
  count: ReadonlyMap<string, number> | null;
  /** The most of these days, or of all time. */
  ties: ReadonlyArray<{ a: string; b: string; n: number }>;
  head?: ExplorerEvent;
  regions: Region[];
  regionName: (r: Region) => string;
  headingRef: Ref<HTMLHeadingElement>;
  note: string;
  news: (n: number) => string;
  onName: (ref: string) => void;
  onTie: (a: string, b: string) => void;
  toPart: (p: Partial<ExplorerState>) => void;
  hrefOf: (s: Partial<ExplorerState>) => string;
  list: ListProps;
  children?: ReactNode;
}

const TIES = 5;

export default function AllPanel({ net, part, title, inside, hidden, picks, timed, loaded, grew, count, ties, head, regions, regionName, headingRef, note, news, onName, onTie, toPart, hrefOf, list, children }: Props) {
  const { locale } = list;
  const text = (ref: string) => labelIn(net.nodes.get(ref)!, locale);
  const row = (n: NetNode, said: string) => <li key={n.ref}><NameButton n={n} note={said} locale={locale} onPress={() => onName(n.ref)} /></li>;
  const strongest = ties.filter((l) => net.nodes.has(l.a) && net.nodes.has(l.b)).slice(0, TIES);
  const pairs = part?.k !== 'pick' ? [] : picks.flatMap((a, i) => picks.slice(i + 1).flatMap((b) => net.links.get(a)!.filter((l) => l.to === b).map((l) => ({ a, b, n: l.n })))).sort((x, y) => y.n - x.n);
  const others = part?.k === 'pick' ? between(net, picks).slice(0, 8) : [];

  return (
    <section aria-labelledby="gx-part-heading" data-testid="graph-whole-side">
      <h2 id="gx-part-heading" className="gx-h2" tabIndex={-1} ref={headingRef}>{title}</h2>
      <p className="gx-note" data-testid="graph-when">{note}</p>
      {head && <div className="gx-why" data-testid="graph-why"><EventList events={[head]} {...list} /></div>}
      {part?.k === 'pick' ? (
        <>
          <p className="gx-note">{xs('pickHint', locale)}</p>
          <ul className="gx-names">{picks.map((r) => row(net.nodes.get(r)!, news(net.nodes.get(r)!.events)))}</ul>
          <p className="gx-actions gx-after"><button type="button" className="wb-pill wb-pill--text" onClick={() => toPart({ pick: [] })}>{xs('pickClear', locale)}</button></p>
          {picks.length > 1 && (
            <>
              <h3 className="gx-h3">{xs('pickTies', locale)}</h3>
              {pairs.length === 0 ? <p className="gx-note">{xs('pickNoTies', locale)}</p> : (
                <ul className="gx-names">{pairs.map((p) => <li key={p.a + p.b}><a href={hrefOf({ node: refOf(p.a), with: refOf(p.b), pick: [...picks], span: 'all' })}><span className="gx-nb-name">{text(p.a)} {xs('and', locale)} {text(p.b)}</span><span className="gx-nb-evidence">{news(p.n)}</span></a></li>)}</ul>
              )}
              {others.length > 0 && <h3 className="gx-h3">{xs('pickBetween', locale)}</h3>}
              <ul className="gx-names">{others.map((r) => row(net.nodes.get(r)!, news(net.nodes.get(r)!.events)))}</ul>
            </>
          )}
        </>
      ) : timed ? (
        <>
          <h3 className="gx-h3">{xs('grew', locale)}</h3>
          {grew.length ? <ul className="gx-names" data-testid="graph-grew">{grew.map((r) => row(net.nodes.get(r)!, news(count?.get(r) ?? 0)))}</ul> : loaded && <p className="gx-note">{xs('grewNone', locale)}</p>}
        </>
      ) : part && (
        <>
          <h3 className="gx-h3">{xs('mostTied', locale)}</h3>
          <ul className="gx-names">{mostTied(net, inside, 12, hidden).map((n) => row(n, news(n.events)))}</ul>
        </>
      )}
      {part?.k !== 'pick' && strongest.length > 0 && (
        <>
          <h3 className="gx-h3">{xs('strongest', locale)}</h3>
          <ul className="gx-names" data-testid="graph-strongest">
            {strongest.map((l) => <li key={l.a + l.b}><button type="button" data-tie={`${l.a}|${l.b}`} onClick={() => onTie(l.a, l.b)}><span className="gx-nb-name">{text(l.a)} {xs('and', locale)} {text(l.b)}</span><span className="gx-nb-evidence">{news(l.n)}</span></button></li>)}
          </ul>
        </>
      )}
      {!part && !timed && (
        <>
          <h3 className="gx-h3">{xs('regionsHeading', locale)}</h3>
          <ul className="gx-names">{regions.map((r) => <li key={r.lead}><button type="button" data-region={r.lead} onClick={() => toPart({ group: r.lead })}><span className="gx-nb-name">{regionName(r)}</span><span className="gx-nb-evidence">{xs('regionSize', locale, { n: r.size })}</span></button></li>)}</ul>
        </>
      )}
      {children}
    </section>
  );
}
