#!/usr/bin/env bash
# Waits for a strands-decider server started in the background, in two stages:
#
#   1. GET /health with short probes until the server answers. A probe never
#      waits on the model, so a slow first pass cannot abort it.
#   2. ONE warm-up POST /v1/systemone with a long timeout. The first forward
#      pass on a cold CPU takes 15-35 s (graph compilation, page-in of 9.6 GB
#      of weights); everything after it takes ~2-4 s.
#
# The old readiness loop sent /v1/systemone with `curl -m 10` as its probe:
# every probe was aborted before the first pass finished, the loop timed out,
# and about half the shadow runs failed with a server that had started fine.
#
# Env: DECIDER_URL (required), DECIDER_PID (the server's pid: stop waiting if it
# exits), DECIDER_LOG (printed on failure), DECIDER_READY_TIMEOUT_S (600),
# DECIDER_PROBE_INTERVAL_S (5), DECIDER_WARMUP_TIMEOUT_S (300).
set -uo pipefail

url="${DECIDER_URL:?DECIDER_URL is required}"
url="${url%/}"
ready_timeout="${DECIDER_READY_TIMEOUT_S:-600}"
interval="${DECIDER_PROBE_INTERVAL_S:-5}"
warmup_timeout="${DECIDER_WARMUP_TIMEOUT_S:-300}"
pid="${DECIDER_PID:-}"
log="${DECIDER_LOG:-}"

fail() {
  echo "::error::$1"
  if [ -n "$log" ] && [ -f "$log" ]; then
    echo "--- last 80 lines of the server log ($log) ---"
    tail -n 80 "$log"
  fi
  exit 1
}

start=$(date +%s)
until curl -sf -m 5 -o /dev/null "$url/health"; do
  if [ -n "$pid" ] && ! kill -0 "$pid" 2>/dev/null; then
    fail "the decision model server exited before it answered /health"
  fi
  if [ $(( $(date +%s) - start )) -ge "$ready_timeout" ]; then
    fail "the decision model server did not answer /health within ${ready_timeout} s"
  fi
  sleep "$interval"
done
echo "decision model server: /health answered after $(( $(date +%s) - start )) s"

warm=$(date +%s)
if ! curl -sf -m "$warmup_timeout" -o /dev/null "$url/v1/systemone" \
     -H 'content-type: application/json' \
     -d '{"state":"warm-up","questions":{"q":{"type":"noul","instructions":"Is this a test?"}}}'; then
  fail "the warm-up request to /v1/systemone failed or took longer than ${warmup_timeout} s"
fi
echo "decision model server: warm-up answered in $(( $(date +%s) - warm )) s"
