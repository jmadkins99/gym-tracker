#!/usr/bin/env bash
# Prints "true" when the branch changed only existing Markdown files, none of
# them on the not-skippable list, and "false" otherwise. CI's detector job
# lets the shards and guardrails finish without running the suite on "true".
# Fails closed: a missing merge base, a failed diff or an empty diff all print
# "false", so an error never skips the suite. Added, renamed and deleted files
# are never docs-only (a new .md file must reach case 82's stray-file check).
# Diffs HEAD against its merge base with origin/main (DOCS_BASE overrides it).
#
# NOT_SKIPPABLE lists the Markdown files a case reads, one path per entry. No
# case reads one today (case 82 only checks that gym-lab.md and LAB.md are
# absent), so it is empty; add a doc here the day a case starts reading it.
# tests/check-docs-only.sh checks this rule against git fixtures.

NOT_SKIPPABLE=()

base="${DOCS_BASE:-origin/main}"

mb=$(git merge-base "$base" HEAD 2> /dev/null) || { echo false; exit 0; }
changes=$(git diff --name-status --no-renames "$mb" HEAD 2> /dev/null) || { echo false; exit 0; }
[ -n "$changes" ] || { echo false; exit 0; }

while IFS=$'\t' read -r status path; do
    [ "$status" = M ] || { echo false; exit 0; }
    case "$path" in *.md) ;; *) echo false; exit 0 ;; esac
    for keep in "${NOT_SKIPPABLE[@]}"; do
        [ "$path" = "$keep" ] && { echo false; exit 0; }
    done
done <<< "$changes"
echo true
