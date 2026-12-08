import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { buildPrompt, type TrackerContext } from '../scripts/generate-social-queue';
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
    expect(prompt).toContain('"lang": "en|es"');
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

describe('/social/ writes (SC-01)', () => {
  const src = readFileSync('src/components/islands/SocialCommandCenter.tsx', 'utf8');
  it('never PUTs the queue on screen; writes go through patchQueueFile for the date on screen', () => {
    expect(src).not.toMatch(/method: 'PUT'/);
    expect(src).not.toMatch(/queue-\$\{todayStr\(\)\}|queue-\$\{date\}/);
    expect(src).toMatch(/patchQueueFile[\s\S]{0,200}date: queueDate/);
  });
});
