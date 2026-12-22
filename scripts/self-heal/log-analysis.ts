/**
 * log-analysis.ts — what a failed job's log says (self-heal watchdog).
 *
 * Pure functions over the raw text of `GET /actions/jobs/{id}/logs`:
 *
 *   failingStepExcerpt  the lines of the step that failed: from the last
 *                       `##[group]Run …` before the first `##[error]Process
 *                       completed with exit code N` (the marker GitHub prints
 *                       when a step fails) down to that marker. Timestamps and
 *                       ANSI colour codes stripped. A continue-on-error step
 *                       prints the same marker without failing the job, so
 *                       with the failed step's times (`StepWindow`) only its
 *                       own seconds are searched: on 2026-12-21 the watchdog
 *                       blamed a linter for a night lost to a missing quote.
 *   firstErrorLine      the first `##[error]` of that step that is not the exit
 *                       code marker, else the last plain line before it.
 *   normaliseError      the error line with times, SHAs, numbers and long
 *                       tokens replaced, so two runs that failed the same way
 *                       share a signature.
 *   isTransient         network resets, 5xx, rate limits, a lost runner, npm
 *                       registry errors — and NOT auth failures, which look
 *                       like network errors in several of our messages
 *                       ("git push rejected (network or auth): fatal: could not
 *                       read Password", the heavy-scan outage of 2026-12-15).
 *   saysDoNotRerun      the step printed "DO NOT RE-RUN" (daily-video,
 *                       video-formats, telegram-video-post, the push-state
 *                       hints): a re-run could post twice in public.
 *
 * Only the failing step is searched. The scan logs are full of fetch errors
 * from sources that were down (ECONNRESET, 503) that had nothing to do with
 * the failure; matching the whole log would call every failure transient.
 */

/** GitHub prefixes every log line with an ISO timestamp and a space. */
const TS_PREFIX = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z ?/;
// eslint-disable-next-line no-control-regex
const ANSI = /\u001b\[[0-9;]*m/g;
const EXIT_MARKER = /^##\[error\]Process completed with exit code \d+\.?$/;

export function cleanLines(log: string): string[] {
  return log.split(/\r?\n/).map((l) => l.replace(TS_PREFIX, '').replace(ANSI, '').replace(/\s+$/, ''));
}

/** When the failed step ran, as the jobs API gives it (whole seconds). */
export interface StepWindow {
  started_at?: string | null;
  completed_at?: string | null;
}

/** Index of the exit marker printed while the failed step ran, or -1. */
function markerInWindow(log: string, lines: string[], step?: StepWindow): number {
  const from = Date.parse(step?.started_at ?? '');
  const to = Date.parse(step?.completed_at ?? '');
  if (Number.isNaN(from) || Number.isNaN(to)) return -1;
  const raw = log.split(/\r?\n/);
  return lines.findIndex((l, i) => {
    if (!EXIT_MARKER.test(l)) return false;
    const at = Date.parse(raw[i].slice(0, raw[i].indexOf(' ')).replace(/(\.\d{3})\d+Z$/, '$1Z'));
    return at >= from && at < to + 1000;
  });
}

/** Lines of the step that failed (see the header). Empty when the log has no error at all. */
export function failingStepExcerpt(log: string, maxLines = 150, window?: StepWindow): string[] {
  const lines = cleanLines(log);
  let end = markerInWindow(log, lines, window);
  if (end < 0) end = lines.findIndex((l) => EXIT_MARKER.test(l));
  if (end < 0) end = lines.findIndex((l) => l.startsWith('##[error]'));
  if (end < 0) return [];
  let start = end;
  while (start > 0 && !lines[start].startsWith('##[group]Run ')) start--;
  const step = lines.slice(start, end + 1);
  return step.length > maxLines ? step.slice(-maxLines) : step;
}

/** The first error of the failing step, without the `##[error]` prefix. */
export function firstErrorLine(excerpt: string[]): string {
  const errors = excerpt.filter((l) => l.startsWith('##[error]') && !EXIT_MARKER.test(l));
  if (errors.length) return errors[0].slice('##[error]'.length).trim();
  // No ::error:: of its own: the last line near the end that reads like one.
  const tail = excerpt.slice(-40);
  for (let i = tail.length - 1; i >= 0; i--) {
    const l = tail[i].trim();
    if (l && !l.startsWith('##[') && /\b(?:error|errors|failed|failure|fatal|invalid|exception|not found|denied|refused)\b|✗|❌/i.test(l)) return l;
  }
  for (let i = excerpt.length - 1; i >= 0; i--) {
    const l = excerpt[i].trim();
    if (l && !l.startsWith('##[') && !EXIT_MARKER.test(l)) return l;
  }
  const marker = excerpt.find((l) => EXIT_MARKER.test(l));
  return marker ? marker.slice('##[error]'.length) : '';
}

/** Times, SHAs, numbers and long opaque tokens replaced; at most 200 characters. */
export function normaliseError(line: string): string {
  return line
    .replace(/\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?Z?/g, '<time>')
    .replace(/\b[0-9a-f]{7,40}\b/gi, (m) => (/\d/.test(m) && /[a-f]/i.test(m) ? '<sha>' : m))
    .replace(/\b[A-Za-z0-9_-]{32,}\b/g, '<token>')
    .replace(/\d+(?:\.\d+)?/g, 'N')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 200);
}

