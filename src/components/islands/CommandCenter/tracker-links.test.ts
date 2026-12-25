/**
 * Homepage tracker links (audit 2026-12-19): the homepage HTML had 5 links
 * and none to a tracker; rows, geo leaves and story circles were divs or
 * buttons opened by double-click. Each is now a real <a href> to the
 * dashboard in the page's locale, with no interactive element nested inside.
 */
import { describe, it, expect } from 'vitest';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import FeedRow from './FeedRow';
import GeoAccordion from './GeoAccordion';
import MobileStoryCarousel from './MobileStoryCarousel';
import { LocaleContext } from '../../../i18n/useLocale';
import { isNewTabClick } from '../../../lib/link-click';

const tracker = (slug: string, over: Record<string, unknown> = {}) => ({
  slug,
  name: `${slug} name`,
  shortName: slug.toUpperCase(),
  icon: '*',
  headline: `${slug} headline`,
  domain: 'conflict',
  region: 'global',
  color: '#f00',
  status: 'active',
  temporal: 'live',
  startDate: '2026-01-01',
  mapCenter: { lon: 50, lat: 30 },
  lastUpdated: '2026-12-18T12:00:00Z',
  topKpis: [],
  ...over,
}) as any;

const noop = () => {};

describe('homepage tracker links', () => {
  it('a sidebar row opens through a link to the dashboard, locale prefix kept', () => {
    for (const [locale, href] of [['en', '/gaza-war/'], ['es', '/es/gaza-war/']] as const) {
      const html = renderToStaticMarkup(createElement(FeedRow, {
        tracker: tracker('gaza-war'), isFollowed: false, isCompared: false, isLive: false, isDimmed: false,
        basePath: '/', locale, onSelect: noop, onHover: noop, onToggleFollow: noop, onToggleCompare: noop,
      }));
      const open = /<a href="([^"]+)" class="cc-feed-open"[^>]*>([\s\S]*?)<\/a>/.exec(html);
      expect(open?.[1], locale).toBe(href);
      // No nested interactive element inside the link (A4, #550).
      expect(open?.[2]).not.toMatch(/<(a|button)\b/);
    }
  });

  it('a geo-view leaf is a link in the page locale', () => {
    const html = renderToStaticMarkup(createElement(LocaleContext.Provider, { value: 'es' }, createElement(GeoAccordion, {
      trackers: [tracker('climate-crisis')], basePath: '/', activeTracker: null,
      onSelectTracker: noop, onHoverTracker: noop,
    })));
    expect(html).toMatch(/<a href="\/es\/climate-crisis\/"[^>]*data-tracker-slug="climate-crisis"/);
  });

  it('every story circle is a link in the server HTML, in the locale the parent passes', () => {
    const trackers = [tracker('gaza-war'), tracker('iran-conflict'), tracker('sudan-war')];
    const html = renderToStaticMarkup(createElement(MobileStoryCarousel, { trackers, basePath: '/', locale: 'pt', enabled: false, onToggleFollow: noop, onClose: noop }));
    const circles = [...html.matchAll(/<a class="story-circle" href="([^"]+)"/g)].map((m) => m[1]);
    expect(circles.length).toBe(3);
    for (const href of circles) expect(href).toMatch(/^\/pt\/[a-z-]+\/$/);
  });

  it('a plain click selects; middle, Ctrl, Cmd or Alt click is left to the browser', () => {
    const click = { button: 0, ctrlKey: false, metaKey: false, altKey: false };
    expect(isNewTabClick(click)).toBe(false);
    expect(isNewTabClick({ ...click, button: 1 })).toBe(true);
    expect(isNewTabClick({ ...click, ctrlKey: true })).toBe(true);
    expect(isNewTabClick({ ...click, metaKey: true })).toBe(true);
    expect(isNewTabClick({ ...click, altKey: true })).toBe(true);
  });
});
