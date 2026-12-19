/**
 * Renders the tracker dashboard routes (English and /es/, /fr/, /pt/) with
 * Astro's container API and checks the page weight that review 2026-12 F-01
 * measured in production: /iran-conflict/ was 1.08 MB gzipped and the
 * localized routes 2.7 MB, because the islands received the whole data set
 * as inline props. The full build is 25 minutes; this is the same page HTML
 * (BaseLayout included), minus the postbuild CSP/pagefind passes.
 */
import { describe, it, expect, beforeAll } from 'vitest';
import { gzipSync } from 'node:zlib';
import { experimental_AstroContainer as AstroContainer } from 'astro/container';
import { loadRenderers } from 'astro:container';
import { getContainerRenderer } from '@astrojs/react/container-renderer';
import EnPage from '../../src/pages/[tracker]/index.astro';
import EsPage from '../../src/pages/es/[tracker]/index.astro';
import FrPage from '../../src/pages/fr/[tracker]/index.astro';
import PtPage from '../../src/pages/pt/[tracker]/index.astro';
import { loadTrackerConfig } from '../../src/lib/tracker-registry';
import { LATEST_EVENTS_LIMIT } from '../../src/lib/latest-events';
import { neighbourEvidence, pageGraph, trackerActors, trackerSharedHappenings } from '../../src/lib/ontology/page-graph';
import { entityPath, hasEntityPage } from '../../src/lib/ontology/entity-path';
import { eventToSlug } from '../../src/lib/event-slug';

const SITE = 'https://watchboard.dev';
const SLUG = 'iran-conflict';
const BUDGET_GZ = 300 * 1024;

const ROUTES = [
  { locale: 'en', prefix: '', Page: EnPage },
  { locale: 'es', prefix: 'es/', Page: EsPage },
  { locale: 'fr', prefix: 'fr/', Page: FrPage },
  { locale: 'pt', prefix: 'pt/', Page: PtPage },
] as const;

let container: AstroContainer;
const html = new Map<string, string>();
/** Astro adds scoped-style attributes to every element; drop them. */
const clean = (page: string) => page.replace(/ data-astro-cid-\w+/g, '');
const escapeHtml = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');

/** `component-url` file stem → decoded `props` attribute of each island. */
function islands(page: string): { name: string; props: string }[] {
  const out: { name: string; props: string }[] = [];
  for (const m of page.matchAll(/<astro-island\b[^>]*>/g)) {
    const tag = m[0];
    const url = /component-url="([^"]*)"/.exec(tag)?.[1] ?? '';
    const props = /\bprops="([^"]*)"/.exec(tag)?.[1] ?? '';
    const name = url.split('/').pop()!.replace(/\.(tsx|jsx|js)$/, '').split('.')[0];
    out.push({ name, props: props.replace(/&quot;/g, '"').replace(/&amp;/g, '&') });
  }
  return out;
}

beforeAll(async () => {
  container = await AstroContainer.create({ renderers: await loadRenderers([getContainerRenderer()]) });
  const config = loadTrackerConfig(SLUG);
  for (const { locale, prefix, Page } of ROUTES) {
    html.set(locale, await container.renderToString(Page, {
      props: { config },
      params: { tracker: SLUG },
      request: new Request(`${SITE}/${prefix}${SLUG}/`),
    }));
  }
}, 120_000);

