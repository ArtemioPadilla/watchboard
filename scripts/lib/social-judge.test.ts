import { describe, it, expect } from 'vitest';
import {
  isHollowDigest, extractFigures, figureSet, isGrounded, judgeEntry, assignStatus, postprocessEntries, mergeQueue,
  decideStatus, contestedProblems, capContestedPerDay, findInconsistency, measuresOf, blueskyPostGate, settlePending,
  stripLeadingEmoji, ENGLISH_ONLY_REASON, CONTESTED_CAP_REASON, NO_SPANISH_ACCOUNT_REASON, WRONG_ACCOUNT_REASON,
  capLanguagePerDay, type PriorPost,
  staleBreaking, eventDateOfLink, pipelineSpeak, endsWithAbbreviation, firstSentence, fitWhole,
  eventPagePath, unverifiedEventProblem, UNDATED_BREAKING_REASON,
} from './social-judge';
import type { SocialConfig } from '../social-types';

const config: SocialConfig = {
  baseUrl: 'https://watchboard.dev',
  handle: '@watchboard_dev',
  budget: { monthlyTarget: 1, currency: 'USD' },
  apiCosts: { contentCreate: 0.01, mediaCreate: 0.01 },
  scheduling: { slots: ['08:00', '13:00', '18:00', '22:00'], timezone: 'UTC' },
  judge: { autoApproveThreshold: 0.85, reviewThreshold: 0.5 },
  hashtags: { brandTag: '#Watchboard', maxPerTweet: 2, threadsLastOnly: true },
  languages: ['en', 'es'],
  tweetTypes: ['digest', 'breaking', 'thread', 'data_viz', 'contested', 'stale_data', 'escalation', 'cross_tracker'],
};

// Grounding text as collectTrackerContexts builds it: digest + raw data files.
const ebola = `ECDC's 2 December update puts the DRC at 12,484 confirmed cases and 6,162 deaths, up 463 cases.
[{"label":"Confirmed cases","value":"12,484"},{"label":"Deaths","value":"6,162"},{"label":"Health zones","value":"28 of 36"}]`;
const grounding = new Map([['drc-ebola', ebola], ['gaza-war', 'at least 1,744 killed since the October 2025 ceasefire']]);
const ctx = { grounding, config };

const draft = (over: Record<string, unknown> = {}) => ({
  type: 'digest' as const,
  tracker: 'drc-ebola',
  lang: 'en',
  text: 'DRC Ebola: 12,484 confirmed cases and 6,162 deaths per ECDC.',
  link: 'https://watchboard.dev/drc-ebola/',
  hashtags: ['#Ebola', '#Watchboard'],
  threadTweets: null,
  judge: { score: 0.9, verdict: 'PUBLISH' as const, comment: 'fine', factChecks: [] },
  ...over,
});

describe('isHollowDigest (AI-10)', () => {
  // Real openings from public/_social/prompt-latest.txt, 2026-12-08.
  it('drops digests where only meta changed or the run found nothing', () => {
    expect(isHollowDigest({ summary: 'No new verified events this run. Only the meta timestamp was refreshed.', sectionsUpdated: ['meta'] })).toBe(true);
    expect(isHollowDigest({ summary: 'Searches for December reporting turned up nothing newer than early October.', sectionsUpdated: [] })).toBe(true);
    expect(isHollowDigest({ summary: "No new verified developments were found beyond those already recorded. Only the days-since KPI was advanced to 142.", sectionsUpdated: ['kpis'] })).toBe(true);
    expect(isHollowDigest(null)).toBe(true);
  });

  it('keeps digests that changed events, even when they open with "no new"', () => {
    expect(isHollowDigest({ summary: 'Kim Jong Un and Xi Jinping concluded talks in Beijing on Dec 2.', sectionsUpdated: ['events', 'meta'] })).toBe(false);
    expect(isHollowDigest({ summary: 'No verifiable new events for Dec 7 were found. The Dec 6 strike entry was enriched with AP reporting.', sectionsUpdated: ['events'] })).toBe(false);
    expect(isHollowDigest({ summary: "ECDC's update puts the DRC at 12,484 cases.", sectionsUpdated: ['kpis', 'timeline', 'meta'] })).toBe(false);
  });
});

describe('figures', () => {
  it('extracts the claims, not dates, small counts, hashtags or URLs', () => {
    expect(extractFigures('On Dec 3, 3 commanders and 1,744 people; deficit 5% #COP30 https://x.dev/12345')).toEqual(['1,744', '5']);
  });

  it('matches English and Spanish separators', () => {
    const set = figureSet(ebola);
    expect(isGrounded('12,484', set)).toBe(true);
    expect(isGrounded('12.484', set)).toBe(true); // es thousands
    expect(isGrounded('12484', set)).toBe(true);
    expect(isGrounded('12,500', set)).toBe(false);
  });
});

