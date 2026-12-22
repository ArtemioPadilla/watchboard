import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { DEFAULT_LIVE_UPDATE_POLICY, markAsDraft } from './draft-tracker';

// A real tracker created by the hourly scan's new_tracker branch (Nov 2026):
// status "active", no ai.updatePolicy — exactly what the gate must correct.
const created = () =>
  JSON.parse(readFileSync('trackers/paraguay-pena-impeachment/tracker.json', 'utf8')) as Record<string, any>;

describe('markAsDraft', () => {
  it('forces an active tracker to draft', () => {
    const { config, changes } = markAsDraft(created());
    expect(config.status).toBe('draft');
    expect(changes.join(' ')).toContain('"active" -> "draft"');
  });

  it('adds the default update policy when the model left it out', () => {
    const raw = created();
    expect(raw.ai.updatePolicy).toBeUndefined();
    const { config } = markAsDraft(raw);
    expect(config.ai).toMatchObject({ updatePolicy: { escalation: [1, 1, 3, 7, 14, 30], quietThreshold: 0 } });
    // The frozen default is not shared with the written object.
    expect((config.ai as any).updatePolicy.escalation).not.toBe(DEFAULT_LIVE_UPDATE_POLICY.escalation);
  });

  it('keeps a policy the model did write', () => {
    const raw = created();
    raw.ai.updatePolicy = { escalation: [1, 2], quietThreshold: 1 };
    expect(markAsDraft(raw).config.ai).toMatchObject({ updatePolicy: { escalation: [1, 2], quietThreshold: 1 } });
  });

  it('does not mutate its input or expand schema defaults into the file', () => {
    const raw = created();
    delete raw.tone;
    const { config } = markAsDraft(raw);
    expect(raw.status).toBe('active');
    expect('tone' in config).toBe(false);
  });

  it('is idempotent on an already valid draft', () => {
    const once = markAsDraft(created()).config;
    expect(markAsDraft(once).changes).toEqual([]);
  });

  it('rejects a config that fails TrackerConfigSchema', () => {
    const raw = created();
    delete raw.shortName;
    expect(() => markAsDraft(raw)).toThrow(/TrackerConfigSchema.*shortName/);
    expect(() => markAsDraft([])).toThrow(/not a JSON object/);
  });
});
