/**
 * Event files carry no `happening` field once the graph is fed at write time
 * (ontology/happenings/ is the record): the explorer must take membership from
 * the graph, or its shared-fact links and arcs go empty.
 */
import { describe, expect, it } from 'vitest';
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { readExplorerEvents } from './explorer-node';

describe('explorer events take their happening from the graph', () => {
  const dir = mkdtempSync(join(tmpdir(), 'explorer-hp-'));
  mkdirSync(join(dir, 'data', 'events'), { recursive: true });
  writeFileSync(join(dir, 'data', 'events', '2026-12-19.json'), JSON.stringify([
    { id: 'a', year: 'Dec 19, 2026', title: 'Event A', sources: [{ tier: 2 }] },
    { id: 'b', year: 'Dec 19, 2026', title: 'Event B', happening: 'hp_old', sources: [{ tier: 2 }] },
  ]));

  it('reads membership by tracker/event id', () => {
    const ev = readExplorerEvents(dir, 't', new Map([['t/a', 'hp_20261219_x']]));
    expect(ev.get('a')?.happening).toBe('hp_20261219_x');
  });

  it('falls back to a field an old file still carries, and nothing otherwise', () => {
    const ev = readExplorerEvents(dir, 't', new Map());
    expect(ev.get('b')?.happening).toBe('hp_old');
    expect(ev.get('a')?.happening).toBeUndefined();
  });
});
