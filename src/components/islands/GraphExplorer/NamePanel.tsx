/**
 * What the panel says of a name: who it is, the way to its page, its latest
 * news and with whom it is told, each one a press away from the news that say
 * why. The same in the whole network and in its own.
 */
import { useState, type ComponentProps, type ReactNode, type Ref } from 'react';
import type { SearchEntry } from '../../../lib/ontology/explorer';
import { labelIn, labelIsEnglish, MAX_PICK, nodePage, type ExplorerLocale, type NodeRef } from '../../../lib/ontology/explorer-view';
import { xs } from '../../../lib/ontology/explorer-i18n';
import { KIND_CLASS, type NetNode } from '../../../lib/ontology/network';
import { toLocalePath } from '../../../lib/localized-paths';
import EventList, { PagedEvents } from './EventList';
import FollowName from './FollowName';
import SearchBox, { kindLabel } from './SearchBox';
import type { NodeFile } from './graph-data';

export type ListProps = Omit<ComponentProps<typeof EventList>, 'events'>;

/** A name in a list: its colour, and how much news. */
export function NameButton({ n, note, locale, onPress }: { n: NetNode; note: string; locale: ExplorerLocale; onPress: () => void }) {
  return (
    <button type="button" className={KIND_CLASS[n.kind]} data-node={n.ref} onClick={onPress}>
      <span className="gx-dot" aria-hidden="true" />
      <span className="gx-nb-name" lang={labelIsEnglish(n, locale) ? 'en' : undefined}>{labelIn(n, locale)}</span>
      <span className="gx-nb-evidence">{note}</span>
    </button>
  );
}

interface Props {
  n: NetNode;
  /** Its node file: who it is, its offices, its latest news. */
  file: NodeFile | null;
  headingRef: Ref<HTMLHeadingElement>;
  /** Its own network is the drawing: the name is its title, over it. */
  own: boolean;
  /** News of the days shown, by number; null for all time. */
  numbers: { list: number[]; generated?: string; key: string } | null;
  timed: boolean;
  playing: boolean;
  /** With whom, the most first. */
  ties: Array<{ n: NetNode; count: number }>;
  picks: readonly string[];
  search: SearchEntry[] | null;
  searchFailed: boolean;
  onNeedSearch: () => void;
  onOwn: () => void;
  onTie: (ref: string) => void;
  onPicks: (refs: string[]) => void;
  onOpenPicks: () => void;
  onConnect: (to: NodeRef) => void;
  onRetry: () => void;
  news: (n: number) => string;
  list: ListProps;
  /** What only its own network adds. */
  children?: ReactNode;
}

export default function NamePanel({ n, file, headingRef, own, numbers, timed, playing, ties, picks, search, searchFailed, onNeedSearch, onOwn, onTie, onPicks, onOpenPicks, onConnect, onRetry, news, list, children }: Props) {
  const { locale, basePath } = list;
  const [connect, setConnect] = useState(false);
  const page = nodePage(n, locale, basePath);
  const slug = n.k === 't' ? n.id : n.topic;
  const has = picks.includes(n.ref);
  const node = file?.node;
  const desc = locale === 'es' ? node?.desc?.es : node?.desc?.en;
  const name = labelIn(n, locale);
  const lang = labelIsEnglish(n, locale) ? 'en' : undefined;

  return (
    <section aria-label={name} data-testid={own ? 'graph-events' : 'graph-chosen'} data-node={n.ref}>
      <p className="gx-kind">{kindLabel(n.k, n.s, locale)}{slug && n.k !== 't' ? ` · ${xs('followedDaily', locale)}` : ''}</p>
      {/* Its page, one press from the name itself. */}
      {!own && <h2 id="gx-chosen-heading" className="gx-h2" tabIndex={-1} ref={headingRef} lang={lang}>{page ? <a href={page.href}>{name}</a> : name}</h2>}
      {desc && <p className="gx-desc">{desc}.</p>}
      {node?.offices?.map((o) => (
        <p key={o.en} className="gx-desc" data-testid="graph-office">{locale === 'es' ? o.es : o.en}{o.source && <> · <a href={o.source.url} target="_blank" rel="noopener noreferrer">{o.source.name}</a></>}</p>
      ))}
      <p className="gx-actions gx-after">
        {page && <a className="wb-pill wb-pill--main" href={page.href} data-testid="graph-page">{xs(page.topic ? 'openDashboard' : 'openEntityPage', locale)}</a>}
        {!own && <button type="button" className="wb-pill" data-testid="graph-own-network" onClick={onOwn}>{xs('ownNetwork', locale)}</button>}
        {page && <FollowName id={slug ?? n.id} name={name} locale={locale} />}
      </p>

      {timed && numbers?.list.length === 0 && <p className="gx-note" data-testid="graph-quiet">{xs('quietNow', locale)}</p>}
      {timed ? !playing && !!numbers?.list.length && (
        <div data-testid="graph-news-now">
          <h3 className="gx-h3">{xs('newsNow', locale)}</h3>
          <PagedEvents key={numbers.key} numbers={numbers.list} generated={numbers.generated} onRetry={onRetry} first={3} {...list} />
        </div>
      ) : file && (
        <div data-testid="graph-latest">
          <h3 className="gx-h3">{xs('latestEvents', locale)}</h3>
          <EventList events={own ? file.events : file.events.slice(0, 3)} {...list} />
        </div>
      )}
      {ties.length > 0 && (
        <>
          <h3 className="gx-h3">{xs('withWhom', locale)}</h3>
          <ul className="gx-names" data-testid="graph-with-whom">{ties.map((t) => <li key={t.n.ref}><NameButton n={t.n} note={news(t.count)} locale={locale} onPress={() => onTie(t.n.ref)} /></li>)}</ul>
        </>
      )}
      {children}
      {n.k !== 'h' && (
        <>
          <p className="gx-actions gx-after">
            <button type="button" className="wb-pill" aria-expanded={connect} data-testid="graph-connect" onClick={() => setConnect(!connect)}>{xs('connectTo', locale)}</button>
            <button type="button" className="wb-pill" data-testid="graph-pick" disabled={!has && picks.length >= MAX_PICK} onClick={() => onPicks(has ? picks.filter((r) => r !== n.ref) : [...picks, n.ref])}>{xs(has ? 'pickRemove' : 'pickAdd', locale)}</button>
            {picks.length > 1 && <button type="button" className="wb-pill" data-testid="graph-pick-open" onClick={onOpenPicks}>{xs('pickOpen', locale, { n: picks.length })}</button>}
            {slug && <a className="wb-pill" href={`${basePath}${locale === 'es' ? 'es/' : ''}${toLocalePath('/map/', locale).slice(1)}?tracker=${slug}`}>{xs('inMap', locale)}</a>}
          </p>
          {connect && <SearchBox testId="graph-connect-to" locale={locale} label={xs('connectLabel', locale)} nodes={search} failed={searchFailed} autoFocus onNeedIndex={onNeedSearch} onSelect={(r) => { setConnect(false); onConnect(r); }} />}
        </>
      )}
    </section>
  );
}
