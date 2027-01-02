/**
 * Renders the tracker dashboard routes (English and /es/, /fr/, /pt/) with
 * Astro's container API and checks the page weight that review 2026-12 F-01
 * measured in production: /iran-conflict/ was 1.08 MB gzipped and the
 * localized routes 2.7 MB, because the islands received the whole data set
 * as inline props. The full build is 25 minutes; this is the same page HTML
 * (BaseLayout included), minus the postbuild CSP/pagefind passes.
 */
import { keptOf } from '../../src/lib/latest-events';
import { editionTexts } from '../../src/lib/edition-node';
import { metaEnglish } from '../../src/lib/fallback-lang';
import { describe, it, expect, beforeAll, vi } from 'vitest';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { gzipSync } from 'node:zlib';
import { experimental_AstroContainer as AstroContainer } from 'astro/container';
import { loadRenderers } from 'astro:container';
import { getContainerRenderer } from '@astrojs/react/container-renderer';
import EnPage from '../../src/pages/[tracker]/index.astro';
import EsPage from '../../src/pages/es/[tracker]/index.astro';
import FrPage from '../../src/pages/fr/[tracker]/index.astro';
import PtPage from '../../src/pages/pt/[tracker]/index.astro';
import { loadTrackerConfig } from '../../src/lib/tracker-registry';
import { neighbourEvidence, pageGraph, trackerActors, trackerSharedHappenings } from '../../src/lib/ontology/page-graph';
import { entityPath, hasEntityPage } from '../../src/lib/ontology/entity-path';
import { eventLink, spanishPagesOf } from '../../src/lib/event-link';
import { loadTrackerData } from '../../src/lib/data';
import { localText, topicName } from '../../src/lib/local-text';
import { flattenTimelineEvents } from '../../src/lib/timeline-utils';
import { headlineEvent, latestRows, ownOpening, SECTION_ANCHOR, shownTitle, TOPIC_SECTIONS } from '../../src/lib/topic-view';
import { FRAME_ORDER } from '../../src/lib/page-frame';
import { topicStory } from '../../src/lib/topic-stories';
import { decodeEntities } from '../../src/lib/html-entities';
import TopicOpening from '../../src/components/static/TopicOpening.astro';
import TopicFigures from '../../src/components/static/TopicFigures.astro';

// Dates ahead come and go with the calendar: a fixed pair, one of them over.
vi.mock('../../src/lib/upcoming-node', () => {
  const day = (n: number) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10);
  const sources = [{ name: 'Reuters', url: 'https://www.reuters.com/x', tier: 2 }];
  return { loadUpcoming: (slug: string) => slug === 'egypt' ? [] : [
    { id: 'talks', date: day(4), title: 'Talks resume in Geneva', titleEs: 'Se reanudan las pláticas en Ginebra', tentative: true, sources },
    { id: 'gone', date: day(-1), title: 'A day that is over', sources },
  ] };
});

// The videos are not in the repository: one per language that tells of this topic, one that does not.
vi.mock('../../src/lib/site-videos-node', () => {
  const video = (lang: string, slug: string, date: string) => ({ version: 1, format: 'brief', date, lang, seconds: 50, stories: [{ slug, name: slug, headline: 'x' }], script: ['x'] });
  return { loadSiteVideos: () => [video('en', 'mexico', '2026-12-24'), video('en', 'iran-conflict', '2026-12-23'), video('es', 'iran-conflict', '2026-12-23')] };
});

const SITE = 'https://watchboard.dev';
const SLUG = 'iran-conflict';
const BUDGET_GZ = 300 * 1024;

const ROUTES = [
  { locale: 'en', prefix: '', Page: EnPage },
  { locale: 'es', prefix: 'es/', Page: EsPage },
  { locale: 'fr', prefix: 'fr/', Page: FrPage },
  { locale: 'pt', prefix: 'pt/', Page: PtPage },
] as const;

