import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { limitOf, NOTE_FIELDS, noteProblem, FOOTER_LIMIT, NOTE_LIMIT } from '../src/lib/note-text';
import { renderLengthPrompt } from '../scripts/prompts/why-it-matters';

/**
 * Nothing published goes past the limits of src/lib/note-text.ts (plan 6.4).
 * On 2026-12-24, 612 notes did, one of them with 1,582 words. A note that
 * fails here reached main without scripts/settle-notes.ts: run it.
 */
describe('the notes of every topic', () => {
  it('fit their limits', () => {
    const long: string[] = [];
    for (const slug of readdirSync('trackers')) {
      for (const [file, fields] of Object.entries(NOTE_FIELDS)) {
        const path = `trackers/${slug}/data/${file}`;
        if (!existsSync(path)) continue;
        for (const row of [JSON.parse(readFileSync(path, 'utf8'))].flat() as Record<string, unknown>[]) {
          for (const f of fields) {
            const problem = typeof row[f] === 'string' ? noteProblem(row[f] as string, limitOf(f)) : null;
            if (problem) long.push(`${slug}/${file} ${row.id ?? ''} ${f}: ${problem}`);
          }
        }
      }
    }
    expect(long).toEqual([]);
  });

  it('every job that writes them says the same numbers and settles them', () => {
    expect(renderLengthPrompt()).toContain(`${NOTE_LIMIT.sentences} sentences and ${NOTE_LIMIT.words} words`);
    for (const name of ['update-data', 'hourly-scan', 'kpi-refresh', 'seed-tracker', 'init-tracker']) {
      const text = readFileSync(`.github/workflows/${name}.yml`, 'utf8');
      expect(text, name).toMatch(/settle-notes\.ts --base HEAD/);
      if (!/prompts\/why-it-matters/.test(text)) expect(text, name).toContain(`${NOTE_LIMIT.sentences} sentences and ${NOTE_LIMIT.words} words`);
    }
    expect(readFileSync('.github/workflows/init-tracker.yml', 'utf8')).toContain(`at most ${FOOTER_LIMIT.words} words`);
  });
});
