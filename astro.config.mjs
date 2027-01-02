import { defineConfig } from 'astro/config';
import react from '@astrojs/react';
import sitemap from '@astrojs/sitemap';
import { fileURLToPath } from 'node:url';
import { sitemapIncludes, serializeSitemapItem } from './src/lib/seo';
import { getSeoIndex } from './src/lib/seo-index';
import { movedEventRedirects, subjectRedirects } from './src/lib/subjects-node';

const SITE = 'https://watchboard.dev';
const BASE = '/';
const ROOT = fileURLToPath(new URL('.', import.meta.url));

// Sitemap (F-03, F-09, E6-03). Every page of a thin tracker is left out — the
// same index makes BaseLayout.astro mark those pages noindex — and each URL
// gets lastmod from the latest event it shows plus xhtml:link alternates for
// the routes that exist in every locale. Entity pages (ontology ON-10) exist
// only for entities over the SEO guard; the index lists them, so an
// /entity/{id}/ URL it does not know never enters the sitemap, and each one
// gets the newest event it shows as lastmod and an en/es/x-default set.
// The index is built lazily, on the first URL, so loading this config (dev
// server, astro sync) reads no data.
// serializeSitemapItem never throws: the integration answers a throwing
// serialize by writing no sitemap at all while the build stays green.
const buildNow = new Date();
const seoIndex = () => getSeoIndex(ROOT, buildNow);
const sitemapOptions = {
  filter: (url) => sitemapIncludes(url, BASE, seoIndex()),
  serialize: (item) => serializeSitemapItem(item, { siteUrl: SITE, basePath: BASE, index: seoIndex(), now: buildNow }),
};

export default defineConfig({
  integrations: [react(), sitemap(sitemapOptions)],
  output: 'static',
  site: SITE,
  base: BASE,
  // Lossless: a line break or a space between two inline elements stays a
  // space, as in HTML. Astro 7's default ('jsx') drops them, and the pages
  // were written before it: "a tier ≤ 2source published it" on /methodology/,
  // "(tier2)" beside a source (2026-12-22).
  compressHTML: true,
  // One page about the feeds, not two.
  // And one page per name: the ones we follow have their topic's.
  redirects: { '/rss': '/feeds/', ...subjectRedirects(ROOT), ...movedEventRedirects(ROOT) },
  // Astro's own bar floats at the bottom centre of `astro dev` and takes the
  // presses meant for what a page puts there: the browser tests go without it.
  devToolbar: { enabled: process.env.E2E_DEV_SERVER !== '1' },
  // Note: /rss is a real page (src/pages/rss/index.astro), not a redirect.
  // Astro's generated redirect stub is bare HTML with no <head> from
  // BaseLayout, so an RSS reader pointed at /rss would get a page containing
  // no feed autodiscovery and no way to find the actual feed.
  i18n: {
    defaultLocale: 'en',
    locales: ['en', 'es', 'fr', 'pt'],
    routing: {
      prefixDefaultLocale: false,
    },
  },
  // No `image:` block on purpose. Nothing here uses Astro's image service:
  // no `astro:assets` import, no <Image>/<Picture>/getImage call, no content
  // collection with an `image()` schema and no markdown. The eleven-host
  // `remotePatterns` allowlist that used to sit here therefore optimised
  // nothing. Event media is rendered as plain <img> from the URLs in each
  // event's `media` array.
  //
  // sharp IS invoked, though not through this config:
  // src/pages/og/[tracker].png.ts imports it directly to compose the tracker
  // OG cards. Its only input is public/textures/earth-dark-blend-4k.webp
  // (checked into this repo); the fallback card no longer goes through sharp
  // (src/lib/og-fallback-png.ts, B-02). An earlier version of this comment said that was
  // already all it received; it was wrong — the same file also downloaded up
  // to four third-party thumbnails per tracker and decoded them with sharp
  // during the build, which is the probable cause of the exit-134 heap
  // corruption aborts in CI (docs/reviews/2026-12, BX-01). That download is
  // gone, and tests/og-routes.test.ts fails if the tracker card regains
  // a network call, so the libvips and libheif advisories about decoding
  // untrusted input stay unreachable from the build.
  vite: {
    define: {
      CESIUM_BASE_URL: JSON.stringify('/cesium/'),
    },
    optimizeDeps: {
      // react-dom/client is CommonJS. Vite normally pre-bundles it so that
      // `createRoot` exists as a named export; astro 7's Rolldown-based
      // optimizer does not pick it up from an island's dynamic import, and the
      // browser then says, for every island:
      //
      //   SyntaxError: The requested module '/node_modules/react-dom/client.js'
      //     does not provide an export named 'createRoot'
      //
      // Nothing hydrates, no effect runs, no stylesheet applies, and every
      // Playwright hydration wait fails with "element(s) not found" — which is
      // what twenty-odd specs on this branch were actually reporting.
      //
      // Naming them explicitly is the documented Vite remedy for a CJS
      // dependency reached only through a dynamic import.
      include: ['react', 'react-dom', 'react-dom/client', 'react/jsx-runtime'],
    },
    server: {
      allowedHosts: ['.trycloudflare.com'],
    },
    build: {
      // Styles and scripts over 1 KB are files the pages share: inline, the same
      // blocks were 97 MB of the 1 GB the site may weigh (2 Jan 2027).
      assetsInlineLimit: 1024,
      // Optimal chunking strategy for better caching & parallel loading
      rollupOptions: {
        output: {
          manualChunks(id) {
            // Vendor chunk for React core
            if (id.includes('node_modules/react/') || id.includes('node_modules/react-dom/')) {
              return 'vendor-react';
            }
            // Separate heavy globe/3D libs
            if (id.includes('node_modules/three/') || id.includes('node_modules/globe.gl') || id.includes('node_modules/react-globe.gl')) {
              return 'vendor-globe';
            }
            // No group for the texts (src/i18n/translations.ts, 45 KB): a group
            // takes its imports with it, and `locales.ts`, which every page
            // asks for, then brought all the texts along.
          },
        },
      },
    },
  },
});