type Data = ReturnType<typeof loadTrackerData>;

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
      expect(byName.has('IntelMap')).toBe(false);
      for (const loader of ['TopicMap', 'TopicChapters']) {
        expect(byName.get(loader), loader).toMatch(/"dataUrl":\[0,"\/api\/data\/[^"]*iran-conflict\.json"\]/);
      }
    });

    // Plan 2.1. A phone used to get an empty shell of four tabs, and a
    // computer never the summary: both now read the same page.
    it(`${locale}: one page for every screen, in the order what is happening → what changed → map → figures → detail`, () => {
      const page = clean(html.get(locale)!);
      expect(page).not.toMatch(/mobile-layout|desktop-layout/);
      expect((page.match(/<main\b/g) ?? []).length).toBe(1);
      const main = page.slice(page.indexOf('<main'));
      const at = (id: string) => main.indexOf(`id="${id}"`);
      const present = FRAME_ORDER.conflict.map((s) => SECTION_ANCHOR[s]).filter((id) => at(id) >= 0);
      // Storylines are told in English and Spanish only (plan 5.2), and so are the videos.
      // A story is about no one name, so no other topic tells of "it" (elsewhere.ts).
      const told = TOPIC_SECTIONS.filter((s) => s !== 'elsewhere' && ((s !== 'storylines' && s !== 'video') || locale === 'en' || locale === 'es'));
      expect(main.match(/<video[^>]*src="([^"]*)"/)?.[1]).toBe(locale === 'en' || locale === 'es' ? `/_videos/brief-2026-12-23.${locale}.mp4` : undefined);
      expect([...present].sort(), 'iran-conflict has every section').toEqual(told.map((s) => SECTION_ANCHOR[s]).sort());
      expect(present.map(at)).toEqual([...present.map(at)].sort((a, b) => a - b));
      expect(at('top')).toBeLessThan(at(SECTION_ANCHOR.latest));
      // The bar links exactly the sections the page has, in the same order.
      const bar = /<nav class="topic-bar"[\s\S]*?<\/nav>/.exec(page)?.[0] ?? '';
      expect([...bar.matchAll(/href="#(sec-[a-z]+)"/g)].map((m) => m[1])).toEqual(present);
    });

    it(`${locale}: what comes next, with its source and a file for the calendar`, () => {
      const page = clean(html.get(locale)!);
      const block = /id="sec-upcoming"[\s\S]*?<\/section>/.exec(page)![0];
      expect(block).toContain(locale === 'es' ? 'Se reanudan las pláticas en Ginebra' : 'Talks resume in Geneva');
      expect(block).toContain(`href="/dates/${SLUG}/talks${locale === 'es' ? '.es' : ''}.ics"`);
      expect(block).toContain('href="https://www.reuters.com/x"');
      expect(/lang="en"[^>]*>Talks resume/.test(block)).toBe(locale === 'fr' || locale === 'pt');
      expect(page).not.toContain('A day that is over');
    });

    it(`${locale}: the summary is on the page and the headline once`, () => {
      const page = clean(html.get(locale)!);
      const { meta, timeline } = loadTrackerData(SLUG, loadTrackerConfig(SLUG)!.eraLabel, locale === 'en' ? undefined : locale);
      const text = (x: string) => decodeEntities(x.replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim();
      // The related topics show their own headline, and one may open as this one does (2 Jan 2027).
      const own = page.slice(page.indexOf('<main')).replace(/<span class="related-news">[\s\S]*?<time/g, '<time');
      const body = text(own.replace(/<(script|style)\b[\s\S]*?<\/\1>/g, ' '));
      expect(body).toContain(text(meta.heroSubtitle!).slice(0, 80));
      // It was on the screen four times: header, hero, latest events and ticker.
      // The headline may be an event's own title: the list of what is new then says it too, once.
      const headline = text(meta.heroHeadline).slice(0, 60);
      const names = (d: { meta: typeof meta; timeline: typeof timeline }): boolean =>
        d.timeline.some((era) => era.events.some((e) => text(e.title).startsWith(text(d.meta.heroHeadline).slice(0, 60))));
      // In French and Portuguese the loader may leave that event in English while the page has its title translated.
      const isEvent = names({ meta, timeline }) || names(loadTrackerData(SLUG, loadTrackerConfig(SLUG)!.eraLabel));
      const times = body.split(headline).length - 1;
      expect(times).toBeGreaterThanOrEqual(1);
      expect(times).toBeLessThanOrEqual(isEvent ? 2 : 1);
    });
  }

  it('an open topic without dates says it has none', async () => {
    const page = async (slug: string) => clean(await container.renderToString(EsPage, { props: { config: loadTrackerConfig(slug) }, params: { tracker: slug }, request: new Request(`${SITE}/es/${slug}/`) }));
    const egypt = await page('egypt');
    expect(/id="sec-upcoming"[\s\S]*?<\/section>/.exec(egypt)![0]).toContain('No tenemos fechas confirmadas');
    // The section says it; the bar does not send anybody there to read that there is nothing.
    expect(egypt).not.toContain('href="#sec-upcoming"');
  }, 60_000);

  it('lists the typed related trackers with their relation, in the page locale (ON-02)', () => {
    const heading = { en: 'Related topics', es: 'Temas relacionados', fr: 'Sujets liés', pt: 'Temas relacionados' };
    const context = { en: 'Context', es: 'Contexto', fr: 'Contexte', pt: 'Contexto' };
    const related = loadTrackerConfig(SLUG)!.related ?? [];
    expect(related.length).toBeGreaterThan(0);
    for (const { locale, prefix } of ROUTES) {
      const page = html.get(locale)!;
      const block = /<section class="[^"]*related-trackers[^>]*>[\s\S]*?<\/section>/.exec(page)?.[0] ?? '';
      expect(block, locale).toContain(heading[locale]);
      expect(block, locale).toContain(`href="/${prefix}peace-processes/"`);
      expect(block, locale).toMatch(new RegExp(`data-relation="context"[^>]*>[\\s\\S]*?${context[locale]}`));
    }
  });

  it('gives each related tracker the evidence from the graph (ON-09)', () => {
    const evidence = neighbourEvidence(pageGraph(), SLUG);
    const words = { en: 'articles in common', es: 'artículos en común', fr: 'articles en commun', pt: 'artigos em comum' };
    for (const { locale } of ROUTES) {
      const block = clean(/<section class="[^"]*related-trackers[^>]*>[\s\S]*?<\/section>/.exec(html.get(locale)!)?.[0] ?? '');
      const yemen = evidence.get('yemen-conflict');
      expect(yemen?.sharedArticles, 'iran-conflict ↔ yemen-conflict evidence').toBeGreaterThan(1);
      expect(block, locale).toMatch(
        new RegExp(`href="[^"]*yemen-conflict/"[^>]*data-relation="parallel"[\\s\\S]*?<span class="related-evidence">${yemen!.sharedArticles} ${words[locale]}`),
      );
    }
  });

  it('shows key actors and shared happenings in the page locale (ON-09)', () => {
    const heading = {
      en: ['Key actors', 'Also part of other topics', 'Also in'],
      es: ['Actores clave', 'También es parte de otros temas', 'También en'],
      fr: ['Acteurs clés', 'Fait aussi partie d’autres sujets', 'Également dans'],
      pt: ['Atores-chave', 'Também faz parte de outros temas', 'Também em'],
    };
    const graph = pageGraph();
    const shared = trackerSharedHappenings(graph, SLUG);
    expect(shared.length).toBe(5);
    const ownDays = new Map(flattenTimelineEvents(loadTrackerData(SLUG).timeline).map((e) => [e.id, e.resolvedDate]));
    expect(shared.some((h) => ownDays.has(h.event))).toBe(true);
    for (const { locale, prefix } of ROUTES) {
      const page = clean(html.get(locale)!);
      const actors = /<section class="key-actors"[\s\S]*?<\/section>/.exec(page)?.[0] ?? '';
      expect(actors, locale).toContain(heading[locale][0]);
      for (const a of trackerActors(graph, SLUG, locale)) {
        expect(actors, `${locale} ${a.id}`).toContain(`data-entity-id="${a.id}" data-kind="${a.kind}"`);
        if (hasEntityPage(a.id)) expect(actors, `${locale} ${a.id} link`).toContain(`href="${entityPath(a.id, locale)}"`);
        expect(actors, `${locale} ${a.id}`).toContain(`>${escapeHtml(a.label)}</${hasEntityPage(a.id) ? 'a' : 'span'}>`);
      }
      const block = /<section class="[^"]*shared-happenings"[\s\S]*?<\/section>/.exec(page)?.[0] ?? '';
      expect(block, locale).toContain(heading[locale][1]);
      expect(block, locale).toContain(`${heading[locale][2]}:`);
      for (const h of shared) {
        // This tracker's own event page, in the page locale when it has one there, and the other trackers' dashboards.
        // By its own day: the fact may be told since the day before in another topic.
        const day = ownDays.get(h.event);
        if (day) expect(block, `${locale} ${h.id}`).toContain(`href="${eventLink({ tracker: SLUG, id: h.event, day }, locale, '/').href}"`);
        for (const o of h.others) expect(block, `${locale} ${h.id}`).toContain(`href="/${prefix}${o.slug}/"`);
      }
    }
    // Spanish/Portuguese dates in their word order, and a link to an English page marked as such (French has no event pages).
    expect(clean(html.get('es')!)).toMatch(/class="shared-date">\d{1,2} [a-z]+ \d{4}</);
    expect(clean(html.get('fr')!)).toMatch(/hreflang="en" class="shared-title en-mark"/);
  });

  it('the H1 is the name of the topic and nothing else (audit 2026-12-19)', () => {
    const name = loadTrackerConfig(SLUG)!.shortName;
    for (const { locale } of ROUTES) {
      const page = clean(html.get(locale)!);
      const h1s = [...page.matchAll(/<h1\b[^>]*>([\s\S]*?)<\/h1>/g)].map((m) => m[1].trim());
      expect(h1s, locale).toHaveLength(1);
      expect(h1s[0], locale).not.toMatch(/</);
      // In the page's language where the topic has a name in it; the daily translation adds them.
      expect(h1s[0], locale).toBe(escapeHtml(topicName(SLUG, name, locale)));
      // The badge is still on the page, after the summary it is about.
      expect(page.indexOf('class="provenance-badge'), locale).toBeGreaterThan(page.indexOf('class="topic-summary"'));
    }
  });

  it('localized routes render in their language', () => {
    expect(html.get('es')).toMatch(/<html lang="es"/);
    expect(html.get('es')).toMatch(/<title>[^<]*: qué está pasando, mapa y cronología \| Watchboard<\/title>/);
    expect(html.get('fr')).toMatch(/<html lang="fr"/);
    expect(html.get('pt')).toMatch(/<html lang="pt"/);
    // #548's trust links survive the move into TrackerDashboard.astro.
    for (const { locale } of ROUTES) {
      const page = html.get(locale)!;
      expect(clean(page), `${locale} badge`).toMatch(/class="provenance-badge[\s\S]{0,600}?class="ai-label"[^>]*>[^<]*<a href="[^"]*\/methodology\/"/);
      expect(page, `${locale} footer`).toContain('data-footer-link="methodology"');
      expect(page, `${locale} footer`).toContain('data-footer-link="corrections"');
    }
  });
});

