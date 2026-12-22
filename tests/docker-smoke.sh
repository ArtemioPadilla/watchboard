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

# start_container [docker run flags...] — no --rm, so a container that dies
# on start can still be asked for its logs.
start_container() {
  cleanup
  docker run -d --name "$NAME" -p "${PORT}:8080" "$@" "$IMAGE" >/dev/null
  for _ in $(seq 1 30); do
    if curl -fsS "http://127.0.0.1:${PORT}/healthz" >/dev/null 2>&1; then
      echo "| container starts | ✅ /healthz 200 |" >> smoke-summary.md
      return 0
    fi
    if [ "$(docker inspect -f '{{.State.Running}}' "$NAME" 2>/dev/null)" != "true" ]; then
      break
    fi
    sleep 1
  done
  echo "| container starts | ❌ never answered /healthz |" >> smoke-summary.md
  echo "container never became healthy; logs:"
  docker logs "$NAME" 2>&1 | tail -n 40 || true
  return 1
}

fail=0
: > smoke-summary.md
# check PATH EXPECTED_STATUS EXPECTED_SUBSTRING LABEL — asserts the status
# code AND a body substring; both must hold or the run fails.
check() {
  local path="$1" want="$2" expect="$3" label="$4"
  local code
  code=$(curl -sS -o /tmp/smoke-body -w '%{http_code}' "http://127.0.0.1:${PORT}${path}") || code=000
  if [ "$code" = "$want" ] && grep -q -- "$expect" /tmp/smoke-body; then
    echo "| $label ($path) | ✅ $code, contains \`$expect\` |" >> smoke-summary.md
  else
    echo "| $label ($path) | ❌ HTTP $code (wanted $want), expected \`$expect\` |" >> smoke-summary.md
    fail=1
  fi
}
# The checks, run once per mode by run_mode below.
suite() {
check "/" 200 "<title" "homepage"
check "/iran-conflict/" 200 'class="topic-page"' "tracker page"
check "/api/v1/trackers.json" 200 '"trackers"' "JSON API"
check "/rss.xml" 200 "<rss" "RSS"
# /_hourly/ static passthrough: the alerts feed the homepage fetches.
check "/_hourly/alerts.json" 200 '"entries"' "_hourly passthrough"
# The light scan's own state stays committed but is stripped from dist/ by
# scripts/strip-private-files.ts (postbuild), so it must not be served.
check "/_hourly/state.json" 404 "<title" "_hourly state not served"
# A missing path must be a real 404 that still renders the custom page.
check "/404-does-not-exist" 404 "<title" "404 page"

# Headers actually applied (the whole point of headers-to-nginx.ts).
hdrs=$(curl -sSI "http://127.0.0.1:${PORT}/api/v1/trackers.json")
if echo "$hdrs" | grep -qi "access-control-allow-origin: \*"; then
  echo "| CORS on /api/v1 | ✅ |" >> smoke-summary.md
else
  echo "| CORS on /api/v1 | ❌ header missing |" >> smoke-summary.md; fail=1
fi
if curl -sSI "http://127.0.0.1:${PORT}/" | grep -qi "content-security-policy:"; then
  echo "| CSP header on / | ✅ |" >> smoke-summary.md
else
  echo "| CSP header on / | ❌ header missing |" >> smoke-summary.md; fail=1
fi
# The embed widget must be frameable by other sites (public/_headers detaches
# X-Frame-Options and the frame-ancestors CSP for /embed/*), and still carry
# its own CSP as a <meta>.
check "/embed/iran-conflict/" 200 'http-equiv="Content-Security-Policy"' "embed widget"
embed_hdrs=$(curl -sSI "http://127.0.0.1:${PORT}/embed/iran-conflict/")
if echo "$embed_hdrs" | grep -qiE "x-frame-options|frame-ancestors"; then
  echo "| /embed/ frameable | ❌ sends X-Frame-Options or frame-ancestors |" >> smoke-summary.md; fail=1
else
  echo "| /embed/ frameable | ✅ |" >> smoke-summary.md
fi
}

# run_mode MODE [docker run flags...] — starts the container, runs the suite
# and files its rows in the summary under "[MODE]".
ALL_ROWS="$(mktemp)"
run_mode() {
  local mode="$1"; shift
  : > smoke-summary.md
  if start_container "$@"; then suite; else fail=1; fi
  sed "s/^| /| [$mode] /" smoke-summary.md >> "$ALL_ROWS"
}
run_mode "docker run"
run_mode "read-only, as compose" "${READ_ONLY_FLAGS[@]}"
cleanup
mv "$ALL_ROWS" smoke-summary.md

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

cat smoke-summary.md
exit $fail
