#!/usr/bin/env bash
# Test runner. Installs deps if missing, then runs every test case file in
# cases/ — several at a time — and prints PASS/FAIL for each. Exits non-zero
# on any failure.
#
# Cases run CONCURRENTLY. That is safe by construction, not by luck, and the
# suite was built for it long before it was switched on:
#
#   - Each case starts its own HTTP server on an OS-assigned free port
#     (lib/server.js passes port 0), so no two cases can contend for one.
#   - Each job slot has one Chrome for the whole run (a Chrome exit costs
#     seconds on Windows; a fresh browser context costs milliseconds), and each
#     case works in a context of its own, which has its own localStorage. The
#     cases are also on different ports, hence different origins, so the
#     isolation holds twice over. A case run by hand with `node` launches its
#     own Chrome instead. See lib/browser.js; the isolation must not be
#     "optimized" away with a shared userDataDir or a shared context.
#   - No case writes to disk, and none depends on another having run first;
#     every case seeds its own state and tears down in a finally block.
#
# Concurrency is capped rather than unbounded: each slot costs a Chrome
# (~200 MB) plus a node process per case, so 57 at once would thrash. Override with
# TEST_JOBS=n. TEST_JOBS=1 restores the old strictly-sequential behaviour,
# which is worth reaching for when a failure looks timing-dependent.

set -u
cd "$(dirname "$0")" || exit 1

# Node (fixtures built from `new Date()`) and Chrome run in one zone, so they
# agree on the day. lib/browser.js pins the same zone; exporting it here covers
# every process the runner starts. Phoenix has no DST.
export TZ=America/Phoenix

# Where the cases live, and where this run's output goes. Both exist for the
# runner self-test (check-runner.sh), which points the runner at a folder of
# made-up cases and a temp output folder. Nobody else needs to set them.
# (The runner deletes the output folder, so see the TEST_OUT_DIR guard below.)
CASES_DIR="${TEST_CASES_DIR:-cases}"
OUT_DIR="${TEST_OUT_DIR:-.last-run}"
OUT_MARKER=.runner-last-run

# Optional filters: `bash run.sh 42` runs every case whose name contains 42 (42 and 142),
# `bash run.sh personal-app` every personal-app case. Each is matched as a substring of the case
# name; several (`bash run.sh 111 136 165`) run every case any of them
# matches, each once.
#
# TEST_CASES, if set, is an exact list of case names (whitespace-separated)
# and replaces the filter. Plain `bash run.sh` is the full suite.
FILTERS=("$@")
# PATTERN is the filters as shown in messages ("111" "136"), empty when
# there are none or the only one is empty (a full run, as before).
PATTERN=""
if [ -n "$*" ]; then PATTERN="$(printf '"%s" ' "$@")"; PATTERN="${PATTERN% }"; fi
ONLY="${TEST_CASES:-}"
# `${TEST_CASES+x}` is "x" when the variable is set, even to the empty string.
# That is the case the guard below refuses: a broken filter (an alias or a
# pipeline that produced nothing) must never quietly become a full run.
ONLY_SET="${TEST_CASES+x}"
# TEST_JOBS and TEST_SHARD are checked strictly before anything runs (a typo
# must not start a broken run). Unset means the default; set but empty is
# refused like any other bad value. Numbers are whole decimals of one to three
# digits with no leading zero or sign: bash arithmetic reads 08 as a bad octal
# number, and a long number overflows it.
JOBS="${TEST_JOBS-8}"   # also the number of slot Chromes
if ! [[ "$JOBS" =~ ^[1-9][0-9]{0,2}$ ]]; then
    echo "TEST_JOBS must be a whole number from 1 to 999, got: '$JOBS'"
    exit 1
fi
CASE_TIMEOUT="${TEST_CASE_TIMEOUT:-120}"

# TEST_SHARD=i/n runs every n-th case starting at the i-th (1-based), so n
# machines can split the suite between them -- CI's matrix does this. Taken
# round-robin rather than in contiguous blocks because the cases are
# numbered by age, and a block of neighbours is a block of similar cost.
SHARD="${TEST_SHARD-}"
if [ -n "${TEST_SHARD+x}" ]; then
    SHARD_I="${SHARD%/*}"; SHARD_N="${SHARD#*/}"
    # Also rejects a bare `1`, `0/4` and `5/4`. The comparison is the last
    # step and must succeed: if it errors rather than answering, it rejects.
    if ! [[ "$SHARD" =~ ^[1-9][0-9]{0,2}/[1-9][0-9]{0,2}$ ]] || ! [ "$SHARD_I" -le "$SHARD_N" ]; then
        echo "TEST_SHARD must look like 2/4 (shard 2 of 4, each number 1 to 999), got: '$SHARD'"
        exit 1
    fi
fi

