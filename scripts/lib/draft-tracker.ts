/**
 * Human gate for trackers nobody has looked at yet (E7-04, D9).
 *
 * The heavy scan used to commit a new tracker with `status: "active"`, so the
 * next deploy published a dashboard no one had read. Since 2026-12-15 a story
 * without a tracker waits in the story queue (scripts/story-queue.ts); ticking
 * its box there dispatches init-tracker.yml with `draft=true`, and the tracker
 * lands as `status: "draft"`, which every page, feed, API file and update
 * matrix skips.
 *
 * The status is forced here rather than only asked of the model: a prompt is
 * a request, and the gate has to hold even when the model writes "active".
 *
 * Approval is one command, `gh workflow run approve-tracker.yml -f slug=<slug>`.
 */
import { TrackerConfigSchema } from '../../src/lib/tracker-config.js';

/**
 * Adaptive cadence for a new live tracker: daily while the story moves,
 * backing off to monthly as the nightly records quiet runs. The most common
 * live policy in trackers/ today. Without any policy a tracker runs daily
 * forever and Prune has no cadence to reason about (E7-02).
 */
export const DEFAULT_LIVE_UPDATE_POLICY = Object.freeze({
  escalation: Object.freeze([1, 1, 3, 7, 14, 30]),
  quietThreshold: 0,
});

export interface MarkResult {
  /** The tracker.json object to write back: the input with only the forced fields changed. */
  config: Record<string, unknown>;
  /** Human-readable list of what was changed, for the job log. */
  changes: string[];
}

/**
 * Force a freshly created tracker config into the draft state and give it an
 * update policy if the model left one out. Throws when the result is not a
 * valid TrackerConfig: an invalid tracker.json is skipped with a console.error
 * by the registry, so committing one would be a tracker that silently never
 * exists.
 *
 * Returns the raw object (not the Zod-parsed one) so defaults are not
 * expanded into the file.
 */
export function markAsDraft(raw: unknown): MarkResult {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new Error('tracker.json is not a JSON object');
  }
  const config: Record<string, unknown> = structuredClone(raw as Record<string, unknown>);
  const changes: string[] = [];

  if (config.status !== 'draft') {
    changes.push(`status ${JSON.stringify(config.status ?? null)} -> "draft"`);
    config.status = 'draft';
  }

  const ai = config.ai;
  if (ai && typeof ai === 'object' && !Array.isArray(ai)) {
    const aiObj = ai as Record<string, unknown>;
    if (!aiObj.updatePolicy) {
      aiObj.updatePolicy = {
        escalation: [...DEFAULT_LIVE_UPDATE_POLICY.escalation],
        quietThreshold: DEFAULT_LIVE_UPDATE_POLICY.quietThreshold,
      };
      changes.push(`ai.updatePolicy added (escalation ${DEFAULT_LIVE_UPDATE_POLICY.escalation.join(',')})`);
    }
  }

  const parsed = TrackerConfigSchema.safeParse(config);
  if (!parsed.success) {
    const issues = parsed.error.issues
      .slice(0, 8)
      .map(i => `${i.path.join('.') || '(root)'}: ${i.message}`)
      .join('; ');
    throw new Error(`tracker.json fails TrackerConfigSchema: ${issues}`);
  }
  return { config, changes };
}
