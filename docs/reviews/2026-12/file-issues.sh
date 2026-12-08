#!/usr/bin/env bash
# Crea en GitHub los milestones, labels e issues de issues.json.
# Por defecto es un DRY RUN: imprime lo que haría. Para crear de verdad:
#   APPLY=1 bash docs/reviews/2026-12/file-issues.sh
# Requiere: gh (autenticado con permiso de issues en el repo) y jq.
# Es idempotente: salta los issues cuyo título "[ID] ..." ya existe.
set -euo pipefail
REPO="${REPO:-ArtemioPadilla/watchboard}"
DIR="$(cd "$(dirname "$0")" && pwd)"
JSON="$DIR/issues.json"
APPLY="${APPLY:-0}"
run() { if [ "$APPLY" = 1 ]; then "$@"; else printf 'DRY: %q ' "$@"; echo; fi; }

# Milestones
jq -r '[.issues[].milestone] | unique[]' "$JSON" | while read -r ms; do
  if ! gh api "repos/$REPO/milestones?state=all&per_page=100" --jq '.[].title' | grep -Fxq "$ms"; then
    run gh api "repos/$REPO/milestones" -f title="$ms" -f description="Revisión profunda 2026-12 (docs/reviews/2026-12/)"
  fi
done

# Labels
jq -r '[.issues[].labels[]] | unique[]' "$JSON" | while read -r lb; do
  if ! gh api "repos/$REPO/labels/$(jq -rn --arg s "$lb" '$s|@uri')" >/dev/null 2>&1; then
    run gh api "repos/$REPO/labels" -f name="$lb" -f color="ededed"
  fi
done

# Issues existentes (por prefijo [ID])
existing=""
for pg in 1 2 3 4; do
  existing+="$(gh api "repos/$REPO/issues?state=all&labels=review-2026-12&per_page=100&page=$pg" --jq '.[].title' 2>/dev/null || true)"$'\n'
done

jq -c '.issues[]' "$JSON" | while read -r it; do
  title="$(jq -r .title <<<"$it")"; id="$(jq -r .id <<<"$it")"
  if grep -Fq "[$id]" <<<"$existing"; then echo "skip $id (ya existe)"; continue; fi
  ms="$(jq -r .milestone <<<"$it")"
  msnum="$(gh api "repos/$REPO/milestones?state=all&per_page=100" --jq ".[] | select(.title==\"$ms\") | .number" 2>/dev/null || true)"
  args=(gh api "repos/$REPO/issues" -f title="$title" -f body="$(jq -r .body <<<"$it")")
  while read -r lb; do args+=(-f "labels[]=$lb"); done < <(jq -r '.labels[]' <<<"$it")
  [ -n "$msnum" ] && args+=(-F milestone="$msnum")
  run "${args[@]}"
  if [ "$APPLY" = 1 ]; then sleep 3; fi   # respeta el rate limit secundario de creación
done
