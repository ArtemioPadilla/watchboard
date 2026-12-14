/**
 * The weekly newsletter issue (scripts/newsletter/issue.ts + build.ts), built
 * from the fixture repo in tests/fixtures/newsletter with no model: hollow
 * digests left out, drafts left out, the AI label and the one-click
 * unsubscribe in every issue, Spanish only when the translation is current.
 */
import { describe, it, expect } from 'vitest';
import path from 'node:path';
import { buildAllIssues, loadCorrectionsFile, loadIssueTrackers, parseNow } from '../scripts/newsletter/build';
import { buildIssue, issueProblems, withUtm } from '../scripts/newsletter/issue';
import { disclosureLabel } from '../src/lib/ai-disclosure';
import { NEWSLETTER_DOMAINS, RESEND_UNSUBSCRIBE_PLACEHOLDER } from '../src/lib/newsletter';
import { DomainSchema } from '../src/lib/tracker-config';

const FIXTURE = path.resolve(__dirname, 'fixtures/newsletter');
const NOW = parseNow('2026-12-13');
const ADDRESS = 'Watchboard, PO Box 123, Mexico City';

function load() {
  const trackers = loadIssueTrackers(FIXTURE, NOW);
  const corrections = loadCorrectionsFile(FIXTURE);
  return { trackers, corrections };
}

describe('newsletter topics', () => {
  it('the domain list is the tracker DomainSchema, in order', () => {
    expect([...NEWSLETTER_DOMAINS]).toEqual(DomainSchema.options);
  });
});

describe('weekly issue — overview, English', () => {
  const { trackers, corrections } = load();
  const issue = buildIssue(trackers, { now: NOW, locale: 'en', topic: 'overview', corrections, postalAddress: ADDRESS })!;

  it('covers the week Sunday to Sunday-6 and has a stable broadcast name', () => {
    expect(issue.from).toBe('2026-12-07');
    expect(issue.to).toBe('2026-12-13');
    expect(issue.name).toBe('watchboard-weekly-2026-12-13-en-overview');
  });

  it('leaves out hollow digests and draft trackers', () => {
    const slugs = issue.rows.map((r) => r.slug);
    expect(slugs).not.toContain('gamma-quiet');
    expect(slugs).not.toContain('delta-draft');
    expect(issue.html).not.toContain('Gamma Quiet');
    expect(issue.text).not.toMatch(/No new events found/);
    expect(slugs.sort()).toEqual(['alpha-war', 'beta-quake']);
  });

  it('ranks by the activity index (the busier tracker first)', () => {
    expect(issue.rows[0].slug).toBe('alpha-war');
  });

  it('drops "nothing found" sentences from the text it quotes', () => {
    const alpha = issue.rows.find((r) => r.slug === 'alpha-war')!;
    expect(alpha.date).toBe('2026-12-12');
    expect(alpha.text).toBe('Negotiators met in Geneva for a second round of ceasefire talks.');
  });

  it('carries the AI label, the one-click unsubscribe and the postal address in html and text', () => {
    for (const body of [issue.html, issue.text]) {
      expect(body).toContain(disclosureLabel('ai', 'en'));
      expect(body).toContain(RESEND_UNSUBSCRIBE_PLACEHOLDER);
      expect(body).toContain(ADDRESS);
      expect(body).toContain('https://watchboard.dev/methodology/');
      expect(body).toContain('https://watchboard.dev/privacy/');
    }
    expect(issueProblems(issue)).toEqual([]);
  });

  it('tags every link to the site with utm_source=newsletter&utm_medium=email', () => {
    const hrefs = [...issue.html.matchAll(/href="([^"]+)"/g)].map((m) => m[1].replace(/&amp;/g, '&'));
    const siteLinks = hrefs.filter((h) => h.startsWith('https://watchboard.dev/') && !/\/(methodology|privacy)\/$/.test(h));
    expect(siteLinks.length).toBeGreaterThan(3);
    for (const h of siteLinks) {
      expect(h).toContain('utm_source=newsletter');
      expect(h).toContain('utm_medium=email');
      expect(h).toContain('utm_campaign=weekly-2026-12-13');
    }
  });

  it('lists only KPIs that moved and were re-verified within 7 days', () => {
    expect(issue.kpiLines).toEqual(['Alpha War — Deaths: 1,212 (+12 7d)']);
  });

  it('lists the corrections of the week only', () => {
    expect(issue.corrections).toEqual(['2026-12-09: The casualty figure now matches the UN count.']);
  });

  it('keeps decimals inside a sentence ("5.1" is not a sentence end)', () => {
    const beta = issue.rows.find((r) => r.slug === 'beta-quake')!;
    expect(beta.text).toMatch(/^A magnitude 5\.1 aftershock struck near the coast/);
  });

  it('escapes digest text in the html', () => {
    expect(issue.html).toContain('reported &lt;3&gt; new collapses &amp; no deaths');
    expect(issue.html).not.toContain('<3>');
  });
});

