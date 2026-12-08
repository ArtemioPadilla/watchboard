#!/usr/bin/env bash
# Usage: set-output-file.sh <output-name> <file>
#
# Appends <file>'s contents to $GITHUB_OUTPUT as a multiline step output, so a
# later step can splice it into an action input with
# `${{ steps.<id>.outputs.<output-name> }}`.
#
# Why this exists: claude-code-action's `prompt:` is never run through a
# shell, so `$(cat /tmp/x.txt)` in a prompt reaches the model as that literal
# text (job 145558049924: the hourly act agent got no schema, no tracker
# config and no media for months). GitHub expressions *are* expanded in action
# inputs, so the content travels as a step output instead.
#
# The heredoc delimiter is random per call: a fixed one (EOF) could be closed
# early by a line of the content itself, and part of that content is fetched
# from the web. A missing or empty file fails the step: an empty prompt
# section is exactly the silent failure this replaces.
set -euo pipefail

name="${1:?usage: set-output-file.sh <output-name> <file>}"
file="${2:?usage: set-output-file.sh <output-name> <file>}"
out="${GITHUB_OUTPUT:?GITHUB_OUTPUT is not set}"

if [[ ! "$name" =~ ^[A-Za-z_][A-Za-z0-9_-]*$ ]]; then
  echo "::error::invalid output name: $name" >&2
  exit 1
fi
if [ ! -s "$file" ]; then
  echo "::error::$file is missing or empty; refusing to set output '$name' to nothing" >&2
  exit 1
fi

delim="ghadelim_$(od -An -N16 -tx1 /dev/urandom | tr -d ' \n')"
if grep -qF "$delim" "$file"; then
  echo "::error::delimiter collision in $file" >&2
  exit 1
fi

{
  printf '%s<<%s\n' "$name" "$delim"
  cat "$file"
  # The closing delimiter must start a line even if the file lacks a final newline.
  [ -z "$(tail -c1 "$file")" ] || printf '\n'
  printf '%s\n' "$delim"
} >> "$out"

echo "Set output '$name' from $file ($(wc -c < "$file") bytes)"
