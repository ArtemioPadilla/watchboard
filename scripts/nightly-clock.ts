#!/usr/bin/env tsx
/**
 * nightly-clock.ts — prints `{ slug: ISO }`, the time the nightly's cadence
 * counts from for every tracker (scripts/lib/nightly-clock.ts). Read once by
 * update-data.yml's resolve step.
 *
 * Usage: npx tsx scripts/nightly-clock.ts [--root <repo>] > /tmp/nightly-clock.json
 */
import { nightlyClock } from './lib/nightly-clock';

const i = process.argv.indexOf('--root');
process.stdout.write(JSON.stringify(nightlyClock(i >= 0 ? process.argv[i + 1] : process.cwd())) + '\n');
