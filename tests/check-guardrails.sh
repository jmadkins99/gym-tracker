#!/usr/bin/env bash
# Shared guardrail self-test. For each guardrail check script it plants a
# violation in a temporary copy of the tree and expects the check to FAIL (and
# to say why), then expects every check to PASS on a clean copy. A rule that
# silently matches nothing is caught here, because its planted violation would
# slip through. Runs in CI's guardrails job and by hand: `bash check-guardrails.sh`.
#
# To add an entry (a new check, or a new rule in an existing check):
#   1. write a planter, a function that edits the copy it is given (its first
#      argument is the copy's root) so it breaks exactly one rule,
#   2. add one line to the ENTRIES table below,
#   3. if it is a new check script, add it to CHECKS (the clean-tree list).
# tests/README.md and the note in the PR say more. Nothing else needs to change.
#
# A planter must change the copy and nothing outside it. The copy holds every
# tracked and untracked file of the working tree, without .git and
# node_modules, so a check that needs git history can `git init` in it.

set -u
cd "$(dirname "$0")/.." || exit 1
REPO="$PWD"
unset CACHE_BUST_BASE   # fixtures diff against their own origin/main

WORK=$(mktemp -d) || exit 1
trap 'rm -rf "$WORK"' EXIT
FAILED=0
ok()   { echo "  ok   - $1"; }
fail() { echo "  FAIL - $1"; FAILED=1; }

# --- Planters ---------------------------------------------------------------
# Each takes the copy's root as $1. Use plant_replace to swap text in a file
# (it fails loudly if the text is not there, so a moved line can't turn an
# entry into a silent no-op) and plant_append to add a line.

# plant_replace <file> <fixed old text> <new text>   (file relative to the copy)
plant_replace() {
    local root="$1" file="$2" old="$3" new="$4"
    OLD="$old" NEW="$new" node -e '
        const fs = require("fs"); const f = process.argv[1];
        const s = fs.readFileSync(f, "utf8");
        if (!s.includes(process.env.OLD)) { console.error("planter: text not found in " + f); process.exit(1); }
        fs.writeFileSync(f, s.replace(process.env.OLD, () => process.env.NEW));
    ' "$root/$file"
}
plant_append() { printf '%s\n' "$3" >> "$1/$2"; }   # plant_append <root> <file> <line>

plant_utc_case_148() {
    plant_replace "$1" tests/cases/148-personal-app-typed-reps-at-zero-increment.js \
        'localDate(w.date) === localDate(NOW)' 'w.date.slice(0, 10) === NOW.slice(0, 10)'
}
plant_utc_app_split() {
    plant_append "$1" js/utils.js "const planted = new Date().toISOString().split('T')[0];"
}
plant_utc_marker_no_reason() {
    plant_append "$1" js/utils.js "const planted = String(w.date).slice(0, 10); // utc-ok"
}
plant_utc_marker_in_string() {
    plant_append "$1" js/utils.js "const planted = 'utc-ok: not a comment' + String(w.date).slice(0, 10);"
}
plant_utc_split_chain() {
    plant_append "$1" js/utils.js "const planted = new Date().toISOString()" &&
    plant_append "$1" js/utils.js "    .split('T')[0];"
}
plant_utc_selftest_case() {
    plant_append "$1" tests/selftest-cases/01-pass.js "const planted = String(w.date).slice(0, 10);"
}
plant_shellcheck_cd() {
    plant_append "$1" tests/run.sh 'cd /nonexistent-planted-dir'
}

