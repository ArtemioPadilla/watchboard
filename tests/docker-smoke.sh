#!/usr/bin/env bash
# Smoke test for the self-host image: starts the container and asserts the
# routes that matter return 200 with a body of the right shape. Writes a
# markdown table to smoke-summary.md for the workflow step summary.
#
# The suite runs twice:
#   1. plain `docker run`, the way most people try an image;
#   2. with the read-only root filesystem and tmpfs mounts docker-compose.yml
#      uses. The first run alone passed for weeks while `docker compose up`
#      crash-looped: nginx (uid 101) could not create its temp dirs on a
#      root-owned tmpfs. READ_ONLY_FLAGS must mirror the `read_only` and
#      `tmpfs` keys in docker-compose.yml (tests/docker-config.test.ts checks).
set -euo pipefail
IMAGE="${1:-watchboard:smoke}"
PORT="${SMOKE_PORT:-18080}"
NAME="watchboard-smoke-$$"
# An image far bigger than the site it serves holds the site twice (a
# `RUN chown -R` over dist/ did exactly that: 8.9 GB for a 3.3 GB site).
MAX_OVERHEAD_MB="${SMOKE_MAX_OVERHEAD_MB:-512}"

READ_ONLY_FLAGS=(
  --read-only
  --tmpfs /var/cache/nginx:uid=101,gid=101
  --tmpfs /run:uid=101,gid=101
  --tmpfs /tmp
)

cleanup() { docker rm -f "$NAME" >/dev/null 2>&1 || true; }
trap cleanup EXIT

fail=0
: > smoke-summary.md
BODY="$(mktemp)"

# start_container MODE [docker run flags...] — no --rm, so a container that
# dies on start can still be asked for its logs.
start_container() {
  local mode="$1"; shift
  cleanup
  docker run -d --name "$NAME" -p "${PORT}:8080" "$@" "$IMAGE" >/dev/null
  for _ in $(seq 1 30); do
    if curl -fsS "http://127.0.0.1:${PORT}/healthz" >/dev/null 2>&1; then
      echo "| [$mode] container starts | ✅ /healthz 200 |" >> smoke-summary.md
      return 0
    fi
    if [ "$(docker inspect -f '{{.State.Running}}' "$NAME" 2>/dev/null)" != "true" ]; then
      break
    fi
    sleep 1
  done
  echo "| [$mode] container starts | ❌ never answered /healthz |" >> smoke-summary.md
  echo "[$mode] container never became healthy; logs:"
  docker logs "$NAME" 2>&1 | tail -n 40 || true
  return 1
}

# check MODE PATH EXPECTED_STATUS EXPECTED_SUBSTRING LABEL — asserts the
# status code AND a body substring; both must hold or the run fails.
check() {
  local mode="$1" path="$2" want="$3" expect="$4" label="$5"
  local code
  code=$(curl -sS -o "$BODY" -w '%{http_code}' "http://127.0.0.1:${PORT}${path}") || code=000
  if [ "$code" = "$want" ] && grep -q -- "$expect" "$BODY"; then
    echo "| [$mode] $label ($path) | ✅ $code, contains \`$expect\` |" >> smoke-summary.md
  else
    echo "| [$mode] $label ($path) | ❌ HTTP $code (wanted $want), expected \`$expect\` |" >> smoke-summary.md
    fail=1
  fi
}

suite() {
  local mode="$1"
  check "$mode" "/" 200 "<title" "homepage"
  check "$mode" "/iran-conflict/" 200 "hero" "tracker page"
  check "$mode" "/api/v1/trackers.json" 200 '"trackers"' "JSON API"
  check "$mode" "/rss.xml" 200 "<rss" "RSS"
  # The plan (E8.H1) names /_hourly/alerts.json; that file is produced by the
  # E3 branch. Until it merges, the light-scan state file proves /_hourly/
  # static passthrough works.
  check "$mode" "/_hourly/state.json" 200 '"seen"' "_hourly passthrough"
  # A missing path must be a real 404 that still renders the custom page.
  check "$mode" "/404-does-not-exist" 404 "<title" "404 page"

  # Headers actually applied (the whole point of headers-to-nginx.ts).
  local hdrs
  hdrs=$(curl -sSI "http://127.0.0.1:${PORT}/api/v1/trackers.json" || true)
  if echo "$hdrs" | grep -qi "access-control-allow-origin: \*"; then
    echo "| [$mode] CORS on /api/v1 | ✅ |" >> smoke-summary.md
  else
    echo "| [$mode] CORS on /api/v1 | ❌ header missing |" >> smoke-summary.md; fail=1
  fi
  if curl -sSI "http://127.0.0.1:${PORT}/" | grep -qi "content-security-policy:"; then
    echo "| [$mode] CSP header on / | ✅ |" >> smoke-summary.md
  else
    echo "| [$mode] CSP header on / | ❌ header missing |" >> smoke-summary.md; fail=1
  fi
}

if start_container "docker run"; then suite "docker run"; else fail=1; fi
if start_container "read-only, as compose" "${READ_ONLY_FLAGS[@]}"; then
  suite "read-only, as compose"
else
  fail=1
fi
cleanup

# Sum of the layer sizes, unpacked. Not `image inspect .Size`: with the
# containerd image store (Docker 29 default) that also counts the compressed
# blobs, so the same image reports about twice its size.
size_mb=$(docker history --human=false --format '{{.Size}}' "$IMAGE" \
  | awk '{ s += $1 } END { printf "%d", s / 1024 / 1024 }')
site_kb=$(docker run --rm --entrypoint du "$IMAGE" -sk /usr/share/nginx/html | cut -f1)
site_mb=$((site_kb / 1024))
overhead_mb=$((size_mb - site_mb))
if [ "$overhead_mb" -le "$MAX_OVERHEAD_MB" ]; then
  echo "| image size | ✅ $size_mb MB for a $site_mb MB site (+$overhead_mb MB) |" >> smoke-summary.md
else
  echo "| image size | ❌ $size_mb MB for a $site_mb MB site (+$overhead_mb MB > $MAX_OVERHEAD_MB MB: is dist/ stored twice?) |" >> smoke-summary.md
  fail=1
fi
rm -f "$BODY"

cat smoke-summary.md
exit $fail
