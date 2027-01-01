#!/usr/bin/env bash
# The draft of a year recap, kept by year-recap.yml as an artifact of its run
# until it is published the next day. An artifact of any run can carry any
# name, a fork's pull request included, so only those of runs on this
# repository's own main are taken, and only of that December.
#   recap-draft.sh run <edition> <year>        → the run's id, or nothing
#   recap-draft.sh get <edition> <year> <dir>  → downloads it; 1 when there is none or it is not whole
#   recap-draft.sh state <dir>                 → open|closed: its issue, which stops it when closed
# Env: GH_TOKEN (actions: read, issues: read), GITHUB_REPOSITORY.
set -euo pipefail
run_of() {
  gh api "repos/$GITHUB_REPOSITORY/actions/artifacts?name=year-recap-draft-$1&per_page=100" \
    | jq -r --arg from "$2-12-30" --arg to "$(($2 + 1))-01-08" '[.artifacts[]
        | select(.expired == false and .created_at >= $from and .created_at < $to)
        | select(.workflow_run.head_branch == "main" and .workflow_run.head_repository_id == .workflow_run.repository_id)]
      | sort_by(.created_at) | last | .workflow_run.id // empty'
}
case "${1:-}" in
  run) run_of "$2" "$3" ;;
  get)
    id=$(run_of "$2" "$3")
    [ -n "$id" ] || exit 1
    rm -rf "$4"
    gh run download "$id" --repo "$GITHUB_REPOSITORY" --name "year-recap-draft-$2" --dir "$4"
    for f in en.mp4 es.mp4 en.json es.json draft.json; do [ -s "$4/$f" ] || { echo "::error::the draft has no $f" >&2; exit 1; }; done
    jq -e --arg y "$3" --arg e "$2" '.year == $y and .edition == $e and (.issue | test("^[0-9]+$"))' "$4/draft.json" > /dev/null || { echo "::error::the draft is of another recap" >&2; exit 1; } ;;
  state) gh api "repos/$GITHUB_REPOSITORY/issues/$(jq -r .issue "$2/draft.json")" --jq .state ;;
  *) echo "usage: recap-draft.sh run|get|state …" >&2; exit 2 ;;
esac