describe('judgeEntry (SC-04)', () => {
  it('PUBLISH with score 1 when every figure is in the tracker data', () => {
    const j = judgeEntry(draft(), ctx);
    expect(j).toMatchObject({ method: 'rules', verdict: 'PUBLISH', score: 1 });
    expect(j.factChecks.map((c) => c.status)).toEqual(['verified', 'verified']);
    expect(j.selfAssessment?.verdict).toBe('PUBLISH');
  });

  it('REVIEW, for a data reason, when a figure is not in the data — whatever the model said', () => {
    const j = judgeEntry(draft({ text: 'DRC Ebola: 13,000 confirmed cases and 6,162 deaths.' }), ctx);
    expect(j.verdict).toBe('REVIEW');
    expect(j.score).toBe(0.5);
    expect(j.comment).toContain('13,000');
    expect(j.factChecks.find((c) => c.claim === '13,000')?.status).toBe('unverifiable');
    // Nobody reviews any more (owner decision O5): REVIEW means dropped, with the reason.
    expect(assignStatus('digest', j, 0.85)).toBe('dropped');
    expect(decideStatus({ type: 'digest', lang: 'en' }, j, 0.85).dropReason).toContain('13,000');
  });

  it('KILL for a language or type the config does not allow, and for an X post over 280', () => {
    expect(judgeEntry(draft({ lang: 'fr' }), ctx).verdict).toBe('KILL');
    expect(judgeEntry(draft({ type: 'meme' }), ctx).verdict).toBe('KILL');
    expect(judgeEntry(draft({ text: 'x'.repeat(260) }), ctx).verdict).toBe('KILL');
  });

  it('REVIEW for an unknown tracker or a link off the site', () => {
    expect(judgeEntry(draft({ tracker: 'nope' }), ctx).verdict).toBe('REVIEW');
    expect(judgeEntry(draft({ link: 'https://evil.example/' }), ctx).verdict).toBe('REVIEW');
  });

  it('the model can make it stricter, never looser', () => {
    expect(judgeEntry(draft({ judge: { verdict: 'KILL' } }), ctx).verdict).toBe('KILL');
    expect(judgeEntry(draft({ judge: { verdict: 'PUBLISH', factChecks: [{ claim: 'c', status: 'failed', source: 's' }] } }), ctx).verdict).toBe('KILL');
    expect(judgeEntry(draft({ judge: { verdict: 'HOLD' } }), ctx).verdict).toBe('HOLD');
    const loose = judgeEntry(draft({ text: '99,999 cases.', judge: { score: 0.99, verdict: 'PUBLISH' } }), ctx);
    expect(loose.verdict).toBe('REVIEW');
  });

  it('data-derived types are approved by the rules for Bluesky only (X keeps its human gate)', () => {
    const j = judgeEntry(draft({ type: 'contested', text: 'DRC Ebola: ECDC counts 12,484 confirmed cases. WHO says 6,162 deaths.' }), ctx);
    expect(j.verdict).toBe('PUBLISH');
    expect(decideStatus({ type: 'contested', lang: 'en' }, j, 0.85)).toEqual({ status: 'auto_approved', approval: 'rules' });
    expect(decideStatus({ type: 'stale_data', lang: 'en' }, j, 0.85).approval).toBe('rules');
    expect(decideStatus({ type: 'digest', lang: 'en' }, j, 0.85)).toEqual({ status: 'auto_approved' });
  });

  it('nothing is left pending: KILL is rejected, REVIEW and HOLD dropped, Spanish dropped — each with its reason', () => {
    const ok = judgeEntry(draft(), ctx);
    expect(decideStatus({ type: 'digest', lang: 'es' }, ok, 0.85)).toEqual({ status: 'dropped', dropReason: NO_SPANISH_ACCOUNT_REASON });
    expect(decideStatus({ type: 'digest', lang: 'fr' }, ok, 0.85, { spanish: true })).toEqual({ status: 'dropped', dropReason: ENGLISH_ONLY_REASON });
    expect(decideStatus({ type: 'digest', lang: 'en' }, judgeEntry(draft({ judge: { verdict: 'KILL' } }), ctx), 0.85)).toMatchObject({ status: 'rejected', dropReason: expect.stringContaining('rejected its own post') });
    expect(decideStatus({ type: 'digest', lang: 'en' }, judgeEntry(draft({ judge: { verdict: 'HOLD' } }), ctx), 0.85).status).toBe('dropped');
    for (const type of ['digest', 'breaking', 'thread', 'data_viz', 'contested', 'stale_data', 'escalation', 'cross_tracker'] as const) {
      for (const verdict of ['PUBLISH', 'REVIEW', 'HOLD', 'KILL'] as const) {
        expect(decideStatus({ type, lang: 'en' }, { ...ok, verdict }, 0.85).status).not.toBe('pending_review');
      }
    }
  });

  it('KILLs a single post whose first sentence cannot be posted whole on Bluesky', () => {
    const long = `DRC Ebola: 12,484 confirmed cases ${'and more words '.repeat(12)}today.`;
    expect(judgeEntry(draft({ text: long }), ctx).verdict).toBe('KILL');
    expect(judgeEntry(draft(), ctx).verdict).toBe('PUBLISH');
  });
});

