/**
 * vote.ts — the /vote candidates and the rules both the page and the tally
 * workflow apply (owner decision VT-01, issue #517: keep /vote; audit
 * docs/reviews/2026-12/audits/subsistemas.md §3, T-b).
 *
 * A vote is an issue whose body carries a `vote-slug: <slug>` line. The
 * button pre-fills `labels=tracker-vote`, but GitHub applies a label from
 * the URL only when the person opening the issue has triage rights on the
 * repo, so a visitor's issue arrives without it. The tally used to list
 * issues by that label, which meant no outside vote could ever count. It now
 * finds votes by the marker, for known candidates only, and the label is a
 * convenience the workflow adds afterwards.
 *
 * Pure: imported by src/pages/vote.astro and scripts/lib/vote-tally.ts.
 */

export const VOTE_REPO = 'ArtemioPadilla/watchboard';
export const VOTE_LABEL = 'tracker-vote';
/** A candidate graduates (becomes eligible to ship) at this many voters. */
export const VOTE_THRESHOLD = 10;

export type VoteCandidate = {
  slug: string;
  name: string;
  tier: 2 | 3 | 4;
  category: string;
  description: string;
};

export const VOTE_CANDIDATES: readonly VoteCandidate[] = [
  { slug: 'cuba', name: 'Cuba (full history)', tier: 2, category: 'Latam', description: 'Existing cuba-crises covers 1959+; expand to 1492 colonial era and full national arc.' },
  { slug: 'ecuador', name: 'Ecuador', tier: 2, category: 'Latam', description: 'Petro economy, Lasso-Noboa transition, indigenous movement, security crisis.' },
  { slug: 'bolivia', name: 'Bolivia', tier: 2, category: 'Latam', description: 'MAS-Morales era, lithium, plurinational constitution, indigenous nationhood.' },
  { slug: 'paraguay', name: 'Paraguay', tier: 2, category: 'Latam', description: 'Stroessner legacy, Colorado Party hegemony, Itaipu energy economics.' },
  { slug: 'uruguay', name: 'Uruguay', tier: 2, category: 'Latam', description: 'Frente Amplio governance, regulatory innovation, social progressivism.' },
  { slug: 'haiti', name: 'Haiti (full history)', tier: 2, category: 'Latam', description: 'Existing haiti-collapse is event-scoped; expand to 1791 revolution and full arc.' },
  { slug: 'central-america', name: 'Central America hub', tier: 2, category: 'Latam', description: 'GT, HN, SV, NI, PA, CR with shared eras, low marginal cost.' },
  { slug: 'washington-dc', name: 'Washington, DC', tier: 3, category: 'Capital', description: 'Federal politics, Capitol events, DC home rule and statehood debate.' },
  { slug: 'caracas', name: 'Caracas', tier: 3, category: 'Capital', description: 'Regime nerve center, blackouts, opposition rallies, Petare urban dynamics.' },
  { slug: 'buenos-aires', name: 'Buenos Aires', tier: 3, category: 'Capital', description: 'Milei administration epicenter, federal-city tensions, immigration history.' },
  { slug: 'sao-paulo', name: 'Sao Paulo', tier: 3, category: 'Capital', description: 'Brazil economic capital, PCC operations, housing and water crises.' },
  { slug: 'tokyo', name: 'Tokyo', tier: 3, category: 'Capital', description: 'LDP politics, earthquake risk, demographics, Tokyo 2020 legacy.' },
  { slug: 'mumbai', name: 'Mumbai', tier: 3, category: 'Capital', description: 'India financial heart, Bollywood, terror attack history, slum redevelopment.' },
  { slug: 'lagos', name: 'Lagos', tier: 3, category: 'Capital', description: 'Largest African megacity, Tinubu political base, infrastructure megaprojects.' },
  { slug: 'ai-governance', name: 'AI Governance', tier: 4, category: 'Thematic', description: 'EU AI Act, US executive orders, China AI law, distinct from ai-for-good.' },
  { slug: 'cybersecurity-incidents', name: 'Cybersecurity Incidents', tier: 4, category: 'Thematic', description: 'Nation-state ransomware, breaches, cable cuts, critical-infra attacks.' },
  { slug: 'climate-disasters', name: 'Climate Disasters', tier: 4, category: 'Thematic', description: 'Wildfires, floods, heatwaves, events tracker.' },
  { slug: 'pandemic-watch', name: 'Pandemic Watch', tier: 4, category: 'Thematic', description: 'H5N1, mpox, future threats. covid-pandemic is closed.' },
  { slug: 'elections-watch', name: 'Elections 2025-2026', tier: 4, category: 'Thematic', description: 'AR midterms, CL presidential, US midterms, IN regionals, superhub.' },
  { slug: 'space-race', name: 'Space Race (global)', tier: 4, category: 'Thematic', description: 'China lunar, ISRO, ESA, commercial, meta tracker beyond spacex-history.' },
  { slug: 'cartels-global', name: 'Cartels Global', tier: 4, category: 'Thematic', description: 'Mexican cartels, PCC, Ndrangheta, Yakuza, Wagner, global hub.' },
  { slug: 'migration-corridors', name: 'Migration Corridors', tier: 4, category: 'Thematic', description: 'Cross-tracker layer connecting source-transit-destination.' },
  { slug: 'sanctions-tracker', name: 'Sanctions Tracker', tier: 4, category: 'Thematic', description: 'OFAC, EU, UK designations; frozen assets; secondary effects.' },
  { slug: 'press-freedom', name: 'Press Freedom', tier: 4, category: 'Thematic', description: 'Journalist killings, internet shutdowns, regulatory chill.' },
];

export const VOTE_CANDIDATE_SLUGS: ReadonlySet<string> = new Set(VOTE_CANDIDATES.map((c) => c.slug));

/**
 * The slug of a `vote-slug: <slug>` line (optionally inside an HTML comment),
 * or null. The marker must stand on its own line, so an issue that merely
 * talks about "the vote-slug: marker" in a sentence is not a vote.
 */
export function extractVoteSlug(body: string | null | undefined): string | null {
  if (!body) return null;
  const m = body.match(/^[ \t]*(?:<!--[ \t]*)?vote-slug:[ \t]*([a-z0-9-]+)[ \t]*(?:-->)?[ \t]*\r?$/im);
  return m ? m[1].toLowerCase() : null;
}

/** Pre-filled "new issue" URL for a first vote on `c`. */
export function newVoteIssueUrl(c: Pick<VoteCandidate, 'slug' | 'name'>): string {
  const title = encodeURIComponent('[Vote] tracker: ' + c.slug);
  const body = encodeURIComponent(
    'I want a Watchboard tracker for ' + c.name + ' (slug: ' + c.slug + ').\n' +
    '\n' +
    'Add a +1 reaction or a +1 comment to add a vote.\n' +
    '\n' +
    'vote-slug: ' + c.slug,
  );
  return `https://github.com/${VOTE_REPO}/issues/new?labels=${VOTE_LABEL}&title=${title}&body=${body}`;
}

/**
 * Where the Vote button goes: the candidate's oldest vote issue when one
 * exists (a 👍 there is a vote, and nobody opens a duplicate), otherwise a
 * pre-filled new issue.
 */
export function voteUrlFor(c: Pick<VoteCandidate, 'slug' | 'name'>, issues: readonly number[] | undefined): string {
  const first = issues && issues.length > 0 ? Math.min(...issues) : null;
  return first ? `https://github.com/${VOTE_REPO}/issues/${first}` : newVoteIssueUrl(c);
}
