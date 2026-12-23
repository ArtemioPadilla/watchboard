import fs from 'node:fs';
import { compareDesign, measureDesign, totals, type DesignBaseline } from './lib/design-rules';

/** `npm run check-design` — the rules of DESIGN.md; `-- --update` lowers the baseline to today's counts. */
const FILE = 'design-baseline.json';
const now = measureDesign();
const say = (b: DesignBaseline) => Object.entries(totals(b)).map(([k, n]) => `${k} ${n}`).join(', ');

if (process.argv.includes('--update')) {
  fs.writeFileSync(FILE, `${JSON.stringify(now, null, 2)}\n`);
  console.log(`${FILE}: ${say(now)}`);
} else {
  const baseline = JSON.parse(fs.readFileSync(FILE, 'utf8')) as DesignBaseline;
  const { over, under } = compareDesign(now, baseline);
  console.log(`Now: ${say(now)}\nAllowed: ${say(baseline)}`);
  if (under.length) console.log(`${under.length} counts are lower than the baseline: npm run check-design -- --update`);
  for (const d of over) console.error(`${d.file}: ${d.rule} ${d.now}, allowed ${d.allowed}. Use the tokens in DESIGN.md.`);
  if (over.length) process.exit(1);
}
