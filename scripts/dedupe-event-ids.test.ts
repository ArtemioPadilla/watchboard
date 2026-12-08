import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { dedupeTrackers } from './dedupe-event-ids';
import {
  collectEvents,
  editFile,
  eventIdKey,
  findDuplicateEventIds,
  mergeEvents,
  uniqueId,
  type EventObject,
} from './lib/event-ids';
import { eventToSlug } from '../src/lib/event-slug';

const ev = (over: Partial<EventObject> & { id: string }): EventObject => ({
  year: '2026',
  title: 'Title',
  type: 'political',
  detail: 'Short.',
  sources: [{ name: 'Reuters', tier: 2, url: 'https://reuters.com/a', pole: 'western' }],
  ...over,
});

let root: string;
let data: string;

function write(rel: string, value: unknown, raw?: string) {
  const fp = join(data, rel);
  mkdirSync(join(fp, '..'), { recursive: true });
  writeFileSync(fp, raw ?? JSON.stringify(value, null, 2) + '\n');
}
const read = (rel: string) => JSON.parse(readFileSync(join(data, rel), 'utf8'));

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'dedupe-ids-'));
  data = join(root, 't', 'data');
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

describe('eventIdKey', () => {
  it('is the ID part of the permalink slug, so a_b and a-b collide', () => {
    expect(eventIdKey('Foo_Bar 2026')).toBe(eventToSlug('2026-01-01', 'Foo_Bar 2026').slice('2026-01-01-'.length));
    expect(eventIdKey('a_b')).toBe(eventIdKey('a-b'));
  });
});

describe('findDuplicateEventIds', () => {
  it('finds an ID used in timeline.json and in a daily partition', () => {
    write('timeline.json', [{ era: 'E', events: [ev({ id: 'x' }), ev({ id: 'y' })] }]);
    write('events/2026-04-30.json', [ev({ id: 'x' })]);
    const groups = findDuplicateEventIds(collectEvents(data));
    expect(groups).toHaveLength(1);
    expect(groups[0].occurrences.map((o) => o.file)).toEqual(['timeline.json', 'events/2026-04-30.json']);
  });
});

describe('mergeEvents', () => {
  it('keeps the keeper identity, takes the richer text and unions sources and media', () => {
    const keeper = ev({ id: 'k', year: 'Apr 30, 2026', detail: 'short', media: [{ type: 'image', url: 'https://m/1' }] });
    const other = ev({
      id: 'k',
      year: '2026',
      detail: 'a much longer description',
      sources: [{ name: 'AP', tier: 2, url: 'https://ap.org/b' }, { name: 'Reuters', tier: 2, url: 'https://reuters.com/a/' }],
      media: [{ type: 'image', url: 'https://m/1' }, { type: 'image', url: 'https://m/2' }],
      confidence: 'high',
    });
    const m = mergeEvents(keeper, other);
    expect(m.year).toBe('Apr 30, 2026');
    expect(m.detail).toBe('a much longer description');
    expect((m.sources as { url: string }[]).map((s) => s.url)).toEqual(['https://ap.org/b', 'https://reuters.com/a/']);
    expect((m.media as { url: string }[]).map((s) => s.url)).toEqual(['https://m/1', 'https://m/2']);
    expect(m.confidence).toBe('high');
  });
});

describe('uniqueId', () => {
  it('follows the ID style and skips taken keys', () => {
    expect(uniqueId('a-b', '2026-05-01', new Set())).toBe('a-b-2026-05-01');
    expect(uniqueId('a_b', '2026-05-01', new Set())).toBe('a_b_2026-05-01');
    expect(uniqueId('a-b-2026-05-01', '2026-05-01', new Set([eventIdKey('a-b-2026-05-01-2')]))).toBe('a-b-2026-05-01-3');
  });
});

