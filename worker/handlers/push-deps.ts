/**
 * Dependencies of the public push routes, injectable for tests: the clock,
 * fetch (tracker directory) and the rate-limit counter store.
 */
import type { FetchLike } from '../lib/push-subs';
import type { CounterStore } from '../lib/rate-limit';

export interface PushDeps {
  fetch: FetchLike;
  now: () => number;
  /** Counter store for per-client limits; absent = no rate limit (logged). */
  limiter?: CounterStore;
}

export const DEFAULT_PUSH_DEPS: PushDeps = {
  fetch: (input, init) => fetch(input, init),
  now: () => Date.now(),
};
