#!/usr/bin/env bash
# Checks docs-only.sh against throwaway git repos: each way a branch can differ
# from main, plus the empty and failed diffs, which must run the suite.
# Runs in CI's guardrails job and by hand: `bash tests/check-docs-only.sh`.

set -u
SCRIPT="$(cd "$(dirname "$0")" && pwd)/docs-only.sh"
WORK=$(mktemp -d) || exit 1
trap 'rm -rf "$WORK"' EXIT
FAILED=0
ok()   { echo "  ok   - $1"; }
fail() { echo "  FAIL - $1"; FAILED=1; }

git_() { git -C "$WORK/repo" -c core.autocrlf=false -c user.name=t -c user.email=t@t "$@"; }

# fresh_repo: a repo whose main has the files below, with origin/main at main.
fresh_repo() {
    rm -rf "$WORK/repo"
    git init -q -b main "$WORK/repo"
    mkdir -p "$WORK/repo/tests/cases" "$WORK/repo/docs"
    echo a > "$WORK/repo/tests/run.sh"
    echo a > "$WORK/repo/README.md"
    echo a > "$WORK/repo/docs/notes.md"
    echo a > "$WORK/repo/docs/tool.js"
    git_ add -A && git_ commit -q -m base
    git_ update-ref refs/remotes/origin/main HEAD
    git_ checkout -q -b feature
}

run_script() { (cd "$WORK/repo" && bash "$SCRIPT"); }

# expect <label> <want>: commit what the caller staged, run the script.
expect() {
    git_ add -A && git_ commit -q -m change
    local got
    got=$(run_script)
    if [ "$got" = "$2" ]; then ok "$1"; else fail "$1 (wanted $2, got $got)"; fi
}

fresh_repo; echo b > "$WORK/repo/README.md"; echo b > "$WORK/repo/docs/notes.md"
expect "only existing Markdown modified skips the suite" true

fresh_repo; echo b > "$WORK/repo/README.md"; echo b > "$WORK/repo/tests/run.sh"
expect "code plus docs runs the suite" false

fresh_repo; echo b > "$WORK/repo/docs/tool.js"
expect "a non-Markdown file under docs/ runs the suite" false

fresh_repo; echo b > "$WORK/repo/NEW.md"
expect "a new Markdown file runs the suite" false

fresh_repo; echo b > "$WORK/repo/tests/run.sh"; git_ add -A; git_ commit -q -m code
echo b > "$WORK/repo/README.md"
expect "code then a docs-only commit runs the suite" false

fresh_repo; git_ mv README.md RENAMED.md
expect "a renamed Markdown file runs the suite" false

fresh_repo; git_ rm -q README.md
expect "a deleted Markdown file runs the suite" false

sed 's/^NOT_SKIPPABLE=()/NOT_SKIPPABLE=(docs\/notes.md)/' "$SCRIPT" > "$WORK/listed.sh"
echo b > "$WORK/repo/docs/notes.md"; git_ add -A; git_ commit -q -m doc
got=$(cd "$WORK/repo" && bash "$WORK/listed.sh")
[ "$got" = false ] && ok "a not-skippable doc runs the suite" || fail "not-skippable doc (got $got)"

fresh_repo
got=$(run_script)
[ "$got" = false ] && ok "empty diff runs the suite" || fail "empty diff (got $got)"

fresh_repo; git_ update-ref -d refs/remotes/origin/main; echo b > "$WORK/repo/README.md"
expect "failed diff (no origin/main) runs the suite" false

exit "$FAILED"