describe('postprocessEntries', () => {
  let n = 0;
  const opts = { today: '2026-12-08', config, grounding, newId: () => `id-${++n}` };

  it('ignores state the model wrote and recomputes the judge', () => {
    const [e] = postprocessEntries([{
      ...draft({ text: 'Made-up 77,777 figure.' }),
      status: 'auto_approved', approval: 'manual', postedTo: { x: { id: '1' } }, tweetId: '9', estimatedCost: 0,
    }], opts);
    expect(e.status).toBe('dropped');
    expect(e.dropReason).toContain('77,777');
    expect(e.judge.method).toBe('rules');
    expect(e.tweetId).toBeNull();
    expect((e as unknown as Record<string, unknown>).approval).toBeUndefined();
    expect((e as unknown as Record<string, unknown>).postedTo).toBeUndefined();
    expect(e.estimatedCost).toBe(0.01);
  });

  it('stores a bare link, strips link and hashtags out of the text, fills a missing slot', () => {
    const [e] = postprocessEntries([{
      ...draft({
        text: 'DRC Ebola: 12,484 cases. https://watchboard.dev/drc-ebola/?utm_source=x #Ebola #Watchboard',
        link: 'https://watchboard.dev/drc-ebola/?utm_source=x&utm_medium=digest',
        hashtags: ['Ebola', '#Watchboard'],
      }),
      publishAt: 'soon',
    }], opts);
    expect(e.link).toBe('https://watchboard.dev/drc-ebola/');
    expect(e.text).toBe('DRC Ebola: 12,484 cases.');
    expect(e.hashtags).toEqual(['#Ebola', '#Watchboard']);
    expect(e.publishAt).toBe('2026-12-08T08:00:00Z');
    expect(e.status).toBe('auto_approved');
  });

  it('strips a leading emoji the model wrote (the poster adds the tracker\'s), and marks rule approvals', () => {
    const [e, c] = postprocessEntries([
      draft({ text: '🦠 DRC Ebola: 12,484 cases.' }),
      draft({ type: 'contested', text: 'ECDC counts 12,484 cases. WHO reports 6,162 deaths.' }),
    ], opts);
    expect(e.text).toBe('DRC Ebola: 12,484 cases.');
    expect(stripLeadingEmoji('🇺🇦 Kyiv')).toBe('Kyiv');
    expect(c).toMatchObject({ status: 'auto_approved', approval: 'rules' });
  });

  it('drops non-X/Bluesky platforms and malformed items', () => {
    expect(postprocessEntries([{ ...draft(), platform: 'linkedin' }, null, { text: 1 }], opts)).toHaveLength(0);
  });

  it('mergeQueue keeps existing entries (posted state included) and appends new ones', () => {
    const existing = [{ id: 'a', status: 'posted' }, { id: 'a', status: 'approved' }, { id: 'b' }];
    expect(mergeQueue(existing, [{ id: 'c' }])).toEqual([{ id: 'a', status: 'posted' }, { id: 'b' }, { id: 'c' }]);
  });
});

// Contested posts — sources that disagree (audit 2026-12-14, item 6).
describe('contested rules', () => {
  const real = [
    "How much Russian refining is disabled? Ukraine's General Staff: 42.74% (July 2026). IEA: 'more than 20%' at peak. Reuters: national oil processing fell only 3–6%.",
    "Lebanon's health ministry counts 4,386 dead since 2 Mar, with no civilian/combatant split. Israel puts Hezbollah dead at 1,700-2,500; Hezbollah publishes no totals.",
    "Putin claimed on 11 December that Russia seized 8,100 sq km in 2026. ISW's estimate for the same period is about 83 sq km.",
    "Yemen's Aug 6 offensive: the government confirmed 30 soldiers killed. A military source told AFP the toll may be 58. The Houthis claimed 45 killed.",
  ];

  it('passes real Nov–Dec contested posts that attribute both sides', () => {
    for (const t of real) expect(contestedProblems(t, '')).toEqual([]);
  });

  it('needs a source for each side', () => {
    expect(contestedProblems('Sudan has seen 150,000 deaths in the war. Others suggest 400,000.', '')[0]).toMatch(/only one side|no side/);
    expect(contestedProblems('Two numbers: 150,000 and 400,000.', '')[0]).toMatch(/no side/);
  });

  it('does not adjudicate, unless the tracker data itself uses the word', () => {
    const t = "The ministry says 4,386 dead. Israel's claim of 2,500 fighters is actually inflated.";
    expect(contestedProblems(t, '')).toEqual([expect.stringMatching(/"actually", "inflated"/)]);
    expect(contestedProblems("The ministry says 4,386. Israel says 2,500, which OCHA called debunked.", 'OCHA: the figure was debunked')).toEqual([]);
  });

  it('a contested draft that breaks them is dropped, not posted and not left pending', () => {
    const j = judgeEntry(draft({ type: 'contested', text: 'DRC Ebola: 12,484 cases is false; the real figure is 6,162.' }), ctx);
    expect(j.verdict).toBe('REVIEW');
    expect(assignStatus('contested', j, 0.85)).toBe('dropped');
  });

  it('checks the sides on what Bluesky will show: one that only survives past the budget does not count', () => {
    const long = `DRC Ebola: ECDC counts 12,484 confirmed cases. The outbreak spans ${'many health zones and provinces, '.repeat(4)}in the east. WHO says 6,162 deaths.`;
    const j = judgeEntry(draft({ type: 'contested', text: long, hashtags: [] }), ctx);
    expect(j.comment).toMatch(/only one side/);
    expect(j.verdict).toBe('REVIEW');
  });

  it('caps contested posts at one a day; a posted one counts first, a human approval is left alone', () => {
    const c = (publishAt: string, over: Record<string, unknown> = {}) => ({ type: 'contested' as const, status: 'auto_approved' as const, publishAt, approval: 'rules' as const, ...over });
    const day = [c('2026-12-08T18:00:00Z'), c('2026-12-08T08:00:00Z'), { type: 'digest' as const, status: 'auto_approved' as const, publishAt: '2026-12-08T09:00:00Z' }];
    expect(capContestedPerDay(day)).toBe(1);
    expect(day.map((e) => e.status)).toEqual(['dropped', 'auto_approved', 'auto_approved']);
    expect((day[0] as { dropReason?: string }).dropReason).toBe(CONTESTED_CAP_REASON);

    const withPosted = [c('2026-12-08T08:00:00Z', { status: 'posted', postedTo: { bluesky: {} } }), c('2026-12-08T13:00:00Z'), c('2026-12-08T14:00:00Z', { status: 'approved', approval: 'manual' })];
    capContestedPerDay(withPosted);
    expect(withPosted.map((e) => e.status)).toEqual(['posted', 'dropped', 'approved']);
  });
});

