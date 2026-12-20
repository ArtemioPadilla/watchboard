import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import { renderEventTypesPrompt, wordsByType } from './event-types';
import { EVENT_TYPES, typeIdFor } from '../../src/lib/ontology/event-types';

describe('event-type prompt fragment', () => {
  const text = renderEventTypesPrompt();
  it('lists every type of the vocabulary with its definition, and stays small', () => {
    for (const t of EVENT_TYPES.types) expect(text).toContain(`- ${t.id}`);
    expect(Buffer.byteLength(text)).toBeLessThan(6000);
  });
  it('offers only words that resolve to the type they are listed under', () => {
    const counts = new Map([['military', 999], ['attack', 500]]);
    for (const [id, words] of wordsByType(EVENT_TYPES, counts)) for (const w of words) expect(typeIdFor(w), w).toBe(id);
    expect(wordsByType(EVENT_TYPES, counts).get('conflict.assault')?.[0]).toBe('military');
  });
  it('is handed to both agents as a step output, never through $(…)', () => {
    for (const wf of ['update-data.yml', 'hourly-scan.yml']) {
      const src = fs.readFileSync(`.github/workflows/${wf}`, 'utf8');
      expect(src, wf).toContain('npx tsx scripts/prompts/event-types.ts > /tmp/event-types.txt && bash scripts/ci/set-output-file.sh event_types /tmp/event-types.txt');
      expect(src, wf).toMatch(/\$\{\{ steps\.(onto|ctx)\.outputs\.event_types \}\}/);
    }
  });
});

describe('reviewed aliases (ontology/event-types-reviewed.json)', () => {
  const reviewed = JSON.parse(fs.readFileSync('ontology/event-types-reviewed.json', 'utf8')) as { reviewed: { raw: string; typeId: string; reason: string }[] };
  it('are what event-types.json says, each with a reason', () => {
    for (const r of reviewed.reviewed) {
      expect(EVENT_TYPES.aliases[r.raw], r.raw).toBe(r.typeId);
      expect(r.reason.length).toBeGreaterThan(3);
    }
  });
});
