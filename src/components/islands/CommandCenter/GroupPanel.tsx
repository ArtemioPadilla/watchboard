import { useMemo, useRef } from 'react';
import type { TrackerCardData } from '../../../lib/tracker-directory-utils';
import { localizedHeadline } from '../../../lib/fallback-lang';
import { sortByRelevance } from '../../../lib/relevance';
import { usePanelFocus } from '../shared/usePanelFocus';
import { t, trackerHref, type Locale } from '../../../i18n/translations';
import { isNewTabClick } from '../../../lib/link-click';
import { isKeyboardClick, requestOpenLinkFocus } from './keyboard-open';

export interface TopicGroup {
  /** "6 topics near Israel", the name of the counter that was pressed. */
  title: string;
  slugs: string[];
}

interface Props {
  group: TopicGroup;
  trackers: TrackerCardData[];
  basePath: string;
  locale: Locale;
  onSelect: (slug: string) => void;
  onClose: () => void;
}

/**
 * Every topic behind a number of the globe. Beside the globe on a computer and
 * the whole screen on a phone: the list that floated over the globe showed 1
 * of 9 and could not be scrolled to the rest (plan 3.4).
 */
export default function GroupPanel({ group, trackers, basePath, locale, onSelect, onClose }: Props) {
  const headingRef = useRef<HTMLHeadingElement>(null);
  usePanelFocus(true, headingRef);
  const topics = useMemo(() => sortByRelevance(trackers.filter((x) => group.slugs.includes(x.slug)), []), [trackers, group]);
  return (
    <aside className="cc-group" role="dialog" aria-labelledby="cc-group-h" data-testid="topic-group">
      <header>
        <h2 id="cc-group-h" ref={headingRef} tabIndex={-1}>{group.title}</h2>
        <button type="button" className="wb-pill wb-pill--icon" onClick={onClose} aria-label={t('cc.closeGroup', locale)}>×</button>
      </header>
      <ul>
        {topics.map((x) => {
          const h = localizedHeadline(locale, x.headline, x.ownHeadline);
          return (
            <li key={x.slug}>
              <a
                href={trackerHref(basePath, x.slug, locale)}
                data-slug={x.slug}
                onClick={(e) => {
                  if (isNewTabClick(e)) return;
                  e.preventDefault();
                  if (isKeyboardClick(e)) requestOpenLinkFocus(x.slug);
                  onSelect(x.slug);
                }}
              >
                <b><span aria-hidden="true">{x.icon} </span>{x.shortName}</b>
                {h.text && <span lang={h.lang}>{h.text}</span>}
              </a>
            </li>
          );
        })}
      </ul>
    </aside>
  );
}
