/**
 * /social/ rendered through Astro's container: the PostHog stub and the
 * frame-buster reach the page's <head> unchanged (security audit 2026-12-19,
 * step 12a; behaviour in tests/social-page-guards.test.ts).
 */
import { describe, it, expect, beforeAll } from 'vitest';
import { experimental_AstroContainer as AstroContainer } from 'astro/container';
import { loadRenderers } from 'astro:container';
import { getContainerRenderer } from '@astrojs/react/container-renderer';
import Social from '../../src/pages/social.astro';

let html = '';

beforeAll(async () => {
  const container = await AstroContainer.create({ renderers: await loadRenderers([getContainerRenderer()]) });
  html = await container.renderToString(Social as never, { request: new Request('https://watchboard.dev/social/') });
});

describe('/social/ head guards', () => {
  it('puts the hiding style, then the stub/frame-buster script, inside <head>', () => {
    const head = html.slice(0, html.indexOf('</head>'));
    const style = head.indexOf('<style id="social-antiframe">html{display:none !important}</style>');
    const script = head.indexOf("__watchboardDisabled: 'social'");
    expect(style).toBeGreaterThan(-1);
    expect(script).toBeGreaterThan(style);
    expect(head).toContain('window.self !== window.top');
    expect(head).toContain('name="robots" content="noindex, nofollow"');
  });
});
