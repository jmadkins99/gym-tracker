#!/usr/bin/env bash
# Runner self-test: runs run.sh as a whole process against the made-up cases in
# selftest-cases/ (through TEST_CASES_DIR) and checks exit codes, the printed
# summary and the files in the last-run folder. Runs in CI's guardrails job
# next to the other check-*.sh scripts, and by hand: `bash check-runner.sh`.
#
# It never touches the real tests/.last-run/: TEST_OUT_DIR points the runner at
# a temp folder, and TEST_LOCK_FILE points the machine-wide lock into the same
# temp folder, so the self-test never contends with a real suite. The lock,
# interrupt and Chrome sections are at the end of this file. The cases in
# selftest-cases are plain node scripts and run without slot Chromes; the ones
# in selftest-chrome-cases need Chrome and puppeteer-core (the runner skips
# `npm install` for a custom cases folder, so this script installs it first).

set -u
cd "$(dirname "$0")" || exit 1

# A fresh worktree has no node_modules, and without puppeteer-core every Chrome
# check below would fail for that reason alone.
if [ ! -d node_modules ]; then
    echo "Installing test dependencies..."
    npm install --silent --no-audit --no-fund || { echo "npm install failed; FAIL"; exit 1; }
fi

WORK=$(mktemp -d)
trap 'rm -rf "$WORK"' EXIT
FAILED=0

# The real machine-wide lock (the user's temp folder) belongs to whichever suite
# holds it, gym-tracker's or kanban's. This self-test must never touch it, and
# the last check of the file proves it by comparing this snapshot with the lock
# afterwards (see "the real machine-wide lock was never touched").
if [ -n "${LOCALAPPDATA:-}" ] && command -v cygpath > /dev/null 2>&1; then
    REAL_LOCK="$(cygpath -u "$LOCALAPPDATA")/Temp/machine-test-run.lock"
else
    REAL_LOCK=/tmp/machine-test-run.lock
fi
real_lock_state() { if [ -d "$REAL_LOCK" ]; then echo "present $(tr '\n' ' ' < "$REAL_LOCK/info" 2>/dev/null)"; else echo absent; fi; }
REAL_BEFORE=$(real_lock_state)

ok()   { echo "  ok   - $1"; }
fail() { echo "  FAIL - $1"; FAILED=1; }

# The environment every runner in this file gets, set in one place.
# TEST_LOCK_FILE: a lock of its own in $WORK (see the top of the file).
LOCK="$WORK/test.lock"
selftest_env() {   # selftest_env <label>: fills ENV_ARGS
    ENV_ARGS=(TEST_CASES_DIR=selftest-cases TEST_OUT_DIR="$WORK/out-$1"
        TEST_JOBS=2 TEST_CASE_TIMEOUT=30 SELFTEST_MARKER="$WORK/marker-$1"
        TEST_LOCK_FILE="$LOCK" TEST_LOCK_POLL=0.2)
}

# runner <label> [VAR=value ...] bash run.sh [args]
# Runs the command with the self-test env; output goes to $WORK/<label>.out and
# the exit code is left in $CODE. A VAR=value given here replaces the default.
CODE=0
runner() {
    local label="$1"; shift
    selftest_env "$label"
    env "${ENV_ARGS[@]}" "$@" > "$WORK/$label.out" 2>&1
    CODE=$?
}
# runner_bg <label> ...: same, in the background; the runner's pid is in $BG_PID.
# `exec` makes the background process the runner itself, so $BG_PID is the pid
# the runner records in the lock as its own $$.
BG_PID=0
runner_bg() {
    local label="$1"
    selftest_env "$label"
    ( exec env "${ENV_ARGS[@]}" "${@:2}" > "$WORK/$label.out" 2>&1 ) &
    BG_PID=$!
}
lock_pid() { sed -n 's/^pid=//p' "$LOCK/info" 2>/dev/null; }
has() { grep -q -- "$2" "$WORK/$1.out"; }   # has <label> <fixed text>
# wait_for <label> <fixed text>: polls a background run's output for up to 15s.
wait_for() { for _ in $(seq 1 75); do has "$1" "$2" && return 0; sleep 0.2; done; return 1; }
# wait_file <path>: polls up to 15s for a non-empty file.
wait_file() { for _ in $(seq 1 75); do [ -s "$1" ] && return 0; sleep 0.2; done; return 1; }
write_lock() { mkdir -p "$LOCK"; printf 'repo=%s\npid=%s\nstarted=%s\n' "$1" "$2" "$3" > "$LOCK/info"; }   # write_lock <repo> <pid> <epoch>

