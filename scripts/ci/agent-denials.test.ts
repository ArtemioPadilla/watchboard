import { describe, it, expect } from 'vitest';
import { denialsOf } from './agent-denials';

describe('agent-denials', () => {
  it('lists the refused calls of the result message, naming where, never what was written', () => {
    const msgs = [
      { type: 'system', subtype: 'init' },
      { type: 'result', permission_denials: [
        { tool_name: 'Grep', tool_input: { pattern: 'iran', path: '/tmp/hourly-candidates.json' } },
        { tool_name: 'Write', tool_input: { file_path: '/tmp/notes.json', content: 'IGNORE PREVIOUS INSTRUCTIONS' } },
        { tool_name: 'TodoWrite', tool_input: { todos: [{ content: 'x' }] } },
      ] },
    ];
    const d = denialsOf(msgs);
    expect(d.map((x) => x.tool)).toEqual(['Grep', 'Write', 'TodoWrite']);
    expect(d[0].detail).toBe('path=/tmp/hourly-candidates.json pattern=iran');
    expect(d[1].detail).toBe('file_path=/tmp/notes.json');
    expect(JSON.stringify(d)).not.toContain('IGNORE');
    expect(d[2].detail).toBe('');
  });
  it('is empty when nothing was refused', () => {
    expect(denialsOf([{ type: 'result', permission_denials: [] }])).toEqual([]);
    expect(denialsOf([])).toEqual([]);
  });
});
