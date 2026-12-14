#!/usr/bin/env bash
# zod-count.sh <count-file> <validator-exit-code>
#
# Prints the number of files that failed the inline Zod validator of a
# workflow step, as the step should trust it: the count the validator wrote,
# or 1 whenever that report cannot be believed. Always exits 0, so it can sit
# in `X=$(...)` under `bash -e`.
#
# The validators (`npx tsx -e "..."` in update-data.yml and seed-tracker.yml)
# write their count only as their last act. A validator that dies earlier (a
# renamed schema export, a tsx error, a JSON.parse that throws inside the loop)
# leaves no file, or a stale one, and the steps used to read that as zero
# failures: `cat ... || echo 0` in the nightly's post-fix revalidation (#384),
# `ERROR_COUNT=0` when the file was missing in its first validation, and
# `[ "" -gt 0 ]` falling through to valid=true in the seed job. A validator
# that did not report is a failed validation, never a pass.
#
# Callers delete the count file before running the validator, so a file left
# by an earlier run cannot speak for this one.
set -u

count_file="${1:?usage: zod-count.sh <count-file> <validator-exit-code>}"
exit_code="${2:-}"

case "$exit_code" in
  '' | *[!0-9]*)
    echo "::error::Zod validator exit code '${exit_code}' is not a number; treating validation as failed" >&2
    echo 1
    exit 0
    ;;
esac

count=""
if [ -f "$count_file" ]; then
  count="$(tr -d '[:space:]' < "$count_file")"
fi

case "$count" in
  '' | *[!0-9]*)
    if [ -f "$count_file" ]; then
      why="an unreadable count ('${count}') in ${count_file}"
    else
      why="no count file (${count_file}); it crashed before reporting"
    fi
    echo "::error::Zod validator exited ${exit_code} with ${why}. Treating validation as failed." >&2
    echo 1
    exit 0
    ;;
esac

# 10#: a count such as "08" is decimal, not an invalid octal literal.
count=$((10#$count))

if [ "$count" -eq 0 ] && [ "$exit_code" -ne 0 ]; then
  echo "::error::Zod validator reported 0 failing files but exited ${exit_code}. Treating validation as failed." >&2
  echo 1
  exit 0
fi

echo "$count"
