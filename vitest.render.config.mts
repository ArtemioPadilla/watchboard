import { getViteConfig } from 'astro/config';

// Tests that render .astro components through Astro's container API
// (tests/render/*.render-test.ts). They need Astro's Vite plugins, which the
// plain vitest.config.ts deliberately does not load, so they run as a second
// pass of `npm test`. The file suffix keeps them out of the first pass.
//
// The cast: getViteConfig is typed against Vite's UserConfig, which does not
// know vitest's `test` key; vitest reads it all the same.
const config = {
  test: {
    environment: 'node',
    include: ['tests/render/**/*.render-test.ts'],
    testTimeout: 60_000,
    // The pages are imported and rendered in `beforeAll`: the same work, the same limit.
    hookTimeout: 60_000,
  },
} as Parameters<typeof getViteConfig>[0];

export default getViteConfig(config);
