import { defineConfig } from 'vitest/config';

// Live-network tests are opt-in via RUN_LIVE_TESTS=1 (`npm run test:live`);
// see tests/helpers/live.ts. They get a longer timeout because the
// upstreams (DeepState, GDACS, Nominatim, OpenSky) are not ours.
const live = process.env.RUN_LIVE_TESTS === '1';

export default defineConfig({
  test: {
    environment: 'node',
    include: ['src/**/*.test.ts', 'tests/**/*.test.ts', 'scripts/**/*.test.ts'],
    // 20 s, not vitest's 5: many tests here spawn bash or tsx (workflow steps
    // run for real, CLIs under test) and take 5–9 s on a loaded runner. A 5 s
    // limit failed unrelated PRs three times on 2026-12-19; a hung test still
    // fails, just later.
    testTimeout: live ? 30_000 : 20_000,
  },
});