# Duplicate-number guard: refuse when two case files share a number prefix.
# Parallel branches can each pick "the next free number" and collide only at
# the merge. It checks the whole cases folder before any selection, so every
# mode refuses (filtered, TEST_SHARD, TEST_CASES), and it runs before the
# lock, the output folder and Chrome, so a refusal touches none of them.
DUPES="$(for f in "$CASES_DIR"/*.js; do
             b="${f##*/}"; n="${b%%[!0-9]*}"
             [ -n "$n" ] && echo "$((10#$n)) $b"
         done | sort -k1,1n -k2 | awk -v dir="$CASES_DIR" '{n=$1; sub(/^[0-9]+ /, ""); c[n]++; f[n]=f[n] "\n  " dir "/" $0}
             END {for (k in c) if (c[k] > 1) printf "Case number %s is used by %d files:%s\n", k, c[k], f[k]}')"
if [ -n "$DUPES" ]; then
    echo "Duplicate case numbers; renumber one file in each group:"
    printf '%b\n' "$DUPES"
    echo "Nothing was run."
    exit 1
fi

# TEST_OUT_DIR guard (self-test only): the runner deletes the output folder at
# the start of a run, so an explicit TEST_OUT_DIR is only accepted if it is
# missing, empty, or carries the marker file an earlier run wrote there. The
# default folder (.last-run) is the runner's own and is always replaced.
if [ -n "${TEST_OUT_DIR:-}" ] && [ -e "$OUT_DIR" ]; then
    if [ ! -d "$OUT_DIR" ] || { [ -n "$(ls -A "$OUT_DIR")" ] && [ ! -e "$OUT_DIR/$OUT_MARKER" ]; }; then
        echo "TEST_OUT_DIR ($OUT_DIR) exists, is not empty and is not a last-run folder (no $OUT_MARKER marker). Refusing to delete it."
        echo "Nothing was run."
        exit 1
    fi
fi

# A refused run (bad TEST_CASES, a filter that matches nothing, or no case matched) still replaces the output
# folder, with a summary saying why nothing ran, so a reader of .last-run/
# never mistakes the previous run's results for this one's. It runs only after
# the TEST_OUT_DIR guard above, which decides whether the folder may be deleted.
refuse_run() {
    rm -rf "$OUT_DIR"
    mkdir -p "$OUT_DIR"
    : > "$OUT_DIR/$OUT_MARKER"
    { echo "Nothing was run."; echo "$1"; } > "$OUT_DIR/summary.txt"
}

# Filter guard: with several filters, each must match at least one case in
# the cases folder (before any sharding), and none may be empty, so a typo or
# a variable that expanded to nothing never quietly shrinks or widens the run.
# Skipped under TEST_CASES, which replaces the filters.
if [ -z "$ONLY_SET" ] && [ "$#" -gt 1 ]; then
    UNMATCHED=()
    for f in "$@"; do
        if [ -z "$f" ]; then UNMATCHED+=('""'); continue; fi
        hit=0
        for test in "$CASES_DIR"/*.js; do
            name="${test##*/}"
            case "${name%.js}" in *"$f"*) hit=1; break ;; esac
        done
        [ "$hit" = 1 ] || UNMATCHED+=("$f")
    done
    if [ "${#UNMATCHED[@]}" -gt 0 ]; then
        echo "Filter(s) that match no case in $CASES_DIR/: ${UNMATCHED[*]}"
        echo "Nothing was run."
        refuse_run "Filter(s) that match no case in $CASES_DIR/: ${UNMATCHED[*]}"
        exit 1
    fi
fi

# TEST_CASES guard: refuse before anything runs. Set-but-empty, or naming a
# case that has no file directly in the cases folder (a name with a path in
# it counts as missing), is an error, not "run everything".
if [ -n "$ONLY_SET" ]; then
    if [ -z "$(echo $ONLY)" ]; then
        echo "TEST_CASES is set but empty. Refusing to run: an empty list is almost certainly a broken filter, not a request for the full suite."
        echo "Unset it (or use bash run.sh <pattern>) to run cases."
        refuse_run "TEST_CASES is set but empty."
        exit 1
    fi
    UNKNOWN=()
    for want in $ONLY; do
        case "$want" in
            */*|*\\*) UNKNOWN+=("$want"); continue ;;
        esac
        [ -f "$CASES_DIR/$want.js" ] || UNKNOWN+=("$want")
    done
    if [ "${#UNKNOWN[@]}" -gt 0 ]; then
        echo "TEST_CASES names case(s) that do not exist in $CASES_DIR/: ${UNKNOWN[*]}"
        echo "Nothing was run."
        refuse_run "TEST_CASES names case(s) that do not exist in $CASES_DIR/: ${UNKNOWN[*]}"
        exit 1
    fi
fi

# Guardrails (check-cache-bust.sh, check-no-sync-waits.sh): a changed asset needs a new
# ?v= in the HTML that loads it. Runs on a full run, not on a
# filtered run, and not on a CI shard (CI has a job of its own for it, so four
# shards would not repeat it).
CACHE_FAIL=0
if [ -z "$PATTERN" ] && [ -z "$ONLY_SET" ] && [ -z "$SHARD" ] && [ -z "${TEST_CASES_DIR:-}" ]; then
    bash ./check-cache-bust.sh || CACHE_FAIL=1
    bash ./check-no-sync-waits.sh || CACHE_FAIL=1
    echo
fi

# Slot Chromes: on for the real suite, off for the self-test's made-up cases
# (plain node scripts) unless TEST_SLOT_CHROME=1 asks for them.
if [ -n "${TEST_CASES_DIR:-}" ] && [ "${TEST_SLOT_CHROME:-}" != 1 ]; then SLOT_CHROME=0; else SLOT_CHROME=1; fi

# Install puppeteer-core etc. on first run, and again when package.json names
# a dependency that node_modules lacks. Not for the self-test's made-up
# cases, which are plain node scripts unless they use Chrome.
if { [ ! -d node_modules ] || ! node -e 'const p=require("./package.json"),fs=require("fs");process.exit(Object.keys({...p.dependencies,...p.devDependencies}).every(n=>fs.existsSync("node_modules/"+n+"/package.json"))?0:1)'; } && [ "$SLOT_CHROME" = 1 ] && [ -z "${TEST_CASES_DIR:-}" ]; then
    echo "Installing test dependencies..."
    if ! npm install --silent --no-audit --no-fund; then
        echo "npm install failed. Nothing was run."
        exit 1
    fi
fi

# Collect the cases to run, in filename order.
NAMES=()
FILES=()
for test in "$CASES_DIR"/*.js; do
    name="${test##*/}"; name="${name%.js}"
    if [ -n "$ONLY_SET" ]; then
        case " $(echo $ONLY) " in
            *" $name "*) NAMES+=("$name"); FILES+=("$test") ;;
        esac
    else
        for f in "${FILTERS[@]:-}"; do
            case "$name" in
                *"$f"*) NAMES+=("$name"); FILES+=("$test"); break ;;
            esac
        done
    fi
