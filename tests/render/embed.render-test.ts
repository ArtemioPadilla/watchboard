/**
 * The embed widget and its documentation (review item D-05 and the CSP
 * finding from #451), rendered through Astro's container API.
 *
 *  - /embed/{slug}/ carries its own CSP <meta> — it does not use BaseLayout,
 *    GitHub Pages sends no headers, and the postbuild report said "134 without
 *    a CSP meta tag (left alone)": those were the embeds, running with no policy.
 *  - That policy is a subset of the site's, has no frame-ancestors, and is one
 *    scripts/csp-hashes.ts actually rewrites (the same functions the postbuild runs).
 *  - The widget's end-of-body script really translates and recomputes freshness
 *    (in <head> it ran before the elements existed and did nothing).
 *  - /embeds/ and /es/embeds/ document it; the footer and the Embed dialog link there.
 */
import { describe, it, expect, beforeAll } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { runInNewContext } from 'node:vm';
import { experimental_AstroContainer as AstroContainer } from 'astro/container';
import { loadRenderers } from 'astro:container';
import { getContainerRenderer } from '@astrojs/react/container-renderer';
import EmbedPage from '../../src/pages/embed/[tracker].astro';
import EmbedDocs from '../../src/pages/embeds.astro';
import EmbedDocsEs from '../../src/pages/es/embeds.astro';
import Footer from '../../src/components/static/Footer.astro';
import EmbedModal from '../../src/components/static/EmbedModal.astro';
import ApiPage from '../../src/pages/api.astro';
import { loadTrackerConfig } from '../../src/lib/tracker-registry';
import { EMBED_CSP, EMBED_SIZE } from '../../src/lib/embed';
import { CSP_META_RE, extractPolicies } from '../../scripts/lib/csp-hosts';
import { collectHashes, rewriteCsp } from '../../scripts/csp-hashes';
import { canonicals, robots } from '../helpers/html-head';

const SITE = 'https://watchboard.dev';
const SLUG = 'iran-conflict';
const ROOT = resolve(__dirname, '../..');
let container: AstroContainer;

const render = (component: unknown, path: string, props: Record<string, unknown> = {}) =>
  container.renderToString(component as never, { props, request: new Request(`${SITE}${path}`) });

