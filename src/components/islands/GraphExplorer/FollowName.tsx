/** "Follow" in the network: the same list as every other page (follows.ts), read after the page is drawn. */
import { useEffect, useState } from 'react';
import { trackEvent } from '../../../lib/analytics';
import { FOLLOW_TEXT } from '../../../lib/follow-text';
import { loadFollows, onFollowsChange, toggleFollow } from '../../../lib/follows';
import type { ExplorerLocale } from '../../../lib/ontology/explorer-view';

/** `id`: a topic's slug, or the Wikidata id of a name with a page. */
export default function FollowName({ id, name, locale }: { id: string; name: string; locale: ExplorerLocale }) {
  const [follows, setFollows] = useState<string[]>([]);
  useEffect(() => {
    setFollows(loadFollows());
    return onFollowsChange(setFollows);
  }, []);
  const on = follows.includes(id);
  const w = FOLLOW_TEXT[locale];
  return (
    <button type="button" className="wb-pill" data-testid="graph-follow" data-following={on} title={on ? w.stop : undefined} onClick={() => {
      toggleFollow(id);
      trackEvent('tracker_followed', { tracker_slug: id, following: !on, from: 'network' });
    }}>{on ? w.following : w.follow}<span className="sr-only"> {name}</span></button>
  );
}
