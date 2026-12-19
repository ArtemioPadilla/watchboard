import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { eventPermalink } from '../src/lib/event-slug';
import { buildPrompt, checkEventLink, countXEligible, eventPageUrl, formatArcs, X_TYPES, type TrackerContext } from '../scripts/generate-social-queue';
import type { Arc } from '../src/lib/ontology/arcs';
import type { BudgetData, SocialConfig } from '../scripts/social-types';

const config = JSON.parse(readFileSync('social-config.json', 'utf8')) as SocialConfig;
const budget: BudgetData = { monthlyTarget: 1, currentMonth: '2026-12', spent: 0, tweetsPosted: 0, remaining: 1, ledger: 2 };

const ctx = (slug: string, summary: string | null): TrackerContext => ({
  slug, name: slug, shortName: slug, domain: 'conflict',
  digest: summary ? { date: '2026-12-08', title: 't', summary, sectionsUpdated: ['events'] } : null,
  kpiSnapshot: '', recentEvents: '', contestedClaims: '', staleFigures: '', grounding: '',
});

describe('social queue prompt (AI-10)', () => {
  const prompt = buildPrompt([ctx('haiti-crisis', 'Forces retook the base.'), ctx('quiet', null)], budget, [], config, '2026-12-08');

  it('has no dead rules: memes, fr/pt, "X/Twitter ONLY", utm_source=x', () => {
    expect(prompt).not.toMatch(/meme/i);
    expect(prompt).not.toMatch(/\bfr\|pt\b|en\|es\|fr/);
    expect(prompt).not.toMatch(/X\/Twitter ONLY/);
    expect(prompt).not.toContain('utm_source=x');
    expect(prompt).toContain('"lang": "en"');
    expect(prompt).toContain('Bluesky');
  });

  it('says a deterministic check follows and does not ask the model to score itself', () => {
    expect(prompt).toContain('deterministic checker');
    expect(prompt).not.toMatch(/"score":/);
  });

  it('includes only trackers with real news', () => {
    expect(prompt).toContain('(haiti-crisis)');
    expect(prompt).not.toContain('(quiet)');
  });
});

// 2026-12-15: published by rules, English only, linked to the event, natural copy.
describe('social queue prompt (communications review 2026-12-14)', () => {
  const history = [
    { tweetId: '1', date: '2026-12-07', tracker: 'ebola-outbreak', type: 'breaking' as const, voice: 'analyst' as const, lang: 'en', text: 'Passed 13,000 confirmed cases.', cost: 0, utmClicks: 0, publishedAt: '2026-12-07T08:00:00Z', platform: 'bluesky' as const },
    { tweetId: '2', date: '2026-12-07', tracker: 'ebola-outbreak', type: 'breaking' as const, voice: 'analyst' as const, lang: 'es', text: 'Superó 13,000 casos.', cost: 0, utmClicks: 0, publishedAt: '2026-12-07T08:00:03Z', platform: 'bluesky' as const },
    { tweetId: '3', date: '2026-11-20', tracker: 'old', type: 'digest' as const, voice: 'analyst' as const, lang: 'en', text: 'Old post.', cost: 0, utmClicks: 0, publishedAt: '2026-11-20T08:00:00Z', platform: 'bluesky' as const },
  ];
  const prompt = buildPrompt([ctx('haiti-crisis', 'Forces retook the base.')], budget, history, config, '2026-12-08');

  it('asks for English only and no translations', () => {
    expect(config.languages).toEqual(['en']);
    expect(prompt).toMatch(/English only/);
    expect(prompt).not.toMatch(/Latin American Spanish|Only translate/);
  });

  it('says there is no human review: what fails is dropped', () => {
    expect(prompt).toMatch(/there is no human review/);
    expect(prompt).not.toMatch(/sends the post to a human|needs human eyes/);
  });

  it('asks contested posts to attribute each side and not to adjudicate, one a day', () => {
    expect(prompt).toMatch(/each with its source/);
    expect(prompt).toMatch(/"actually",\s+"false", "debunked"/);
    expect(prompt).toMatch(/At most ONE\s+contested post per day/);
  });

  it('asks for natural dates, no filler, no emoji, whole sentences within the Bluesky budget', () => {
    expect(prompt).toContain('"on Dec 14"');
    expect(prompt).toContain("Russia's response not yet recorded");
    expect(prompt).toMatch(/Do NOT start "text" with an emoji/);
    expect(prompt).toMatch(/FIRST sentence under 180/);
  });

  it('shows the last week of English posts, so it neither repeats nor quietly lowers a figure', () => {
    expect(prompt).toContain('2026-12-07 ebola-outbreak [breaking]: Passed 13,000 confirmed cases.');
    expect(prompt).not.toContain('Superó');
    expect(prompt).not.toContain('Old post.');
  });

  it('links a post about one event to the exact event page it is given', () => {
    expect(prompt).toMatch(/copied exactly from its "\(link: \.\.\.\)"/);
    expect(prompt).not.toMatch(/Format the event ID as a slug/);
  });
});