// Consistency with what the tracker posted this week (audit 2026-12-14, item 10).
describe('findInconsistency', () => {
  const now = new Date('2026-12-13T18:06:00Z');
  const prior = (text: string, publishedAt = '2026-12-12T08:06:54Z', over: Partial<PriorPost> = {}): PriorPost => ({ tracker: 'ebola-outbreak', text, publishedAt, lang: 'en', ...over });
  const dec12 = prior("DR Congo's Ebola outbreak has passed 13,000 confirmed cases, health authorities told AP on 11 December 2026.");
  const dec13 = "DRC Ebola: ECDC's 10 December update counts 12,956 confirmed cases and 6,445 deaths as of 9 December. Ituri holds 8,491 cases and 4,032 deaths.";

  it('reads counts and what they count', () => {
    expect(measuresOf(dec13).map((m) => [m.value, m.head, m.quals])).toEqual([
      [12956, 'case', ['confirmed']], [6445, 'death', []], [8491, 'case', []], [4032, 'death', []],
    ]);
    expect(measuresOf('In 2026 the toll rose 5% to $3 million; on Dec 14 there were 12 deaths.')).toEqual([]);
  });

  it('the real Ebola case: 12,956 after "passed 13,000" is dropped', () => {
    expect(findInconsistency({ tracker: 'ebola-outbreak', text: dec13 }, [dec12], now)).toMatch(/"12,956 confirmed cases" is lower than "13,000 confirmed cases" in the 2026-12-12 post/);
  });

  it('allows it when the post says why, when the figure rises, or for another tracker', () => {
    const explained = "ECDC's count through Dec 9 is 12,956 confirmed cases, below the 13,000 AP reported on Dec 11.";
    expect(findInconsistency({ tracker: 'ebola-outbreak', text: explained }, [dec12], now)).toBeNull();
    expect(findInconsistency({ tracker: 'ebola-outbreak', text: 'ECDC counts 13,104 confirmed cases.' }, [dec12], now)).toBeNull();
    expect(findInconsistency({ tracker: 'other', text: dec13 }, [dec12], now)).toBeNull();
  });

  it('a much smaller count of the same thing is a part (one province), not a contradiction', () => {
    expect(findInconsistency({ tracker: 'ebola-outbreak', text: 'Ituri holds 8,491 cases.' }, [prior('DRC counts 12,956 cases.')], now)).toBeNull();
  });

  it('looks back 7 days only, and only at English posts', () => {
    expect(findInconsistency({ tracker: 'ebola-outbreak', text: dec13 }, [prior(dec12.text, '2026-12-05T08:00:00Z')], now)).toBeNull();
    expect(findInconsistency({ tracker: 'ebola-outbreak', text: dec13 }, [{ ...dec12, lang: 'es' }], now)).toBeNull();
  });

  it('drops a post whose figures all repeat one recent post', () => {
    const lebanon = "Lebanon's health ministry counts 4,386 dead since 2 Mar. Israel puts Hezbollah dead at 1,700-2,500.";
    const again = "How many of Lebanon's dead were fighters? The ministry counts 4,386 killed; Israel estimates 1,700-2,500.";
    expect(findInconsistency({ tracker: 'lebanon', text: again }, [prior(lebanon, '2026-12-10T08:00:00Z', { tracker: 'lebanon' })], now)).toMatch(/repeats the figures of the 2026-12-10 post/);
    expect(findInconsistency({ tracker: 'lebanon', text: `${again} UNIFIL reports 120 new strikes.` }, [prior(lebanon, '2026-12-10T08:00:00Z', { tracker: 'lebanon' })], now)).toBeNull();
  });
});

