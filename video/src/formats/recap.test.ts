import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { RecapPlanSchema } from './recap';

const ROOT = join(import.meta.dirname, '../../recaps');
const files = readdirSync(ROOT).flatMap((y) => readdirSync(join(ROOT, y)).map((f) => join(y, f)));

describe('the recaps kept in video/recaps', () => {
  it('has some', () => expect(files.length).toBeGreaterThan(0));
  it.each(files)('%s is a valid plan, in order, with a source for every story', (f) => {
    const p = RecapPlanSchema.parse(JSON.parse(readFileSync(join(ROOT, f), 'utf8')));
    expect(p.lang).toBe(f.includes('.es.') ? 'es' : 'en');
    const dates = p.stories.map((s) => s.date);
    expect(dates).toEqual([...dates].sort());
    for (const s of p.stories) {
      expect(s.date.startsWith(String(p.year)), s.id).toBe(true);
      expect(s.source.url, s.id).toMatch(/^https:\/\//);
      // A highlight that is not in the sentence colours nothing, in silence.
      if (s.highlight) expect(s.text, s.id).toContain(s.highlight);
    }
  });
});