done

if [ -n "$SHARD" ]; then
    S_NAMES=(); S_FILES=()
    for i in "${!NAMES[@]}"; do
        if [ $(( i % SHARD_N + 1 )) -eq "$SHARD_I" ]; then
            S_NAMES+=("${NAMES[$i]}"); S_FILES+=("${FILES[$i]}")
        fi
    done
    NAMES=("${S_NAMES[@]}"); FILES=("${S_FILES[@]}")
fi

TOTAL=${#NAMES[@]}

if [ -n "$SHARD" ]; then
    echo "Shard $SHARD: every ${SHARD_N}th case, starting at #$SHARD_I"
fi
if [ -n "$ONLY_SET" ]; then
    echo "Selected: only the cases listed in TEST_CASES"
elif [ -n "$PATTERN" ]; then
    echo "Filter: only cases matching $PATTERN"
fi
if [ "$TOTAL" -eq 0 ]; then
    echo "No cases matched."
    refuse_run "No cases matched${PATTERN:+ the pattern $PATTERN}${SHARD:+ (shard $SHARD)}."
    exit 1
fi
echo "Running $TOTAL case(s), $JOBS at a time."
echo

# Each case writes its own output to its own file. Nothing is printed while
# cases are in flight: with several running at once, interleaved writes would
# shred the failure diagnostics, which are the entire value of a failure.
#
# Two folders. STATE is scratch (exit codes, timings, raw attempt logs) and is
# deleted on exit. OUT_DIR (tests/.last-run/, git-ignored) is the record that
# survives: replaced by every run that gets past the settings checks (a refused
# TEST_CASES, unmatched-filter or no-match run replaces it without the lock, see refuse_run), one
# <case>.log per case run plus summary.txt, written at the end. A failure is
# read with `cat`, never by rerunning the suite. A real run takes the lock
# (below) before it replaces OUT_DIR, so a run that is still waiting never wipes
# the folder of the run holding it.

# ── Machine-wide test lock ───────────────────────────────────────────────────
# Only one test run at a time on the machine, across gym-tracker AND kanban, so
# concurrent agent sessions stop slowing each other down (about 12 Chromes once
# fought for the machine and every run got slower). Full runs and pattern runs
# both take it. A run that is refused before it starts (bad TEST_CASES, bad
# TEST_SHARD, no cases matched, an unsafe TEST_OUT_DIR) never takes it or waits
# for it.
#
# THE CONVENTION (kanban's run.sh copies it; keep the two identical, and see
# the "Machine-wide test lock" section of tests/README.md):
#   Where:    a DIRECTORY named machine-test-run.lock in the user's temp
#             folder, found the same way in every session, whatever TMPDIR the
#             session sets: on Git Bash/Windows $LOCALAPPDATA/Temp (through
#             cygpath), otherwise /tmp. TEST_LOCK_FILE overrides the path, and
#             TEST_LOCK_TMP stands in for /tmp; only check-runner.sh sets them.
#   Contents: one file, <lock>/info, three lines, key=value:
#               repo=<name of the repo's folder, e.g. gym-tracker>
#               pid=<the runner's own $$ as Git Bash / Linux sees it>
#               started=<epoch seconds>
#   Take it:  `mkdir <lock>`, then write <lock>/info through bash's noclobber
#             redirect (`set -C`), which creates it with O_CREAT|O_EXCL.
#             Creating info is the atomic step, so two runs can never both
#             win, and the winner's info is written in that same step. A bare
#             mkdir is not enough: see claim_dir below.
#   Held:     print once who holds it (repo, pid, since when), then poll every
#             TEST_LOCK_POLL seconds (default 2) until it is free.
#   Stale:    the holder's pid is gone (`kill -0` fails and /proc/<pid> is
#             missing), or <lock>/info stays unreadable for 5 s. A waiter that
#             read pid P and started S from a stale lock claims THAT lock with
#             `claim_dir <lock>/takeover-P-S`. The claim lives inside the lock
#             directory, so it belongs to that one lock: of all the runs that
#             saw the same stale lock only one can make it, and a run whose
#             view is out of date only leaves its claim folder in a newer
#             lock (it never removes it: by then the folder may be another
#             run's claim in a lock newer still). With the claim made, it re-reads the info; only if
#             it still says P and S, and P is still gone, it retires the lock.
#   Retire:   `mv -T <lock> <lock>.gone.<pid>.<random>`, one atomic rename,
#             then delete the moved copy. Nothing ever removes a lock by path
#             after a separate check: only the holder (its own pid in the
#             info) or the one run with the claim retires a lock, so the lock
#             at the path cannot change in between. If the rename fails
#             (Windows can refuse while a file inside is open), `rm -rf <lock>`.
#   Release:  the EXIT trap retires the directory if its info still names this
#             pid. EXIT runs on a normal end, on a failure and on Ctrl+C / kill
#             (the INT and TERM traps turn into `exit`).
#   Old claim: a run killed between claiming a stale lock and retiring it (a
#             few milliseconds) leaves its claim folder behind in that lock. A
#             claim folder older than 60 seconds (its mtime) is stale, and the
#             next generation of the claim is open: a waiter that finds
#             takeover-P-S older than 60 s tries `claim_dir takeover-P-S.1`,
#             then .2 if that one is old too, and so on. The first generation
#             it fails to make that is younger than 60 s is a live takeover:
#             it prints that once and waits. No claim is ever moved or deleted
#             (they go when their lock is retired), so a fresh claim is always
#             respected, and of the waiters that find a claim old only one makes
#             the next one. A claim left in a lock whose holder then dies before
#             writing its info is dealt with the same way.
# Residual window: a claim counts as dead by its age alone, and no check can
# tell a stalled run from a dead one. A run that stalls for more than 60 s
# (stopped with SIGSTOP, or the machine slept) in the few milliseconds between
# re-reading the info and the rename in retire_lock can be superseded: a waiter
# makes the next claim, retires the stale lock and takes the lock; the stalled
# run then resumes and renames that new, live lock away, so the next waiter can
# start a second suite alongside it.
# A pid can be reused by an unrelated process after a crash; the run then waits
# for it until it ends.

# claim_dir <dir>: makes <dir> and succeeds only for the one call that made it.
# A bare `mkdir` can't promise that: the uutils coreutils that Ubuntu 26.04
# ships (CI's ubuntu-latest image) exits 0 when the directory appeared a moment
# earlier from another process, so several racers all "won" a stale lock and
# two suites overlapped. The winner is whoever creates <dir>/.made through
# bash's noclobber redirect, which bash opens itself with O_CREAT|O_EXCL,
# whatever coreutils the machine has. Used for the takeover claim and the
# per-case claims; taking the lock does the same with its info file.
claim_dir() { mkdir "$1" 2>/dev/null && ( set -C; : > "$1/.made" ) 2>/dev/null; }

if [ -n "${LOCALAPPDATA:-}" ] && command -v cygpath > /dev/null 2>&1; then
    LOCK_TMP="$(cygpath -u "$LOCALAPPDATA")/Temp"
else
    LOCK_TMP="${TEST_LOCK_TMP:-/tmp}"     # TEST_LOCK_TMP: check-runner.sh only
fi
LOCK_DIR="${TEST_LOCK_FILE:-$LOCK_TMP/machine-test-run.lock}"
LOCK_INFO="$LOCK_DIR/info"
LOCK_POLL="${TEST_LOCK_POLL:-2}"
LOCK_HELD=0
LOCK_REPO=$(basename "$(cd .. && pwd)")

# read_lock_info: one read of <lock>/info into INFO_REPO, INFO_PID and
# INFO_STARTED (empty when missing). Returns 1 if the lock directory is gone.
read_lock_info() {
    local text
    text=$(cat "$LOCK_INFO" 2>/dev/null)
    INFO_REPO=$(sed -n 's/^repo=//p' <<< "$text" | head -n 1)
    INFO_PID=$(sed -n 's/^pid=//p' <<< "$text" | head -n 1)
    INFO_STARTED=$(sed -n 's/^started=//p' <<< "$text" | head -n 1)
    [ -n "$text" ] || [ -d "$LOCK_DIR" ]
}
pid_alive() { [[ "$1" =~ ^[0-9]+$ ]] && { kill -0 "$1" 2>/dev/null || [ -e "/proc/$1" ]; }; }

# retire_lock: moves the lock directory aside in one rename, then deletes the
# moved copy. Only call it for a lock this run owns (its own, or the stale one
# it has claimed): nobody else retires such a lock, so the path still names it.
retire_lock() {
    local gone="$LOCK_DIR.gone.$$.$RANDOM"
    if mv -T "$LOCK_DIR" "$gone" 2>/dev/null; then
        rm -rf "$gone" 2>/dev/null
    else
        rm -rf "$LOCK_DIR" 2>/dev/null
    fi
}

release_lock() {
    if [ "$LOCK_HELD" = 1 ] && read_lock_info && [ "$INFO_PID" = "$$" ]; then
        retire_lock
    fi
    LOCK_HELD=0
}

# takeover_stale <pid> <started>: the values read from a lock whose pid is
# gone. Claims that lock and retires it if, with the claim made, the info still
# says the same and the pid is still gone. Anything else leaves it alone. For a
# lock with no pid in its info, the caller has watched it for 5 s through its
# own watch-<pid> folder inside it; the folder still being there proves it is
# still the same lock and not a new one that is about to write its info.
CLAIM_SEEN=
takeover_stale() {
    local base="$LOCK_DIR/takeover-$1-$2" claim mtime n=0
    claim=$base
    # Claims come in generations: takeover-P-S, then takeover-P-S.1, .2 and so
    # on. A real claim lives for milliseconds, so one older than 60 s belongs
    # to a waiter that died; the next generation is then open to claim (again
    # by claim_dir, so only one waiter wins it). No claim is ever moved or
    # removed, so a claim younger than 60 s is never superseded.
    while ! claim_dir "$claim"; do
        mtime=$(stat -c %Y "$claim" 2>/dev/null) || return 0   # the lock went meanwhile
        if [ $(( $(date +%s) - mtime )) -le 60 ]; then          # someone is taking over
            if [ "$CLAIM_SEEN" != "$1-$2" ]; then
                echo "Another run is taking over the stale test lock (pid ${1:-?}); waiting for it."
                CLAIM_SEEN="$1-$2"
            fi
            return 0
        fi
        n=$((n + 1)); claim="$base.$n"
    done
    if [ -z "$1" ] && [ ! -d "$LOCK_DIR/watch-$$" ]; then           # not the lock it watched
        return 0                                    # leave the claim: see Stale above
    fi
    if read_lock_info && [ "$INFO_PID" = "$1" ] && [ "$INFO_STARTED" = "$2" ] && ! pid_alive "$1"; then
        echo "Taking over a stale test lock (pid ${1:-?} is gone)."
        retire_lock
    fi
}

acquire_lock() {
    local announced=0 watch_since=
    while :; do
        if mkdir "$LOCK_DIR" 2>/dev/null && ( set -C
            printf 'repo=%s\npid=%s\nstarted=%s\n' "$LOCK_REPO" "$$" "$(date +%s)" > "$LOCK_INFO" ) 2>/dev/null; then
            LOCK_HELD=1
            rm -rf "$LOCK_DIR".gone.* 2>/dev/null        # copies a retire could not delete
            return
        fi
        read_lock_info || continue                            # released just now: try again
        if [ -z "$INFO_PID" ]; then                           # holder is mid-write?
            if [ -z "$watch_since" ]; then watch_since=$SECONDS; mkdir "$LOCK_DIR/watch-$$" 2>/dev/null; fi
            if [ $((SECONDS - watch_since)) -lt 5 ]; then sleep 0.2; continue; fi
            if [ ! -d "$LOCK_DIR/watch-$$" ]; then watch_since=; continue; fi   # a new lock: watch it afresh
        fi
        if ! pid_alive "$INFO_PID"; then
            takeover_stale "$INFO_PID" "$INFO_STARTED"
            watch_since=
            sleep 0.05
            continue
        fi
        watch_since=
        if [ "$announced" = 0 ]; then
            echo "Another test run holds the machine-wide test lock: ${INFO_REPO:-?} (pid $INFO_PID), started $(date -d "@$INFO_STARTED" +%H:%M:%S 2>/dev/null || echo '?'), $(( $(date +%s) - ${INFO_STARTED:-0} ))s ago."
            echo "Waiting for it to finish (lock: $LOCK_DIR)..."
            announced=1
        fi
        sleep "$LOCK_POLL"
    done
}

# ── Interrupted runs ─────────────────────────────────────────────────────────
# Ctrl+C or kill stops the cases still in flight, then publishes what was
# collected so far (a log per case that started, a summary marked INTERRUPTED)
# into OUT_DIR before the scratch folder is deleted, then releases the lock.
INTERRUPTED=0
FINISHED=0
OUT_READY=0

# attempt_logs <key> <indent>: the first attempt's output, then the retry's.
# <indent> is prefixed to every line of the output (empty for the file in
# OUT_DIR, four spaces for the console).
attempt_logs() {
    echo "─── first attempt's output ──────────────────"
    sed "s/^/$2/" "$STATE/$1.log" 2>/dev/null
    echo "─── retry's output ──────────────────────────"
    sed "s/^/$2/" "$STATE/$1.retry.log" 2>/dev/null
}

publish_interrupted() {
    local i s name result finished_n=0 retried_n=0 retry_passed_n=0 body
    for i in "${!NAMES[@]}"; do
        s=$(printf '%04d' "$i")
        [ -f "$STATE/$s.log" ] || continue
        name="${NAMES[$i]}"
        body=cat_first
        if [ -f "$STATE/$s.code" ]; then
            finished_n=$((finished_n + 1))
            if [ "$(cat "$STATE/$s.code")" = 0 ]; then
                result="PASS"
            elif [ -f "$STATE/$s.retry.code" ]; then
                retried_n=$((retried_n + 1)); body=attempts
                if [ "$(cat "$STATE/$s.retry.code")" = 0 ]; then
                    retry_passed_n=$((retry_passed_n + 1)); result="FLAKY (first attempt failed, retry passed)"
                else
                    result="FAIL (first attempt and retry)"
                fi
            elif [ -f "$STATE/$s.retry.log" ]; then
                retried_n=$((retried_n + 1)); body=attempts
                result="INTERRUPTED (the run was stopped while this case's retry was running; its first attempt had failed)"
            else
                result="FAIL (first attempt)"
            fi
        else
            result="INTERRUPTED (the run was stopped while this case was running)"
        fi
        if [ "$body" = attempts ]; then
            { echo "RESULT: $result"; attempt_logs "$s" ""; } > "$OUT_DIR/$name.log" 2>/dev/null
        else
            { echo "RESULT: $result"; cat "$STATE/$s.log"; } > "$OUT_DIR/$name.log" 2>/dev/null
        fi
    done
    {
        echo "================================================"
        echo "  INTERRUPTED: the run was stopped before it finished."
        echo "  $finished_n / $TOTAL case(s) had finished their first attempt."
        echo "  $retried_n case(s) had started a retry; $retry_passed_n of them passed on retry (FLAKY)."
        echo "Per-case output (cases that had started): $OUT_DIR/<case>.log"
        echo "================================================"
    } > "$OUT_DIR/summary.txt" 2>/dev/null
}

STATE=$(mktemp -d)
trap 'INTERRUPTED=1; exit 130' INT
trap 'INTERRUPTED=1; exit 143' TERM
# On Ctrl+C / kill, cases still in flight (and their Chromes) are stopped too,
# so the next run does not start on a machine still busy with this one.
cleanup() {
    local j
    for j in $(jobs -rp); do kill_tree "$j"; done
    slot_stop
    if [ "$INTERRUPTED" = 1 ] && [ "$FINISHED" = 0 ] && [ "$OUT_READY" = 1 ]; then publish_interrupted; fi
    release_lock
    rm -rf "$STATE" 2>/dev/null
}
trap cleanup EXIT
acquire_lock
rm -rf "$OUT_DIR"
mkdir -p "$OUT_DIR"
: > "$OUT_DIR/$OUT_MARKER"
OUT_READY=1

# A case gets TEST_CASE_TIMEOUT seconds (default 120, about ten times the
# slowest case) and is then killed. Without a limit, one hung case -- a Chrome
# that never closes, a promise that never resolves -- hangs the whole run with
# no output at all, because nothing is printed until every case is done. The
# kill has to take the case's Chrome with it: its `finally { browser.close() }`
# never runs when the process is killed from outside, so a plain kill leaves a
# ~200 MB Chrome behind for every timeout. On Windows taskkill /T walks the
# tree for us; on Linux puppeteer puts Chrome in a process group of its own, so
# killing node's group would miss it, and the tree is walked by parent pid
# instead, stopping each parent first so it cannot spawn a child mid-walk.
kill_tree() {
    if [ -r "/proc/$1/winpid" ]; then
        taskkill //T //F //PID "$(cat "/proc/$1/winpid")" > /dev/null 2>&1
    else
        kill -STOP "$1" 2>/dev/null
        local kid
        for kid in $(pgrep -P "$1"); do kill_tree "$kid"; done
        kill -KILL "$1" 2>/dev/null
    fi
}

# Milliseconds since the epoch (bash 5's $EPOCHREALTIME is microseconds).
now_ms() { local t="${EPOCHREALTIME/./}"; echo $(( t / 1000 )); }

# Built from shell arithmetic and builtins only: this loop runs once per case,
# and every forked process (cat, awk) costs about 0.1 s on Windows, which made
# the report take most of a minute on the full suite.
secs() { local t=$(( ($1 + 50) / 100 )); SECS="$(( t / 10 )).$(( t % 10 ))s"; }
# slurp <var> <file> <default>: the file's first line into <var>, no fork.
slurp() { local line; if [ -r "$2" ] && IFS= read -r line < "$2"; then printf -v "$1" '%s' "$line"; else printf -v "$1" '%s' "$3"; fi; }

# ── Slot Chromes ─────────────────────────────────────────────────────────────
# Each job slot is a worker (below) with one long-lived Chrome, held by a small
# node process (lib/slot-chrome.js) that writes the Chrome's DevTools endpoint
# to a file and exits if the Chrome dies. The worker checks that process before
# every case and starts a fresh Chrome if it is gone, so a killed Chrome costs
# the case that was on it (which then goes through the one-retry path below),
# not the rest of the slot. SLOT_* belong to whichever shell is running the
# slot: a worker subshell, or the main shell for the retry pass.
SLOT_PID=""
SLOT_WS=""

SLOT_PROFILE=""

# The Chrome is force-killed (a graceful exit is the 2.6 to 19.5 s this design
# removes), which skips Puppeteer's own cleanup of its temp profile. So each
# slot Chrome gets a profile folder of a known name under $STATE, removed here
# best effort: Windows may hold a file for a moment, and a leftover is picked up
# by the final `rm -rf $STATE` and never fails the run.
slot_stop() {
    if [ -n "$SLOT_PID" ] && kill -0 "$SLOT_PID" 2>/dev/null; then kill_tree "$SLOT_PID"; fi
    if [ -n "$SLOT_PROFILE" ]; then rm -rf "$SLOT_PROFILE" 2>/dev/null || true; fi
    SLOT_PID=""; SLOT_WS=""; SLOT_PROFILE=""
}

# slot_ensure <name> <case log>: leaves SLOT_WS naming a live Chrome, starting
# (or replacing) it if needed. Returns 1 and writes why to the case log if it
# cannot.
slot_ensure() {
    [ "$SLOT_CHROME" = 1 ] || return 0
    local f="$STATE/chrome-$1.ws"
    if [ -n "$SLOT_PID" ] && kill -0 "$SLOT_PID" 2>/dev/null; then return 0; fi
    slot_stop
    rm -f "$f"
    SLOT_PROFILE="$STATE/profile-$1-$RANDOM$RANDOM"
    node lib/slot-chrome.js "$f" "$SLOT_PROFILE" > "$STATE/chrome-$1.log" 2>&1 &
    SLOT_PID=$!
    for _ in $(seq 1 300); do                       # up to 60 s
        if [ -s "$f" ]; then SLOT_WS=$(cat "$f"); return 0; fi
        kill -0 "$SLOT_PID" 2>/dev/null || break
        sleep 0.2
    done
    { echo "Could not start Chrome for slot $1:"; cat "$STATE/chrome-$1.log"; } >> "$2"
    slot_stop
    return 1
}

# run_case <index> <suffix> <slot name>: runs one case into
# $STATE/<index><suffix>.log on that slot's Chrome and writes 0 (pass) or 1
# (fail or timeout) to the matching .code file and its duration in ms to .ms.
run_case() {
    local key pid start code t0
    printf -v key '%04d' "$1"
    t0=$(now_ms)
    : > "$STATE/$key$2.log"
    if ! slot_ensure "$3" "$STATE/$key$2.log"; then
        echo 1 > "$STATE/$key$2.code"
        echo $(( $(now_ms) - t0 )) > "$STATE/$key$2.ms"
        return
    fi
    TEST_CHROME_WS="$SLOT_WS" node "${FILES[$1]}" >> "$STATE/$key$2.log" 2>&1 &
    pid=$!
    start=$SECONDS
    while kill -0 "$pid" 2>/dev/null; do
        if [ $(( SECONDS - start )) -ge "$CASE_TIMEOUT" ]; then
            kill_tree "$pid"
            wait "$pid" 2>/dev/null
            # A hung case may have left a page (or a wedged Chrome) behind, so
            # the slot gets a fresh Chrome for its next case.
            slot_stop
            echo "TIMED OUT after ${CASE_TIMEOUT}s (TEST_CASE_TIMEOUT); killed it and its slot's Chrome. Its output up to then is above." >> "$STATE/$key$2.log"
            echo 1 > "$STATE/$key$2.code"
            echo $(( $(now_ms) - t0 )) > "$STATE/$key$2.ms"
            return
        fi
        sleep 0.5
    done
    wait "$pid"; code=$?
    [ "$code" = 0 ] && echo 0 > "$STATE/$key$2.code" || echo 1 > "$STATE/$key$2.code"
    echo $(( $(now_ms) - t0 )) > "$STATE/$key$2.ms"
}

# One worker per slot. Workers take the next unclaimed case in filename order;
# the claim is a claim_dir (see the lock above), so no case runs twice, and a slow case
# never holds up the queue behind it.
worker() {
    local i
    for i in "${!NAMES[@]}"; do
        claim_dir "$STATE/claim.$i" || continue
        run_case "$i" "" "$1"
    done
    slot_stop
}

# Compile the app's JSX once for the whole run (lib/precompile.js) instead of
# in every page load of every case; lib/server.js serves the result. Skipped for
# the self-test's made-up cases, and a failed compile just leaves the cases on
# the in-browser Babel they would have used anyway.
if [ "$SLOT_CHROME" = 1 ] && [ -z "${TEST_CASES_DIR:-}" ] && [ "${TEST_PRECOMPILE:-1}" = 1 ]; then
    if node lib/precompile.js "$STATE/compiled" > "$STATE/precompile.log" 2>&1; then
        export TEST_COMPILED_DIR="$STATE/compiled"
    else
        echo "Could not compile the app's JSX once (cases use in-browser Babel):"; cat "$STATE/precompile.log"
    fi
fi

for ((w = 1; w <= JOBS; w++)); do
    worker "$w" &
done
wait

# Every failed case gets one more try, one at a time with nothing else
# running. Most flakes here come from load -- ERR_NO_BUFFER_SPACE, or a script
# that had not finished loading ("APP_NAMESPACE is not defined") while five
# other Chromes competed for the machine -- and a quiet machine removes that
# cause. A real bug fails the same way twice, and only a case that fails both
# times turns the run red. A pass on retry is still reported as one, with the
# first attempt's output, so a flake gets looked into rather than hidden.
RETRY=(); c=""   # c: filled by slurp
for i in "${!NAMES[@]}"; do
    printf -v k '%04d' "$i"; slurp c "$STATE/$k.code" 1; [ "$c" = 0 ] || RETRY+=("$i")
done
if [ "${#RETRY[@]}" -gt 0 ]; then
    echo "Retrying ${#RETRY[@]} failed case(s) one at a time..."
    echo
    # "Retried once on a fresh Chrome": each retry gets a Chrome started for it,
    # never one left over from the previous retry (which may be the one that
    # just crashed, or one a hung case wedged).
    for i in "${RETRY[@]}"; do
        slot_stop
        run_case "$i" .retry retry
    done
    slot_stop
fi

# Report in filename order regardless of the order they finished, so two runs
# of the same filter are diffable against each other. Each case's file in
# OUT_DIR holds its result line, its first attempt's output and, if it was
# retried, the retry's output. Cases that failed then passed are FLAKY.

FAIL=0
PASSED=0
PASSED_LIST=(); FAILED_LIST=(); FLAKY_LIST=()
ms1=""; ms2=""; retry_code=""   # filled by slurp
for i in "${!NAMES[@]}"; do
    printf -v key '%04d' "$i"
    name="${NAMES[$i]}"
    slurp code "$STATE/$key.code" 1
    slurp ms1 "$STATE/$key.ms" 0; secs "$ms1"; t1=$SECS
    slurp ms2 "$STATE/$key.retry.ms" 0; secs "$ms2"; t2=$SECS
    out="$OUT_DIR/$name.log"
    printf "▶ %s ... " "$name"
    if [ "$code" = "0" ]; then
        echo "PASS ($t1)"
        PASSED=$((PASSED + 1))
        PASSED_LIST+=("$name  $t1")
        { echo "RESULT: PASS ($t1)"; cat "$STATE/$key.log"; } > "$out"
    else
        slurp retry_code "$STATE/$key.retry.code" ""
        if [ "$retry_code" = "0" ]; then
            echo "FLAKY: failed ($t1), passed on retry ($t2)"
            PASSED=$((PASSED + 1))
            FLAKY_LIST+=("$name  first attempt failed ($t1), retry passed ($t2)")
            { echo "RESULT: FLAKY (first attempt failed in $t1, retry passed in $t2)"; attempt_logs "$key" ""; } > "$out"
            # A GitHub Actions annotation puts the flake on the run's summary page.
            if [ -n "${GITHUB_ACTIONS:-}" ]; then echo "::warning title=FLAKY test::$name failed once and passed on retry"; fi
        else
            echo "FAIL ($t1, retry $t2)"
            FAILED_LIST+=("$name  failed twice ($t1, retry $t2)")
            { echo "RESULT: FAIL (first attempt $t1, retry $t2)"; attempt_logs "$key" ""; } > "$out"
            FAIL=1
        fi
        attempt_logs "$key" "    "
        echo "─────────────────────────────────────────────"
    fi
done

# summary.txt: the same text the run ends with. Failed and FLAKY come before
# the passed list because they are what a reader is after.
write_summary() {
    echo "================================================"
    if [ -n "$SHARD" ]; then
        echo "  $PASSED / $TOTAL passed  (shard $SHARD)"
    elif [ -n "$ONLY_SET" ]; then
        echo "  $PASSED / $TOTAL passed  (selected cases only)"
    elif [ -n "$PATTERN" ]; then
        echo "  $PASSED / $TOTAL passed  (filtered: $PATTERN)"
    else
        echo "  $PASSED / $TOTAL passed"
    fi
    if [ "${#FAILED_LIST[@]}" -gt 0 ]; then
        echo "FAILED (${#FAILED_LIST[@]}):"; printf '  %s\n' "${FAILED_LIST[@]}"
    fi
    if [ "${#FLAKY_LIST[@]}" -gt 0 ]; then
        echo "FLAKY (${#FLAKY_LIST[@]}), passed only on retry, look into these:"; printf '  %s\n' "${FLAKY_LIST[@]}"
    fi
    if [ "${#PASSED_LIST[@]}" -gt 0 ]; then
        echo "PASSED (${#PASSED_LIST[@]}):"; printf '  %s\n' "${PASSED_LIST[@]}"
    fi
    if [ "$CACHE_FAIL" = "1" ]; then echo "guardrail check FAILED (see the top of this output)"; fi
    echo "Per-case output: $OUT_DIR/<case>.log (read it with cat)"
    echo "================================================"
}
write_summary > "$OUT_DIR/summary.txt"
FINISHED=1

echo
cat "$OUT_DIR/summary.txt"
exit $(( FAIL || CACHE_FAIL ))