# The sync-waits ratchet diffs against origin/main, so its planters first turn
# the clean copy into a git repo whose origin/main is that copy, then plant.
# Fixtures borrow Babel through BABEL_STANDALONE (see the ENV line in the
# machinery below) instead of each holding a 37 MB copy of node_modules.
plant_ratchet_base() {
    git -C "$1" init -q &&
    git -C "$1" add -A &&
    git -c user.name=guardrails -c user.email=guardrails@example.invalid -C "$1" commit -q -m clean &&
    git -C "$1" update-ref refs/remotes/origin/main HEAD
}
plant_history_selector() {
    plant_ratchet_base "$1" || return 1
    plant_append "$1" tests/cases/155-personal-app-history-deck.js "const planted = '.history-item';"
}
plant_history_selector_allowed() {
    plant_ratchet_base "$1" || return 1
    plant_append "$1" tests/cases/155-personal-app-history-deck.js "const planted = '.history-item'; // allow-history-selector: planted by the self-test"
}
plant_history_selector_no_reason() {
    plant_ratchet_base "$1" || return 1
    plant_append "$1" tests/cases/155-personal-app-history-deck.js "const planted = '.history-item'; // allow-history-selector:"
}
plant_set_viewport() {
    plant_ratchet_base "$1" || return 1
    plant_append "$1" tests/cases/155-personal-app-history-deck.js "page.setViewport({ width: 390, height: 420 });"
}
plant_set_viewport_marker_elsewhere() {
    plant_ratchet_base "$1" || return 1
    plant_append "$1" tests/cases/155-personal-app-history-deck.js "page.setViewport({" &&
    plant_append "$1" tests/cases/155-personal-app-history-deck.js "    width: 390, // allow-set-viewport: marker on another line of the call" &&
    plant_append "$1" tests/cases/155-personal-app-history-deck.js "    height: 420 });"
}
plant_history_selector_marker_elsewhere() {
    plant_ratchet_base "$1" || return 1
    plant_append "$1" tests/cases/155-personal-app-history-deck.js "const planted = \`.history-item" &&
    plant_append "$1" tests/cases/155-personal-app-history-deck.js "\${1} // allow-history-selector: marker on another line\`;"
}
plant_set_viewport_allowed() {
    plant_ratchet_base "$1" || return 1
    plant_append "$1" tests/cases/155-personal-app-history-deck.js "page.setViewport({ width: 390, height: 420 }); // allow-set-viewport: planted by the self-test"
}

# --- Entries ----------------------------------------------------------------
# <label>|<check script under tests/>|<text the failure must print>|<planter>
# The text is matched as a fixed string against the check's output.
ENTRIES=(
    'old slice comparison back in case 148|check-utc-days.sh|148-personal-app-typed-reps-at-zero-increment.js:|plant_utc_case_148'
    "toISOString().split('T') in an app file, no marker|check-utc-days.sh|js/utils.js:|plant_utc_app_split"
    'utc-ok marker with no reason|check-utc-days.sh|has no reason|plant_utc_marker_no_reason'
    "utc-ok marker inside a string|check-utc-days.sh|js/utils.js:|plant_utc_marker_in_string"
    "toISOString() and .split('T') on separate lines|check-utc-days.sh|js/utils.js:|plant_utc_split_chain"
    'UTC slice in a runner self-test case|check-utc-days.sh|selftest-cases/01-pass.js:|plant_utc_selftest_case'
    'unguarded cd (shellcheck warning)|check-shellcheck.sh|SC2164|plant_shellcheck_cd'
    'History selector in an added case line|check-no-sync-waits.sh|155-personal-app-history-deck.js:|plant_history_selector'
    'allow-history-selector with no reason|check-no-sync-waits.sh|155-personal-app-history-deck.js:|plant_history_selector_no_reason'
    'direct setViewport in an added case line|check-no-sync-waits.sh|direct setViewport|plant_set_viewport'
    'allow-set-viewport on another line of a multiline call|check-no-sync-waits.sh|direct setViewport|plant_set_viewport_marker_elsewhere'
    'allow-history-selector on another line of a multiline template|check-no-sync-waits.sh|155-personal-app-history-deck.js:|plant_history_selector_marker_elsewhere'
)

# Planted escapes that a check must ACCEPT (it passes): <label>|<check>|<planter>
ACCEPTS=(
    'allow-history-selector with a reason|check-no-sync-waits.sh|plant_history_selector_allowed'
    'allow-set-viewport with a reason|check-no-sync-waits.sh|plant_set_viewport_allowed'
)

# Checks that must pass on a clean copy. They are run as `bash tests/<name>`
# from the copy's root; list only checks that need no git history or network.
CHECKS=(
    check-utc-days.sh
    check-shellcheck.sh
)