describe('blueskyPostGate', () => {
  const now = new Date('2026-12-14T13:00:00Z');
  const e = (over: Record<string, unknown> = {}) => ({ type: 'digest' as const, tracker: 't', lang: 'en', text: 'Plain news.', threadTweets: null, ...over });

  it('English only', () => {
    expect(blueskyPostGate(e({ lang: 'es' }), { priors: [], now })).toBe(ENGLISH_ONLY_REASON);
    expect(blueskyPostGate(e(), { priors: [], now })).toBeNull();
  });

  it('one contested post per UTC day, whichever queue file it came from', () => {
    const priors = [{ tracker: 'x', text: 'a', type: 'contested', publishedAt: '2026-12-14T08:00:00Z' }];
    expect(blueskyPostGate(e({ type: 'contested' }), { priors, now })).toBe(CONTESTED_CAP_REASON);
    expect(blueskyPostGate(e({ type: 'contested' }), { priors, now: new Date('2026-12-15T08:00:00Z') })).toBeNull();
    expect(blueskyPostGate(e({ type: 'contested', approval: 'manual' }), { priors, now })).toBeNull();
  });

  it('drops pipeline wording that an older judge approved (queue-2026-12-20 d8e9a496, Haiti)', () => {
    // Judged PUBLISH by the nightly of 2026-12-19, before #656 taught the judge
    // pipeline speak; due on the Spanish account at 05:03 UTC on Dec 20.
    const haitiEs = e({
      type: 'breaking', tracker: 'haiti-collapse', lang: 'es', link: 'https://watchboard.dev/es/haiti-collapse/',
      text: 'Unas 30,000 personas huyeron de sus hogares en dos días mientras la violencia se extiende más allá de Puerto Príncipe, según un evento registrado el 18 de diciembre.',
    });
    const at = new Date('2026-12-20T05:13:00Z');
    expect(blueskyPostGate(haitiEs, { priors: [], now: at, platform: 'bluesky_es' })).toMatch(/^pipeline wording \("evento registrado"\)/);
    const haitiEn = e({ text: 'About 30,000 people fled their homes in two days, according to the event logged on Dec 18.' });
    expect(blueskyPostGate(haitiEn, { priors: [], now })).toMatch(/^pipeline wording/);
    expect(blueskyPostGate(e({ type: 'thread', threadTweets: ['Plain.', 'Watchboard logged 3 strikes.'] }), { priors: [], now })).toMatch(/^pipeline wording/);
    expect(blueskyPostGate(e({ text: 'Reuters reported the strike; Watchboard marks it unverified.' }), { priors: [], now })).toBeNull();
  });
});

describe('events marked unverified (2026-12-19 audit, round 2)', () => {
  // Senate/Iran, posted on Dec 19 at 19:18 as fact, sourced only to an aggregator.
  const path = '/trump-presidencies/events/2026-12-17-senate-and-house-override-trumps-veto/';
  const unverified = new Set([path]);
  const link = `https://watchboard.dev${path}`;
  const now = new Date('2026-12-19T19:18:00Z');
  const gate = (over: Record<string, unknown>) => ({ type: 'digest' as const, tracker: 'trump-presidencies', lang: 'en', text: 'Congress overrode the veto.', threadTweets: null, link, ...over });

  it('finds the event page in any form of the link', () => {
    expect(eventPagePath(`${link}?utm_source=x`)).toBe(path);
    expect(eventPagePath(link.replace(/\/$/, ''))).toBe(path);
    expect(eventPagePath('https://watchboard.dev/trump-presidencies/')).toBeNull();
  });

  it('Bluesky: dropped unless the post says it is unverified; X: never by rules', () => {
    expect(blueskyPostGate(gate({}), { priors: [], now, unverifiedEvents: unverified })).toMatch(/marked unverified/);
    expect(blueskyPostGate(gate({ text: 'Congress overrode the veto, per an unverified report.' }), { priors: [], now, unverifiedEvents: unverified })).toBeNull();
    expect(blueskyPostGate(gate({ lang: 'es', text: 'El Congreso anuló el veto (sin verificar).' }), { priors: [], now, platform: 'bluesky_es', unverifiedEvents: unverified })).toBeNull();
    expect(blueskyPostGate(gate({}), { priors: [], now, unverifiedEvents: new Set() })).toBeNull();
    expect(unverifiedEventProblem(gate({ text: 'Unverified: Congress overrode the veto.' }), unverified, { x: true })).toMatch(/X never posts/);
  });

  it('the judge KILLs it, Spanish posts included', () => {
    const j = judgeEntry(draft({ type: 'breaking', tracker: 'gaza-war', text: 'Plain news.', link }), { ...ctx, unverifiedEvents: unverified });
    expect(j.verdict).toBe('KILL');
    const [es] = postprocessEntries([draft({ type: 'breaking', tracker: 'gaza-war', lang: 'es', text: 'Noticia sencilla.', link })], { today: '2026-12-19', config, grounding, spanish: true, unverifiedEvents: unverified, newId: () => 'x' });
    expect(es.link).toBe(link);
    expect(es.judge.verdict).toBe('KILL');
    expect(es.status).toBe('rejected');
  });
});

