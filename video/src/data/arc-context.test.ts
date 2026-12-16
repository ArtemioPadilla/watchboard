import { describe, it, expect, vi } from 'vitest';

// fetch-breaking resolves its state path at import: keep it out of the repo (see fetch-breaking.test.ts).
vi.hoisted(() => {
  const tmp = process.env.TMPDIR ?? '/tmp';
  process.env.WATCHBOARD_VIDEO_STATE_DIR = `${tmp.replace(/\/$/, '')}/wb-video-arc-${process.pid}-${Date.now()}`;
});
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { arcContextFor, loadTrackerEvents } from './arc-context.js';
import { withArcContext } from './fetch-breaking.js';
import { DEFAULT_SLIDE_STYLE, slideStyleSchema } from './slide-style.js';
import type { BreakingTracker } from './types.js';

const SLUG = 'somalia-conflict';

/** A tracker whose Dec 12 event says it follows the Dec 11 crash, one whose events only share a subject, and filler. */
function fixture(): string {
  const dir = mkdtempSync(join(tmpdir(), 'wb-arc-'));
  const write = (slug: string, day: string, events: unknown[]) => {
    mkdirSync(join(dir, slug, 'data', 'events'), { recursive: true });
    writeFileSync(join(dir, slug, 'data', 'events', `${day}.json`), JSON.stringify(events));
  };
  write(SLUG, '2026-11-01', Array.from({ length: 40 }, (_, i) => ({ id: `f${i}`, year: 'Nov 1, 2026', title: `Routine update number ${i} on general matters` })));
  write(SLUG, '2026-12-11', [{ id: 'crash', year: 'Dec 11, 2026', title: 'Thirteen killed in helicopter crash in Somalia, defence ministry says' }]);
  write(SLUG, '2026-12-12', [
    { id: 'withdraw', year: 'Dec 12, 2026', title: 'Uganda to withdraw remaining air crew from Somalia after helicopter crash' },
    { id: 'pirates2', year: 'Dec 12, 2026', title: 'Eureka tanker diverted to Puntland coast by pirates' },
  ]);
  write(SLUG, '2026-12-10', [{ id: 'pirates1', year: 'Dec 10, 2026', title: 'Pirates seize Eureka tanker in Gulf of Aden' }]);
  return dir;
}

const tracker = (eventId?: string): BreakingTracker => ({
  slug: SLUG, name: 'Somalia', icon: '', headline: 'Uganda to withdraw air crew', kpiLabel: 'DAY', kpiValue: 1, kpiPrefix: '', kpiSuffix: '',
  sourceTier: 2, sourceLabel: 'Reuters', mapCenter: [0, 0], thumbnailUrls: [], ...(eventId ? { eventId, eventDate: '2026-12-12' } : {}),
});

describe('arc context on a slide (ON-12)', () => {
  const dir = fixture();
  const events = loadTrackerEvents(SLUG, dir);

  it('says what the story follows when its event names an earlier one', () => {
    expect(arcContextFor(events, SLUG, 'withdraw', '2026-12-14', 90)).toBe(
      'Follows Dec 11: Thirteen killed in helicopter crash in Somalia, defence ministry says',
    );
    expect(withArcContext(tracker('withdraw'), dir, '2026-12-14').arcContext).toBe(
      'Follows Dec 11: Thirteen killed in helicopter crash in Somalia, defence ministry says',
    );
  });

  it('says nothing for the first step, a same-subject thread, an old arc or a line too long', () => {
    expect(arcContextFor(events, SLUG, 'crash', '2026-12-14', 90)).toBeNull();
    // pirates1 → pirates2 is a thread (same story, no stated cause): not enough for a public "follows".
    expect(arcContextFor(events, SLUG, 'pirates2', '2026-12-14', 90)).toBeNull();
    expect(arcContextFor(events, SLUG, 'withdraw', '2026-12-20', 90)).toBeNull();
    expect(arcContextFor(events, SLUG, 'withdraw', '2026-12-14', 60)).toBeNull();
    expect(withArcContext(tracker(), dir, '2026-12-14')).not.toHaveProperty('arcContext');
  });

  it('has a default arc line style the Studio schema accepts', () => {
    expect(slideStyleSchema.parse(DEFAULT_SLIDE_STYLE).arcLine.maxChars).toBe(90);
  });
});