describe('editFile', () => {
  it('leaves every untouched byte alone, including non-standard formatting', () => {
    const raw = '[\n  { "era": "E", "events": [\n    {"id":"keep","year":"2026","title":"t","type":"x","detail":"d","sources":[ { "name": "A", "tier": 1 } ]},\n    {"id":"drop","year":"2026","title":"t","type":"x","detail":"d","sources":[]}\n  ] }\n]\n';
    const out = editFile(raw, 'timeline.json', new Map(), new Map([['r', { index: [0, 1] }]]));
    expect(out).toBe('[\n  { "era": "E", "events": [\n    {"id":"keep","year":"2026","title":"t","type":"x","detail":"d","sources":[ { "name": "A", "tier": 1 } ]}\n  ] }\n]\n');
  });
});

describe('dedupeTrackers', () => {
  it('merges the timeline.json copy of a partition event into the partition', () => {
    const other = ev({ id: 'other' });
    write('timeline.json', [
      { era: 'Old', events: [other, ev({ id: 'dup', detail: 'The long, richer description.', sources: [{ name: 'AP', tier: 2, url: 'https://ap.org/x' }] })] },
    ]);
    write('events/2026-04-30.json', [ev({ id: 'dup', year: 'Apr 30, 2026' })]);

    const [report] = dedupeTrackers(root);
    expect(report).toMatchObject({ tracker: 't', merged: 1, renamed: 0 });

    expect(read('timeline.json')).toEqual([{ era: 'Old', events: [other] }]);
    const [kept] = read('events/2026-04-30.json');
    expect(kept.year).toBe('Apr 30, 2026');
    expect(kept.detail).toBe('The long, richer description.');
    expect(kept.sources.map((s: { name: string }) => s.name)).toEqual(['AP', 'Reuters']);
  });

  it('merges IDs that only differ in punctuation (same URL) on the same day', () => {
    write('timeline.json', [{ era: 'E', events: [ev({ id: 'x', title: 'Keep' }), ev({ id: 'a_b', year: 'Sep 15, 2026', title: 'One' })] }]);
    write('events/2026-09-15.json', [ev({ id: 'a-b', title: 'One, reworded' })]);
    dedupeTrackers(root);
    expect(read('timeline.json')[0].events.map((e: EventObject) => e.id)).toEqual(['x']);
    expect(read('events/2026-09-15.json')[0].id).toBe('a-b');
  });

  it('gives the later of two different events a new ID instead of dropping it', () => {
    write('events/2026-03-01.json', [ev({ id: 'summit', title: 'First summit' })]);
    write('events/2026-06-20.json', [ev({ id: 'summit', title: 'Second summit' })]);
    const [report] = dedupeTrackers(root);
    expect(report).toMatchObject({ merged: 0, renamed: 1 });
    expect(read('events/2026-03-01.json')[0]).toMatchObject({ id: 'summit', title: 'First summit' });
    expect(read('events/2026-06-20.json')[0]).toMatchObject({ id: 'summit-2026-06-20', title: 'Second summit' });
  });

  it('drops an era left empty, writes nothing on --dry-run, and is idempotent', () => {
    write('timeline.json', [
      { era: 'A', events: [ev({ id: 'a' })] },
      { era: 'B', events: [ev({ id: 'b', year: 'May 2, 2026' })] },
    ]);
    write('events/2026-05-02.json', [ev({ id: 'b' })]);
    const before = readFileSync(join(data, 'timeline.json'), 'utf8');

    const [dry] = dedupeTrackers(root, { dryRun: true });
    expect(dry.files).toEqual(['timeline.json']);
    expect(readFileSync(join(data, 'timeline.json'), 'utf8')).toBe(before);

    dedupeTrackers(root);
    expect(read('timeline.json').map((e: { era: string }) => e.era)).toEqual(['A']);
    expect(findDuplicateEventIds(collectEvents(data))).toEqual([]);
    expect(dedupeTrackers(root)).toEqual([]);
  });
});