describe('settlePending', () => {
  const base = { type: 'digest' as const, text: 'News.', threadTweets: null, lang: 'en' };
  it('approves the rules judge\'s PUBLISH, rule-approval for the data-derived types', () => {
    const d = { ...base, status: 'pending_review' as const, judge: { method: 'rules' as const, verdict: 'PUBLISH' as const } };
    expect(settlePending(d)).toBe(true);
    expect(d).toMatchObject({ status: 'auto_approved' });
    const c = { ...base, type: 'contested' as const, text: 'The ministry says 4,386. Israel says 2,500.', status: 'pending_review' as const, judge: { method: 'rules' as const, verdict: 'PUBLISH' as const, factChecks: [{ claim: '4,386', status: 'verified' as const, source: 'd' }, { claim: '2,500', status: 'verified' as const, source: 'd' }] } };
    settlePending(c);
    expect(c).toMatchObject({ status: 'auto_approved', approval: 'rules' });
  });

  it('drops everything else with a reason', () => {
    const cases = [
      { ...base, status: 'pending_review' as const, judge: { method: 'rules' as const, verdict: 'REVIEW' as const, comment: 'figure not in the data: 9,999' } },
      { ...base, status: 'pending_review' as const, judge: { verdict: 'REVIEW' as const, comment: 'old self-assessment' } },
      { ...base, status: 'held' as const, judge: null },
      { ...base, lang: 'es', status: 'pending_review' as const, judge: { method: 'rules' as const, verdict: 'PUBLISH' as const } },
      { ...base, type: 'contested' as const, text: 'It is 4,386, not the false 2,500.', status: 'pending_review' as const, judge: { method: 'rules' as const, verdict: 'PUBLISH' as const } },
    ];
    for (const c of cases) {
      expect(settlePending(c)).toBe(true);
      expect(c.status).toBe('dropped');
      expect((c as { dropReason?: string }).dropReason).toBeTruthy();
    }
    // Edited in /social/ after judging: a new figure the judge never saw.
    const edited = { ...base, text: 'Now 55,555 cases.', status: 'pending_review' as const, judge: { method: 'rules' as const, verdict: 'PUBLISH' as const, factChecks: [] } };
    settlePending(edited);
    expect(edited).toMatchObject({ status: 'dropped', dropReason: expect.stringContaining('55,555') });
    const posted = { ...base, status: 'posted' as const };
    expect(settlePending(posted)).toBe(false);
  });
});

// ── Spanish account (2026-12-15) ────────────────────────────────────────────

describe('Spanish entries: their own account, the same rules', () => {
  const es = (over: Record<string, unknown> = {}) => draft({
    lang: 'es', text: 'Ébola en RD Congo: 12,484 casos confirmados y 6,162 muertes, según el ECDC.', hashtags: ['#Ébola', '#Watchboard'], ...over,
  });

  it('a Spanish entry is killed without the Spanish account and judged like any other with it', () => {
    const enOnly = { ...ctx, config: { ...config, languages: ['en'] } };
    expect(judgeEntry(es(), enOnly).verdict).toBe('KILL');
    const j = judgeEntry(es(), { ...enOnly, spanish: true });
    expect(j.verdict).toBe('PUBLISH');
    expect(decideStatus({ type: 'digest', lang: 'es' }, j, 0.85, { spanish: true })).toEqual({ status: 'auto_approved' });
    expect(decideStatus({ type: 'contested', lang: 'es' }, j, 0.85, { spanish: true })).toEqual({ status: 'auto_approved', approval: 'rules' });
  });

  it('figures not in the data drop a Spanish post too (Spanish separators count as the same figure)', () => {
    expect(judgeEntry(es({ text: 'Ébola en RD Congo: 12.484 casos confirmados, según el ECDC.' }), { ...ctx, spanish: true }).verdict).toBe('PUBLISH');
    const j = judgeEntry(es({ text: 'Ébola en RD Congo: 13,900 casos confirmados, según el ECDC.' }), { ...ctx, spanish: true });
    expect(j.verdict).toBe('REVIEW');
    expect(decideStatus({ type: 'digest', lang: 'es' }, j, 0.85, { spanish: true }).status).toBe('dropped');
  });

  it('postprocess: Spanish entries link the /es/ dashboard; event pages stay', () => {
    const raw = [
      { ...es(), link: 'https://watchboard.dev/drc-ebola/', publishAt: '2026-12-15T13:00:00Z' },
      { ...es(), link: 'https://watchboard.dev/drc-ebola/events/2026-12-14-ecdc-update', publishAt: '2026-12-15T18:00:00Z' },
      { ...draft(), publishAt: '2026-12-15T08:00:00Z' },
    ];
    const out = postprocessEntries(raw, { ...ctx, spanish: true, today: '2026-12-15', config: config as never, newId: () => 'id' });
    expect(out.map((e) => [e.lang, e.link, e.status])).toEqual([
      ['es', 'https://watchboard.dev/es/drc-ebola/', 'auto_approved'],
      ['es', 'https://watchboard.dev/drc-ebola/events/2026-12-14-ecdc-update', 'auto_approved'],
      ['en', 'https://watchboard.dev/drc-ebola/', 'auto_approved'],
    ]);
    const off = postprocessEntries(raw, { ...ctx, today: '2026-12-15', config: config as never, newId: () => 'id' });
    expect(off.filter((e) => e.lang === 'es').every((e) => e.status !== 'auto_approved')).toBe(true);
  });

  it('the gate never crosses accounts', () => {
    const now = new Date('2026-12-15T12:00:00Z');
    const e = (lang: string) => ({ type: 'digest' as const, tracker: 't', lang, text: 'Noticias.', threadTweets: null });
    expect(blueskyPostGate(e('es'), { priors: [], now })).toBe(ENGLISH_ONLY_REASON);
    expect(blueskyPostGate(e('en'), { priors: [], now, platform: 'bluesky_es' })).toBe(WRONG_ACCOUNT_REASON);
    expect(blueskyPostGate(e('es'), { priors: [], now, platform: 'bluesky_es' })).toBeNull();
  });

  it('one contested post a day per account: the English one does not block the Spanish one', () => {
    const now = new Date('2026-12-15T12:00:00Z');
    const contested = (lang: string) => ({ type: 'contested' as const, tracker: 't', lang, text: 'El ministerio dice 4,386. Israel dice 2,500.', threadTweets: null });
    const enDone: PriorPost = { tracker: 'x', text: 'A says 1. B says 2.', publishedAt: '2026-12-15T08:00:00Z', type: 'contested', lang: 'en', platform: 'bluesky' };
    expect(blueskyPostGate(contested('es'), { priors: [enDone], now, platform: 'bluesky_es' })).toBeNull();
    const esDone: PriorPost = { ...enDone, lang: 'es', platform: 'bluesky_es' };
    expect(blueskyPostGate(contested('es'), { priors: [esDone], now, platform: 'bluesky_es' })).toBe(CONTESTED_CAP_REASON);
    expect(blueskyPostGate(contested('en'), { priors: [esDone], now })).toBeNull();
  });

  it('consistency is checked against the same account\'s posts, with Spanish separators', () => {
    const now = new Date('2026-12-15T12:00:00Z');
    const prior: PriorPost = { tracker: 't', text: 'Superó 13.000 casos confirmados.', publishedAt: '2026-12-14T08:00:00Z', lang: 'es', platform: 'bluesky_es' };
    const lower = { type: 'digest' as const, tracker: 't', lang: 'es', text: 'Hay 12.956 casos confirmados.', threadTweets: null };
    expect(blueskyPostGate(lower, { priors: [prior], now, platform: 'bluesky_es' })).toMatch(/12,956|12\.956/);
    // An English post's figures do not hold the Spanish account back.
    expect(blueskyPostGate(lower, { priors: [{ ...prior, lang: 'en', platform: 'bluesky', text: 'Passed 13,000 confirmed cases.' }], now, platform: 'bluesky_es' })).toBeNull();
    expect(measuresOf('Superó 13.000 casos confirmados.', 'es')[0]).toMatchObject({ value: 13000 });
  });

  it('caps the Spanish entries of a day', () => {
    const mk = (h: number, status = 'auto_approved') => ({ type: 'digest' as const, lang: 'es', status: status as 'auto_approved', publishAt: `2026-12-15T${String(h).padStart(2, '0')}:00:00Z` });
    const entries = [mk(18), mk(8, 'posted'), mk(13), mk(22), mk(9), { ...mk(10), lang: 'en' }];
    expect(capLanguagePerDay(entries, 'es', 3)).toBe(2);
    expect(entries.map((e) => e.status)).toEqual(['dropped', 'posted', 'auto_approved', 'dropped', 'auto_approved', 'auto_approved']);
  });
});

