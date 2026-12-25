/** social-history.ts — the public record of what we posted (`/_social/history.json`), as /social/ reads it. Pure. */

/**
 * Records with what the page needs. The first one, from April 2026, has no
 * `type`: asking for its letters took the whole list down.
 */
export function readHistory<T extends { date: string; type: string; text: string; tweetId: string; tracker: string; cost: number }>(raw: unknown): T[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .filter((e): e is Record<string, unknown> => Boolean(e) && typeof e === 'object' && typeof (e as { date?: unknown }).date === 'string')
    .map((e) => ({ ...e, type: e.type ?? 'other', text: e.text ?? '', tweetId: e.tweetId ?? '', tracker: e.tracker ?? '', cost: typeof e.cost === 'number' ? e.cost : 0 }) as unknown as T);
}

/** Posted on X, whose budget the page shows; Bluesky's ids are `at://` addresses. */
export const onX = (e: { tweetId: string }): boolean => !e.tweetId.startsWith('at://');