describe(`/${SLUG}/ in every locale`, () => {
  for (const { locale } of ROUTES) {
    it(`${locale}: HTML is under 300 KB gzipped`, () => {
      const page = html.get(locale)!;
      const gz = gzipSync(page).length;
      console.log(`${locale}: ${page.length} B raw, ${gz} B gz`);
      expect(gz).toBeLessThan(BUDGET_GZ);
    });

    it(`${locale}: islands get loaders and a data URL, not the data set`, () => {
      const page = html.get(locale)!;
      const byName = new Map(islands(page).map(i => [i.name, i.props]));
      // The pre-F-01 localized fork inlined these two (5.1 MB and 2.6 MB).
      expect(byName.has('MobileTabShell')).toBe(false);
      expect(byName.has('IntelMap')).toBe(false);
      expect(byName.has('TimelineSection')).toBe(false);
      for (const loader of ['MobileTabShellLoader', 'IntelMapLoader', 'TimelineSectionLoader']) {
        expect(byName.get(loader), loader).toMatch(/"dataUrl":\[0,"\/api\/data\/[^"]*iran-conflict\.json"\]/);
      }
      const latest = byName.get('LatestEvents')!;
      const ids = latest.match(/"resolvedDate":/g) ?? [];
      expect(ids.length).toBeGreaterThan(0);
      expect(ids.length).toBeLessThanOrEqual(LATEST_EVENTS_LIMIT);
    });
  }

  it('lists the typed related trackers with their relation, in the page locale (ON-02)', () => {
    const heading = { en: 'Related trackers', es: 'Trackers relacionados', fr: 'Dossiers liés', pt: 'Rastreadores relacionados' };
    const context = { en: 'Context', es: 'Contexto', fr: 'Contexte', pt: 'Contexto' };
    const related = loadTrackerConfig(SLUG)!.related ?? [];
    expect(related.length).toBeGreaterThan(0);
    for (const { locale, prefix } of ROUTES) {
      const page = html.get(locale)!;
      const block = /<section class="related-trackers[^>]*>[\s\S]*?<\/section>/.exec(page)?.[0] ?? '';
      expect(block, locale).toContain(heading[locale]);
      expect(block, locale).toContain(`href="/${prefix}peace-processes/"`);
      expect(block, locale).toMatch(new RegExp(`data-relation="context"[^>]*>[\\s\\S]*?${context[locale]}`));
    }
  });

  it('gives each related tracker the evidence from the graph (ON-09)', () => {
    const evidence = neighbourEvidence(pageGraph(), SLUG);
    const words = { en: 'articles in common', es: 'artículos en común', fr: 'articles en commun', pt: 'artigos em comum' };
    for (const { locale } of ROUTES) {
      const block = clean(/<section class="related-trackers[^>]*>[\s\S]*?<\/section>/.exec(html.get(locale)!)?.[0] ?? '');
      const yemen = evidence.get('yemen-conflict');
      expect(yemen?.sharedArticles, 'iran-conflict ↔ yemen-conflict evidence').toBeGreaterThan(1);
      expect(block, locale).toMatch(
        new RegExp(`href="[^"]*yemen-conflict/"[^>]*data-relation="parallel"[\\s\\S]*?<span class="related-evidence">${yemen!.sharedArticles} ${words[locale]}`),
      );
    }
  });

  it('shows key actors and shared happenings in the page locale (ON-09)', () => {
    const heading = {
      en: ['Key actors', 'Shared with other trackers', 'Also in'],
      es: ['Actores clave', 'Compartido con otros trackers', 'También en'],
      fr: ['Acteurs clés', 'Partagé avec d’autres dossiers', 'Également dans'],
      pt: ['Atores-chave', 'Compartilhado com outros rastreadores', 'Também em'],
    };
    const graph = pageGraph();
    const shared = trackerSharedHappenings(graph, SLUG);
    expect(shared.length).toBe(5);
    for (const { locale, prefix } of ROUTES) {
      const page = clean(html.get(locale)!);
      const actors = /<section class="key-actors"[\s\S]*?<\/section>/.exec(page)?.[0] ?? '';
      expect(actors, locale).toContain(heading[locale][0]);
      for (const a of trackerActors(graph, SLUG, locale)) {
        expect(actors, `${locale} ${a.id}`).toContain(`data-entity-id="${a.id}" data-kind="${a.kind}"`);
        if (hasEntityPage(a.id)) expect(actors, `${locale} ${a.id} link`).toContain(`href="${entityPath(a.id, locale)}"`);
        expect(actors, `${locale} ${a.id}`).toContain(`>${escapeHtml(a.label)}</${hasEntityPage(a.id) ? 'a' : 'span'}>`);
      }
      const block = /<section class="shared-happenings"[\s\S]*?<\/section>/.exec(page)?.[0] ?? '';
      expect(block, locale).toContain(heading[locale][1]);
      expect(block, locale).toContain(`${heading[locale][2]}:`);
      for (const h of shared) {
        // This tracker's own event page (English only) and the other trackers' dashboards in the page locale.
        expect(block, `${locale} ${h.id}`).toContain(`href="/${SLUG}/events/${eventToSlug(h.date, h.event)}/"`);
        for (const o of h.others) expect(block, `${locale} ${h.id}`).toContain(`href="/${prefix}${o.slug}/"`);
      }
    }
    // Spanish/Portuguese dates in their word order, and the English link marked as such.
    expect(clean(html.get('es')!)).toMatch(/class="shared-date">\d{1,2} [a-z]+ \d{4}</);
    expect(clean(html.get('es')!)).toMatch(/hreflang="en" class="shared-title"/);
  });

  it('the H1 names the tracker and holds no AI badge (audit 2026-12-19)', () => {
    const name = loadTrackerConfig(SLUG)!.shortName;
    for (const { locale } of ROUTES) {
      const page = clean(html.get(locale)!);
      const h1s = [...page.matchAll(/<h1\b[^>]*>([\s\S]*?)<\/h1>/g)].map((m) => m[1]);
      const hero = h1s.find((h) => h.includes('hero-kpi-tracker')) ?? '';
      expect(hero, locale).toContain(escapeHtml(name));
      expect(hero, locale).not.toContain('provenance-badge');
      // The badge is still on the page, next to the heading.
      expect(page, locale).toMatch(/<\/h1>\s*<a[^>]*class="provenance-badge/);
    }
  });

  it('localized routes render in their language', () => {
    expect(html.get('es')).toMatch(/<html lang="es"/);
    expect(html.get('es')).toContain('Panel de Inteligencia');
    expect(html.get('fr')).toMatch(/<html lang="fr"/);
    expect(html.get('pt')).toMatch(/<html lang="pt"/);
    // #548's trust links survive the move into TrackerDashboard.astro.
    for (const { locale } of ROUTES) {
      const page = html.get(locale)!;
      expect(page, `${locale} badge`).toMatch(/class="provenance-badge[^"]*"[^>]*href="[^"]*\/methodology\/"|href="[^"]*\/methodology\/"[^>]*class="provenance-badge/);
      expect(page, `${locale} footer`).toContain('data-footer-link="methodology"');
      expect(page, `${locale} footer`).toContain('data-footer-link="corrections"');
    }
    // Section anchors the header links to exist in every locale.
    for (const { locale } of ROUTES) {
      for (const id of ['events', 'timeline']) {
        expect(html.get(locale), `${locale} #${id}`).toContain(`id="${id}"`);
      }
    }
  });
});

// A frozen tracker (scripts/lib/freezer.ts) is still active and built, but
// nothing updates it automatically: the header must not say ACTIVE with a
// live dot, and the FAQ must not promise daily updates.
describe('a frozen tracker says it is paused', () => {
  const FROZEN_SLUG = 'fusion-energy';
  const pages = new Map<string, string>();

  beforeAll(async () => {
    // The marker is set here, not read from the data: a real thaw must not
    // break this test.
    const config = { ...loadTrackerConfig(FROZEN_SLUG)!, frozen: { since: '2026-12-15', reason: 'Prune: test' } };
    for (const { locale, prefix, Page } of ROUTES.filter(r => r.locale === 'en' || r.locale === 'es')) {
      pages.set(locale, await container.renderToString(Page, {
        props: { config },
        params: { tracker: FROZEN_SLUG },
        request: new Request(`${SITE}/${prefix}${FROZEN_SLUG}/`),
      }));
    }
  }, 120_000);

  it('labels the header PAUSED with the reason as tooltip, without the live dot', () => {
    // Astro adds scoped-style attributes to every element; drop them.
    const header = (p: string) => (/<header class="site-header"[\s\S]*?<\/header>/.exec(p)?.[0] ?? '').replace(/ data-astro-cid-\w+/g, '');
    const en = header(pages.get('en')!);
    expect(en).toContain('<strong>PAUSED SCIENCE</strong>');
    expect(en).toContain('title="Automatic updates paused since 15 December 2026 because this story went quiet. They resume on their own when new reporting appears."');
    expect(en).not.toContain('live-dot');
    expect(header(pages.get('es')!)).toContain('<strong>EN PAUSA CIENCIA</strong>');
    // The live tracker keeps its dot.
    expect(header(html.get('en')!)).toContain('live-dot');
    expect(header(html.get('en')!)).toContain('ACTIVE');
  });

  it('does not promise daily updates in the FAQ', () => {
    const en = pages.get('en')!;
    expect(en).not.toContain('with daily updates adding new developments');
    expect(en).toContain('They resume on their own when new reporting appears.');
  });
});