# --- Machinery --------------------------------------------------------------
# One snapshot of the working tree (tracked + untracked, deleted files left out)
# minus .git and node_modules is built once; every fixture is a plain copy of it.
SNAP="$WORK/snapshot"
build_snapshot() {
    local list="$WORK/files.lst" f count=0
    : > "$list" || return 1
    mkdir -p "$SNAP" || return 1
    git ls-files -co --exclude-standard -z > "$WORK/all.lst" || return 1
    while IFS= read -r -d '' f; do
        [ -f "$f" ] || continue
        case "$f" in node_modules/*|*/node_modules/*) continue;; esac
        printf '%s\0' "$f" >> "$list" || return 1
        count=$((count + 1))
    done < "$WORK/all.lst"
    [ "$count" -gt 0 ] || { echo "snapshot: the tree listed no files"; return 1; }
    tar -c --null -T "$list" -f "$WORK/snapshot.tar" || return 1
    tar -x -f "$WORK/snapshot.tar" -C "$SNAP" || return 1
    local got
    got=$(find "$SNAP" -type f | wc -l) || return 1
    [ "$got" -eq "$count" ] || { echo "snapshot: copied $got of $count files"; return 1; }
}
# make_copy <dir>: a fresh copy of the snapshot. Returns non-zero on any failure.
make_copy() {
    mkdir -p "$1" && cp -R "$SNAP/." "$1"
}

# Babel for the ratchet, borrowed by every fixture through BABEL_STANDALONE. A
# worktree has no tests/node_modules of its own, so fall back to the main
# checkout that owns it. With neither, the ratchet installs it itself.
for candidate in "$REPO/tests/node_modules/@babel/standalone" \
    "$(cd "$(git rev-parse --git-common-dir)/.." 2>/dev/null && pwd)/tests/node_modules/@babel/standalone"; do
    if [ -d "$candidate" ]; then export BABEL_STANDALONE="$candidate"; break; fi
done

echo "snapshot: copying the working tree once"
if ! build_snapshot; then echo "guardrails self-test: could not snapshot the working tree; FAILED"; exit 1; fi

echo "clean tree: every check passes"
if ! make_copy "$WORK/clean"; then echo "guardrails self-test: could not copy the snapshot; FAILED"; exit 1; fi
for check in "${CHECKS[@]}"; do
    if out=$(cd "$WORK/clean" && bash "tests/$check" 2>&1); then
        ok "$check passes on a clean copy"
    else
        fail "$check fails on a clean copy"; echo "$out" | sed 's/^/         /'
    fi
done
# The ratchet needs a git base, so it gets its own clean copy as a repo.
if make_copy "$WORK/clean-ratchet" && plant_ratchet_base "$WORK/clean-ratchet"; then
    if out=$(cd "$WORK/clean-ratchet" && bash tests/check-no-sync-waits.sh 2>&1); then
        ok "check-no-sync-waits.sh passes on a clean copy"
    else
        fail "check-no-sync-waits.sh fails on a clean copy"; echo "$out" | sed 's/^/         /'
    fi
else
    fail "check-no-sync-waits.sh: could not set up the clean git copy"
fi

echo "planted violations: each check fails and says why"
n=0
for entry in "${ENTRIES[@]}"; do
    IFS='|' read -r label check expect planter <<< "$entry"
    n=$((n + 1))
    # check-shellcheck.sh skips (and passes) where shellcheck is missing, so its entry can't run there.
    if [ "$check" = check-shellcheck.sh ] && ! command -v shellcheck >/dev/null 2>&1; then
        echo "  skip - $label: shellcheck is not installed here"; continue
    fi
    copy="$WORK/plant-$n"
    if ! make_copy "$copy"; then fail "$label: could not copy the snapshot"; continue; fi
    if ! "$planter" "$copy"; then fail "$label: the planter could not edit the copy"; continue; fi
    out=$(cd "$copy" && bash "tests/$check" 2>&1); code=$?
    if [ "$code" = 0 ]; then
        fail "$label: $check passed on the planted violation"
    elif ! printf '%s\n' "$out" | grep -qF -- "$expect"; then
        fail "$label: $check failed but did not print '$expect'"; echo "$out" | sed 's/^/         /'
    else
        ok "$label: $check fails and names it"
    fi
done

echo "planted escapes: each check accepts them"
for entry in "${ACCEPTS[@]}"; do
    IFS='|' read -r label check planter <<< "$entry"
    n=$((n + 1))
    copy="$WORK/plant-$n"
    if ! make_copy "$copy"; then fail "$label: could not copy the snapshot"; continue; fi
    if ! "$planter" "$copy"; then fail "$label: the planter could not edit the copy"; continue; fi
    if out=$(cd "$copy" && bash "tests/$check" 2>&1); then ok "$label: $check accepts it"
    else fail "$label: $check rejected it"; echo "$out" | sed 's/^/         /'; fi
done

[ "$FAILED" = 0 ] && echo "guardrails self-test: all ok" || echo "guardrails self-test: FAILED"
exit "$FAILED"
