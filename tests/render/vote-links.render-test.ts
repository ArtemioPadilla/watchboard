/**
 * Owner decision VT-01 (audit subsistemas.md §3, T-b/T-c/T-e): /vote is linked
 * from the footer and the homepage, and the page sends a voter to the
 * candidate's existing issue once there is one.
 */
import { describe, it, expect, beforeAll, afterEach, vi } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createElement } from 'react';
import { renderToString as renderReact } from 'react-dom/server';
import { experimental_AstroContainer as AstroContainer } from 'astro/container';
import { loadRenderers } from 'astro:container';
import { getContainerRenderer } from '@astrojs/react';
import Footer from '../../src/components/static/Footer.astro';
import Vote from '../../src/pages/vote.astro';
import SidebarPanel from '../../src/components/islands/CommandCenter/SidebarPanel';
import { VOTE_CANDIDATES } from '../../src/lib/vote';

const SITE = 'https://watchboard.dev';
const REPO_ROOT = process.cwd();
let container: AstroContainer;

const render = (component: unknown, p: string, props: Record<string, unknown> = {}) =>
  container.renderToString(component as never, { props, request: new Request(`${SITE}${p}`) });

beforeAll(async () => {
  container = await AstroContainer.create({ renderers: await loadRenderers([getContainerRenderer()]) });
});

afterEach(() => vi.restoreAllMocks());

const meta = { lastUpdated: '2026-12-08T00:00:00Z', footerNote: 'Note' };

describe('footer link to /vote/ (T-e)', () => {
  for (const [p, label] of [['/iran-conflict/', 'Vote'], ['/es/iran-conflict/', 'Votar'], ['/fr/iran-conflict/', 'Voter'], ['/pt/iran-conflict/', 'Votar']] as const) {
    it(`renders it in the page locale on ${p}`, async () => {
      const html = await render(Footer, p, { meta, trackerSlug: 'iran-conflict' });
      const m = html.match(/<a href="\/vote\/" data-footer-link="vote" title="([^"]+)">([^<]+)<\/a>/);
      expect(m?.[2]).toBe(label);
      expect(m?.[1]).toMatch(/trackers/);
    });
  }
});

describe('homepage sidebar footer link to /vote/ (T-e)', () => {
  const props = {
    trackers: [], basePath: '/', activeTracker: null, hoveredTracker: null, followedSlugs: [], compareSlugs: [],
    liveCount: 0, historicalCount: 0, onSelectTracker: () => {}, onHoverTracker: () => {}, onToggleFollow: () => {}, onToggleCompare: () => {},
  };

  it('is in the server-rendered HTML, in English and Spanish', () => {
    expect(renderReact(createElement(SidebarPanel, props))).toMatch(/<a href="\/vote\/"[^>]*data-footer-link="vote"[^>]*>Vote<\/a>/);
    expect(renderReact(createElement(SidebarPanel, { ...props, locale: 'es' }))).toMatch(/<a href="\/vote\/"[^>]*>Votar<\/a>/);
  });
});

describe('/vote/ (T-b, T-c)', () => {
  function withTally(tally: unknown): void {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'vote-page-'));
    fs.mkdirSync(path.join(root, 'public', '_tracker-votes'), { recursive: true });
    fs.writeFileSync(path.join(root, 'public', '_tracker-votes', 'tally.json'), JSON.stringify(tally));
    // Everything else the layout reads from the project root stays real.
    for (const entry of fs.readdirSync(REPO_ROOT)) {
      if (entry !== 'public' && !fs.existsSync(path.join(root, entry))) fs.symlinkSync(path.join(REPO_ROOT, entry), path.join(root, entry));
    }
    for (const entry of fs.readdirSync(path.join(REPO_ROOT, 'public'))) {
      if (entry !== '_tracker-votes') fs.symlinkSync(path.join(REPO_ROOT, 'public', entry), path.join(root, 'public', entry));
    }
    vi.spyOn(process, 'cwd').mockReturnValue(root);
  }

  it('shows the counted votes and links the candidate\'s oldest vote issue', async () => {
    withTally({
      lastUpdated: '2026-12-09T13:30:00.000Z', totalVotes: 3, threshold: 10,
      candidates: [{ slug: 'ecuador', votes: 3, voters: ['a', 'b', 'c'], issues: [601, 640] }],
    });
    const html = await render(Vote, '/vote/');
    expect(html).toContain('3 / 10');
    expect(html).toMatch(/<a class="vote-btn" href="https:\/\/github\.com\/ArtemioPadilla\/watchboard\/issues\/601"[^>]*data-vote-slug="ecuador"/);
    // Every other candidate still opens a pre-filled issue carrying its marker.
    const newIssueLinks = html.match(/issues\/new\?labels=tracker-vote&amp;title=[^"]+vote-slug%3A%20[a-z-]+/g) ?? [];
    expect(newIssueLinks.length).toBe(VOTE_CANDIDATES.length - 1);
  });

  it('with an empty tally every button opens a new issue', async () => {
    withTally({ lastUpdated: '', totalVotes: 0, threshold: 10, candidates: [] });
    const html = await render(Vote, '/vote/');
    expect((html.match(/class="vote-btn"/g) ?? []).length).toBe(VOTE_CANDIDATES.length);
    expect(html).not.toMatch(/vote-btn" href="https:\/\/github\.com\/[^"]+\/issues\/\d/);
  });
});
