/**
 * The explorer's search: an ARIA 1.2 combobox over the explorer index
 * (entities and trackers, every label and alias in en/es/fr/pt). Arrow keys
 * move through the options, Enter focuses the node, Escape closes the list.
 */
import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import type { SearchEntry } from '../../../lib/ontology/explorer';
import { labelIn, labelIsEnglish, searchNodes, type ExplorerLocale, type NodeRef } from '../../../lib/ontology/explorer-view';
import { xs, type ExplorerStringKey } from '../../../lib/ontology/explorer-i18n';

interface Props {
  locale: ExplorerLocale;
  nodes: SearchEntry[] | null;
  failed: boolean;
  /** What is asked for, when it is not any name. */
  label?: string;
  /** Opened by a button: the reader goes on typing. */
  autoFocus?: boolean;
  /** Asks for the search entries; called on the first focus or keystroke. */
  testId?: string;
  onNeedIndex: () => void;
  onSelect: (node: NodeRef) => void;
}

export function kindLabel(k: 'e' | 't' | 'h', sub: string | undefined, locale: ExplorerLocale): string {
  if (k === 't') return `${xs('kindTracker', locale)}${sub === 'story' || sub === 'field' ? ` · ${xs(sub === 'story' ? 'topicStory' : 'topicField', locale)}` : ''}`;
  if (k === 'h') return xs('kindHappening', locale);
  const key = `kind_${sub}` as ExplorerStringKey;
  return sub && ['kind_person', 'kind_organization', 'kind_armed_group', 'kind_state', 'kind_place'].includes(key) ? xs(key, locale) : xs('kindEntity', locale);
}

export default function SearchBox({ locale, nodes, failed, label = xs('searchLabel', locale), autoFocus, testId = 'graph-search', onNeedIndex, onSelect }: Props) {
  const id = useId();
  const listId = `${id}-list`;
  const [query, setQuery] = useState('');
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const hits = useMemo(() => (nodes ? searchNodes(nodes, query, locale, 8) : []), [nodes, query, locale]);
  const expanded = open && query.trim().length >= 2;

  // In the panel, its field goes to the top so the names under it are in sight.
  const box = useRef<HTMLDivElement>(null);
  const listed = expanded && hits.length > 0;
  useEffect(() => {
    const panel = listed ? box.current?.closest<HTMLElement>('.gx-side') : null;
    if (panel) panel.scrollTop += box.current!.getBoundingClientRect().top - panel.getBoundingClientRect().top - 30;
  }, [listed]);

  const choose = (i: number) => {
    const hit = hits[i];
    if (!hit) return;
    setOpen(false);
    setQuery('');
    onSelect({ k: hit.entry.k, id: hit.entry.id });
  };

  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setOpen(true);
      setActive((a) => (hits.length ? (a + 1) % hits.length : 0));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setActive((a) => (hits.length ? (a - 1 + hits.length) % hits.length : 0));
    } else if (e.key === 'Enter') {
      if (expanded && hits.length) {
        e.preventDefault();
        choose(active);
      }
    } else if (e.key === 'Escape') {
      setOpen(false);
    }
  };

  let status = '';
  if (expanded) {
    if (!nodes) status = failed ? xs('loadError', locale) : xs('searchLoading', locale);
    else if (hits.length === 0) status = xs('searchNoResults', locale);
  }

  return (
    <div ref={box} className="gx-search">
      <label className="gx-search-label" htmlFor={`${id}-input`}>{label}</label>
      <input
        id={`${id}-input`}
        className="gx-search-input"
        type="search"
        role="combobox"
        aria-expanded={expanded && hits.length > 0}
        aria-controls={listId}
        aria-autocomplete="list"
        aria-activedescendant={expanded && hits[active] ? `${id}-opt-${active}` : undefined}
        autoComplete="off"
        autoFocus={autoFocus}
        spellCheck={false}
        placeholder={xs('searchPlaceholder', locale)}
        value={query}
        onChange={(e) => {
          setQuery(e.target.value);
          onNeedIndex();
          setOpen(true);
          setActive(0);
        }}
        onFocus={() => {
          onNeedIndex();
          setOpen(true);
        }}
        onBlur={() => window.setTimeout(() => setOpen(false), 150)}
        onKeyDown={onKeyDown}
        data-testid={testId}
      />
      <ul id={listId} role="listbox" className="gx-search-list" aria-label={label} hidden={!(expanded && hits.length > 0)}>
        {expanded &&
          hits.map((h, i) => (
            <li
              key={`${h.entry.k}:${h.entry.id}`}
              id={`${id}-opt-${i}`}
              role="option"
              aria-selected={i === active}
              className={`gx-search-opt${i === active ? ' is-active' : ''}`}
              data-node={`${h.entry.k}:${h.entry.id}`}
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => choose(i)}
              onMouseEnter={() => setActive(i)}
            >
              <span className="gx-search-name" lang={labelIsEnglish(h.entry, locale) ? 'en' : undefined}>{labelIn(h.entry, locale)}</span>
              <span className="gx-kind">{kindLabel(h.entry.k, h.entry.s, locale)}</span>
            </li>
          ))}
      </ul>
      <p className="gx-search-status" role="status" aria-live="polite">{status}</p>
    </div>
  );
}