/** Never transient, whatever else the step printed: retrying cannot fix them. */
const NOT_TRANSIENT = [
  /could not read (?:Password|Username)/i,
  /Authentication failed/i,
  /Bad credentials/i,
  /Resource not accessible by integration/i,
  /\bHTTP 40[13]\b|\b40[13] (?:Unauthorized|Forbidden)\b/i,
  /Permission denied/i,
  // A Claude session cut off by the plan limit: a re-run only spends more quota.
  /out_of_credits|usage limit|quota window is spent|Claude Max quota REJECTED|"status":\s*"rejected"/i,
];

const TRANSIENT = [
  /\bECONNRESET\b|\bETIMEDOUT\b|\bEAI_AGAIN\b|\bECONNREFUSED\b|socket hang up/i,
  /\b(?:HTTP|status(?: code)?|returned error:?)\s*50[234]\b/i,
  /\b50[234] (?:Bad Gateway|Service Unavailable|Gateway Time-?out)\b/i,
  /\bHTTP 429\b|\b429 Too Many Requests\b|API rate limit exceeded|secondary rate limit/i,
  /The runner has received a shutdown signal|lost communication with the server|The hosted runner encountered an error|did not respond in time/i,
  /npm (?:ERR!|error) (?:code )?(?:E5\d\d|ECONNRESET|ETIMEDOUT|EAI_AGAIN|network)/i,
  /npm (?:ERR!|error) network/i,
  /RPC failed; (?:HTTP 5\d\d|curl)|early EOF|remote: Internal Server Error/i,
  /fatal: unable to access '[^']*': (?:The requested URL returned error: 5\d\d|Could not resolve host|Failed to connect)/i,
  // The artifact service answering with an HTML error page (deploy run 2026-12-14 05:23).
  /Failed to (?:FinalizeArtifact|CreateArtifact)|Failed to make request after \d+ attempts/i,
];

/**
 * A failure worth one automatic re-run. Only the last `tail` lines of the
 * failing step count: an earlier ECONNRESET from a news source the step
 * survived is not why it failed.
 */
export function isTransient(excerpt: string[], tail = 30): boolean {
  const text = excerpt.slice(-tail).join('\n');
  if (NOT_TRANSIENT.some((re) => re.test(text))) return false;
  return TRANSIENT.some((re) => re.test(text));
}

export function saysDoNotRerun(excerpt: string[]): boolean {
  return excerpt.some((l) => /\bdo not re-?run\b/i.test(l));
}