describe('event links', () => {
  it('builds the canonical page URL the event route builds (resolved date + kebab id + trailing slash)', () => {
    expect(eventPageUrl('ebola-outbreak', { id: 'ebola_tops 10000', year: 'Oct 31, 2026' }, '2026-11-01'))
      .toBe('https://watchboard.dev/ebola-outbreak/events/2026-10-31-ebola-tops-10000/');
    expect(eventPageUrl('x', { id: 'e1', year: 'sometime' }, '2026-11-01')).toBe('https://watchboard.dev/x/events/2026-11-01-e1/');
    expect(eventPageUrl('x', { year: 'Oct 31, 2026' }, '2026-11-01')).toBeNull();
  });

  it('matches the site permalink helper exactly (no hand-built path, no redirect hop)', () => {
    const url = eventPageUrl('gaza-war', { id: 'Talks_Resume', year: 'Dec 14, 2026' }, '2026-12-15')!;
    expect(url).toBe(`https://watchboard.dev${eventPermalink('gaza-war', '2026-12-14', 'Talks_Resume')}`);
    expect(url.endsWith('/')).toBe(true);
  });

  it('keeps a known event page (in canonical form), replaces an unknown one with the dashboard, leaves other links alone', () => {
    const known = new Map([['gaza-war', new Set(['https://watchboard.dev/gaza-war/events/2026-12-14-talks/'])]]);
    expect(checkEventLink('https://watchboard.dev/gaza-war/events/2026-12-14-talks/', 'gaza-war', known, 'https://watchboard.dev'))
      .toBe('https://watchboard.dev/gaza-war/events/2026-12-14-talks/');
    // The model dropped the slash: same page, stored canonical (no 301 per click).
    expect(checkEventLink('https://watchboard.dev/gaza-war/events/2026-12-14-talks', 'gaza-war', known, 'https://watchboard.dev'))
      .toBe('https://watchboard.dev/gaza-war/events/2026-12-14-talks/');
    expect(checkEventLink('https://watchboard.dev/gaza-war/events/2026-12-14-talks/?utm_source=x', 'gaza-war', known, 'https://watchboard.dev'))
      .toBe('https://watchboard.dev/gaza-war/events/2026-12-14-talks/');
    // An older known set without the slash still matches.
    const legacy = new Map([['gaza-war', new Set(['https://watchboard.dev/gaza-war/events/2026-12-14-talks'])]]);
    expect(checkEventLink('https://watchboard.dev/gaza-war/events/2026-12-14-talks/', 'gaza-war', legacy, 'https://watchboard.dev'))
      .toBe('https://watchboard.dev/gaza-war/events/2026-12-14-talks/');
    expect(checkEventLink('https://watchboard.dev/gaza-war/events/2026-12-14-made-up', 'gaza-war', known, 'https://watchboard.dev'))
      .toBe('https://watchboard.dev/gaza-war/');
    expect(checkEventLink('https://watchboard.dev/gaza-war/', 'gaza-war', known, 'https://watchboard.dev')).toBe('https://watchboard.dev/gaza-war/');
  });
});

describe('/social/ writes (SC-01)', () => {
  const src = readFileSync('src/components/islands/SocialCommandCenter.tsx', 'utf8');
  it('never PUTs the queue on screen; writes go through patchQueueFile for the date on screen', () => {
    expect(src).not.toMatch(/method: 'PUT'/);
    expect(src).not.toMatch(/queue-\$\{todayStr\(\)\}|queue-\$\{date\}/);
    expect(src).toMatch(/patchQueueFile[\s\S]{0,200}date: queueDate/);
  });
});

// 2026-12-15: Spanish versions for the separate Spanish Bluesky account.
describe('social queue prompt: Spanish account', () => {
  const contexts = [ctx('mexico', 'Congress passed the judicial reform.'), ctx('iran-conflict', 'Strikes on Isfahan.'), ctx('colombia', null)];

  it('asks for nothing Spanish while the Spanish account is not configured', () => {
    const p = buildPrompt(contexts, budget, [], config, '2026-12-15');
    expect(p).not.toContain('SPANISH ACCOUNT');
    expect(p).toContain('"lang": "en"');
    expect(p).toMatch(/English only/);
  });

  it('with it: Spanish versions of a few entries, LatAm trackers with news first, same figures, own account', () => {
    const p = buildPrompt(contexts, budget, [], config, '2026-12-15', { spanish: true });
    expect(p).toContain('## SPANISH ACCOUNT');
    expect(p).toContain(`at most ${config.spanish!.maxPerDay} of your entries`);
    expect(p).toMatch(/Latin American trackers with news today first: mexico\b/);
    expect(p).not.toMatch(/news today first: [^\n]*colombia/);
    expect(p).toMatch(/same figures/i);
    expect(p).toContain('"lang": "en|es"');
    expect(p).toMatch(/X and the English account never post them/);
  });
});