const decode = (s: string) =>
  s.replace(/&#39;/g, "'").replace(/&#34;|&quot;/g, '"').replace(/&#38;|&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>');
const text = (html: string) => decode(html.replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ');

/** directive name → sources, for subset checks. */
function directives(policy: string): Map<string, string[]> {
  const out = new Map<string, string[]>();
  for (const d of policy.split(';').map((x) => x.trim()).filter(Boolean)) {
    const [name, ...sources] = d.split(/\s+/);
    out.set(name, sources);
  }
  return out;
}

beforeAll(async () => {
  container = await AstroContainer.create({ renderers: await loadRenderers([getContainerRenderer()]) });
});

describe('/embed/{slug}/ CSP', () => {
  let html: string;
  beforeAll(async () => {
    html = await render(EmbedPage, `/embed/${SLUG}/`, { config: loadTrackerConfig(SLUG) });
  });

  it('ships a CSP meta in the shape csp-hashes.ts reads', () => {
    const m = html.match(CSP_META_RE);
    expect(m, 'no CSP <meta>: on GitHub Pages the widget would run with no policy').toBeTruthy();
    expect(decode(m![2])).toBe(EMBED_CSP);
  });

  it('is a subset of the site policy in BaseLayout, without frame-ancestors', () => {
    const [site] = extractPolicies(readFileSync(resolve(ROOT, 'src/layouts/BaseLayout.astro'), 'utf8'));
    const siteDirs = directives(site);
    const embedDirs = directives(EMBED_CSP);
    expect(embedDirs.has('frame-ancestors')).toBe(false);
    for (const [name, sources] of embedDirs) {
      const allowed = siteDirs.get(name) ?? siteDirs.get('default-src')!;
      for (const s of sources) expect(allowed, `${name} ${s} is not in the site policy`).toContain(s);
    }
    // Nothing third-party: the card fetches nothing and loads no analytics.
    expect(EMBED_CSP).not.toMatch(/https?:\/\//);
  });

  it('is rewritten by the postbuild: no unsafe-inline, one hash per inline script', () => {
    const hashes = collectHashes(html);
    expect(hashes).toHaveLength(2); // theme (<head>) + labels/freshness (end of <body>)
    const { html: out, changed } = rewriteCsp(html, hashes);
    expect(changed).toBe(true);
    const scriptSrc = /script-src([^;]*)/.exec(decode(out.match(CSP_META_RE)![2]))![1];
    expect(scriptSrc).not.toContain("'unsafe-inline'");
    for (const h of hashes) expect(scriptSrc).toContain(h);
  });

  it('carries the AI label linking the methodology, and stays noindex', () => {
    expect(robots(html)).toBe('noindex');
    expect(html).toMatch(/<a class="embed-ai-label" data-ai-label href="\/methodology\/"/);
    expect(text(html)).toContain('AI-generated summary');
    expect(html).not.toContain('\\u00eda');
  });
});

describe('/embed/{slug}/ labels and freshness script', () => {
  /** Runs the end-of-body script against a stub DOM built from the rendered attributes. */
  async function run(query: string, updated: string, now: string, browserLang = 'en-US', height = 100) {
    const html = await render(EmbedPage, `/embed/${SLUG}/`, { config: loadTrackerConfig(SLUG) });
    const script = [...html.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/g)].map((m) => m[1]).find((b) => b.includes('data-measured'))!;
    expect(script).toBeTruthy();
    const el = (tag: string) => {
      const attrs: Record<string, string> = {};
      for (const m of tag.matchAll(/([\w-]+)="([^"]*)"/g)) attrs[m[1]] = decode(m[2]);
      return {
        attrs, textContent: '', hidden: 'hidden' in attrs, offsetHeight: 200, className: attrs.class ?? '',
        getAttribute: (n: string) => (n in attrs ? attrs[n] : null),
        setAttribute: (n: string, v: string) => { attrs[n] = v; },
      };
    };
    const i18n = [...html.matchAll(/<\w+\b[^>]*\bdata-i18n\b[^>]*>/g)].map((m) => el(m[0]));
    const badgeTag = html.match(/<span\b[^>]*\bdata-measured="[^"]*"[^>]*>/)![0].replace(/data-measured="[^"]*"/, `data-measured="${updated}"`);
    const badge = el(badgeTag);
    const figures = [{ hidden: false }, { hidden: false }, { hidden: false }];
    const doc = {
      documentElement: { lang: 'en', classList: { add() {} } },
      querySelectorAll: (sel: string) => (sel === '[data-i18n]' ? i18n : sel === '.embed-kpi' ? figures : []),
      querySelector: (sel: string) => (sel === '[data-measured]' ? badge : sel === '.embed-card' ? { get offsetHeight() { return height + 40 * figures.filter((f) => !f.hidden).length; } } : null),
    };
    const fixed = Date.parse(now);
    class FixedDate extends Date { static now() { return fixed; } }
    runInNewContext(script, {
      document: doc,
      location: { search: query },
      navigator: { language: browserLang },
      localStorage: { getItem() { throw new Error('SecurityError: third-party storage blocked'); } },
      Date: FixedDate,
      innerHeight: 240,
      addEventListener() {},
    });
    return { doc, i18n, badge, figures };
  }

  it('?lang=es translates the card and its links even when storage throws', async () => {
    const { doc, i18n, badge } = await run('?lang=es', '2026-12-08T10:00:00Z', '2026-12-08T12:00:00Z');
    expect(doc.documentElement.lang).toBe('es');
    expect(i18n.map((e) => e.textContent)).toEqual(expect.arrayContaining(['Día', 'Resumen generado con IA']));
    const ai = i18n.find((e) => e.attrs.class === 'embed-ai-label')!;
    expect(ai.attrs.href).toBe('/es/methodology/');
    const dash = i18n.find((e) => e.attrs.class === 'embed-link')!;
    expect(dash.attrs.href).toBe(`/es/${SLUG}/`);
    expect(badge.textContent).toBe('Al día');
  });

  it('names the topic and its figures in the language asked for, and marks what is still in English', async () => {
    const { i18n } = await run('?lang=es', '2026-12-08T10:00:00Z', '2026-12-08T12:00:00Z');
    const texts = i18n.filter((e) => /^embed-(name|kpi-label|checked)( is-old)?$/.test(e.attrs.class));
    expect(texts.find((e) => e.attrs.class === 'embed-name')!.textContent).toBe('Conflicto con Irán');
    expect(texts.find((e) => e.attrs.class.startsWith('embed-checked'))!.textContent).toMatch(/^Cifras revisadas: \d/);
    for (const e of texts) expect(Boolean(e.textContent) !== (e.attrs.lang === 'en'), JSON.stringify(e.attrs)).toBe(true);
  });

  it('dates the figures and says nothing of being out of date on a story that ended', async () => {
    const open = await render(EmbedPage, `/embed/${SLUG}/`, { config: loadTrackerConfig(SLUG) });
    expect(text(open)).toMatch(/Figures checked: [A-Z][a-z]{2} \d/);
    expect(open).toContain('data-measured=');
    const closed = await render(EmbedPage, '/embed/world-war-2/', { config: loadTrackerConfig('world-war-2') });
    expect(closed).not.toMatch(/<span class="embed-badge/);
  });

  it('measures the figures against the reader clock, not the build', async () => {
    const { badge } = await run('', '2026-11-01T00:00:00Z', '2026-12-08T00:00:00Z');
    expect(badge.hidden).toBe(true);
    const recent = await run('?theme=light&lang=fr', '2026-12-05T00:00:00Z', '2026-12-08T00:00:00Z');
    expect(recent.badge).toMatchObject({ hidden: false, textContent: 'À jour' });
  });

  it('a frame too low shows fewer figures, never a cut one', async () => {
    const { figures } = await run('', '2026-12-05T00:00:00Z', '2026-12-08T00:00:00Z', 'en-US', 130);
    expect(figures.map((f) => f.hidden)).toEqual([false, false, true]);
  });

  it('falls back to the browser language without ?lang=', async () => {
    const { doc } = await run('', '2026-12-08T00:00:00Z', '2026-12-08T01:00:00Z', 'pt-BR');
    expect(doc.documentElement.lang).toBe('pt');
  });
});

describe('/embeds/ documentation', () => {
  it('explains the card, the snippet, sizes, options, attribution and licence, with a live preview', async () => {
    const html = await render(EmbedDocs, '/embeds/');
    const t = text(html);
    expect(canonicals(html)).toEqual([`${SITE}/embeds/`]);
    expect(t).toContain('Embed Watchboard on your site');
    expect(t).toContain(`<iframe src="${SITE}/embed/${SLUG}/" width="${EMBED_SIZE.width}" height="${EMBED_SIZE.height}"`);
    expect(t).toContain(`${EMBED_SIZE.width} × ${EMBED_SIZE.height} px`);
    expect(t).toContain('width="100%"');
    expect(html).toMatch(/<code[^>]*>theme<\/code>/);
    expect(html).toMatch(/<code[^>]*>lang<\/code>/);
    expect(t).toContain('AI-generated summary');
    expect(html).toContain('href="/methodology/"');
    expect(html).toContain('href="/corrections/"');
    expect(html).toContain('template=data-correction.yml');
    // Owner decision LI (2026-12): embeds free when unmodified; data and text
    // otherwise all rights reserved, other reuse asked for with the template.
    expect(t).toContain('Embedding it is free: no need to ask');
    expect(t).toContain('You may embed the card on any site without asking');
    expect(t).toContain('Still needs permission:');
    expect(t).not.toContain('requires permission');
    expect(t).not.toContain('Wait for the answer in the same issue before you publish the card');
    expect(t).toContain('MIT licence');
    expect(t).toContain('all rights reserved');
    expect(t).not.toContain('free, needs no sign-up');
    expect(t).not.toContain('does not state a licence');
    expect(html).toMatch(/href="https:\/\/github\.com\/[^"]+\/issues\/new\?template=embed-permission\.yml"[^>]*data-reuse-request-link/);
    expect(html).not.toContain('data-embed-permission-link');
    expect(html).toContain('/blob/main/LICENSE-DATA.md');
    expect(html).toMatch(/<code[^>]*>embed-request<\/code>/);
    expect(html).toMatch(new RegExp(`<iframe data-embed-preview src="/embed/${SLUG}/"`));
    // Every non-draft tracker is offered in the generator.
    expect((html.match(/<option value="[a-z0-9-]+"/g) ?? []).length).toBeGreaterThan(100);
  });

  it('has a Spanish version whose default snippet and preview are in Spanish', async () => {
    const html = await render(EmbedDocsEs, '/es/embeds/');
    const t = text(html);
    expect(html).toMatch(/<html lang="es"/);
    expect(canonicals(html)).toEqual([`${SITE}/es/embeds/`]);
    expect(t).toContain('Inserta Watchboard en tu sitio');
    expect(t).toContain(`<iframe src="${SITE}/embed/${SLUG}/?lang=es"`);
    expect(html).toMatch(new RegExp(`<iframe data-embed-preview src="/embed/${SLUG}/\\?lang=es"`));
    expect(t).toContain('Resumen generado con IA');
    expect(html).toContain('href="/es/methodology/"');
    expect(t).toContain('licencia MIT');
    expect(t).toContain('Insertarla es libre: no hace falta pedir permiso');
    expect(t).toContain('Puedes insertar la tarjeta en cualquier sitio sin pedir permiso');
    expect(t).not.toContain('requiere permiso');
    expect(t).toContain('todos los derechos reservados');
    expect(html).toMatch(/template=embed-permission\.yml"[^>]*data-reuse-request-link/);
  });
});

describe('links to the documentation', () => {
  const meta = { lastUpdated: '2026-12-08T00:00:00Z', footerNote: 'Note' };

  it('the footer links /embeds/ next to methodology and corrections, in the page locale', async () => {
    const en = await render(Footer, `/${SLUG}/`, { meta, trackerSlug: SLUG });
    expect(en).toMatch(/data-footer-link="corrections">[\s\S]*?<a href="\/embeds\/" data-footer-link="embeds">/);
    const es = await render(Footer, `/es/${SLUG}/`, { meta, trackerSlug: SLUG });
    expect(es).toContain('<a href="/es/embeds/" data-footer-link="embeds">');
  });

  it('the Embed dialog links the docs, previews same-origin and uses the shared snippet', async () => {
    const html = await render(EmbedModal, `/${SLUG}/`, { trackerSlug: SLUG, trackerName: 'Iran' });
    expect(html).toMatch(/href="\/embeds\/"[^>]*data-embed-docs-link/);
    expect(decode(html)).toContain('Free to embed on any site, no permission needed');
    expect(decode(html)).not.toContain('requires permission');
    expect(html).toMatch(new RegExp(`<iframe src="/embed/${SLUG}/" width="${EMBED_SIZE.width}" height="${EMBED_SIZE.height}"`));
    expect(decode(html)).toContain(`<iframe src="${SITE}/embed/${SLUG}/" width="${EMBED_SIZE.width}" height="${EMBED_SIZE.height}"`);
  });
});

describe('/api/ terms (decision LI)', () => {
  it('says embedding the unmodified card is free and links the reuse template for the rest', async () => {
    const html = await render(ApiPage, '/api/');
    const terms = text(html.slice(html.indexOf('data-api-terms'), html.indexOf('</section>', html.indexOf('data-api-terms'))));
    expect(terms).toContain('Embedding a tracker card');
    expect(terms).toContain('unmodified');
    expect(terms).toContain('is free too');
    expect(terms).toContain('training an AI model');
    expect(terms).not.toContain('embedding it elsewhere');
    expect(html).toMatch(/href="\/embeds\/"/);
    expect(html).toMatch(/template=embed-permission\.yml"[^>]*data-reuse-request-link/);
  });
});
