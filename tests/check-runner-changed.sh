#!/usr/bin/env bash
# Checks runner-changed.sh against throwaway git repos: a runner file changed,
# only a case changed, only docs changed, and a failed diff (no origin/main).
# Runs in CI's guardrails job and by hand: `bash tests/check-runner-changed.sh`.

set -u
SCRIPT="$(cd "$(dirname "$0")" && pwd)/runner-changed.sh"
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
    echo a > "$WORK/repo/tests/cases/01-a.js"
    echo a > "$WORK/repo/README.md"
    git_ add -A && git_ commit -q -m base
    git_ update-ref refs/remotes/origin/main HEAD
    git_ checkout -q -b feature
}

# expect <label> <want>: commit what the caller staged, run the script.
expect() {
    git_ add -A && git_ commit -q -m change
    local got
    got=$(cd "$WORK/repo" && bash "$SCRIPT")
    if [ "$got" = "$2" ]; then ok "$1"; else fail "$1 (wanted $2, got $got)"; fi
}

fresh_repo; echo b > "$WORK/repo/tests/run.sh"
expect "runner file changed runs the self-test" true

fresh_repo; mkdir -p "$WORK/repo/tests/lib"; echo a > "$WORK/repo/tests/lib/cdn.js"
git_ add -A; git_ commit -q -m lib; git_ update-ref refs/remotes/origin/main HEAD
echo b > "$WORK/repo/tests/lib/cdn.js"
expect "a helper the browser loads (lib/cdn.js) runs the self-test" true

fresh_repo; echo b > "$WORK/repo/tests/cases/01-a.js"
expect "only a case changed skips it" false

fresh_repo; echo b > "$WORK/repo/README.md"
expect "only docs changed skips it" false

fresh_repo; echo b > "$WORK/repo/tests/cases/01-a.js"; git_ add -A; git_ commit -q -m case
echo b > "$WORK/repo/tests/run.sh"
expect "runner changed in a later commit still runs it" true

fresh_repo; git_ update-ref -d refs/remotes/origin/main; echo b > "$WORK/repo/README.md"
expect "failed diff (no origin/main) runs it" true

fresh_repo
expect_empty() { got=$(cd "$WORK/repo" && bash "$SCRIPT"); [ "$got" = true ] && ok "empty diff runs it" || fail "empty diff (got $got)"; }
expect_empty

exit "$FAILED"