// Plan 2.4: every topic had the war's page. Three real ones, one per other frame.
describe('the page follows the kind of topic', () => {
  const page = async (slug: string, route: (typeof ROUTES)[number]) => {
    const out = clean(await container.renderToString(route.Page, {
      props: { config: loadTrackerConfig(slug)! }, params: { tracker: slug }, request: new Request(`${SITE}/${route.prefix}${slug}/`),
    }));
    const main = out.slice(out.indexOf('<main'), out.indexOf('</main>'));
    return { out, main, sections: [...main.matchAll(/id="(sec-[a-z]+)"/g)].map((m) => m[1]), text: decodeEntities(main) };
  };
  const [en, es] = ROUTES;

  it('a story that ended opens with what it was and its chapters, and ends with what was filed since', async () => {
    const { out, main, sections, text } = await page('world-war-2', es);
    expect(main).toMatch(/^<main[^>]*data-frame="history"/);
    expect(main).toContain('data-state="closed"');
    expect(text).toContain(topicStory('world-war-2', 'es'));
    // Its chapters, each a link to its place in the story.
    const contents = /<nav class="topic-contents"[\s\S]*?<\/nav>/.exec(main)![0];
    expect(contents).toMatch(/La historia en \d+ capítulos/);
    expect(contents.match(/href="#chapter-\d+"/g)!.length).toBeGreaterThan(2);
    expect(sections[0]).toBe(SECTION_ANCHOR.timeline);
    expect(sections.at(-1)).toBe(SECTION_ANCHOR.latest);
    // The headline and summary tell the last thing filed: they go there, not to the opening.
    const opening = main.slice(0, main.indexOf(`id="${SECTION_ANCHOR.timeline}"`));
    expect(opening).not.toContain('topic-headline');
    expect(main.indexOf('class="tl-summary en-mark"')).toBeGreaterThan(main.indexOf(`id="${SECTION_ANCHOR.latest}"`));
    expect(main).toMatch(/Qué pasó<\/h2>/);
    expect(out).toMatch(/<title>[^<]*: cronología, mapa y cifras \| Watchboard<\/title>/);
    expect(out).toContain(`<meta name="description" content="Alemania invadió Polonia`);
  });

  it('a country is followed, whatever its file covers, and its figures and people come before its map', async () => {
    const { out, main, sections } = await page('france', en);
    expect(main).toMatch(/^<main[^>]*data-frame="country"/);
    expect(main).toContain('data-state="open"');
    expect(main).not.toContain('topic-contents');
    const at = (s: keyof typeof SECTION_ANCHOR) => sections.indexOf(SECTION_ANCHOR[s]);
    expect(at('latest')).toBe(0);
    expect(at('figures')).toBeLessThan(at('political'));
    expect(at('political')).toBeLessThan(at('map'));
    expect(out).toMatch(/<title>France: latest news, key figures and history \| Watchboard<\/title>/);
    expect(out).not.toContain('about a closed period');
  });

  it("a band's page speaks of a band", async () => {
    const { main } = await page('bts', es);
    expect(main).toMatch(/^<main[^>]*data-frame="culture"/);
    expect(main).toMatch(/Novedades<\/h2>/);
    expect(main).toMatch(/La historia hasta hoy<\/h2>/);
    expect(main).not.toMatch(/Qué cambió|Cómo se llegó aquí/);
  });
});