// ── 2026-12 audit: stale "breaking" posts, pipeline wording, Spanish copy ──

describe('breaking posts are about the last 36 h', () => {
  const korea = draft({
    type: 'breaking', tracker: 'drc-ebola',
    // Real entry of queue-2026-12-18.json (posted 02:41 about an event of Dec 14).
    text: "South Korea's Supreme Court finalized a ruling on Dec 14 that the Dec 3 martial law was an insurrection.",
    link: 'https://watchboard.dev/south-korea/events/2026-12-14-supreme-court-finalizes-martial-law-insurrection-ruling',
    publishAt: '2026-12-18T02:41:00Z',
  });

  it('kills a breaking post whose event day ended more than 36 h before its slot', () => {
    expect(eventDateOfLink(korea.link)).toBe('2026-12-14');
    expect(staleBreaking(korea, new Date('2026-12-18T02:41:00Z'))).toMatch(/^breaking post about an event of 2026-12-14, 4\.1 days old/);
    const j = judgeEntry(korea, ctx);
    expect(j.verdict).toBe('KILL');
    expect(j.comment).toMatch(/breaking post about an event of 2026-12-14/);
  });

  it('keeps a breaking post of yesterday or today, and other types whatever their age', () => {
    // Real: Cuba air-strike plans, event Dec 18, slot Dec 18 14:35.
    const cuba = { type: 'breaking', link: 'https://watchboard.dev/cuba-crises/events/2026-12-18-cuba-air-strike-plans-lawmakers-warn-us-intervention-dec-18' };
    expect(staleBreaking(cuba, new Date('2026-12-18T14:35:00Z'))).toBeNull();
    expect(staleBreaking(cuba, new Date('2026-12-20T12:00:00Z'))).toBeNull(); // exactly 36 h after the day
    expect(staleBreaking(cuba, new Date('2026-12-20T12:01:00Z'))).not.toBeNull();
    expect(staleBreaking({ ...cuba, type: 'digest' }, new Date('2026-12-25T00:00:00Z'))).toBeNull();
    // A dashboard link cannot be dated: the ECB post of Dec 19 (event of Dec 17, /es/european-union/).
    expect(staleBreaking({ type: 'breaking', link: 'https://watchboard.dev/cuba-crises/' }, new Date('2026-12-25T00:00:00Z'))).toBe(UNDATED_BREAKING_REASON);
    expect(blueskyPostGate({ type: 'breaking', tracker: 'european-union', lang: 'es', text: 'El BCE mantuvo las tasas.', threadTweets: null, link: 'https://watchboard.dev/es/european-union/' },
      { priors: [], now: new Date('2026-12-19T20:18:00Z'), platform: 'bluesky_es' })).toBe(UNDATED_BREAKING_REASON);
  });

  it('judges against the later of the slot and the judge\'s clock, and checks again at post time', () => {
    const fresh = { ...korea, publishAt: '2026-12-15T08:00:00Z' };
    expect(judgeEntry(fresh, ctx).verdict).not.toBe('KILL');
    expect(judgeEntry(fresh, { ...ctx, now: new Date('2026-12-18T00:00:00Z') }).verdict).toBe('KILL');
    expect(blueskyPostGate({ ...fresh, lang: 'en' }, { priors: [], now: new Date('2026-12-15T09:00:00Z') })).toBeNull();
    expect(blueskyPostGate({ ...fresh, lang: 'en' }, { priors: [], now: new Date('2026-12-17T09:00:00Z') })).toMatch(/^breaking post about an event of 2026-12-14/);
  });

  it('on the last seven queue files, flags the old breaking posts the audit found', () => {
    // queue-2026-12-16.json: Spain snap election event of Dec 12 posted as breaking on Dec 16.
    expect(staleBreaking({ type: 'breaking', link: 'https://watchboard.dev/spain-snap-election-puigdemont-return/events/2026-12-12-x' }, new Date('2026-12-16T11:00:00Z'))).not.toBeNull();
  });
});

