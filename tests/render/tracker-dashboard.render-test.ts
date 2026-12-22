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
import { loadTrackerData } from '../../src/lib/data';
import { flattenTimelineEvents } from '../../src/lib/timeline-utils';
import { selectLatestEvents } from '../../src/lib/latest-events';
import HeroKpiCombo from '../../src/components/static/HeroKpiCombo.astro';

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
      // The screen-reader ": " stays out of Pagefind result titles (round 2, #8).
      expect(hero, locale).toContain('<span class="sr-only" data-pagefind-ignore>: </span>');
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

// WCAG 3.1.2: a localized page serves English data wherever the translation
// is not current (locale-data.ts), and that text must say it is English, or a
// screen reader reads it with Spanish phonetics and a page translator skips it.
// Only the English fallback is marked: translated text, and the English page,
// carry no `lang="en"`.
describe('English fallback text on localized pages carries lang="en"', () => {
  const config = () => loadTrackerConfig(SLUG)!;
  const heroH1 = (page: string) =>
    [...clean(page).matchAll(/<h1\b[^>]*>([\s\S]*?)<\/h1>/g)].map((m) => m[1]).find((h) => h.includes('hero-kpi-tracker')) ?? '';
  const kpiLabels = (page: string) => [...clean(page).matchAll(/<span class="hero-kpi-label"( lang="en")?>/g)].map((m) => Boolean(m[1]));
  const latestProps = (page: string) => islands(page).find((i) => i.name === 'LatestEvents')!.props;

  it('lists exactly the events served from the English files, which are the English text', () => {
    const en = loadTrackerData(SLUG, config().eraLabel);
    expect(en.englishFallback).toBeUndefined();
    const enEvents = new Map(flattenTimelineEvents(en.timeline).map((e) => [e.id, JSON.stringify(e)]));
    let marked = 0;
    let translated = 0;
    for (const { locale } of ROUTES.filter((r) => r.locale !== 'en')) {
      const data = loadTrackerData(SLUG, config().eraLabel, locale);
      const ids = new Set(data.englishFallback!.eventIds);
      for (const ev of flattenTimelineEvents(data.timeline)) {
        if (ids.has(ev.id)) {
          marked++;
          expect(JSON.stringify(ev), `${locale} ${ev.id}`).toBe(enEvents.get(ev.id));
        } else {
          translated++;
        }
      }
    }
    console.log(`fallback events marked: ${marked}, served translated: ${translated}`);
    expect(marked + translated).toBeGreaterThan(0);
  });

  for (const { locale } of ROUTES) {
    it(`${locale}: hero headline, operation name, KPI labels and latest events carry lang="en" only when English`, () => {
      const page = html.get(locale)!;
      const data = loadTrackerData(SLUG, config().eraLabel, locale === 'en' ? undefined : locale);
      const fb = data.englishFallback ?? { meta: false, kpis: false, eventIds: [], eras: [] };
      const h1 = heroH1(page);
      if (fb.meta) expect(h1, locale).toContain('<span lang="en">');
      else expect(h1, locale).not.toContain('lang="en"');
      const header = clean(/<header class="site-header"[\s\S]*?<\/header>/.exec(page)?.[0] ?? '');
      expect(header.includes(`&mdash; <span lang="en">`), `${locale} header`).toBe(fb.meta);

      const labels = kpiLabels(page);
      expect(labels.length).toBeGreaterThan(0);
      expect(labels.every((l) => l === fb.kpis), locale).toBe(true);

      const ids = new Set(fb.eventIds);
      const latest = selectLatestEvents(flattenTimelineEvents(data.timeline));
      const expectedMarks = latest.filter((e) => ids.has(e.id)).length;
      expect((latestProps(page).match(/"lang":\[0,"en"\]/g) ?? []).length, locale).toBe(expectedMarks);
      if (locale === 'en') expect(page).not.toMatch(/class="(hero-kpi-label|shared-title)"[^>]*lang="en"/);
    });
  }

  // The translated path, pinned on the component: today's data may serve
  // every file of iran-conflict in English.
  it('a translated headline and KPI labels carry no lang; English ones do', async () => {
    const meta = { dateline: 'x', heroHeadline: 'Titular traducido', heroSubtitle: '' };
    const kpis = [{ id: 'a', label: 'Víctimas', value: '10', color: 'red', source: 's', contested: false }];
    const render = async (props: Record<string, unknown>) =>
      clean(await container.renderToString(HeroKpiCombo, { props: { meta, kpis, trackerName: 'T', ...props } }));
    const translated = await render({ locale: 'es' });
    expect(translated).not.toContain('lang="en"');
    expect(translated).toContain('<span class="hero-kpi-label">Víctimas</span>');
    const english = await render({ locale: 'es', englishMeta: true, englishKpis: true });
    expect(english).toContain('<span lang="en">Titular traducido</span>');
    expect(english).toContain('<span class="hero-kpi-label" lang="en">Víctimas</span>');
    // An English page never marks, whatever it is told.
    expect(await render({ locale: 'en', englishMeta: true, englishKpis: true })).not.toContain('lang="en"');
  });

  it('the timeline gets the English list, or is told its whole payload is English', () => {
    for (const { locale } of ROUTES) {
      const props = islands(html.get(locale)!).find((i) => i.name === 'TimelineSectionLoader')!.props;
      const url = /"dataUrl":\[0,"([^"]*)"\]/.exec(props)![1];
      const englishPayload = locale !== 'en' && !url.includes(`/api/data/${locale}/`);
      expect(props, locale).toContain(`"allEnglish":[0,${englishPayload}]`);
    }
  });
});

