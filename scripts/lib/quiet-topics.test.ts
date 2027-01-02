import { describe, expect, it } from 'vitest';
import { holdQuiet, type QuietInput, type QuietState } from './quiet-topics';

const NOW = new Date('2026-12-30T12:00:00Z');
const at = (h: number) => new Date(NOW.getTime() + h * 3_600_000);
const up = (tracker: string, summary: string) => ({ type: 'update' as const, tracker, data: JSON.stringify({ tracker, events: [{ summary, sources: [`https://x.org/${summary}`] }] }) });
const readers = new Map([['iran', 30], ['quiet', 2]]);
const go = (matrix: QuietInput['matrix'], state?: Partial<QuietState>, over: Partial<QuietInput> = {}) =>
  holdQuiet({ matrix, state, readers, urgent: (d) => d.includes('big'), open: () => true, now: NOW, ...over });
const events = (r: ReturnType<typeof go>, slug: string) => r.run.filter((e) => e.tracker === slug).flatMap((e) => JSON.parse(e.data).events.map((x: { summary: string }) => x.summary));

describe('holdQuiet', () => {
  it('a quiet topic runs, then waits, then takes all that waited in one session', () => {
    const a = go([up('quiet', 'one'), up('iran', 'x')]);
    expect(a.run.map((e) => e.tracker)).toEqual(['quiet', 'iran']);
    const b = go([up('quiet', 'two'), up('iran', 'y')], a.state, { now: at(5) });
    expect(b.run.map((e) => e.tracker)).toEqual(['iran']);
    expect(b.heldNow).toEqual(['quiet']);
    const c = go([up('quiet', 'three')], b.state, { now: at(10) });
    expect(c.run).toEqual([]);
    const d = go([], c.state, { now: at(24) });
    expect(events(d, 'quiet')).toEqual(['two', 'three']);
    expect(d.run).toHaveLength(1);
    expect(d.state.held).toEqual({});
  });

  it('what matters does not wait, and takes the rest with it', () => {
    const r = go([up('quiet', 'big')], { last: { quiet: at(-1).toISOString() }, held: { quiet: [up('quiet', 'small').data] } });
    expect(events(r, 'quiet')).toEqual(['small', 'big']);
    expect(r.released).toEqual(['quiet']);
  });

  it('a topic never read counts as quiet, but no figures at all hold nobody', () => {
    const last = { last: { new: at(-1).toISOString() } };
    expect(go([up('new', 'a')], last).heldNow).toEqual(['new']);
    expect(go([up('new', 'a')], last, { readers: new Map() }).heldNow).toEqual([]);
  });

  it('the drawer for news without a topic never waits', () => {
    expect(go([up('new', 'a')], { last: { new: at(-1).toISOString() } }, { exempt: (s) => s === 'new' }).heldNow).toEqual([]);
  });

  it('a topic that closed gives up what it held', () => {
    const r = go([], { last: { quiet: at(-30).toISOString() }, held: { quiet: [up('quiet', 'a').data] } }, { open: () => false });
    expect(r.run).toEqual([]);
    expect(r.state).toEqual({ last: {}, held: {} });
  });
});
