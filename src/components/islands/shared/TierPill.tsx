import { tierClass, tierLabelFull, tierLevel } from '../../../lib/tier-utils';
import type { Locale } from '../../../i18n/translations';

/** A source's tier, as TierPill.astro draws it. `name` writes the tier's name too. */
export default function TierPill({ tier, locale, name = false }: { tier: number | string; locale: Locale; name?: boolean }) {
  const full = tierLabelFull(tier, locale);
  return <span className={`tier-pill ${tierClass(tier)}`} title={full}>{name ? full : tierLevel(tier, locale)}</span>;
}
