/**
 * media-gate.ts — the write-time image gate's rules (pure; I/O in
 * scripts/check-new-media.ts).
 *
 * Until December 2026 nothing looked at a picture when it was written: the
 * hourly prefetch kept any og:image URL, and the nightly agent had a prompt
 * rule. 20 of the 136 homepage pictures were 128 px Bluesky avatars, 3 were
 * broken and 6 were too narrow for the card (kg-audit §5). The gate probes
 * each picture a run adds (GET of the first 64 KB, image-probe.ts) and
 * records what it is: `width`, `height`, `format` when it is a photo, and
 * `suspect: true` + `suspectReason` when it is not. Nothing is deleted:
 * usableMedia() hides a suspect item and the link stays.
 */
import { thumbnailProblem } from '../../src/lib/media-utils';
import { probeOutcome, type ImageVerdict, type ProbeOutcome } from './image-probe';
import type { MediaLike } from './media-docs';

/** The picture of a media item: its thumbnail, else an image item's own URL. */
export function pictureUrl(m: MediaLike): string | undefined {
  if (typeof m.thumbnail === 'string' && m.thumbnail) return m.thumbnail;
  if (m.type === 'image' && typeof m.url === 'string' && m.url) return m.url;
  return undefined;
}

/**
 * Items of `current` whose picture is new: absent from the same event at the
 * base ref (by event id), or the whole event is new. `baseByEvent` maps an
 * event id to the pictures it had at the base.
 */
export function isNewPicture(eventId: string, picture: string, baseByEvent: ReadonlyMap<string, ReadonlySet<string>>): boolean {
  return !(baseByEvent.get(eventId)?.has(picture) ?? false);
}

/** What a probe learnt of a photo. */
export type PictureFields = { width?: number; height?: number; format?: string; bytes?: number };

export type GateVerdict =
  /** Measured photo: record its size. */
  | { kind: 'ok'; fields: PictureFields }
  /** Not a photo: mark it suspect. */
  | { kind: 'suspect'; fields: { suspect: true; suspectReason: string } & PictureFields }
  /** Nothing learnt; write nothing. */
  | { kind: 'unknown'; reason: string }
  /** First HTTP failure: probe again later in the run. */
  | { kind: 'retry'; reason: string };

function sizeFields(v: ImageVerdict): PictureFields {
  const out: PictureFields = {};
  if (typeof v.width === 'number' && v.width > 0) out.width = v.width;
  if (typeof v.height === 'number' && v.height > 0) out.height = v.height;
  if (v.format) out.format = v.format;
  if (v.bytes) out.bytes = v.bytes;
  return out;
}

/** The suspectReason for a probe that says "not a photo". */
export function suspectReasonFor(v: ImageVerdict): string {
  const r = v.reason ?? 'unknown';
  if (r.startsWith('logo')) return `logo (${r.slice(5)})`;
  if (r.startsWith('too_small')) return `too small (${r.slice(10)})`;
  return `not an image (${r})`;
}

/**
 * The verdict for a picture from its URL (a Bluesky avatar or a site logo by
 * file name needs no request) or from up to two probes: an HTTP error must
 * repeat before it marks the item, and a 401/403 (bot blocking, see probeOutcome),
 * a 429 or a timeout marks nothing.
 */
export function gateVerdict(url: string, first?: ImageVerdict, second?: ImageVerdict): GateVerdict {
  if (thumbnailProblem(url) === 'logo') return { kind: 'suspect', fields: { suspect: true, suspectReason: 'logo (url)' } };
  if (!first) return { kind: 'unknown', reason: 'not probed' };
  const o1: ProbeOutcome = probeOutcome(first);
  if (o1 === 'ok') return { kind: 'ok', fields: sizeFields(first) };
  if (o1 === 'bad') return { kind: 'suspect', fields: { suspect: true, suspectReason: suspectReasonFor(first), ...sizeFields(first) } };
  if (o1 === 'unknown') return { kind: 'unknown', reason: first.reason ?? 'unknown' };
  // http-error: only a second failure counts.
  if (!second) return { kind: 'retry', reason: first.reason ?? 'http error' };
  const o2 = probeOutcome(second);
  if (o2 === 'ok') return { kind: 'ok', fields: sizeFields(second) };
  if (o2 === 'bad') return { kind: 'suspect', fields: { suspect: true, suspectReason: suspectReasonFor(second), ...sizeFields(second) } };
  if (o2 === 'http-error') {
    const status = second.status ?? first.status;
    return { kind: 'suspect', fields: { suspect: true, suspectReason: `http ${status} twice` } };
  }
  return { kind: 'unknown', reason: second.reason ?? 'unknown' };
}

/**
 * Whether the gate should look at an item at all: not already suspect (a
 * human or another check decided), not already measured, and a picture
 * whose URL is not already hidden for another reason (an article page as
 * thumbnail is fix-event-lint's job). With `weigh`, a picture measured
 * before its weight was recorded is looked at again.
 */
export function needsGate(m: MediaLike, weigh = false): boolean {
  if (m.suspect === true) return false;
  if (typeof m.width === 'number' && (!weigh || typeof m.bytes === 'number')) return false;
  const pic = pictureUrl(m);
  if (!pic) return false;
  const problem = thumbnailProblem(pic, m.thumbnail ? [m.url] : []);
  return problem === undefined || problem === 'logo';
}