// Audit round 2 (#3): most trackers translate only meta, KPIs, events and
// digests, so the casualty table, economic grid, claims, political cards and
// military lists of /es/iran-conflict/ were 134 visible English blocks with
// no `lang`. Each whole-file section is marked when its file was served in
// English, never when a translation was served.
const VOID = new Set(['area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link', 'meta', 'source', 'track', 'wbr']);
const EN_WORDS = /\b(the|and|was|were|with|from|that|which|has|have|after|into|against|said|killed|announced)\b/gi;
const ES_WORDS = /\b(el|los|las|del|que|con|una|por|para|fue|tras|según|también)\b/gi;

/** Text nodes of ≥ 40 characters that read as English, with the nearest `lang` above them. */
function englishBlocks(page: string): { text: string; lang: string | undefined }[] {
  const out: { text: string; lang: string | undefined }[] = [];
  const stack: { tag: string; lang: string | undefined }[] = [];
  const body = page.slice(page.indexOf('<body'));
  const re = /<!--[\s\S]*?-->|<(script|style|template)\b[\s\S]*?<\/\1>|<\/([a-zA-Z][\w-]*)\s*>|<([a-zA-Z][\w-]*)((?:[^>"']|"[^"]*"|'[^']*')*)>|([^<]+)/g;
  for (const m of body.matchAll(re)) {
    if (m[2]) {
      const i = stack.map((e) => e.tag).lastIndexOf(m[2].toLowerCase());
      if (i >= 0) stack.length = i;
    } else if (m[3]) {
      const tag = m[3].toLowerCase();
      const lang = /\slang="([^"]*)"/.exec(m[4])?.[1];
      if (!VOID.has(tag) && !m[4].trimEnd().endsWith('/')) stack.push({ tag, lang });
    } else if (m[5]) {
      const text = m[5].replace(/&[a-z#0-9]+;/gi, ' ').replace(/\s+/g, ' ').trim();
      if (text.length < 40) continue;
      const en = (text.match(EN_WORDS) ?? []).length;
      const es = (text.match(ES_WORDS) ?? []).length;
      if (en >= 3 && en > es * 2) out.push({ text, lang: [...stack].reverse().find((e) => e.lang)?.lang });
    }
  }
  return out;
}

describe('whole-file sections served in English carry lang="en" (audit round 2, #3)', () => {
  const config = () => loadTrackerConfig(SLUG)!;
  const SECTIONS = [
    { key: 'casualties', open: /<tbody\b([^>]*)>/ },
    { key: 'econ', open: /<div class="econ-grid"([^>]*)>/ },
    // claims and political: marked per text since round 3 (text-lang.ts), so
    // the first role stands for the section (a quote shows only with a source).
    { key: 'claims', open: /<span class="claim-question-text"([^>]*)>/ },
    { key: 'political', open: /<div class="pol-role"([^>]*)>/ },
    { key: 'strikeTargets', open: /<ul class="strike-list"([^>]*)>/ },
  ] as const;

  for (const { locale } of ROUTES) {
    it(`${locale}: each section is marked exactly when its file was English`, () => {
      const page = clean(html.get(locale)!);
      const data = loadTrackerData(SLUG, config().eraLabel, locale === 'en' ? undefined : locale);
      const sections = data.englishFallback?.sections ?? {};
      for (const { key, open } of SECTIONS) {
        const attrs = open.exec(page)?.[1];
        expect(attrs, `${locale} ${key} rendered`).toBeDefined();
        expect(/lang="en"/.test(attrs!), `${locale} ${key}`).toBe(Boolean(sections[key]));
      }
      if (locale !== 'en') expect(Object.values(sections).some(Boolean), `${locale}: today every section file of ${SLUG} is English`).toBe(true);
    });
  }

  it('/es/: no English block of text is left without lang (the audit counted 134)', () => {
    const blocks = englishBlocks(html.get('es')!);
    const unmarked = blocks.filter((b) => !b.lang?.startsWith('en'));
    console.log(`/es/${SLUG}/: English blocks ${blocks.length}, unmarked ${unmarked.length}`, unmarked.slice(0, 5).map((b) => b.text.slice(0, 80)));
    expect(blocks.length).toBeGreaterThan(20);
    expect(unmarked).toEqual([]);
  });

  it('the English page marks nothing', () => {
    expect(englishBlocks(html.get('en')!).filter((b) => b.lang === 'en')).toEqual([]);
  });

  it('a translated section is not marked; an English one is, text by text', async () => {
    const claims = [{ question: 'Who struck first at the border crossing?', sideA: { label: 'A', text: 'One side says the army fired first.' }, sideB: { label: 'B', text: 'The other side denies it.' }, resolution: 'Unresolved' }];
    const ClaimsMatrix = (await import('../../src/components/static/ClaimsMatrix.astro')).default;
    const translated = clean(await container.renderToString(ClaimsMatrix, { props: { claims, locale: 'es' } }));
    expect(translated).not.toMatch(/lang="en"/);
    const english = clean(await container.renderToString(ClaimsMatrix, { props: { claims, locale: 'es', english: true } }));
    expect(english).toMatch(/<span class="claim-question-text" lang="en">Who struck first/);
    expect(english).toMatch(/<div class="claim-side-text" lang="en">One side says/);
    // The labels around the data are the page's own language.
    expect(english).toMatch(/Postura A:/);
    expect(english).toMatch(/Sin fuente enlazada/);
    const enPage = clean(await container.renderToString(ClaimsMatrix, { props: { claims, locale: 'en', english: true } }));
    expect(enPage).not.toMatch(/lang="/);
  });

  it('a Spanish quote in the English file is not declared English (audit round 3, SEO #11a)', async () => {
    const political = [{ name: 'Clara Brugada', role: 'Jefa de Gobierno de la Ciudad de México', initial: 'C', avatar: 'other', quote: 'No vamos a permitir que la violencia se imponga sobre la ley en la Ciudad de México.', quoteSource: { name: 'La Jornada', url: 'https://www.jornada.com.mx/x', date: '2026-12-01', tier: 2 } }];
    const PoliticalGrid = (await import('../../src/components/static/PoliticalGrid.astro')).default;
    const es = clean(await container.renderToString(PoliticalGrid, { props: { political, locale: 'es', english: true } }));
    expect(es).toMatch(/<blockquote class="pol-quote" cite="https:\/\/www\.jornada\.com\.mx\/x">No vamos/);
    expect(es).not.toMatch(/lang="en"/);
    const fr = clean(await container.renderToString(PoliticalGrid, { props: { political, locale: 'fr', english: true } }));
    expect(fr).toMatch(/<blockquote class="pol-quote" cite="[^"]*" lang="es">No vamos/);
    // Without its source the words are not on the page at all (plan 0.2).
    const bare = clean(await container.renderToString(PoliticalGrid, { props: { political: [{ ...political[0], quoteSource: undefined }], locale: 'es' } }));
    expect(bare).toMatch(/Clara Brugada/);
    expect(bare).not.toMatch(/No vamos/);
  });

  it('every casualty and economy row carries its date, highlighted once old on an open topic (plan 0.3)', async () => {
    const old = { id: 'civilians', category: 'Civilians', killed: '10', injured: '5', source: 'OHCHR', tier: 1, contested: 'no', note: '', lastUpdated: '2026-03-04' };
    const CasualtyTable = (await import('../../src/components/static/CasualtyTable.astro')).default;
    const open = clean(await container.renderToString(CasualtyTable, { props: { casualties: [old], locale: 'es', english: true, live: true } }));
    expect(open).toMatch(/<td class="row-date old" lang="es">4 mar 2026<\/td>/);
    expect(open).toMatch(/<th>Fecha<\/th>/);
    expect(clean(await container.renderToString(CasualtyTable, { props: { casualties: [old] } }))).toMatch(/<td class="row-date">Mar 4, 2026<\/td>/);
    const EconGrid = (await import('../../src/components/static/EconGrid.astro')).default;
    const econ = [{ id: 'oil', label: 'Brent', value: '$80', change: '+1', direction: 'up', color: 'red', source: 'EIA', lastUpdated: '2026-03-04' }];
    expect(clean(await container.renderToString(EconGrid, { props: { econ, locale: 'es', live: true } }))).toMatch(/<span class="row-date old">al 4 mar 2026<\/span>/);
  });

  it('a closed topic is not called outdated (plan 0.3)', async () => {
    const Header = (await import('../../src/components/static/Header.astro')).default;
    const meta = { operationName: 'Test', lastUpdated: '2026-03-04T10:00:00Z' };
    const render = (closed: boolean) => container.renderToString(Header, { props: { meta, navSections: [], trackerSlug: SLUG, locale: 'es', closed } });
    expect(clean(await render(true))).toMatch(/Revisado el 4 mar 2026/);
    expect(clean(await render(false))).not.toMatch(/Revisado el/);
  });

  it('an econ card draws a curve only from dated, sourced values, and says the dates (plan 0.2)', async () => {
    const card = { id: 'oil', label: 'Brent', value: '$80', change: '+1', direction: 'up', color: 'red', source: 'EIA', sparkData: [1, 2, 3] };
    const EconGrid = (await import('../../src/components/static/EconGrid.astro')).default;
    expect(clean(await container.renderToString(EconGrid, { props: { econ: [card] } }))).not.toMatch(/<svg/);
    const drawn = clean(await container.renderToString(EconGrid, { props: { econ: [{ ...card, series: [{ date: '2026-11', value: 70 }, { date: '2026-12-18', value: 80 }], seriesSource: { name: 'EIA Brent', url: 'https://www.eia.gov/x', tier: 1 } }] } }));
    expect(drawn).toMatch(/<svg class="sparkline"/);
    expect(drawn).toMatch(/70 · Nov 2026/);
    expect(drawn).toMatch(/80 · Dec 18, 2026/);
    expect(drawn).toMatch(/href="https:\/\/www\.eia\.gov\/x"[^>]*>EIA Brent/);
  });

  // The footer note comes from meta.json. It went unmarked whenever the Spanish
  // meta was a run behind the English one, which this suite only saw on the
  // days the real data was in that state (2026-12-20: every PR's vitest red).
  it('the footer note is marked when meta.json was served in English', async () => {
    const Footer = (await import('../../src/components/static/Footer.astro')).default;
    const meta = { lastUpdated: '2026-12-20T03:00:00Z', footerNote: 'Sources include the United Nations and Reuters.' };
    const render = (path: string, englishMeta: boolean) => container
      .renderToString(Footer, { props: { meta, englishMeta }, request: new Request(`https://watchboard.dev${path}`) })
      .then(clean);
    expect(await render('/es/iran-conflict/', true)).toMatch(/<span lang="en">Sources include the United Nations and Reuters\.<\/span>/);
    expect(await render('/es/iran-conflict/', false)).not.toMatch(/lang="en"/);
    expect(await render('/iran-conflict/', true)).not.toMatch(/lang="en"/);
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

describe('round 3: language switcher, mobile structure, legend, localized description', () => {
  const header = (p: string) => clean(/<header class="site-header"[\s\S]*?<\/header>/.exec(p)?.[0] ?? '');

  it('the header links the page in every other language, the current one marked (audit round 3, web #6)', () => {
    for (const { locale, prefix } of ROUTES) {
      const h = header(html.get(locale)!);
      const nav = /<nav class="lang-switch[^"]*"[^>]*>[\s\S]*?<\/nav>/.exec(h)?.[0] ?? '';
      expect(nav, locale).toContain(`aria-current="page" lang="${locale}"`);
      for (const other of ROUTES.filter((r) => r.locale !== locale)) {
        expect(nav, `${locale} → ${other.locale}`).toContain(`href="/${other.prefix}${SLUG}/" hreflang="${other.locale}"`);
      }
      expect(nav).not.toContain(`href="/${prefix}${SLUG}/" hreflang="${locale}"`);
    }
  });

  it('the mobile layout has its own main region for the skip link, and the shell gets a language link (SEO #2)', () => {
    for (const { locale } of ROUTES) {
      const page = clean(html.get(locale)!);
      const mobile = /<div class="mobile-layout">[\s\S]*$/.exec(page)?.[0] ?? '';
      expect(mobile, locale).toMatch(/<div role="main" id="main-content-mobile" data-skip-target/);
      const shell = islands(page).find((i) => i.name === 'MobileTabShellLoader')!;
      expect(shell.props, locale).toMatch(/"languageLink":\[0,\{"href":\[0,"\/(es\/)?iran-conflict\/"\]/);
    }
    // One <main> element per page: the mobile region is a div.
    expect((html.get('en')!.match(/<main\b/g) ?? []).length).toBe(1);
  });

  it('the tier legend comes from the fixed table, in the page language (SEO #5b, #6)', () => {
    const legend = (p: string) => clean(/<section class="source-legend[\s\S]*?<\/section>/.exec(p)?.[0] ?? '');
    const en = legend(html.get('en')!);
    // IRNA and Xinhua are outlets: never in the tier 1 row.
    const tier1 = /Tier 1 —[\s\S]*?<\/div>\s*<\/div>/.exec(en)?.[0] ?? '';
    expect(tier1).toContain('*.gov');
    expect(tier1).not.toMatch(/IRNA|Xinhua/);
    expect(en).toContain('/methodology/#tiers');
    const es = legend(html.get('es')!);
    expect(es).toContain('Clasificación de fuentes por tier');
    expect(es).toContain('/es/methodology/#tiers');
    expect(legend(html.get('fr')!)).toContain('Classification des sources par tier');
  });

  it('a localized dashboard with a translated meta describes itself in its language (SEO #5a)', () => {
    const description = (p: string) => /<meta name="description" content="([^"]*)"/.exec(p)?.[1] ?? '';
    for (const { locale } of ROUTES) {
      const d = description(html.get(locale)!);
      expect(d.length, locale).toBeLessThanOrEqual(170);
      const data = loadTrackerData(SLUG, loadTrackerConfig(SLUG)!.eraLabel, locale === 'en' ? undefined : locale);
      if (locale !== 'en' && !data.englishFallback?.meta) {
        expect(d, locale).not.toBe(description(html.get('en')!));
      }
    }
  });

  it('the FAQ promises no "every 1 day(s)" schedule (SEO #12)', () => {
    expect(html.get('en')).not.toContain('updated every 1 day(s)');
    expect(html.get('en')).toContain('every 15 minutes');
  });

  it('the military section heading is server-rendered in the page language (SEO #5c)', () => {
    const es = clean(html.get('es')!);
    const island = /<astro-island[^>]*component-url="[^"]*MilitaryTabs[^"]*"[\s\S]*?<\/astro-island>/.exec(es)?.[0] ?? '';
    expect(island).toContain('Operaciones militares');
    expect(island).not.toContain('Military Operations');
  });
});
