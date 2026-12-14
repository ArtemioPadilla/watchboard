/**
 * The relaunched newsletter's pages rendered through Astro's container API:
 * the form starts closed ("coming soon") and posts to the Worker, and the
 * privacy notice covers PostHog (no recording, DNT), push and the newsletter,
 * in English and Spanish. The footer links both.
 */
import { describe, it, expect, beforeAll } from 'vitest';
import { experimental_AstroContainer as AstroContainer } from 'astro/container';
import { loadRenderers } from 'astro:container';
import { getContainerRenderer } from '@astrojs/react/container-renderer';
import Newsletter from '../../src/pages/newsletter.astro';
import NewsletterEs from '../../src/pages/es/newsletter.astro';
import Privacy from '../../src/pages/privacy.astro';
import PrivacyEs from '../../src/pages/es/privacidad.astro';
import Footer from '../../src/components/static/Footer.astro';
import { canonicals } from '../helpers/html-head';

const SITE = 'https://watchboard.dev';
let container: AstroContainer;

const render = (component: unknown, path: string, props: Record<string, unknown> = {}) =>
  container.renderToString(component as never, { props, request: new Request(`${SITE}${path}`) });

const text = (html: string) =>
  html.replace(/<[^>]+>/g, ' ').replace(/&#39;/g, "'").replace(/&quot;/g, '"').replace(/&amp;/g, '&').replace(/\s+/g, ' ');

beforeAll(async () => {
  container = await AstroContainer.create({ renderers: await loadRenderers([getContainerRenderer()]) });
});

describe('/newsletter/', () => {
  it('renders closed ("coming soon") until the Worker says it is configured', async () => {
    const html = await render(Newsletter, '/newsletter/');
    expect(canonicals(html)).toEqual([`${SITE}/newsletter/`]);
    expect(html).toMatch(/data-newsletter[^>]*data-state="soon"/);
    expect(html).toMatch(/<fieldset class="nl-fields"[^>]*disabled/);
    expect(html).toContain('data-api="https://push.watchboard.dev/newsletter"');
    const t = text(html);
    expect(t).toContain('Coming soon');
    expect(t).toContain('Double opt-in');
    expect(t).toContain('Signed up before December 2026?');
    expect(t).toContain('AI-generated summary from cited sources');
    expect(html).toContain('href="/privacy/"');
    // One checkbox per topic: the overview plus the ten domains, overview pre-checked.
    expect(html.match(/name="topics"/g)).toHaveLength(11);
    expect(html).toMatch(/value="overview"[^>]*checked/);
    // The consent box is never pre-checked.
    expect(html).not.toMatch(/name="consent"[^>]*checked/);
  });

  it('has a Spanish version', async () => {
    const html = await render(NewsletterEs, '/es/newsletter/');
    expect(html).toMatch(/<html lang="es"/);
    expect(canonicals(html)).toEqual([`${SITE}/es/newsletter/`]);
    const t = text(html);
    expect(t).toContain('Próximamente');
    expect(t).toContain('¿Te suscribiste antes de diciembre de 2026?');
    expect(html).toContain('href="/es/privacidad/"');
  });
});

describe('/privacy/', () => {
  it('covers analytics (no recording, DNT), browser storage, push and the newsletter', async () => {
    const html = await render(Privacy, '/privacy/');
    expect(canonicals(html)).toEqual([`${SITE}/privacy/`]);
    const t = text(html);
    expect(t).toContain('PostHog');
    expect(t).toContain('No session recording');
    expect(t).toContain('Do Not Track');
    expect(t).toContain('Cloudflare Web Analytics');
    expect(t).toContain('Push notifications');
    expect(t).toContain('Double opt-in');
    expect(t).toContain('at most 48 hours');
    expect(t).toContain('Resend');
    expect(t).toContain('April to December 2026');
  });

  it('has a Spanish version at /es/privacidad/', async () => {
    const html = await render(PrivacyEs, '/es/privacidad/');
    expect(html).toMatch(/<html lang="es"/);
    expect(canonicals(html)).toEqual([`${SITE}/es/privacidad/`]);
    const t = text(html);
    expect(t).toContain('No grabamos sesiones');
    expect(t).toContain('Do Not Track');
    expect(t).toContain('Notificaciones push');
    expect(t).toContain('un máximo de 48 horas');
    expect(t).toContain('derechos ARCO');
  });
});

describe('footer', () => {
  it('links the privacy notice and the newsletter in the page language', async () => {
    const meta = { lastUpdated: '2026-12-14', footerNote: '' };
    const en = await render(Footer, '/methodology/', { meta });
    expect(en).toContain('href="/privacy/"');
    expect(en).toContain('href="/newsletter/"');
    const es = await render(Footer, '/es/methodology/', { meta });
    expect(es).toContain('href="/es/privacidad/"');
    expect(es).toContain('href="/es/newsletter/"');
  });
});