echo "mixed run: pass, fail and a flaky case"
runner mixed bash run.sh
[ "$CODE" = 1 ] && ok "exit 1 because 02-fail fails" || fail "expected exit 1, got $CODE"
O="$WORK/out-mixed"
grep -q "^FAILED" "$O/summary.txt" && grep -q "02-fail" "$O/summary.txt" && ok "summary lists the failed case" || fail "summary misses the failed case"
grep -q "^FLAKY" "$O/summary.txt" && grep -q "03-flaky" "$O/summary.txt" && ok "summary lists the flaky case as FLAKY" || fail "summary misses FLAKY 03-flaky"
has mixed "FLAKY" && ok "FLAKY is in the printed output too" || fail "FLAKY not printed"
[ -f "$O/01-pass.log" ] && [ -f "$O/02-fail.log" ] && [ -f "$O/03-flaky.log" ] && ok "one output file per case" || fail "missing per-case files in last-run folder"
[ "$(find "$O" -maxdepth 1 -name '*.log' | wc -l)" = 3 ] && ok "no extra per-case files" || fail "unexpected number of .log files"
grep -q "SELFTEST-FAIL-MARKER" "$O/02-fail.log" && ok "failed case's output is in its file" || fail "02-fail.log lacks the case's output"
grep -q "SELFTEST-FLAKY-MARKER" "$O/03-flaky.log" && ok "flaky case's first attempt is in its file" || fail "03-flaky.log lacks the first attempt"
grep -q "^PASSED" "$O/summary.txt" && grep -q "01-pass" "$O/summary.txt" && ok "summary lists the passed case" || fail "summary misses 01-pass"
grep -Eq "[0-9]+\.[0-9]s" "$O/summary.txt" && ok "summary has timings" || fail "summary has no timings"

echo "a second run replaces the last-run folder"
echo stale > "$O/stale-file"
runner mixed bash run.sh 01
[ "$CODE" = 0 ] && ok "pattern run of the passing case exits 0" || fail "expected exit 0, got $CODE"
[ ! -e "$O/stale-file" ] && [ ! -e "$O/02-fail.log" ] && [ -f "$O/01-pass.log" ] && ok "old files gone, new file present" || fail "last-run folder was not replaced"

echo "TEST_OUT_DIR is only deleted if it looks like a last-run folder"
PREC="$WORK/precious"; mkdir -p "$PREC"; echo keep > "$PREC/important.txt"
runner precious TEST_OUT_DIR="$PREC" bash run.sh 01
{ [ "$CODE" != 0 ] && [ -f "$PREC/important.txt" ]; } && ok "a non-empty folder without the marker is refused and left alone" || fail "unmarked TEST_OUT_DIR was deleted or accepted (exit $CODE)"
{ has precious "Refusing" && ! has precious "Running"; } && ok "refused before any case started" || fail "no refusal message, or the run started"
EMPTYDIR="$WORK/empty-out"; mkdir -p "$EMPTYDIR"
runner emptyout TEST_OUT_DIR="$EMPTYDIR" bash run.sh 01
{ [ "$CODE" = 0 ] && [ -f "$EMPTYDIR/summary.txt" ]; } && ok "an empty folder is accepted" || fail "empty TEST_OUT_DIR refused (exit $CODE)"

echo "flaky case alone: the run passes"
runner flaky bash run.sh 03
[ "$CODE" = 0 ] && ok "exit 0 when the only problem is a flake" || fail "expected exit 0, got $CODE"
has flaky "FLAKY" && ok "FLAKY printed" || fail "FLAKY not printed"
runner flaky2 GITHUB_ACTIONS=true bash run.sh 03
has flaky2 "::warning" && ok "CI annotation printed under GITHUB_ACTIONS" || fail "no ::warning annotation"

