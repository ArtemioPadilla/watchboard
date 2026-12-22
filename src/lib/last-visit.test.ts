import { describe, expect, it } from 'vitest';
import { MAX_IDS, MAX_TOPICS, parseSeen, visitTopic, VISIT_GAP_MS, type SeenStore } from './last-visit';

const DAY = 86_400_000;
const T0 = Date.UTC(2026, 11, 18, 9);

describe('visitTopic', () => {
  it('says nothing on a first visit, nor on its reloads', () => {
    const first = visitTopic({}, 'gaza-war', ['b', 'a'], T0);
    expect(first.visit).toBeNull();
    const reload = visitTopic(first.store, 'gaza-war', ['c', 'b', 'a'], T0 + 60_000);
    expect(reload.visit).toBeNull();
  });

  it('names what was not there last time, however old its date', () => {
    const { store } = visitTopic({}, 'x', ['dec-18', 'dec-16'], T0);
    // dec-17 was filed late: it goes between the two the reader had seen.
    const back = visitTopic(store, 'x', ['dec-19', 'dec-18', 'dec-17', 'dec-16'], T0 + DAY);
    expect(back.visit).toEqual({ fresh: ['dec-19', 'dec-17'], since: T0 });
  });

  it('keeps the marks through the visit and drops them on the next', () => {
    const one = visitTopic({}, 'x', ['a'], T0).store;
    const two = visitTopic(one, 'x', ['b', 'a'], T0 + DAY);
    const reload = visitTopic(two.store, 'x', ['b', 'a'], T0 + DAY + VISIT_GAP_MS - 1);
    expect(reload.visit).toEqual({ fresh: ['b'], since: T0 });
    const later = visitTopic(reload.store, 'x', ['b', 'a'], T0 + 2 * DAY);
    expect(later.visit).toBeNull();
  });

  it('does not call new an event that had left the list and came back', () => {
    const one = visitTopic({}, 'x', ['a', 'b'], T0).store;
    const two = visitTopic(one, 'x', ['c', 'a'], T0 + DAY).store;
    expect(visitTopic(two, 'x', ['c', 'b'], T0 + 2 * DAY).visit).toBeNull();
  });

  it('keeps topics apart and the store small', () => {
    let store: SeenStore = {};
    for (let i = 0; i < MAX_TOPICS + 20; i++) store = visitTopic(store, `t${i}`, Array.from({ length: 200 }, (_, n) => `e${n}`), T0 + i).store;
    expect(Object.keys(store)).toHaveLength(MAX_TOPICS);
    expect(store.t0).toBeUndefined();
    expect(store[`t${MAX_TOPICS + 19}`].seen).toHaveLength(MAX_IDS);
  });
});

describe('parseSeen', () => {
  it('reads back what it saved and treats anything else as empty', () => {
    const { store } = visitTopic({}, 'x', ['a'], T0);
    expect(parseSeen(JSON.stringify(store))).toEqual(store);
    for (const bad of [null, '', '[]', '7', '{"x":1}', '{"x":{"at":1}}', '{oops']) expect(parseSeen(bad)).toEqual({});
  });
});
