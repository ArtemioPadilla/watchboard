#!/usr/bin/env bash
# The artifacts of this run whose name matches, each in a folder of its name.
#
# actions/download-artifact with `pattern:` does that only when two or more
# match: with one it puts the files straight in `path`, and what looks for
# `<path>/<name>/` finds nothing and says nothing. On 31 Dec 2026 the first
# update of a new topic ran its session, went green and saved none of it; so
# did every update dispatched for one topic before. `gh` makes the folder
# whatever the number.
#
# Usage: GH_TOKEN=… download-artifacts.sh <pattern> <dir>   (needs actions: read)
# None that matches is a warning, exit 0: a matrix whose legs all failed.
set -euo pipefail
pattern="${1:?usage: download-artifacts.sh <pattern> <dir>}"
dir="${2:?usage: download-artifacts.sh <pattern> <dir>}"
mkdir -p "$dir"
for i in 1 2 3; do
  if out=$(gh run download "$GITHUB_RUN_ID" --repo "$GITHUB_REPOSITORY" --pattern "$pattern" --dir "$dir" 2>&1); then
    echo "Downloaded $(find "$dir" -mindepth 1 -maxdepth 1 -type d | wc -l) artifact(s) matching $pattern"
    exit 0
  fi
  case "$out" in
    *"no artifact matches"*|*"no valid artifacts"*) echo "::warning::no artifact of this run matches $pattern"; exit 0 ;;
  esac
  echo "$out"
  # A second try over files of the first would stop at the ones that exist.
  find "$dir" -mindepth 1 -maxdepth 1 -exec rm -rf {} +
  sleep $((i * 5))
done
echo "::error::could not download the artifacts matching $pattern"
exit 1