describe('pipeline wording', () => {
  it('sends "according to an event logged on…" and "Watchboard lists…" to review (real 2026-12-16/19 posts)', () => {
    for (const text of [
      "ICE reportedly offered a $3,000 'Christmas bonus' for self-deportation, according to an event logged on Dec 15. Watchboard lists the deportation figure.",
      'About 30,000 people fled their homes in two days as violence spread beyond Port-au-Prince, according to the event logged on Dec 18.',
      'Unas 30,000 personas huyeron de sus hogares en dos días, según el evento registrado el 18 de diciembre.',
    ]) expect(pipelineSpeak(text), text).not.toBeNull();
    const j = judgeEntry(draft({ text: 'DRC Ebola: 12,484 confirmed cases, according to an event logged on Dec 2.' }), ctx);
    expect(j.verdict).toBe('REVIEW');
    expect(j.comment).toMatch(/pipeline wording/);
  });

  it('keeps honesty lines and plain attribution', () => {
    for (const text of [
      "Researcher Martha Molina's report counts 326 religious forced into exile from Nicaragua, EWTN News reported on Dec 15. Watchboard marks it unverified: single source.",
      'A senior US lawmaker said the Senate will investigate the war, The Economic Times reported on Dec 19.',
    ]) expect(pipelineSpeak(text), text).toBeNull();
  });
});

describe('Spanish copy', () => {
  it('does not end a sentence at the "EE." of "EE. UU."', () => {
    const t = 'Legisladores cubanos advirtieron contra una intervención militar de EE. UU. en la isla. La Habana actualizó sus planes.';
    expect(endsWithAbbreviation('una intervención de EE.')).toBe(true);
    expect(endsWithAbbreviation('Fuerzas de las FF.')).toBe(true);
    expect(endsWithAbbreviation('the U.S.')).toBe(true);
    expect(endsWithAbbreviation('se fue.')).toBe(false);
    expect(firstSentence(t)).toBe('Legisladores cubanos advirtieron contra una intervención militar de EE. UU. en la isla.');
    expect(fitWhole(t, 100)).toBe('Legisladores cubanos advirtieron contra una intervención militar de EE. UU. en la isla.');
    expect(fitWhole(t, 80)).not.toMatch(/EE\.$/);
  });

  it('measures a Spanish (Bluesky-only) post against 300, an English one against X\'s 280', () => {
    // 240 characters: over X's 280 once the link (23) and hashtags are added, under Bluesky's 300.
    const long = `Una frase corta. ${'Palabra '.repeat(27).trim()} `.padEnd(239, 'x') + '.';
    expect(long).toHaveLength(240);
    const es = draft({ lang: 'es', text: long, link: 'https://watchboard.dev/es/drc-ebola/', judge: null });
    const en = draft({ lang: 'en', text: long, judge: null });
    expect(judgeEntry(es, { ...ctx, spanish: true }).verdict).toBe('PUBLISH');
    expect(judgeEntry(en, ctx).comment).toMatch(/post is \d+\/280 characters/);
  });
});

describe('findInconsistency: the same lead figures again', () => {
  it('drops the Dec 14 ECDC post that led with the Dec 13 post\'s figures', () => {
    const priors: PriorPost[] = [{
      tracker: 'ebola-outbreak', publishedAt: '2026-12-13T17:36:00Z', lang: 'en',
      text: "DRC Ebola: ECDC's 10 December update counts 12,956 confirmed cases and 6,445 deaths as of 9 December. That is 472 cases and 283 deaths added since 3 December. Ituri holds 8,491 cases and 4,032 deaths.",
    }];
    const dec14 = "ECDC's 10 December figures for the DRC Ebola outbreak: 12,956 cases, 6,445 deaths. Nigeria declared its outbreak over on 7 December after 42 days without a case. A later Africa CDC count of 13,037 is unverified and not recorded.";
    expect(findInconsistency({ tracker: 'ebola-outbreak', text: dec14 }, priors, new Date('2026-12-14T22:00:00Z'))).toMatch(/^leads with the figures of the 2026-12-13 post/);
    expect(findInconsistency({ tracker: 'ebola-outbreak', text: 'Africa CDC now counts 13,210 confirmed cases and 6,512 deaths. ECDC had 12,956 cases.' }, priors, new Date('2026-12-19T12:00:00Z'))).toBeNull();
  });
});
