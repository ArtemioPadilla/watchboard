/**
 * Audit round 2 (#3): the mobile FEED tab of /es/ dashboards showed English
 * event titles with no `lang`. Titles listed English by the payload (or all
 * of them when the page reads the English payload) carry lang="en".
 */
import { describe, it, expect, vi } from 'vitest';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

vi.mock('../../../i18n/useLocale', () => ({ useLocale: () => 'es' }));

const { default: MobileFeedTab } = await import('./MobileFeedTab');

const ev = (id: string, title: string) => ({
  id, title, year: 'Dec 1, 2026', resolvedDate: '2026-12-01', type: 'military', detail: '', sources: [], eraLabel: 'Events',
});
const events = [ev('a', 'Strikes resume near the strait'), ev('b', 'Se reanudan los ataques')];

describe('MobileFeedTab lang (audit round 2, #3)', () => {
  it('marks the events the payload lists as English, not the translated ones', () => {
    const html = renderToStaticMarkup(createElement(MobileFeedTab, {
      heroSubtitle: '', events: events as never, englishFallback: { allEvents: false, eventIds: ['a'], eras: [] },
    }));
    expect(html).toContain('<div class="mtab-event-title" lang="en">Strikes resume near the strait</div>');
    expect(html).toContain('<div class="mtab-event-title">Se reanudan los ataques</div>');
  });
  it('marks every title when the page reads the English payload', () => {
    const html = renderToStaticMarkup(createElement(MobileFeedTab, { heroSubtitle: '', events: events as never, allEnglish: true }));
    expect((html.match(/class="mtab-event-title" lang="en"/g) ?? []).length).toBe(2);
  });
});
