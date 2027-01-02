#!/usr/bin/env bash
# Waits for a strands-decider server started in the background, in two stages:
#
#   1. GET /health with short probes until the server answers. A probe never
#      waits on the model, so a slow first pass cannot abort it.
#   2. ONE warm-up POST /v1/systemone with a long timeout. The first forward
#      pass on a cold CPU takes 15-35 s (graph compilation, page-in of 9.6 GB
#      of weights); a short one after it takes a second.
#
# The old readiness loop sent /v1/systemone with `curl -m 10` as its probe:
# every probe was aborted before the first pass finished, the loop timed out,
# and about half the shadow runs failed with a server that had started fine.
#
#   3. One speed probe right after the warm-up. Some runners serve the same
#      model ~30x slower (two shadow runs of 20 Dec 2026: /health after 191 s
#      instead of 61, then every request over 60 s while the server stayed up;
#      the run between them answered 129 requests in 4 minutes). A probe slower
#      than DECIDER_SLOW_PROBE_S writes slow=true to $GITHUB_OUTPUT, so a caller
#      can stand down instead of spending ten minutes on timeouts. The CPU
#      model and its bf16 flags are printed to tell the runners apart. The
#      limit was 20 s until 2026-12-24 and let every slow runner through: they
#      answered the probe in 5-16 s and then no real request; the others
#      answer it in 0-1 s.
#
# Env: DECIDER_URL (required), DECIDER_PID (the server's pid: stop waiting if it
# exits), DECIDER_LOG (printed on failure), DECIDER_READY_TIMEOUT_S (600),
# DECIDER_PROBE_INTERVAL_S (5), DECIDER_WARMUP_TIMEOUT_S (300),
# DECIDER_SLOW_PROBE_S (3).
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
warmup=$(( $(date +%s) - warm ))
echo "decision model server: warm-up answered in ${warmup} s"

# The speed probe: an ordinary short request, which takes a second once warm.
slow_after="${DECIDER_SLOW_PROBE_S:-3}"
cpu=$(grep -m1 'model name' /proc/cpuinfo 2>/dev/null | cut -d: -f2- | sed 's/^ *//')
flags=$(grep -m1 '^flags' /proc/cpuinfo 2>/dev/null | tr ' ' '\n' | grep -E '^(avx512_bf16|amx_bf16|avx512f)$' | tr '\n' ' ')
echo "decision model server: CPU ${cpu:-unknown}, $(nproc) cores, flags: ${flags:-none of avx512f/avx512_bf16/amx_bf16}"
probe=$(date +%s)
slow=false
if ! curl -sf -m $(( slow_after + 27 )) -o /dev/null "$url/v1/systemone" \
     -H 'content-type: application/json' \
     -d '{"state":"speed probe","questions":{"q":{"type":"noul","instructions":"Is this a test?"}}}'; then
  slow=true
fi
took=$(( $(date +%s) - probe ))
[ "$took" -gt "$slow_after" ] && slow=true
echo "decision model server: speed probe answered in ${took} s (slow=${slow})"
if [ "$slow" = true ]; then
  echo "::warning::the decision model answers slowly on this runner (${took} s for a short request; CPU ${cpu:-unknown}, flags: ${flags:-none})"
fi
if [ -n "${GITHUB_OUTPUT:-}" ]; then
  echo "slow=${slow}" >> "$GITHUB_OUTPUT"
  echo "warmup_seconds=${warmup}" >> "$GITHUB_OUTPUT"
  echo "probe_seconds=${took}" >> "$GITHUB_OUTPUT"
fi
