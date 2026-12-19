import { describe, it, expect, afterEach } from 'vitest';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { loadUnverifiedEventPaths } from './unverified-events-node';

describe('loadUnverifiedEventPaths', () => {
  let dir = '';
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  it('lists the event pages of marked events of the window, at the date of their `year`', () => {
    dir = mkdtempSync(join(tmpdir(), 'unverified-'));
    const ev = join(dir, 'haiti-collapse', 'data', 'events');
    mkdirSync(ev, { recursive: true });
    writeFileSync(join(ev, '2026-12-18.json'), JSON.stringify([
      { id: 'gangs-raid', year: 'Dec 17, 2026', status: 'unverified' },
      { id: 'reliefweb-update', year: 'Dec 18, 2026' },
    ]));
    writeFileSync(join(ev, '2026-10-01.json'), JSON.stringify([{ id: 'old', year: 'Oct 1, 2026', status: 'unverified' }]));
    writeFileSync(join(ev, 'broken.json'), '{');
    expect([...loadUnverifiedEventPaths(new Date('2026-12-20T05:00:00Z'), dir)]).toEqual(['/haiti-collapse/events/2026-12-17-gangs-raid/']);
  });
});
