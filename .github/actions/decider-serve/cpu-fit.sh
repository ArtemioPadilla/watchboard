#!/usr/bin/env bash
# fit=true when the CPU has the bf16 instructions the model needs to answer in
# time (avx512_bf16 or amx_bf16), fit=false when it does not. See action.yml.
#
# Env: DECIDER_CPUINFO (/proc/cpuinfo), GITHUB_OUTPUT.
set -uo pipefail

info="${DECIDER_CPUINFO:-/proc/cpuinfo}"
cpu=$(grep -m1 'model name' "$info" 2>/dev/null | cut -d: -f2- | sed 's/^ *//')
fit=false
grep -m1 '^flags' "$info" 2>/dev/null | grep -qwE 'avx512_bf16|amx_bf16' && fit=true
echo "decision model: CPU ${cpu:-unknown}, bf16 instructions: ${fit}"
[ -n "${GITHUB_OUTPUT:-}" ] && echo "fit=${fit}" >> "$GITHUB_OUTPUT"
exit 0
