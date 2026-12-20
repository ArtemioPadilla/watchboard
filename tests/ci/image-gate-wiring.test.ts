import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { parse } from 'yaml';

type Step = { name?: string; run?: string; if?: string; 'continue-on-error'?: boolean; 'timeout-minutes'?: number };
const steps = (file: string, job: string): Step[] => (parse(readFileSync(`.github/workflows/${file}`, 'utf8')).jobs[job].steps as Step[]);
const idx = (s: Step[], name: string) => s.findIndex((x) => x.name === name);

describe('image gate wiring', () => {
  it('nightly finalize: after the agents, before the commit gate, non-blocking and time-boxed', () => {
    const s = steps('update-data.yml', 'finalize');
    const gate = s[idx(s, 'Check new media')];
    expect(gate.run).toContain('scripts/check-new-media.ts --base HEAD');
    expect(gate['continue-on-error']).toBe(true);
    expect(gate['timeout-minutes']).toBeGreaterThan(0);
    expect(idx(s, 'Check new media')).toBeLessThan(idx(s, 'Check for changes'));
  });

  it('hourly act: after the agent, before the push, for its own tracker', () => {
    const s = steps('hourly-scan.yml', 'act');
    const i = idx(s, 'Check new media');
    expect(s[i].run).toContain('--tracker "$TRACKER"');
    expect(s[i]['continue-on-error']).toBe(true);
    expect(s[i].if).toContain("format('{0}', steps.update_outcome.outputs.changed) != '0'");
    expect(i).toBeGreaterThan(idx(s, 'Update tracker data'));
    expect(i).toBeLessThan(idx(s, 'Commit and push'));
  });

  it('weekly: generic pictures are marked by the ontology refresh, whose stray check allows timeline.json', () => {
    const s = steps('ontology-refresh.yml', 'refresh');
    expect(s[idx(s, 'Mark generic pictures')].run).toBe('npx tsx scripts/mark-generic-media.ts --write');
    expect(idx(s, 'Mark generic pictures')).toBeLessThan(idx(s, 'Check what changed'));
    // The stray check's allow-list must accept a timeline.json the marking pass edits
    // (tested on the pattern itself: its spelling changed when #709 added locale copies).
    const run = String(s[idx(s, 'Check what changed')].run);
    const pattern = run.match(/grep -vE '([^']+)'/)?.[1];
    expect(pattern, 'the stray check greps with an allow-list').toBeDefined();
    const allowed = new RegExp(pattern!);
    expect(allowed.test('trackers/iran-conflict/data/timeline.json')).toBe(true);
    expect(allowed.test('trackers/iran-conflict/data/events/2026-12-19.json')).toBe(true);
    expect(allowed.test('scripts/wandered.ts')).toBe(false);
  });
});
