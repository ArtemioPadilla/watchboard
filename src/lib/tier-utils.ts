/**
 * tier-utils.ts — how a source's tier is written, once for the whole site:
 * "tier 2" in a pill (TierPill.astro, shared/TierPill.tsx) and, where there is
 * room, its name ("major outlet"). Until 2026-12-24 it was drawn five ways and
 * tier 2 had two names in Spanish.
 */
import { t, type Locale, type TranslationKey } from '../i18n/translations';

export function tierClass(t: number | string): string {
  return t === 1 ? 't1' : t === 2 ? 't2' : t === 3 ? 't3' : t === 'all' ? 't3' : 't4';
}

const capital = (s: string): string => s.replace(/^./, (c) => c.toUpperCase());

/** "tier 2" / "nivel 2"; a figure several tiers agree on says "all tiers". */
export function tierLevel(tier: number | string, locale: Locale): string {
  return tier === 'all' ? t('tier.all', locale).toLocaleLowerCase(locale) : `${t('tier.level', locale)} ${tier}`;
}

/** "major outlet" / "medio importante". Anything out of the scale is tier 4. */
export function tierName(tier: number | string, locale: Locale): string {
  const n = tier === 1 || tier === 2 || tier === 3 ? tier : 4;
  return t(`tier.name${n}` as TranslationKey, locale).toLocaleLowerCase(locale);
}

/** "Tier 2 — major outlet": the pill's tooltip, and its whole text where the card has room. */
export function tierLabelFull(tier: number | string, locale: Locale): string {
  return tier === 'all' ? t('tier.all', locale) : `${capital(tierLevel(tier, locale))} — ${tierName(tier, locale)}`;
}
