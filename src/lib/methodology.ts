/**
 * methodology.ts — the numbers and lists `/methodology/` shows, read from the
 * code that enforces them so the page cannot drift from the pipeline
 * (review item E6-02).
 *
 *   - Tier table: `src/lib/source-tiers.ts` (TIER_SCALE and its domain lists).
 *   - Light-scan thresholds: `src/lib/keyword-match.ts`.
 *   - Public-alert bar: `scripts/lib/alert-format.ts` (tier, corroboration) and
 *     `scripts/lib/alert-worthiness.ts` (what the headline must report).
 *   - Nightly research floor: `scripts/nightly-run-report.ts`.
 *
 * Pure apart from those imports.
 */
import {
  AGGREGATOR_HOSTS,
  INSTITUTIONAL_HOSTS,
  MAJOR_OUTLETS,
  OFFICIAL_HOSTS,
  OFFICIAL_HOST_SUFFIXES,
  REFERENCE_HOSTS,
  SOCIAL_HOSTS,
  TIER_SCALE,
  type Tier,
} from './source-tiers';
import { HIGH_THRESHOLD, MODERATE_THRESHOLD } from './keyword-match';
import { CORROBORATION_MAX_TIER, CORROBORATION_MIN_SOURCES, PUBLIC_MAX_TIER } from '../../scripts/lib/alert-format';
import { MOMENTUM_MIN_SOURCES } from '../../scripts/lib/alert-worthiness';
import { MIN_FETCHES, MIN_SEARCHES } from '../../scripts/nightly-run-report';

export interface TierRow {
  tier: Tier;
  /** The canonical rule, verbatim from TIER_SCALE (English). */
  rule: string;
  /** Domains or names the table lists for this tier. */
  listed: string[];
  /** How many entries the table has for this tier (the list above may be a sample). */
  listedCount: number;
}

/** TIER_SCALE as the Spanish page says it. The table in English is the rule; a change there has to come here. */
export const TIER_RULE_ES: Readonly<Record<Tier, string>> = {
  1: 'Oficial: un gobierno, un ejército, un tribunal, un banco central, una agencia de la ONU u otro organismo entre gobiernos que habla por sí mismo, en su propio dominio.',
  2: 'Medio grande: una redacción que cuenta la noticia ella misma (Reuters, AP, BBC, Al Jazeera, Le Monde…). Un medio nunca es nivel 1, cite a quien cite.',
  3: 'Otros medios e instituciones: sitios de noticias que la tabla no lista, centros de estudio, ONG, grupos de investigación y universidades (CSIS, ISW, HRW, Amnistía…).',
  4: 'Sin verificar: agregadores (Google News, Yahoo, MSN, AllAfrica…), redes sociales, wikis, blogs y todo lo que no dice de quién es.',
};

/** One row per tier, rule and lists taken from the table itself. */
export function tierRows(sample = 12): TierRow[] {
  const official = [...OFFICIAL_HOST_SUFFIXES.map((s) => `*${s.startsWith('.') ? s : `.${s}`}`), ...OFFICIAL_HOSTS];
  const outlets = MAJOR_OUTLETS.map((o) => o.name);
  const tier4 = [...AGGREGATOR_HOSTS.filter((h) => h !== 'google.com'), ...SOCIAL_HOSTS, ...REFERENCE_HOSTS];
  const row = (tier: Tier, all: string[]): TierRow => ({
    tier,
    rule: TIER_SCALE[tier],
    listed: all.slice(0, sample),
    listedCount: all.length,
  });
  return [row(1, official), row(2, outlets), row(3, [...INSTITUTIONAL_HOSTS]), row(4, tier4)];
}

/** Thresholds and minimums quoted in the pipeline section. */
export const PIPELINE_NUMBERS = {
  lightScanHigh: HIGH_THRESHOLD,
  lightScanModerate: MODERATE_THRESHOLD,
  publicAlertMaxTier: PUBLIC_MAX_TIER,
  corroborationMinSources: CORROBORATION_MIN_SOURCES,
  corroborationMaxTier: CORROBORATION_MAX_TIER,
  alertMomentumMinSources: MOMENTUM_MIN_SOURCES,
  nightlyMinSearches: MIN_SEARCHES,
  nightlyMinFetches: MIN_FETCHES,
} as const;

/** GitHub repository that hosts the code, the data and the issue tracker. */
export const REPO_URL = 'https://github.com/ArtemioPadilla/watchboard';

/** New issue from the existing data-correction template (.github/ISSUE_TEMPLATE/data-correction.yml). */
export function correctionIssueUrl(tracker?: string): string {
  const params = new URLSearchParams({ template: 'data-correction.yml' });
  if (tracker) params.set('tracker', tracker);
  return `${REPO_URL}/issues/new?${params.toString()}`;
}

/**
 * Licence notice for Watchboard's data and text (LICENSE-DATA.md): the MIT
 * licence covers the code only; data and text are all rights reserved.
 * Embedding a card unmodified is free (owner decision LI); republishing,
 * datasets, AI training and commercial reuse of the data or text need
 * permission (review item D-05).
 */
export { CODE_LICENSE_URL, DATA_LICENSE_URL } from './licence';

/**
 * Label the reuse-request template applies. It must exist in the repo's
 * labels, so it keeps the name it had when the template was for embed
 * requests.
 */
export const REUSE_REQUEST_LABEL = 'embed-request';

/**
 * New issue from the data and text reuse request template
 * (.github/ISSUE_TEMPLATE/embed-permission.yml; the file name predates
 * decision LI and is kept so links already given out still work).
 */
export function reuseRequestIssueUrl(tracker?: string): string {
  const params = new URLSearchParams({ template: 'embed-permission.yml' });
  if (tracker) params.set('tracker', tracker);
  return `${REPO_URL}/issues/new?${params.toString()}`;
}
