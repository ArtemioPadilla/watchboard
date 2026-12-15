/**
 * Dumps, for every labelled candidate in tests/fixtures/scan-scoring, what the
 * light scan's keyword routing decides today and the eight best-scoring
 * trackers (the shortlist the decision model chooses from in "hybrid" mode).
 *
 *   npx tsx scripts/eval/decider/kw-dump.ts scripts/eval/decider/results/kw.json
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { buildKeywordIndices, routeCandidate, scoreCandidateDetailed } from '../../../src/lib/keyword-match';

const DIR = 'tests/fixtures/scan-scoring';
const corpus = JSON.parse(readFileSync(`${DIR}/corpus.json`, 'utf8'));
const cands = JSON.parse(readFileSync(`${DIR}/candidates.json`, 'utf8')).candidates;
const idx = buildKeywordIndices(corpus);
const out = cands.map((c: any) => {
  const cand = { title: c.title, url: '', source: c.source, timestamp: '', matchedTracker: null, feedOrigin: 'rss', sourceTier: c.sourceTier } as any;
  const r = routeCandidate(cand, idx);
  const shortlist = [...idx]
    .map(([slug, i]) => ({ slug, s: scoreCandidateDetailed(cand, i, idx).score }))
    .filter((x) => x.s > 0)
    .sort((a, b) => b.s - a.s)
    .slice(0, 8)
    .map((x) => x.slug);
  return { id: c.id, kw: { decision: r.decision, tracker: r.tracker, score: r.detail.score }, shortlist };
});
writeFileSync(process.argv[2], JSON.stringify(out));
console.log(`${out.length} candidates, ${out.filter((o: any) => !o.shortlist.length).length} with an empty shortlist`);
