/**
 * The explorer's "Current role" comes from the dated statements on disk
 * (statements-node.ts currentRolesById). Gadi Eisenkot became Israel's prime
 * minister on 2026-12-10 (ontology/statements/2026-12.json), and Benjamin
 * Netanyahu holds no office there any more.
 */
import { describe, expect, it } from 'vitest';
import { currentRolesById } from './statements-node';
import { loadRolesProvider } from './explorer-node';

describe('explorer current roles from the dated statements', () => {
  it('finds the offices in force for the people the statements name by QID', () => {
    const byId = currentRolesById(process.cwd(), '2026-12-20');
    const all = [...byId.values()].flat();
    expect(all.length).toBeGreaterThan(5);
    for (const r of all) {
      expect(['Head of state', 'Head of government']).toContain(r.role);
      expect(r.since).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    }
    const eisenkot = byId.get('Q796885');
    expect(eisenkot?.map((r) => r.role)).toContain('Head of government');
    expect(eisenkot?.find((r) => r.role === 'Head of government')?.of).toMatch(/Israel/);
    expect(byId.get('Q43723')).toBeUndefined(); // Netanyahu
  });

  it('gives the explorer a provider that answers for any id', async () => {
    const roles = await loadRolesProvider(process.cwd(), '2026-12-20');
    expect(roles).toBeDefined();
    expect(roles!('Q796885').length).toBeGreaterThan(0);
    expect(roles!('Q-not-a-person')).toEqual([]);
  });
});
