/**
 * E6-01 / E6-02 rendered for real through Astro's container API: the
 * methodology and corrections pages in English and Spanish, the footer links
 * to both, and the provenance badge carries the AI label line and links to
 * the methodology.
 */
import { describe, it, expect, beforeAll } from 'vitest';
import { experimental_AstroContainer as AstroContainer } from 'astro/container';
import { loadRenderers } from 'astro:container';
import { getContainerRenderer } from '@astrojs/react/container-renderer';
import Methodology from '../../src/pages/methodology.astro';
import MethodologyEs from '../../src/pages/es/methodology.astro';
import Corrections from '../../src/pages/corrections.astro';
import CorrectionsEs from '../../src/pages/es/corrections.astro';
import Footer from '../../src/components/static/Footer.astro';
import ProvenanceBadge from '../../src/components/static/ProvenanceBadge.astro';
import { TIER_SCALE } from '../../src/lib/source-tiers';
import { loadCorrections } from '../../src/lib/corrections';
import { canonicals } from '../helpers/html-head';

const SITE = 'https://watchboard.dev';
let container: AstroContainer;

const render = (component: unknown, path: string, props: Record<string, unknown> = {}) =>
  container.renderToString(component as never, { props, request: new Request(`${SITE}${path}`) });

/** Text content with tags dropped and the entities Astro emits decoded. */
const text = (html: string) =>
  html.replace(/<[^>]+>/g, ' ').replace(/&#39;/g, "'").replace(/&quot;/g, '"').replace(/&amp;/g, '&').replace(/\s+/g, ' ');

beforeAll(async () => {
  container = await AstroContainer.create({ renderers: await loadRenderers([getContainerRenderer()]) });
});

describe('/methodology/', () => {
  it('explains the pipeline, renders the tier table from code and links reporting and corrections', async () => {
    const html = await render(Methodology, '/methodology/');
    const t = text(html);
    expect(canonicals(html)).toEqual([`${SITE}/methodology/`]);
    expect(t).toContain('Light scan — every 15 minutes, no AI');
    expect(t).toContain('Heavy scan — every 6 hours, AI');
    expect(t).toContain('structured run report');
    expect(t).toContain('Meetings, summits, cooperation frameworks, reactions without a figure');
    for (const rule of Object.values(TIER_SCALE)) expect(t).toContain(rule);
    expect(t).toContain('What "unverified" means');
    expect(html).toContain('template=data-correction.yml');
    expect(html).toContain('href="/corrections/"');
    expect(t).toContain('AI-generated summary from cited sources');
  });

  it('has a Spanish version linking the Spanish corrections log', async () => {
    const html = await render(MethodologyEs, '/es/methodology/');
    const t = text(html);
    expect(html).toMatch(/<html lang="es"/);
    expect(canonicals(html)).toEqual([`${SITE}/es/methodology/`]);
    expect(t).toContain('Resumen generado con IA a partir de fuentes citadas');
    expect(t).toContain('Escaneo ligero — cada 15 minutos, sin IA');
    expect(t).toContain('Reuniones, cumbres, marcos de cooperación, reacciones sin cifra');
    for (const rule of Object.values(TIER_SCALE)) expect(t).toContain(rule);
    expect(html).toContain('href="/es/corrections/"');
  });
});

describe('/corrections/', () => {
  it('lists every entry of the log, newest first, with its reference', async () => {
    const entries = loadCorrections();
    for (const [page, path, lang] of [[Corrections, '/corrections/', 'en'], [CorrectionsEs, '/es/corrections/', 'es']] as const) {
      const html = await render(page, path);
      const ids = [...html.matchAll(/data-correction-id="([^"]+)"/g)].map((m) => m[1]);
      expect(ids).toEqual(entries.map((c) => c.id));
      for (const c of entries) {
        expect(text(html)).toContain(c.wrong[lang]);
        expect(html).toContain(`href="${c.reference}"`);
      }
      expect(html).toContain('template=data-correction.yml');
    }
  });
});

describe('Footer', () => {
  const meta = { lastUpdated: '2026-12-08T00:00:00Z', footerNote: 'Note' };

  it('links the methodology and the corrections log', async () => {
    const html = await render(Footer, '/iran-conflict/', { meta, trackerSlug: 'iran-conflict' });
    expect(html).toMatch(/<a href="\/methodology\/" data-footer-link="methodology">/);
    expect(html).toMatch(/<a href="\/corrections\/" data-footer-link="corrections">/);
  });

  it('links the Spanish pages from Spanish URLs', async () => {
    const html = await render(Footer, '/es/iran-conflict/', { meta, trackerSlug: 'iran-conflict' });
    expect(html).toContain('href="/es/methodology/"');
    expect(html).toContain('href="/es/corrections/"');
    // The update time in the page's format, not the raw ISO string (round 2, #10).
    expect(html).toContain('<time datetime="2026-12-08T00:00:00Z">8 dic 2026, 00:00 UTC</time>');
    expect(await render(Footer, '/iran-conflict/', { meta, trackerSlug: 'iran-conflict' })).toContain('>Dec 8, 2026, 00:00 UTC</time>');
  });
});

describe('ProvenanceBadge', () => {
  const ai = { method: 'llm', model: 'claude', generatedAt: '2026-09-06T14:00:00Z' };

  it('shows the AI label line with the methodology link next to the badge', async () => {
    const html = await render(ProvenanceBadge, '/iran-conflict/', { provenance: ai });
    expect(text(html)).toContain('AI · Claude · 6 Sep');
    expect(text(html)).toContain('AI-generated summary from cited sources · Methodology');
    expect(html).toContain('href="/methodology/"');
  });

  it('in Spanish, links the Spanish methodology', async () => {
    const html = await render(ProvenanceBadge, '/es/iran-conflict/', { provenance: ai, locale: 'es' });
    expect(text(html)).toContain('Resumen generado con IA a partir de fuentes citadas · Metodología');
    expect(html).toContain('href="/es/methodology/"');
    // The month in Spanish, not "6 Sep" (audit round 2, #10).
    expect(text(html)).toContain('IA · Claude · 6 sept');
  });

  it('labels text with no provenance record as AI too, and editorial text not at all', async () => {
    expect(text(await render(ProvenanceBadge, '/x/', {}))).toContain('AI-generated summary from cited sources');
    const editorial = await render(ProvenanceBadge, '/x/', { provenance: { method: 'human' } });
    expect(text(editorial)).not.toContain('AI-generated');
    expect(editorial).toContain('href="/methodology/"');
  });

  it('compact: the badge itself is the methodology link and the label is in its tooltip', async () => {
    const html = await render(ProvenanceBadge, '/x/', { provenance: ai, compact: true });
    expect(html).toMatch(/<a [^>]*class="provenance-badge provenance-ai[^"]*"[^>]*href="\/methodology\/"/);
    expect(html).toMatch(/title="AI-generated summary from cited sources · Methodology — Provenance: AI · Claude · 6 Sep/);
  });
});