describe('weekly issue — Spanish', () => {
  const { trackers, corrections } = load();
  const issue = buildIssue(trackers, { now: NOW, locale: 'es', topic: 'overview', corrections, postalAddress: ADDRESS })!;

  it('uses a current data-es digest and marks English fallbacks "(en inglés)"', () => {
    const alpha = issue.rows.find((r) => r.slug === 'alpha-war')!;
    expect(alpha.translated).toBe(true);
    expect(alpha.text).toMatch(/^Los negociadores se reunieron en Ginebra/);
    expect(alpha.url).toContain('https://watchboard.dev/es/alpha-war/');
    const beta = issue.rows.find((r) => r.slug === 'beta-quake')!;
    // data-es/meta.json is from April: the translation is stale, so English.
    expect(beta.translated).toBe(false);
    expect(issue.text).toContain('Beta Quake (2026-12-11) (en inglés)');
  });

  it('carries the Spanish AI label, links and unsubscribe', () => {
    for (const body of [issue.html, issue.text]) {
      expect(body).toContain(disclosureLabel('ai', 'es'));
      expect(body).toContain('https://watchboard.dev/es/methodology/');
      expect(body).toContain('https://watchboard.dev/es/privacidad/');
      expect(body).toContain(RESEND_UNSUBSCRIBE_PLACEHOLDER);
    }
    expect(issue.subject).toBe('Watchboard semanal · del 2026-12-07 al 2026-12-13');
    expect(issue.kpiLines).toEqual(['Alpha War — Muertes: 1.212 (+12 7d)']);
    expect(issue.corrections).toEqual(['2026-12-09: La cifra de víctimas ahora coincide con el conteo de la ONU.']);
  });
});

describe('weekly issue — topics', () => {
  const { trackers, corrections } = load();

  it('a domain issue holds only that domain', () => {
    const conflict = buildIssue(trackers, { now: NOW, locale: 'en', topic: 'conflict', corrections })!;
    expect(conflict.rows.map((r) => r.slug)).toEqual(['alpha-war']);
    expect(conflict.subject).toMatch(/^Watchboard Weekly · Conflict · /);
    const disaster = buildIssue(trackers, { now: NOW, locale: 'en', topic: 'disaster', corrections })!;
    expect(disaster.rows.map((r) => r.slug)).toEqual(['beta-quake']);
    expect(disaster.corrections).toEqual([]);
  });

  it('a topic with no news that week builds no issue at all', () => {
    expect(buildIssue(trackers, { now: NOW, locale: 'en', topic: 'science', corrections })).toBeNull();
    // gamma-quiet is conflict but hollow: with alpha-war gone, conflict is empty.
    const onlyQuiet = trackers.filter((t) => t.slug === 'gamma-quiet');
    expect(buildIssue(onlyQuiet, { now: NOW, locale: 'en', topic: 'conflict' })).toBeNull();
  });

  it('builds every locale × topic that has news, and only those', () => {
    const issues = buildAllIssues(trackers, { now: NOW, corrections, postalAddress: ADDRESS });
    expect(issues.map((i) => i.name).sort()).toEqual([
      'watchboard-weekly-2026-12-13-en-conflict',
      'watchboard-weekly-2026-12-13-en-disaster',
      'watchboard-weekly-2026-12-13-en-overview',
      'watchboard-weekly-2026-12-13-es-conflict',
      'watchboard-weekly-2026-12-13-es-disaster',
      'watchboard-weekly-2026-12-13-es-overview',
    ]);
    for (const i of issues) expect(issueProblems(i)).toEqual([]);
  });

  it('a week of hollow digests only produces nothing', () => {
    const later = parseNow('2027-01-31');
    expect(buildAllIssues(trackers, { now: later, corrections })).toEqual([]);
  });
});

describe('issue checks', () => {
  it('flag an issue that lost its unsubscribe link or its AI label', () => {
    const { trackers } = load();
    const issue = buildIssue(trackers, { now: NOW, locale: 'en', topic: 'overview' })!;
    const broken = {
      ...issue,
      html: issue.html.replaceAll(RESEND_UNSUBSCRIBE_PLACEHOLDER, '#'),
      text: issue.text.replaceAll(disclosureLabel('ai', 'en'), ''),
    };
    expect(issueProblems(broken)).toEqual(['html: no one-click unsubscribe link', 'text: no AI label']);
  });

  it('withUtm keeps existing query parameters', () => {
    expect(withUtm('https://watchboard.dev/x/?a=1', 'c')).toBe(
      'https://watchboard.dev/x/?a=1&utm_source=newsletter&utm_medium=email&utm_campaign=c',
    );
  });
});