// ON-12: active story arcs in the prompt.
describe('social queue prompt: story arcs (ON-12)', () => {
  const step = (tracker: string, event: string, date: string, title: string, link?: { kind: 'respondsTo' | 'causes' | 'thread' | 'happening'; to: string }) =>
    ({ tracker, event, date, title, ...(link ? { link } : {}) });
  const arcs: Arc[] = [
    {
      id: 'somalia-conflict/crash', trackers: ['somalia-conflict'], start: '2026-12-11', end: '2026-12-12',
      steps: [
        step('somalia-conflict', 'crash', '2026-12-11', 'Thirteen killed in helicopter crash in Somalia'),
        step('somalia-conflict', 'withdraw', '2026-12-12', 'Uganda to withdraw air crew after helicopter crash', { kind: 'respondsTo', to: 'somalia-conflict/crash' }),
      ],
    },
    {
      id: 'other/a', trackers: ['other'], start: '2026-12-10', end: '2026-12-11',
      steps: [step('other', 'a', '2026-12-10', 'A'), step('other', 'b', '2026-12-11', 'B', { kind: 'thread', to: 'other/a' })],
    },
  ];

  it('lists a tracker\'s arcs oldest step first, with how each step joins the one before', () => {
    expect(formatArcs(arcs, 'somalia-conflict')).toBe(
      'Arc 1, Dec 11 to Dec 12:\n- Dec 11: Thirteen killed in helicopter crash in Somalia\n- Dec 12 (responds to the step before): Uganda to withdraw air crew after helicopter crash',
    );
    expect(formatArcs(arcs, 'other')).toContain('(same story as the step before, no stated cause)');
    expect(formatArcs(arcs, 'nobody')).toBe('');
  });

  it('shows arcs in the tracker block and says a cause may be claimed only where the link says so', () => {
    const withArc = { ...ctx('somalia-conflict', 'Uganda withdraws.'), arcs: formatArcs(arcs, 'somalia-conflict') };
    const prompt = buildPrompt([withArc, ctx('haiti-crisis', 'Forces retook the base.')], budget, [], config, '2026-12-12');
    expect(prompt).toContain('## STORY ARCS');
    expect(prompt).toMatch(/only when its link says "responds to" or "follows from"/);
    expect(prompt).toContain('Active story arcs:\nArc 1, Dec 11 to Dec 12:');
    // A tracker without an arc gets no empty heading.
    expect(prompt.split('Active story arcs:').length).toBe(2);
  });
});

// 2026-12-19 audit: "breaking" posts about week-old events, and X starving
// because the queue became all breaking (X never posts breaking).
describe('social queue prompt: freshness and the mix X can post', () => {
  const prompt = buildPrompt([ctx('haiti-crisis', 'Forces retook the base.')], budget, [], config, '2026-12-19');

  it('limits breaking to the last 24 hours, by the event link\'s date', () => {
    expect(prompt).toMatch(/"breaking" is only for an event that happened less than 24 hours before 2026-12-19's first slot/);
    expect(prompt).toContain("it must link that event's page (a breaking post linking a dashboard is rejected), and the link's date must be 2026-12-19 or the day before");
  });

  it('asks for at least three English entries of the types X posts', () => {
    expect(prompt).toMatch(/at least 3 English entries of type digest, data_viz, contested, cross_tracker/);
    expect(X_TYPES).not.toContain('breaking');
  });

  it('forbids pipeline wording', () => {
    expect(prompt).toMatch(/no "according to an event logged on…", "Watchboard lists…"/);
  });

  it('counts the open English entries X could take (queue-2026-12-18.json had none)', () => {
    // Types and statuses of queue-2026-12-18.json: five English and two Spanish breaking posts.
    const q = [...Array(5).fill({ type: 'breaking', lang: 'en', status: 'posted' }), ...Array(2).fill({ type: 'breaking', lang: 'es', status: 'posted' })];
    expect(countXEligible(q)).toBe(0);
    expect(countXEligible([
      { type: 'digest', lang: 'en', status: 'auto_approved' }, { type: 'contested', lang: 'en', status: 'posted' },
      { type: 'digest', lang: 'es', status: 'auto_approved' }, { type: 'breaking', lang: 'en', status: 'auto_approved' },
      { type: 'cross_tracker', lang: 'en', status: 'dropped' },
    ] as never)).toBe(2);
  });
});