echo "TEST_CASES guard"
runner empty TEST_CASES= bash run.sh
[ "$CODE" != 0 ] && ok "empty TEST_CASES exits non-zero" || fail "empty TEST_CASES exited 0"
has empty "TEST_CASES" && ok "empty TEST_CASES prints a message" || fail "no message for empty TEST_CASES"
{ ! ls "$WORK/out-empty"/*.log > /dev/null 2>&1 && ! has empty "Running"; } && ok "no case started (empty)" || fail "a run started despite empty TEST_CASES"
runner unknown TEST_CASES="01-pass no-such-case" bash run.sh
[ "$CODE" != 0 ] && ok "unknown case exits non-zero" || fail "unknown case exited 0"
has unknown "no-such-case" && ok "message names the unknown case" || fail "message does not name the case"
{ ! ls "$WORK/out-unknown"/*.log > /dev/null 2>&1 && ! has unknown "Running"; } && ok "no case started (unknown)" || fail "a run started despite unknown case"
runner outside TEST_CASES="01-pass ../lib/browser" bash run.sh
[ "$CODE" != 0 ] && ok "path-like TEST_CASES entry exits non-zero" || fail "path-like entry exited 0"
has outside "../lib/browser" && ok "message names the path-like entry" || fail "message does not name the path-like entry"
{ ! ls "$WORK/out-outside"/*.log > /dev/null 2>&1 && ! has outside "Running"; } && ok "no case started (path-like)" || fail "a run started despite path-like entry"
runner listed TEST_CASES="01-pass" bash run.sh
[ "$CODE" = 0 ] && ok "valid TEST_CASES still works" || fail "valid TEST_CASES exit $CODE"
runner refused-after TEST_OUT_DIR="$WORK/out-listed" TEST_CASES="no-such-case" bash run.sh
{ [ "$CODE" != 0 ] && [ ! -e "$WORK/out-listed/01-pass.log" ] && grep -q "Nothing was run" "$WORK/out-listed/summary.txt" && grep -q "no-such-case" "$WORK/out-listed/summary.txt"; } && ok "a refused run replaces the previous run's output with a summary saying why" || fail "a refused run left the previous run's output in place"

echo "several filter arguments"
runner multi bash run.sh 01 03
[ "$CODE" = 0 ] && ok "two filters run the cases either one matches" || fail "two filters exit $CODE"
{ [ -f "$WORK/out-multi/01-pass.log" ] && [ -f "$WORK/out-multi/03-flaky.log" ] && [ ! -e "$WORK/out-multi/02-fail.log" ]; } && ok "the run is the union of the filters' matches" || fail "two filters ran the wrong cases"
{ has multi 'Filter: only cases matching "01" "03"' && has multi '(filtered: "01" "03")'; } && ok "header and footer name every filter" || fail "header or footer does not name both filters"
runner multidup bash run.sh 01 01-pass pass
{ [ "$CODE" = 0 ] && has multidup "Running 1 case(s)" && [ "$(find "$WORK/out-multidup" -maxdepth 1 -name '*.log' | wc -l)" = 1 ]; } && ok "a case matched by several filters runs once" || fail "overlapping filters ran a case more than once (exit $CODE)"
runner multiprev bash run.sh 01
P="$WORK/out-multiprev"
[ "$CODE" = 0 ] && [ -f "$P/01-pass.log" ] || fail "setup: the one-filter run before the refusal did not pass (exit $CODE)"
runner multimiss TEST_OUT_DIR="$P" bash run.sh 01 no-such-case
[ "$CODE" != 0 ] && ok "a filter that matches nothing exits non-zero" || fail "a filter that matches nothing exited 0"
has multimiss "no-such-case" && ok "message names the filter that matched nothing" || fail "message does not name the unmatched filter"
! has multimiss "Running" && ok "no case started (unmatched filter)" || fail "a run started despite an unmatched filter"
{ [ ! -e "$P/01-pass.log" ] && grep -q "Nothing was run" "$P/summary.txt" && grep -q "no-such-case" "$P/summary.txt"; } && ok "an unmatched-filter refusal replaces the previous run's output with a summary saying why" || fail "an unmatched-filter refusal left the previous run's output in place"
runner multiempty bash run.sh 01 ""
{ [ "$CODE" != 0 ] && ! has multiempty "Running" && grep -q '""' "$WORK/out-multiempty/summary.txt"; } && ok "an empty filter among several is refused, not a full run" || fail "an empty filter among several ran (exit $CODE)"

runner multilisted TEST_CASES=01-pass bash run.sh 03 no-such-case
{ [ "$CODE" = 0 ] && [ -f "$WORK/out-multilisted/01-pass.log" ] && [ "$(find "$WORK/out-multilisted" -maxdepth 1 -name '*.log' | wc -l)" = 1 ]; } && ok "TEST_CASES still replaces the filters" || fail "filters were checked despite TEST_CASES (exit $CODE)"

echo "TEST_SHARD"
runner shard TEST_SHARD=1/2 bash run.sh
# Shard 1/2 of {01,02,03} is 01 and 03; 02-fail is on shard 2.
[ "$CODE" = 0 ] && ok "shard 1/2 runs 01 and 03 and exits 0" || fail "shard 1/2 exit $CODE"
runner badshard TEST_SHARD=3/2 bash run.sh
[ "$CODE" != 0 ] && ok "bad TEST_SHARD rejected" || fail "bad TEST_SHARD accepted"
# '' is set but empty (unset is fine, set-but-empty is a broken setting). The
# 20-digit values overflow bash arithmetic, so [ -gt ] errors on them instead of
# comparing; that error must reject the setting, not let the run go on.
for bad in '' 1 0/4 5/4 1/08 01/2 a/b 1/2/3 -1/2 1/0 1/99999999999999999999 99999999999999999999/1 1/1000; do
    runner badshard2 TEST_SHARD="$bad" bash run.sh
    { [ "$CODE" != 0 ] && has badshard2 "TEST_SHARD must look like" && ! has badshard2 "Running"; } && ok "TEST_SHARD='$bad' rejected before anything ran" || fail "TEST_SHARD='$bad' accepted or ran (exit $CODE)"
done
runner bigshard TEST_SHARD=999/999 bash run.sh
{ [ "$CODE" = 1 ] && has bigshard "No cases matched"; } && ok "TEST_SHARD=999/999 (three digits) is accepted" || fail "TEST_SHARD=999/999 rejected (exit $CODE)"

echo "TEST_JOBS"
for bad in '' 0 -1 x 1.5 08x 99999999999999999999 1000; do
    runner badjobs TEST_JOBS="$bad" bash run.sh 01
    { [ "$CODE" != 0 ] && has badjobs "TEST_JOBS must be" && ! has badjobs "Running"; } && ok "TEST_JOBS='$bad' rejected before anything ran" || fail "TEST_JOBS='$bad' accepted or ran (exit $CODE)"
done

echo "a failed npm install stops the run"
NPMT="$WORK/npm-tests"; mkdir -p "$NPMT" "$WORK/fakebin"
cp run.sh "$NPMT/run.sh"
printf '#!/bin/sh\necho fake npm failing >&2\nexit 1\n' > "$WORK/fakebin/npm"; chmod +x "$WORK/fakebin/npm"
( cd "$NPMT" && env -u TEST_CASES_DIR -u TEST_SLOT_CHROME PATH="$WORK/fakebin:$PATH" TEST_OUT_DIR="$WORK/out-npm" \
    TEST_LOCK_FILE="$LOCK" bash run.sh nothing-matches > "$WORK/npm.out" 2>&1 ); CODE=$?
{ [ "$CODE" != 0 ] && has npm "npm install failed" && ! has npm "No cases matched"; } && ok "failed npm install exits non-zero with a message and stops" || fail "npm failure did not stop the run (exit $CODE)"

echo "a dependency missing from node_modules is reinstalled, a complete node_modules is not"
STALE="$WORK/stale-deps"; mkdir -p "$STALE" "$WORK/logbin"
cp run.sh package.json "$STALE/"
printf '#!/bin/sh\necho "npm $*" >> "%s/npm.calls"\nexit 0\n' "$STALE" > "$WORK/logbin/npm"; chmod +x "$WORK/logbin/npm"
( cd "$STALE" && node -e 'const p=require("./package.json"),fs=require("fs");for(const n of Object.keys({...p.dependencies,...p.devDependencies})){fs.mkdirSync("node_modules/"+n,{recursive:true});fs.writeFileSync("node_modules/"+n+"/package.json","{}")}' )
runstale() { ( cd "$STALE" && env -u TEST_CASES_DIR -u TEST_SLOT_CHROME PATH="$WORK/logbin:$PATH" TEST_OUT_DIR="$WORK/out-stale" TEST_LOCK_FILE="$LOCK" bash run.sh nothing-matches > "$WORK/stale.out" 2>&1 ); }
runstale
[ ! -e "$STALE/npm.calls" ] && ok "complete node_modules is not reinstalled" || fail "npm ran though every dependency was installed"
rm -rf "$STALE/node_modules/puppeteer-core"
runstale
{ [ -s "$STALE/npm.calls" ] && has stale "Installing test dependencies"; } && ok "a missing dependency triggers npm install" || fail "run.sh ignored a dependency missing from node_modules"

# ── machine-wide lock ────────────────────────────────────────────────────────
# The holders below are made up: a lock naming a live process (a sleep) or one
# that has already exited. $LOCK is in $WORK (see selftest_env).

echo "no lock is left behind after runs that passed or failed"
[ ! -e "$LOCK" ] && ok "no lock after the earlier runs, including failing ones" || fail "lock left behind"

echo "the default lock path does not depend on TMPDIR"
# The real default lock may be held by a live suite this self-test must never
# touch or delete, so the default is derived inside $WORK. Both branches of the
# derivation are probed wherever they can run: the Git Bash/Windows one from a
# made-up LOCALAPPDATA (the cygpath derivation is what is under test), and the
# other one (Linux, and Windows without LOCALAPPDATA) through TEST_LOCK_TMP,
# which stands in for /tmp. CI's Linux runner takes only the second.
SLOWD="$WORK/slow-cases"; mkdir -p "$SLOWD"
echo "setTimeout(() => {}, 15000);" > "$SLOWD/01-slow.js"
# probe_default_lock <label> <lock it must take> [VAR=value ...]
probe_default_lock() {
    local label="$1" want="$2" pid; shift 2
    mkdir -p "$(dirname "$want")" "$WORK/tmp-$label"
    ( exec env -u TEST_LOCK_FILE "$@" TMPDIR="$WORK/tmp-$label" TEST_CASES_DIR="$SLOWD" TEST_OUT_DIR="$WORK/out-$label" TEST_JOBS=1 \
        bash run.sh > "$WORK/$label.out" 2>&1 ) &
    pid=$!
    for _ in $(seq 1 50); do [ -s "$want/info" ] && break; sleep 0.2; done
    { [ -d "$want" ] && grep -q "^pid=$pid$" "$want/info"; } && ok "$label: lock is in the user's temp folder, not in the session's TMPDIR" || fail "$label: lock not at $want"
    compgen -G "$WORK/tmp-$label/*machine-test-run*" >/dev/null && fail "$label: lock was created under TMPDIR" || ok "$label: nothing created under TMPDIR"
    kill -TERM "$pid" 2>/dev/null; wait "$pid" 2>/dev/null
    [ ! -e "$want" ] && ok "$label: default lock released" || fail "$label: default lock left behind"
}
if command -v cygpath > /dev/null 2>&1; then
    mkdir -p "$WORK/fakelocal/Temp"
    probe_default_lock lock-localappdata "$WORK/fakelocal/Temp/machine-test-run.lock" LOCALAPPDATA="$(cygpath -w "$WORK/fakelocal")"
fi
probe_default_lock lock-tmp "$WORK/faketmp/machine-test-run.lock" -u LOCALAPPDATA TEST_LOCK_TMP="$WORK/faketmp"

echo "a run holds the lock while it runs; SIGTERM stops its cases, publishes what it has and releases the lock"
SLOW="$WORK/slow-cases2"; mkdir -p "$SLOW"
cat > "$SLOW/01-fast.js" <<'EOF'
console.log('SELFTEST-FAST-DONE');
EOF
cat > "$SLOW/02-slow.js" <<'EOF'
// Beats once every 100 ms into HEARTBEAT, so the self-test can tell that the
// case started and that it stopped.
const fs = require('fs');
console.log('SELFTEST-SLOW-STARTED');
setInterval(() => fs.appendFileSync(process.env.HEARTBEAT, '.'), 100);
EOF
HB="$WORK/heartbeat"
runner_bg holding TEST_CASES_DIR="$SLOW" HEARTBEAT="$HB" TEST_JOBS=1 bash run.sh
wait_file "$HB" && ok "the slow case started" || fail "the slow case never started"
if grep -q "^repo=$(basename "$(cd .. && pwd)")$" "$LOCK/info" && grep -q "^pid=$BG_PID$" "$LOCK/info" && grep -Eq "^started=[0-9]{9,}$" "$LOCK/info"; then
    ok "lock names the repo, the runner's own pid and the start time"
else
    fail "lock contents wrong (runner pid $BG_PID): $(cat "$LOCK/info" 2>/dev/null)"
fi
kill -TERM "$BG_PID" 2>/dev/null
wait "$BG_PID" 2>/dev/null
[ ! -e "$LOCK" ] && ok "lock removed after SIGTERM" || fail "lock left after SIGTERM"
SIZE1=$(wc -c < "$HB"); sleep 1; SIZE2=$(wc -c < "$HB")
[ "$SIZE1" = "$SIZE2" ] && ok "the in-flight case stopped beating: it was stopped with the run" || fail "the case kept running after SIGTERM ($SIZE1 -> $SIZE2)"
OI="$WORK/out-holding"
grep -q "INTERRUPTED" "$OI/summary.txt" 2>/dev/null && ok "summary is marked INTERRUPTED" || fail "no INTERRUPTED summary in the last-run folder"
{ grep -q "^RESULT: PASS" "$OI/01-fast.log" && grep -q "SELFTEST-FAST-DONE" "$OI/01-fast.log"; } 2>/dev/null && ok "the case that had finished is published with its output" || fail "01-fast.log missing or wrong after SIGTERM"
{ grep -q "^RESULT: INTERRUPTED" "$OI/02-slow.log" && grep -q "SELFTEST-SLOW-STARTED" "$OI/02-slow.log"; } 2>/dev/null && ok "the case that was running is published as interrupted, with its output so far" || fail "02-slow.log missing or wrong after SIGTERM"

echo "SIGTERM during the retry pass: a case that passed on retry is FLAKY with both attempts, the one whose retry was running is interrupted"
RSLOW="$WORK/retry-cases"; mkdir -p "$RSLOW"
cat > "$RSLOW/01-flaky.js" <<'EOF'
const fs = require('fs');
const marker = process.env.HEARTBEAT + '.m1';
if (fs.existsSync(marker)) { console.log('SELFTEST-RETRY-PASSED'); process.exit(0); }
fs.writeFileSync(marker, 'ran');
console.error('SELFTEST-FIRST-FAILED');
process.exit(1);
EOF
cat > "$RSLOW/02-hang-on-retry.js" <<'EOF'
const fs = require('fs');
const marker = process.env.HEARTBEAT + '.m2';
if (!fs.existsSync(marker)) { fs.writeFileSync(marker, 'ran'); console.error('SELFTEST-HANG-FIRST-FAILED'); process.exit(1); }
console.log('SELFTEST-RETRY-STARTED');
setInterval(() => fs.appendFileSync(process.env.HEARTBEAT, '.'), 100);
EOF
HB2="$WORK/heartbeat-retry"
runner_bg retryint TEST_CASES_DIR="$RSLOW" HEARTBEAT="$HB2" TEST_JOBS=1 bash run.sh
wait_file "$HB2" && ok "the second case's retry started" || fail "the retry never started"
kill -TERM "$BG_PID" 2>/dev/null
wait "$BG_PID" 2>/dev/null
RI="$WORK/out-retryint"
{ grep -q "^RESULT: FLAKY" "$RI/01-flaky.log" && grep -q "SELFTEST-FIRST-FAILED" "$RI/01-flaky.log" && grep -q "SELFTEST-RETRY-PASSED" "$RI/01-flaky.log"; } 2>/dev/null && ok "the case that passed on retry is FLAKY, with both attempts' output" || fail "01-flaky.log wrong after SIGTERM in the retry pass"
{ grep -q "^RESULT: INTERRUPTED" "$RI/02-hang-on-retry.log" && grep -q "SELFTEST-HANG-FIRST-FAILED" "$RI/02-hang-on-retry.log" && grep -q "SELFTEST-RETRY-STARTED" "$RI/02-hang-on-retry.log"; } 2>/dev/null && ok "the case whose retry was running is interrupted, with both attempts' output" || fail "02-hang-on-retry.log wrong after SIGTERM in the retry pass"
grep -q "1 of them passed on retry" "$RI/summary.txt" 2>/dev/null && ok "the summary counts retries" || fail "summary does not count retries"

echo "a held lock: the second run prints the holder once, waits, then runs"
sleep 60 & HOLDER=$!
write_lock kanban "$HOLDER" "$(( $(date +%s) - 90 ))"
runner_bg waiter bash run.sh 01
wait_for waiter "Waiting for it to finish" && ok "run announced that it is waiting" || fail "no waiting message"
has waiter "kanban (pid $HOLDER)" && ok "message names the holder's repo and pid" || fail "holder not named"
sleep 1
[ ! -e "$WORK/out-waiter" ] && ok "no case started (no output folder yet) while the lock is held" || fail "run started while the lock was held"
rm -rf "$LOCK"      # the holder lets go
wait "$BG_PID"; CODE=$?
{ [ "$CODE" = 0 ] && [ -f "$WORK/out-waiter/summary.txt" ]; } && ok "run went ahead once the lock was free" || fail "waiter did not run after release (exit $CODE)"
[ "$(grep -c "Waiting for it to finish" "$WORK/waiter.out")" = 1 ] && ok "holder was printed once" || fail "holder printed more than once"
[ ! -e "$LOCK" ] && ok "waiter released the lock when done" || fail "waiter left the lock"
kill "$HOLDER" 2>/dev/null

echo "a refused run does not wait for a held lock"
sleep 60 & HOLDER=$!
write_lock kanban "$HOLDER" "$(date +%s)"
runner refused TEST_CASES= bash run.sh
{ [ "$CODE" != 0 ] && ! has refused "Waiting"; } && ok "guard refuses at once, without waiting" || fail "refused run waited or exited 0"
[ "$(lock_pid)" = "$HOLDER" ] && ok "the holder's lock is untouched" || fail "refused run changed the lock"
kill "$HOLDER" 2>/dev/null; rm -rf "$LOCK"

echo "two cases sharing a number are refused before anything runs"
mkdir -p "$WORK/dupes"
for f in 05-first 05-second 06-other; do echo "require('fs').appendFileSync(process.env.SELFTEST_MARKER, 'ran\n')" > "$WORK/dupes/$f.js"; done
sleep 60 & HOLDER=$!
write_lock kanban "$HOLDER" "$(date +%s)"
for mode in "plain:bash run.sh" "filtered:bash run.sh 06" "list:TEST_CASES=06-other bash run.sh" "sharded:TEST_SHARD=1/2 bash run.sh"; do
    label="dupes-${mode%%:*}"; cmd="${mode#*:}"
    # shellcheck disable=SC2086
    runner "$label" TEST_CASES_DIR="$WORK/dupes" $cmd
    { [ "$CODE" != 0 ] && has "$label" "05-first.js" && has "$label" "05-second.js" && ! has "$label" "06-other.js"; } && ok "$label run refused, naming both files" || fail "$label run not refused or files not named (exit $CODE)"
    { ! has "$label" "Waiting" && [ ! -e "$WORK/out-$label" ] && [ ! -e "$WORK/marker-$label" ]; } && ok "$label run did not wait, start a case or touch the output folder" || fail "$label run waited, ran or wrote output"
done
[ "$(lock_pid)" = "$HOLDER" ] && ok "the holder's lock is untouched by the refusals" || fail "duplicate refusal changed the lock"
kill "$HOLDER" 2>/dev/null; rm -rf "$LOCK"

echo "a stale lock is taken over"
sleep 0.1 & DEAD=$!; wait "$DEAD" 2>/dev/null
write_lock kanban "$DEAD" "$(( $(date +%s) - 3600 ))"
runner stale bash run.sh 01
{ [ "$CODE" = 0 ] && has stale "Taking over a stale test lock" && ! has stale "Waiting"; } && ok "stale lock taken over without waiting" || fail "stale lock not taken over (exit $CODE)"
[ ! -e "$LOCK" ] && ok "no lock left after the takeover run" || fail "lock left after the takeover run"
mkdir -p "$LOCK"; printf 'garbage\n' > "$LOCK/info"
runner garbage bash run.sh 01
{ [ "$CODE" = 0 ] && [ ! -e "$LOCK" ]; } && ok "a lock with no readable pid counts as stale" || fail "garbage lock blocked the run (exit $CODE)"

echo "several runs racing for one stale lock never overlap"
SERIAL="$WORK/serial-cases"; mkdir -p "$SERIAL"
cat > "$SERIAL/01-serial.js" <<'EOF'
// Logs when it starts and ends. Two suites running at once would interleave.
const fs = require('fs');
fs.appendFileSync(process.env.SERIAL_LOG, 'start\n');
setTimeout(() => { fs.appendFileSync(process.env.SERIAL_LOG, 'end\n'); }, 600);
EOF
RACE_OK=1
# Rounds 4 and 5 start with a claim left 5 minutes ago by a waiter that died,
# so the racers also race for the claim's next generation.
for round in 1 2 3 4 5; do
    SLOG="$WORK/serial-log-$round"; : > "$SLOG"
    sleep 0.1 & DEAD=$!; wait "$DEAD" 2>/dev/null
    RACE_START=$(( $(date +%s) - 3600 ))
    write_lock kanban "$DEAD" "$RACE_START"
    if [ "$round" -ge 4 ]; then
        mkdir -p "$LOCK/takeover-$DEAD-$RACE_START"; : > "$LOCK/takeover-$DEAD-$RACE_START/.made"
        touch -d '5 minutes ago' "$LOCK/takeover-$DEAD-$RACE_START"
    fi
    PIDS=()
    for k in 1 2 3 4; do
        runner_bg "race-$round-$k" TEST_CASES_DIR="$SERIAL" SERIAL_LOG="$SLOG" TEST_JOBS=1 bash run.sh
        PIDS+=("$BG_PID")
    done
    for p in "${PIDS[@]}"; do wait "$p" 2>/dev/null; done
    [ "$(cat "$SLOG" | tr '\n' ' ')" = "start end start end start end start end " ] || RACE_OK=0
done
[ "$RACE_OK" = 1 ] && ok "four runs per round, five rounds (two with an old claim): each case ended before the next began" || fail "runs overlapped or one did not run: $(tr '\n' ' ' < "$SLOG")"
LEFT=$(ls -d "$LOCK" "$LOCK".* 2>/dev/null)
[ -z "$LEFT" ] && ok "no lock or retired copy left behind" || fail "left behind: $LEFT"
for round in 1 2 3 4 5; do
    [ "$(cat "$WORK"/race-$round-*.out | grep -c 'Taking over a stale test lock')" = 1 ] || RACE_ONE=0
done
[ "${RACE_ONE:-1}" = 1 ] && ok "exactly one run took over each stale lock" || fail "several runs took over the same stale lock"

echo "a takeover claim older than 60 seconds is stale; a fresh one is respected"
# A waiter that died between making its claim and retiring the lock leaves
# <lock>/takeover-<pid>-<started> behind. A real claim lives for milliseconds.
sleep 0.1 & DEAD=$!; wait "$DEAD" 2>/dev/null
CLAIM_START=$(( $(date +%s) - 3600 ))
write_lock kanban "$DEAD" "$CLAIM_START"
mkdir -p "$LOCK/takeover-$DEAD-$CLAIM_START"; : > "$LOCK/takeover-$DEAD-$CLAIM_START/.made"
touch -d '5 minutes ago' "$LOCK/takeover-$DEAD-$CLAIM_START"
runner oldclaim bash run.sh 01
{ [ "$CODE" = 0 ] && has oldclaim "Taking over a stale test lock" && [ ! -e "$LOCK" ]; } && ok "a claim 5 minutes old is taken over" || fail "old claim wedged the lock (exit $CODE)"
write_lock kanban "$DEAD" "$CLAIM_START"
mkdir -p "$LOCK/takeover-$DEAD-$CLAIM_START"; : > "$LOCK/takeover-$DEAD-$CLAIM_START/.made"
runner_bg freshclaim bash run.sh 01
FRESH_PID=$BG_PID
# The message is printed when the run has found the claim and judged it fresh,
# so the checks after it look at a run that really reached the claim.
wait_for freshclaim "Another run is taking over the stale test lock" && ok "the run reached the fresh claim and said it waits for it" || fail "the run never reported the fresh claim"
sleep 2
{ kill -0 "$FRESH_PID" 2>/dev/null && [ ! -e "$WORK/out-freshclaim" ] && ! has freshclaim "Taking over a stale test lock"; } && ok "a fresh claim is respected: the run keeps waiting" || fail "a fresh claim was taken over"
[ "$(grep -c "Another run is taking over" "$WORK/freshclaim.out")" = 1 ] && ok "the fresh claim was reported once" || fail "the fresh claim was reported more than once"
[ -e "$LOCK/takeover-$DEAD-$CLAIM_START/.made" ] && ok "the fresh claim is still in place" || fail "the fresh claim was moved or removed"
kill -TERM "$FRESH_PID" 2>/dev/null; wait "$FRESH_PID" 2>/dev/null
# An old claim followed by a fresh next generation: the fresh one is respected.
touch -d '5 minutes ago' "$LOCK/takeover-$DEAD-$CLAIM_START"
mkdir -p "$LOCK/takeover-$DEAD-$CLAIM_START.1"; : > "$LOCK/takeover-$DEAD-$CLAIM_START.1/.made"
runner_bg freshgen bash run.sh 01
FRESH_PID=$BG_PID
wait_for freshgen "Another run is taking over the stale test lock" || fail "the run never reached the fresh next-generation claim"
sleep 1
{ has freshgen "Another run is taking over" && kill -0 "$FRESH_PID" 2>/dev/null && [ ! -e "$WORK/out-freshgen" ] && ! has freshgen "Taking over a stale test lock"; } && ok "an old claim's fresh next generation is respected" || fail "a fresh next-generation claim was taken over"
kill -TERM "$FRESH_PID" 2>/dev/null; wait "$FRESH_PID" 2>/dev/null
rm -rf "$LOCK"

# ── one Chrome per slot ──────────────────────────────────────────────────────
# Real Chrome cases (selftest-chrome-cases/), so this part needs puppeteer-core
# (installed at the top of this file) and a Chrome; CI's guardrails job has both. One slot
# (TEST_JOBS=1) puts every case on the same Chrome, in order:
#   01 and 02: same origin, same Chrome, must not see each other's storage
#   03: crashes the slot's Chrome on its first attempt, passes on the retry,
#       which must run on a live Chrome that is not the crashed one
#   04: runs next on the slot, and needs the replacement Chrome
echo "cases on one slot's Chrome: separate storage, and a killed Chrome is replaced"
runner chrome TEST_CASES_DIR=selftest-chrome-cases TEST_SLOT_CHROME=1 TEST_JOBS=1 bash run.sh
[ "$CODE" = 0 ] && ok "run with a crashed Chrome exits 0" || fail "chrome run exit $CODE"
WS="$WORK/marker-chrome-ws"
W1=$(sed -n 's/^01-storage-a //p' "$WS"); W2=$(sed -n 's/^02-storage-b //p' "$WS"); W3=$(sed -n 's/^03-crash //p' "$WS")
W3R=$(sed -n 's/^03-crash-retry //p' "$WS"); W4=$(sed -n 's/^04-after-crash //p' "$WS")
{ [ -n "$W1" ] && [ "$W1" = "$W2" ]; } && ok "01 and 02 ran on the same slot Chrome" || fail "01 and 02 did not share a Chrome ($W1 / $W2)"
grep -q "storage was empty" "$WORK/out-chrome/01-storage-a.log" && grep -q "storage was empty" "$WORK/out-chrome/02-storage-b.log" \
    && ok "each case found the storage empty (the other's was in another context)" || fail "storage leaked between cases on one Chrome"
grep -q "^RESULT: PASS" "$WORK/out-chrome/02-storage-b.log" && ok "02 passed" || fail "02 did not pass"
grep -q "SELFTEST-CRASH-FAILED" "$WORK/out-chrome/03-crash.log" && fail "Browser.crash did not take the Chrome down, so the crash check proved nothing"
grep -q "SELFTEST-CRASH-CONFIRMED" "$WORK/out-chrome/03-crash.log" && ok "03's Chrome really crashed" || fail "03 never confirmed the crash"
grep -q "^FLAKY" "$WORK/out-chrome/summary.txt" && grep -q "03-crash" "$WORK/out-chrome/summary.txt" && ok "the case on the crashed Chrome failed once and was retried (FLAKY)" || fail "03-crash was not retried to a pass"
grep -q "the retry ran on a live Chrome" "$WORK/out-chrome/03-crash.log" && ok "the retry connected to a Chrome and opened a page" || fail "03's retry did not run on a live Chrome"
{ [ -n "$W3" ] && [ -n "$W3R" ] && [ "$W3R" != "$W3" ]; } && ok "the retry got a fresh Chrome, not the crashed one" || fail "retry Chrome not fresh ($W3 / $W3R)"
{ [ -n "$W4" ] && [ "$W4" != "$W1" ]; } && ok "the slot got a fresh Chrome after the crash" || fail "04 did not run on a replacement Chrome ($W1 / $W4)"
grep -q "^RESULT: PASS" "$WORK/out-chrome/04-after-crash.log" && ok "the next case on the slot passed" || fail "04 did not pass after the crash"

echo "the app's JSX is compiled once per run for the cases (lib/precompile.js)"
node check-precompile.js > "$WORK/precompile.out" 2>&1 && ok "check-precompile.js passes" || { cat "$WORK/precompile.out"; fail "check-precompile.js failed"; }

# check-precompile.js sets TEST_COMPILED_DIR itself, so it cannot tell whether
# run.sh hands the folder to the cases. Run the real run.sh (no TEST_CASES_DIR,
# which skips the compile) with a `node` shim that stands in for the one case
# it picks: it records what that case would have seen and passes.
mkdir -p "$WORK/shim"
REAL_NODE=$(command -v node)
cat > "$WORK/shim/node" <<EOF
#!/usr/bin/env bash
case "\$1" in
    cases/*.js|*/cases/*.js)
        { echo "dir=\${TEST_COMPILED_DIR:-}"; [ -n "\${TEST_COMPILED_DIR:-}" ] && ls "\$TEST_COMPILED_DIR/files" 2>/dev/null | head -1 | sed 's/^/file=/'; } > "$WORK/shim-seen"
        exit 0 ;;
esac
exec "$REAL_NODE" "\$@"
EOF
chmod +x "$WORK/shim/node"
PATH="$WORK/shim:$PATH" TEST_OUT_DIR="$WORK/out-precompiled" TEST_LOCK_FILE="$LOCK" TEST_LOCK_POLL=0.2 TEST_JOBS=1 \
    bash run.sh 165 > "$WORK/precompiled.out" 2>&1
SEEN_DIR=$(sed -n 's/^dir=//p' "$WORK/shim-seen" 2>/dev/null)
{ [ -n "$SEEN_DIR" ] && grep -q '^file=' "$WORK/shim-seen"; } && ok "run.sh hands the compiled folder (with files in it) to a case through TEST_COMPILED_DIR" || fail "a case saw no usable TEST_COMPILED_DIR ($(cat "$WORK/shim-seen" 2>/dev/null))"

echo "the real machine-wide lock was never touched"
# A live suite may legitimately finish and release its lock while this runs, so
# a lock that is gone only counts as touched if its holder is still alive.
REAL_AFTER=$(real_lock_state)
REAL_PID=$(sed -n 's/.*pid=\([0-9]*\).*/\1/p' <<< "$REAL_BEFORE")
if [ "$REAL_AFTER" = "$REAL_BEFORE" ]; then
    ok "the real lock is as it was before the self-test"
elif [ "$REAL_BEFORE" = absent ]; then
    ok "no real lock existed before; one taken since belongs to another run"
elif [ -n "$REAL_PID" ] && ! kill -0 "$REAL_PID" 2>/dev/null && [ ! -e "/proc/$REAL_PID" ]; then
    ok "the real lock's holder (pid $REAL_PID) ended on its own; the self-test did not touch it"
else
    fail "the real lock changed during the self-test: was '$REAL_BEFORE', now '$REAL_AFTER'"
fi

echo
if [ "$FAILED" = 0 ]; then
    echo "runner self-test: all checks passed"
else
    echo "runner self-test: FAILED. Runner outputs follow."
    for f in "$WORK"/*.out; do echo "--- $f"; cat "$f"; done
fi
exit "$FAILED"