// WCAG 3.1.2: a localized page serves English data wherever the translation
// is not current (locale-data.ts), and that text must say it is English, or a
// screen reader reads it with Spanish phonetics and a page translator skips it.
// Only the English fallback is marked: translated text, and the English page,
// carry no `lang="en"`.
describe('English fallback text on localized pages carries lang="en"', () => {
  const config = () => loadTrackerConfig(SLUG)!;
  const block = (page: string, open: RegExp) => open.exec(clean(page))?.[0] ?? '';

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
    it(`${locale}: headline, summary, figures and newest events carry lang="en" only when English`, () => {
      const page = html.get(locale)!;
      const data = loadTrackerData(SLUG, config().eraLabel, locale === 'en' ? undefined : locale);
      const fb = data.englishFallback ?? { meta: false, kpis: false, eventIds: [], eras: [] };
      const ids = new Set(fb.eventIds);
      const events = flattenTimelineEvents(data.timeline);
      const said = { locale, english: ids, say: (text: string) => localText(text, locale), told: editionTexts(SLUG, locale) };
      // The same events in every language, chosen in English.
      const kept = keptOf(flattenTimelineEvents(loadTrackerData(SLUG, config().eraLabel).timeline));
      const listed = events.filter((e) => kept.has(e.id));
      const own = locale !== 'en' && metaEnglish(fb, 'headline') ? ownOpening(listed, said) : undefined;
      for (const [open, part] of [[/<p class="topic-headline en-mark"[^>]*>/, 'headline'], [/<div class="topic-summary"[^>]*>/, 'summary']] as const) {
        // Of an event with only its title translated, the title is what opens the page.
        if (part === 'summary' && own && !own.text && metaEnglish(fb, 'summary')) continue;
        const tag = block(page, open);
        expect(tag, `${locale} ${open}`).not.toBe('');
        // A headline that waits gives way to the newest event told in the page's language (topic-view.ts `ownOpening`).
        expect(tag.includes('lang="en"'), `${locale} ${tag}`).toBe(!own && metaEnglish(fb, part));
      }
      const labels = [...clean(page).matchAll(/<span class="fig-label en-mark"( lang="en")?>/g)].map((m) => Boolean(m[1]));
      expect(labels.length).toBe(data.kpis.length);
      // Label by label: one new KPI keeps its English name until it is translated, and the others keep theirs (local-text.ts).
      const english = data.kpis.filter((k) => locale !== 'en' && localText(k.label, locale, fb.kpis).lang === 'en').length;
      expect(labels.filter(Boolean).length, locale).toBe(english);

      const except = own?.event.id ?? headlineEvent(data.meta.heroHeadline, listed, (e) => shownTitle(e, said).text)?.id;
      const rows = latestRows(events, { ...said, slug: SLUG, basePath: '/', except, spanish: spanishPagesOf(SLUG, events), kept });
      const list = block(page, /<section class="topic-latest"[\s\S]*?<\/section>/);
      expect([...list.matchAll(/data-event-id="([^"]+)"/g)].map((m) => m[1]), locale).toEqual(rows.map((r) => r.id));
      expect((list.match(/<span class="tl-row-title en-mark" lang="en">/g) ?? []).length, locale).toBe(rows.filter((r) => r.lang).length);
    });
  }

  // The translated path, pinned on the components: today's data may serve
  // every file of iran-conflict in English.
  it('a translated headline, summary and figures carry no lang; English ones do', async () => {
    const meta = { dateline: 'x', heroHeadline: 'Titular traducido', heroSubtitle: 'El resumen, en español.', lastUpdated: '2026-12-20T00:00:00Z' };
    const opening = async (props: Record<string, unknown>) =>
      clean(await container.renderToString(TopicOpening, { props: { slug: 't', name: 'T', meta, basePath: '/', domain: 'Conflicto', state: 'open', ...props } }));
    const kpis = [{ id: 'a', label: 'Víctimas', value: '10', color: 'red', source: 's', contested: false }];
    const figures = async (props: Record<string, unknown>) =>
      clean(await container.renderToString(TopicFigures, { props: { kpis, title: { label: 'Las cifras' }, temporal: 'live', ...props } }));
    // hreflang on a link to an English page is not a mark.
    expect(await opening({ locale: 'es' })).not.toMatch(/ lang="en"/);
    expect(await opening({ locale: 'es', fallback: { meta: true } })).toMatch(/<p class="topic-headline en-mark" lang="en">\s*Titular traducido/);
    expect(await opening({ locale: 'es', fallback: { meta: true } })).toMatch(/<div class="topic-summary" lang="en">/);
    // One of the two can be in the page's language already (fallback-lang.ts `ownText`).
    const half = await opening({ locale: 'es', fallback: { meta: true, ownText: { headline: true } } });
    expect(half).toMatch(/<p class="topic-headline en-mark">/);
    expect(half).toMatch(/<div class="topic-summary" lang="en">/);
    expect(await figures({ locale: 'es' })).toContain('<span class="fig-label en-mark">Víctimas</span>');
    expect(await figures({ locale: 'es', english: true })).toContain('<span class="fig-label en-mark" lang="en">Víctimas</span>');
    // Value and change are English in every file: said in the page's language where they can be, whole, or marked.
    kpis[0] = { ...kpis[0], value: '1,299 ha', delta: 'A clause nobody has translated' } as (typeof kpis)[0];
    expect(await figures({ locale: 'es' })).toMatch(/<span class="fig-value fig-l">1,299(?:\u00a0|&nbsp;)ha<\/span>\s*<span class="fig-change" lang="en">A clause nobody has translated</);
    kpis[0] = { ...kpis[0], value: '$145 billion', delta: 'Blockade reinstated' } as (typeof kpis)[0];
    expect(await figures({ locale: 'es' })).toMatch(/<span class="fig-value[^>]*>US\$145,000(?:\u00a0|&nbsp;)M<\/span>\s*<span class="fig-change">[^<]*[Bb]loqueo/);
    // An English page never marks, whatever it is told.
    expect(await opening({ locale: 'en', fallback: { meta: true } })).not.toMatch(/ lang="en"/);
    expect(await figures({ locale: 'en', english: true })).not.toContain('lang="en"');
  });

  it('the names and dates of the chapters are in the page, in its language where there is one', () => {
    for (const { locale } of ROUTES) {
      const page = clean(html.get(locale)!);
      const nav = /<nav class="chap-nav[\s\S]*?<\/nav>/.exec(page)![0];
      const items = nav.match(/<li>[\s\S]*?<\/li>/g)!;
      expect(items.length, locale).toBeGreaterThan(2);
      expect(nav.match(/aria-current="step"/g)).toHaveLength(1);
      expect(items.at(-1)).toContain({ en: 'The latest', es: 'Lo más reciente', fr: 'Le plus récent', pt: 'O mais recente' }[locale]);
      expect(items[0]).toMatch(/class="chap-when">[^<]*\d{4}/);
    }
  });

  it('the chapters get the English list, or is told its whole payload is English', () => {
    for (const { locale } of ROUTES) {
      const props = islands(html.get(locale)!).find((i) => i.name === 'TopicChapters')!.props;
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
      // "The Hill, The War Zone" in a list of outlets are names, not English prose.
      const en = (text.replace(/, The (?=[A-Z])/g, ', ').match(EN_WORDS) ?? []).length;
      const es = (text.match(ES_WORDS) ?? []).length;
      if (en >= 3 && en > es * 2) out.push({ text, lang: [...stack].reverse().find((e) => e.lang)?.lang });
    }
  }
  return out;
}

describe('sections of a file served in English: each text in the page language or marked (audit round 2, #3; plan 6.3)', () => {
  const config = () => loadTrackerConfig(SLUG)!;
  /** What the page may say of an English text, computed here from the memory file and not from local-text.ts. */
  const memory = (locale: string): Record<string, { t: string }> => JSON.parse(readFileSync(`i18n/memory/${locale}.json`, 'utf8')).entries;
  const SECTIONS = [
    { key: 'casualties', texts: (d: Data) => d.casualties.map((c) => c.category), cell: /<th class="cas-category en-mark" role="rowheader" scope="row"( lang="en")?>([^<]*)</g },
    { key: 'econ', texts: (d: Data) => d.econ.map((e) => e.label), cell: /<h3 id="sec-econ-[\w-]+" class="econ-label en-mark"( lang="en")?>([^<]*)</g },
    { key: 'claims', texts: (d: Data) => d.claims.map((c) => c.question), cell: /<span class="claim-question-text en-mark"( lang="en")?>([^<]*)</g },
  ] as const;

  for (const { locale } of ROUTES) {
    it(`${locale}: a text is translated, or in English and marked`, () => {
      const page = clean(html.get(locale)!);
      const data = loadTrackerData(SLUG, config().eraLabel, locale === 'en' ? undefined : locale);
      for (const { key, texts, cell } of SECTIONS) {
        const drawn = [...page.matchAll(cell)].map(([, lang, text]) => `${lang ? 'en: ' : ''}${decodeEntities(text)}`).sort();
        const said = locale === 'en' ? {} : memory(locale);
        const expected = texts(data).map((text) => {
          if (locale === 'en' || !data.englishFallback?.sections?.[key]) return text;
          return said[createHash('sha256').update(text).digest('hex')]?.t ?? `en: ${text}`;
        }).sort();
        expect(expected.length, `${locale} ${key}`).toBeGreaterThan(0);
        expect(drawn, `${locale} ${key}`).toEqual(expected);
      }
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
    expect(english).toMatch(/<span class="claim-question-text en-mark" lang="en">Who struck first/);
    expect(english).toMatch(/<div class="claim-side-text" lang="en">One side says/);
    // The labels around the data are the page's own language.
    expect(english).toMatch(/Postura A:/);
    expect(english).toMatch(/Sin fuente enlazada/);
    const enPage = clean(await container.renderToString(ClaimsMatrix, { props: { claims, locale: 'en', english: true } }));
    expect(enPage).not.toMatch(/lang="/);
  });

  it('a disputed question with a source links it with its tier, in every language', async () => {
    // No claim had one until the end of 2026, and this branch used a name nobody had defined.
    const claims = [{ question: 'Who struck first?', sideA: { label: 'A', text: 'One.' }, sideB: { label: 'B', text: 'Two.' }, resolution: 'Unresolved', sources: [{ name: 'Reuters', url: 'https://www.reuters.com/x', tier: 2 }] }];
    const ClaimsMatrix = (await import('../../src/components/static/ClaimsMatrix.astro')).default;
    for (const [locale, tier] of [['en', 'tier'], ['es', 'nivel'], ['fr', 'niveau'], ['pt', 'nível']]) {
      const page = clean(await container.renderToString(ClaimsMatrix, { props: { claims, locale } }));
      expect(page).toMatch(/data-claim-sourced="yes"/);
      expect(page).toMatch(new RegExp(`<a href="https://www\\.reuters\\.com/x"[^>]*>Reuters</a> <span class="tier-pill t2"[^>]*>${tier} 2</span>`));
    }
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

  it('who is who: the shared office in Spanish, the note under it, and a closed topic says so (plan 2.5)', async () => {
    const { loadOffices } = await import('../../src/lib/ontology/offices-node');
    const { officeRole } = await import('../../src/lib/ontology/offices');
    const PoliticalGrid = (await import('../../src/components/static/PoliticalGrid.astro')).default;
    const role = officeRole(loadOffices().get('benjamin netanyahu')!);
    const political = [{ name: 'Benjamin Netanyahu', role, note: 'A note that nobody translated', initial: 'N', avatar: 'il-gov' }];
    const es = clean(await container.renderToString(PoliticalGrid, { props: { political, locale: 'es', english: true, closed: true } }));
    expect(es).toMatch(/<div class="pol-role en-mark">Primer ministro de Israel \(/);
    expect(es).toMatch(/<p class="pol-note en-mark" lang="en">A note that nobody translated<\/p>/);
    expect(es).toMatch(/con el cargo que tenía en esta historia/);
    expect(clean(await container.renderToString(PoliticalGrid, { props: { political, locale: 'en' } }))).not.toMatch(/pol-closed/);
  });

  it('every casualty and economy row carries its date, highlighted once old on an open topic (plan 0.3)', async () => {
    const old = { id: 'civilians', category: 'Civilians', killed: '10', injured: '5', source: 'OHCHR', tier: 1, contested: 'no', note: '', lastUpdated: '2026-03-04' };
    const CasualtyTable = (await import('../../src/components/static/CasualtyTable.astro')).default;
    const open = clean(await container.renderToString(CasualtyTable, { props: { casualties: [old], locale: 'es', english: true, live: true } }));
    expect(open).toMatch(/<td role="cell" class="row-date old">4 mar 2026<\/td>/);
    expect(open).toMatch(/<th role="columnheader" scope="col">Revisado<\/th>/);
    expect(clean(await container.renderToString(CasualtyTable, { props: { casualties: [old] } }))).toMatch(/<td role="cell" class="row-date">Mar 4, 2026<\/td>/);
    const EconGrid = (await import('../../src/components/static/EconGrid.astro')).default;
    const econ = [{ id: 'oil', label: 'Brent', value: '$80', change: '+1', direction: 'up', color: 'red', source: 'EIA', lastUpdated: '2026-03-04' }];
    expect(clean(await container.renderToString(EconGrid, { props: { econ, locale: 'es', live: true } }))).toMatch(/<span class="row-date old">al 4 mar 2026<\/span>/);
  });

  it('on an open topic a figure nobody checked in 90 days is folded as an earlier one (plan 2.2)', async () => {
    const day = (n: number) => new Date(Date.now() - n * 86_400_000).toISOString().slice(0, 10);
    const kpi = (id: string, value: string, o = {}) => ({ id, label: id, value, color: 'red', source: 'INEGI', contested: false, lastUpdated: day(1), ...o });
    const kpis = [kpi('Approval', '40%', { lastUpdated: day(120) }), kpi('Treaty', '1994', { static: true, lastUpdated: day(400) }), kpi('Inflation', '4.68%', { source: 'Wikipedia' })];
    const figures = async (temporal: string, locale = 'es') => clean(await container.renderToString(TopicFigures, { props: { kpis, title: { label: 'Cifras' }, locale, temporal } }));
    const open = await figures('live');
    const [shown, folded] = open.split('<summary>Cifras anteriores (1)</summary>');
    expect(shown.indexOf('4.68%')).toBeGreaterThan(0);
    expect(shown.indexOf('4.68%')).toBeLessThan(shown.indexOf('1994'));
    expect(shown).not.toMatch(/40%/);
    expect(folded).toMatch(/40%/);
    expect(open).toMatch(/Wikipedia\s*<span class="tier-pill t4"[^>]*>nivel 4</);
    expect(await figures('historical')).not.toMatch(/Cifras anteriores/);
    for (const [l, t] of [['en', 'Earlier figures'], ['fr', 'Chiffres antérieurs'], ['pt', 'Números anteriores']]) expect(await figures('live', l)).toContain(`${t} (1)`);
  });

  it('under "injured" stand only people hurt (plan 2.4)', async () => {
    const row = { id: 'idps', category: 'Internally Displaced Persons', killed: '0', injured: 'N/A (12.1 million displaced)', source: 'IOM', tier: 1, contested: 'no', note: 'Since April 2023.', lastUpdated: new Date().toISOString() };
    const CasualtyTable = (await import('../../src/components/static/CasualtyTable.astro')).default;
    const page = clean(await container.renderToString(CasualtyTable, { props: { casualties: [row], live: true } }));
    expect(page).toMatch(/Injured<\/span><span>—<\/span>/);
    expect(page).toMatch(/Killed<\/span><span>—<\/span>/);
    expect(page).toMatch(/<strong>12\.1 million displaced\. <\/strong><span class="en-mark">Since April 2023\./);
  });

  it('a closed topic is not called outdated (plan 0.3)', async () => {
    const meta = { heroHeadline: 'Prueba', heroSubtitle: '', lastUpdated: '2026-03-04T10:00:00Z' };
    const render = async (state: string) => clean(await container.renderToString(TopicOpening, { props: { slug: SLUG, name: 'T', meta, events: [], locale: 'es', basePath: '/', domain: 'Historia', state, englishEvents: new Set() } }));
    expect(await render('closed')).toMatch(/Revisado el 4 mar 2026/);
    expect(await render('closed')).toMatch(/Histórico/);
    expect(await render('open')).not.toMatch(/Revisado el/);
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
  it('the note on the sources is marked when meta.json was served in English', async () => {
    const TopicNote = (await import('../../src/components/static/TopicNote.astro')).default;
    const meta = { lastUpdated: '2026-12-20T03:00:00Z', footerNote: 'Sources include the United Nations and Reuters.' };
    const render = (locale: string, english: boolean) => container
      .renderToString(TopicNote, { props: { meta, locale, english } })
      .then(clean);
    expect(await render('es', true)).toMatch(/<span lang="en">Sources include the United Nations and Reuters\.<\/span>/);
    expect(await render('es', false)).not.toMatch(/lang="en"/);
    expect(await render('en', true)).not.toMatch(/lang="en"/);
    expect(await render('es', false)).toContain('20 dic 2026, 03:00 UTC');
  });
});

// A frozen tracker (scripts/lib/freezer.ts) is still active and built, but
// nothing updates it automatically: the page must not say it is ongoing, and
// the FAQ must not promise daily updates.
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

  it('says so beside the name, with the reason as tooltip', () => {
    const state = (p: string) => /<p class="topic-state"[\s\S]*?<\/p>/.exec(clean(p))?.[0] ?? '';
    const en = state(pages.get('en')!);
    expect(en).toContain('data-state="paused"');
    expect(en).toContain('title="Automatic updates paused since 15 December 2026 because this story went quiet. They resume on their own when new reporting appears."');
    expect(en).toMatch(/>Paused</);
    expect(state(pages.get('es')!)).toMatch(/>En pausa</);
    // A topic that is updated says it is ongoing.
    expect(state(html.get('en')!)).toContain('data-state="open"');
    expect(state(html.get('en')!)).toMatch(/>Ongoing</);
  });

  it('does not promise daily updates in the FAQ', () => {
    const en = pages.get('en')!;
    expect(en).not.toContain('with daily updates adding new developments');
    expect(en).toContain('They resume on their own when new reporting appears.');
  });
});

describe('round 3: language switcher, legend, localized description', () => {
  const header = (p: string) => clean(/<header class="sh"[\s\S]*?<\/header>/.exec(p)?.[0] ?? '');

  it('the site menu links the page in every other language, the current one marked (audit round 3, web #6)', () => {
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

  it('the tier legend comes from the fixed table, in the page language (SEO #5b, #6)', () => {
    const legend = (p: string) => clean(/<section class="topic-section source-legend[\s\S]*?<\/section>/.exec(p)?.[0] ?? '');
    const en = legend(html.get('en')!);
    // IRNA and Xinhua are outlets: never in the tier 1 row.
    const tier1 = /<dt><span class="tier-pill t1"[^>]*>tier 1<\/span><\/dt><dd>[\s\S]*?<\/dd>/.exec(en)?.[0] ?? '';
    expect(tier1).toContain('*.gov');
    expect(tier1).not.toMatch(/IRNA|Xinhua/);
    expect(en).toContain('/methodology/#tiers');
    const es = legend(html.get('es')!);
    expect(es).toContain('Cómo calificamos las fuentes');
    expect(es).toContain('/es/methodology/#tiers');
    expect(legend(html.get('fr')!)).toContain('Comment nous classons les sources');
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

  it('the military section is in the page, in its language (SEO #5c)', () => {
    const es = clean(html.get('es')!);
    const section = /<section class="topic-section" id="sec-military"[\s\S]*?<\/section>/.exec(es)?.[0] ?? '';
    expect(section).toContain('Operaciones militares');
    expect(section).not.toContain('Military Operations');
    expect((section.match(/<li\b/g) ?? []).length).toBeGreaterThan(5);
  });
});
