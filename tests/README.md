# Tests

Integration tests for `gym-tracker`. They drive the app in a headless
Chrome browser, seed realistic state, and verify what the user actually
sees.

Until Oct 2026 this suite also covered `public-gym-app` from here, reading it
as a sibling checkout. Those `*-public-app-*` cases now live in
public-gym-app's own `tests/`, so a change and its test land in one PR in
either repo, and each repo's CI runs with nothing else checked out. That is
why this repo's case numbers have gaps.

## Run the tests

```bash
cd tests
bash run.sh                # everything
bash run.sh 50             # just case 50
bash run.sh personal-app   # just the personal-app cases
TEST_JOBS=1 bash run.sh 50 # one at a time (see below)
TEST_SHARD=2/4 bash run.sh # every 4th case from the 2nd: one of CI's four slices
```

Cases run **8 at a time**, one per job slot, and each slot keeps **one
Chrome for the whole run**. A case connects to its slot's Chrome (the runner
passes the endpoint in `TEST_CHROME_WS`) and works in a fresh browser context
of its own: own localStorage and cookies, closed when the case ends. A Chrome
exit costs 2.6 to 19.5 seconds on Windows and a context 0.03 to 0.3, which is
why. A case run by hand (`node cases/<case>.js`) has no slot, so `launch()`
starts and closes a Chrome of its own, as it always did. If a slot's Chrome
dies, the runner starts a new one for the slot, and the case that was on it
goes through the retry described below. Results are reported in filename
order however they finish, so two runs are diffable, and each case's output
is buffered and printed whole so a failure's diagnostics never interleave
with another case's.

`TEST_JOBS=n` changes the number of slots. Measured on the maintainer's
Windows PC, full suite, nothing else running: 527 s before slot Chromes (6
jobs); with them 4 jobs 362 s, 6 jobs 266 s, 8 jobs 236 s, 10 jobs 235 s,
12 jobs 250 s with one FLAKY case. Past 8 there is no gain, so 8 is the
default. (Older figures here, about 110 s at 6 jobs, were from another
machine; and 14 Chromes at once once failed a case with
`net::ERR_NO_BUFFER_SPACE`, socket exhaustion and not a test bug.)
`TEST_JOBS=1` restores strictly sequential behaviour, which is what to reach
for if a failure looks timing-dependent and you want to rule concurrency out.

**JSX compiled once per run.** The app loads its scripts as `text/babel`, so
every page load compiled all of them again in the browser (and parsed Babel's
3 MB). Before the cases start, `run.sh` runs `lib/precompile.js`, which
compiles them once with the options @babel/standalone itself uses, and
`lib/server.js` (told by `TEST_COMPILED_DIR`) serves the compiled files and an
`index.html` that loads them as plain scripts without Babel. Only what the
tests load changes; the app on disk is untouched. A case that sets `flags` on
its server, a case run by hand and `TEST_PRECOMPILE=0` all get the page as it
ships. Measured on the maintainer's PC, full suite: about 295 s before, 212 s
with the faster report loop alone, 125 to 138 s with the compile too.

**Timeouts and retries.** A case that runs longer than 120 seconds
(`TEST_CASE_TIMEOUT=n` to change it) is killed along with its Chrome and
counts as a failure, so one hung case can no longer hang the whole run.
After the parallel pass, every failed case is run once more, alone. Most
flakes here are load (`ERR_NO_BUFFER_SPACE`, a script not loaded yet), and
a real bug fails the same way twice. A case that passes only on retry is
reported as **FLAKY** (in the summary and, on CI, as a `::warning`
annotation) with its first attempt's output; only a case that fails both
times fails the run. Look into a FLAKY case rather than ignoring it.

**Last-run folder.** Every run that gets past the settings checks replaces
`tests/.last-run/` (git-ignored) at its start, including a refused
`TEST_CASES`, unmatched-filter or no-match run, which leaves only a `summary.txt` saying why
nothing ran. A bad `TEST_JOBS`, `TEST_SHARD`, duplicate case numbers or an
unsafe `TEST_OUT_DIR` leaves the folder as it was. A run that ran leaves in it one `<case>.log` per case run (result line, first
attempt's output, retry's output if any) and `summary.txt` (failed, FLAKY and
passed cases with timings). Read a failure with `cat .last-run/<case>.log`,
never by rerunning. A run refused before it starts (bad `TEST_CASES`, a filter that matches nothing, no case
matched) also replaces the folder, with a `summary.txt` that says why nothing
ran, so old results are never mistaken for the new run's. Never pipe a run through `tail` or `head`; when you
need its output, redirect it to a file instead.

**`TEST_CASES` guard.** `TEST_CASES` set but empty, or naming a case that
does not exist (a name with a path in it counts as missing), exits non-zero with a message before any case runs. Check the
list it came from rather than unsetting it, unless you do mean a full run.

**Runner self-test.** `bash check-runner.sh` runs `run.sh` as a whole process
against the made-up cases in `selftest-cases/`, using `TEST_CASES_DIR` (the
cases folder) and `TEST_OUT_DIR` (the last-run folder), which exist only for
it. Because the runner deletes the output folder at the start of a run, an
explicit `TEST_OUT_DIR` is refused unless it is missing, empty, or holds the
`.runner-last-run` marker an earlier run wrote. CI's `guardrails` job runs it only when the branch changed a file it covers
(`runner-changed.sh`: merge-base diff against `origin/main`, failing closed; checked by
`check-runner-changed.sh`), while `check-precompile.js` runs on every push that is not docs-only.
After changing `run.sh`, run `bash tests/check-runner.sh` (from the repo
root). kanban's runner is a copy of this one: when you fix either `run.sh` or its
self-test, check the same fix against the other and open a ticket if it is
missing there.

**Settings are checked first.** `TEST_SHARD` must be `i/n` in decimal with
1 <= i <= n (`2/4`, not `1`, `0/4`, `5/4` or `1/08`), and `TEST_JOBS` a whole
number of 1 or more. Each number has one to three digits, so a value too long
for bash arithmetic is refused rather than misread. Left unset, each takes its
default; set but empty, it is refused. Anything else is rejected with a
message before anything runs. A failed `npm install` stops the run with a non-zero exit.
An interrupted run (Ctrl+C, kill) still publishes a log for every case that
had started and a `summary.txt` marked `INTERRUPTED`. Retries count: a case
that passed on retry is FLAKY with both attempts, and one whose retry was
running is INTERRUPTED.

**Waiting.** Cases wait for conditions, not clocks — `waitForApp`,
`waitForStorageKey` and `waitFor` in `lib/browser.js`. A fixed
`setTimeout` is a bet on how fast the machine is, and running six cases at
once made those bets worse exactly when they mattered. The suite is down
from 82s of fixed sleeping to about 19s, and what is left is mostly small
in-page settle ticks. When you add a case, wait for the thing you actually
need — a card rendering, a key appearing in localStorage — and give
`waitFor` a label, because that label is the entire error message when it
times out.

**After a navigation.** Never wait for the network to go quiet
(`networkidle0`): it ends over a second after the app is usable. Move a
page with `gotoApp(page, url, ready)` and `reloadApp(page, ready)` from
`lib/browser.js`, which wait for `load` and then for the condition `ready`
names, and do not add a `waitForApp` after them. `'app'` (the default) is the
workout screen; `'weight'` is the `/weight/` page, which never shows it;
`'seed'` is for a case that only seeds storage and then reloads, and waits just
for the page's globals (`DEFAULT_EXERCISES`, `EXERCISE_CONFIG_VERSION`). Code
you evaluate right after a navigation needs its function or constant to be
defined first, and a page served with server `flags` compiles its scripts in
the browser after `load`, so wait for it. A case that truly needs the network
idle calls `page.goto` itself with a comment saying why (none does today). A
wait that times out names what it waited for.

**Calendar days.** A case that compares calendar days pins the page clock with
`setNow` (in `lib/clock.js`) to an instant after midnight UTC, such as
`2026-11-25T20:00:00-07:00` (20:00 in the harness's America/Phoenix zone),
builds its dates from that instant with `daysAgo(now, n)`, and compares them
with `localDate(iso)`. Never slice an ISO string to get a day: after 17:00
Phoenix the UTC date is already tomorrow, and a case that does so passes by
day and fails by evening. Pinned after midnight UTC, that mistake fails on
every run.

Each argument is a substring match on the case name, and several
(`bash run.sh 111 136 165`) run every case any of them matches, each once. A
filtered run names its filters in its header and footer, so it can't be
mistaken for a full one. With several filters, one that matches no case (or
is empty) refuses the run before any case runs: like a refused `TEST_CASES`,
it exits non-zero and replaces the last-run folder with a `summary.txt` naming
the filter. `TEST_CASES`, when set, replaces the filters, so they are not
checked.

First run installs the dependencies into `tests/node_modules`, and a later run
installs again when `package.json` names a package that `node_modules` lacks
(`tools/screens.js` doesn't install: it stops and says to run `cd tests && npm install`).
Otherwise runs skip the install and just execute.

A failing test dumps its full output indented under the test name so
you can read the assertion error and stack trace inline.

### Machine-wide test lock

Only one run at a time on the machine, across gym-tracker and kanban, so
concurrent sessions stop slowing each other down. Full runs and pattern runs
both take it; a run refused up front (bad `TEST_CASES`, a filter that matches nothing, bad `TEST_SHARD`, no
cases matched, an unsafe `TEST_OUT_DIR`) never waits for it. kanban's `run.sh`
copies this convention exactly, so change both together:

- **Where:** a directory `machine-test-run.lock` in the user's temp folder,
  found the same way in every session whatever `TMPDIR` a session sets: in Git
  Bash on Windows `$LOCALAPPDATA/Temp` (through `cygpath`), otherwise `/tmp`.
  `TEST_LOCK_FILE` overrides the path and `TEST_LOCK_TMP` stands in for
  `/tmp`; only `check-runner.sh` sets them.
- **Contents:** one file, `<lock>/info`, three `key=value` lines:
  `repo=<repo folder name>`, `pid=<the runner's own $$>`,
  `started=<epoch seconds>`.
- **Taking it:** `mkdir <lock>`, then write `<lock>/info` through bash's
  noclobber redirect (`set -C`), which creates it with `O_CREAT|O_EXCL`, so
  two runs can never both win and the winner's `info` is written in the same
  step. A bare `mkdir` is not enough: the uutils coreutils on Ubuntu 26.04
  (CI's `ubuntu-latest`) exit 0 when another process made the folder a moment
  earlier. The other claims below use `run.sh`'s `claim_dir`: `mkdir <dir>`,
  then create `<dir>/.made` the same way. The per-case claims use it too.
- **Held:** the run prints once which repo and pid hold it and since when,
  then polls every `TEST_LOCK_POLL` seconds (default 2).
- **Stale:** the holder's pid is gone (`kill -0` fails and `/proc/<pid>` is
  missing), or `info` stays unreadable for 5 seconds. A run that read pid `P`
  and `started` `S` from a stale lock claims that lock with
  `claim_dir <lock>/takeover-P-S`. The claim sits inside the lock, so of all
  the runs that saw the same stale lock only one gets it, and a run with an out
  of date view only leaves its claim folder in a newer lock (it never removes
  it, since by then that folder may be another run's claim). With the claim made,
  it re-reads `info`, and only if it still says `P` and `S` and `P` is still
  gone does it retire the lock, then go round the normal `claim_dir` again. For an
  unreadable `info` the run first makes `<lock>/watch-<its pid>` and waits the 5
  seconds; that folder still being there when it claims proves it is the same
  lock, not a new one about to write its `info`.
- **Retiring:** `mv -T <lock> <lock>.gone.<pid>.<random>`, one atomic rename,
  then delete the moved copy (if the rename fails, as Windows can while a file
  inside is open, `rm -rf <lock>`). Only the holder or the one run with the
  claim ever retires a lock, and nothing removes a lock by path after a
  separate check, so a lock another run has just taken is never removed. The
  next run to take the lock deletes any `.gone.*` copy left behind.
- **Old claims:** a run killed in the few milliseconds between claiming a
  stale lock and retiring it leaves its claim folder behind. A claim older
  than 60 seconds (its mtime) is stale, and the claim's next generation is
  open: a run that finds `takeover-P-S` that old tries
  `claim_dir <lock>/takeover-P-S.1`, then `.2` if that is old too, and so on.
  The first generation it can't make that is younger than 60 seconds is a
  takeover in progress: the run says so once and waits. No claim is ever moved
  or deleted (they go with their lock when it is retired), so a fresh claim is
  always respected, and only one of the runs that find a claim old makes the
  next one.
- **Release:** the `EXIT` trap retires the directory if `info` still names this
  pid, on a normal end, a failure, Ctrl+C or kill. It also stops cases still in
  flight, and an interrupted run first publishes the logs it has and a summary
  marked `INTERRUPTED` into the last-run folder.

The pid is bash's own `$$`, which in Git Bash is the MSYS pid, not the Windows
one. Every runner is a Git Bash process, so they all see the same pids and
`kill -0` works across them. A crash can leave a pid that an unrelated process
later reuses. Delete the directory by hand only if a run waits on a holder
that is not a test run.

One window is left open, because a claim counts as dead by its age alone and
nothing can tell a stalled run from a dead one. If a run stalls for more than
60 seconds (stopped with `SIGSTOP`, or the machine slept) in the few
milliseconds between re-reading `info` and the rename that retires the lock, a
waiter can make the next claim, retire the stale lock and take the lock. The
stalled run then resumes and renames that new, live lock away, and the next
waiter can start a second suite alongside it.

`check-runner.sh` covers the default path (both branches where they can run,
inside its own temp folder, never the real lock, which it proves it left
alone), waiting, reporting the holder, stale takeover (including several runs
racing for one stale lock, with and without an old claim, an old claim and a
fresh claim) and release on SIGTERM.

### Requirements

- **Chrome or Chromium.** `puppeteer-core` never downloads a browser of
  its own. `lib/browser.js` checks the usual system paths plus
  Playwright's cache at `/opt/pw-browsers/chromium`; set `CHROME_PATH`
  if yours is somewhere else.
- **No network at run time.** React, ReactDOM and `@babel/standalone`
  come from `tests/node_modules` — see below.

### Why tests/node_modules holds React

The app loads React and Babel from `unpkg.com` in a plain `<script>`
tag. That is fine on a phone, but it makes the suite depend on a
third-party CDN, and sandboxed CI containers often block that egress —
in which case every browser case dies at `waitForApp` with nothing but
a selector timeout to explain it.

`lib/cdn.js` intercepts those three requests and answers them from
`node_modules`. `index.html` keeps its CDN tags, so production is
untouched and the suite is hermetic.

The versions in `package.json` must track what `index.html` asks for.
`react` is pinned to `^18` because React 19 dropped the UMD builds
entirely; `@babel/standalone` to `^7` because it has since moved to 8.x
while `index.html` still requests 7. Serving a version the live app
does not use would make the suite lie about what ships.

## CI

`.github/workflows/tests.yml` runs the full suite on every branch push (docs-only ones skip it and still report green),
split four ways with `TEST_SHARD`, and the "protect main" ruleset will not
merge a PR until that run is green on a branch that is up to date with
`main`. That is the gate, so push and let the shards run: a full local
`bash run.sh` is optional. It replaced a `.githooks/pre-push` hook in Oct
2026: a hook runs on the pusher's machine, so `--no-verify`, a fresh clone or
a phone session skipped it, and CI cannot be skipped.

public-gym-app has the same setup since Oct 2026: its own `tests/`, its own
workflow, no pre-push hook.

## Recommended workflow

```
1. On a fresh branch, make a code change (config swap, bug fix, etc.)
2. cd tests && bash run.sh <pattern>
3. All pass?
     → commit, push the branch, push a draft PR early; mark it ready once Josh has OK'd it and the CI run is green
   Anything fails?
     → read the failure output. Either fix the code (real regression)
       or update the test (intentional change in behavior).
4. Merging the PR deploys it to the live web app on your phone.
```

This is the safety net we didn't have when the day-filter bug shipped
the first time. Every category of change you commonly make
(split swaps, exercise renames, day reassignments, plate-vs-pin
reclassifications) is now locked down by at least one test.

## What each test covers

Every case file opens with a `// What this test covers` header explaining
its invariant and, usually, the mutation that proves it real. Read that
first — it is what tells you whether a failure is a regression or an
intentional behaviour change. Rather than duplicate all of them here,
what follows is a map of the ones you are most likely to touch.

**The Full Body program** (September 2026, replacing Anterior/Posterior):

| File | Covers |
|---|---|
| `50-…-full-body-roster.js` | The canonical roster and `PROGRAM_DAYS`, parsed straight out of `config.js`. Order, every `day` declared, `category`/label agreement, dense `order`, no reused day id. No browser. Run this one first; it takes under a second. |
| `123-…-full-body-program.js` | What a **fresh install** renders: no day toggle, 19 movements in order, `full-body` on every weekday. |
| `124-…-anterior-posterior-to-full-body.js` | What an **Anterior/Posterior device** becomes: the v22 bump rebuilds its config with names and load types kept and no wipe, "Last:" carries over from both old days, and old sessions keep their labels and rows. The pin on the version bump for this switch. |
| `43-…-saved-config-migration.js` | An old **saved config with a different id set** (July 2026 Full Body): ids added and dropped, renames preserved, idempotent. |
| `54-…-v13-to-v14-day-reassignment.js` | The same version-bump pin from further back: a v13 Upper/Lower config lands on the current layout. |
| `52-…-legacy-day-labels.js` | Aug 2026 `day: 'upper'`/`'lower'` history keeps its own labels and rosters. History is never migrated. |
| `55-…-settings-order.js` | Settings lists the one day in roster order, with no heading, and the arrows work across the whole list. |
| `23-…-full-body-day-logging.js` | Logging a full day through the real UI, stamped `day: 'full-body'`. Its Posterior mirror (53) was retired with the split; bring one back if the program gets a second day. |
| `44-…-weekly-view-eras.js` | History and Edit render every era at once: Anterior, a workout predating a day reassignment, legacy Upper, legacy Cardio, pre-split Full Body. |
| `40-…-config-version-reorder.js` | A code-side reorder reaches a saved config, and an in-app Settings reorder survives reload. |

Everything else is per-feature: weight breakdowns and load-type
classification (`07`, `08`, `13`, `16`, `17`, `18`, `26`, `28`, `45`,
`46` — note `26` covers Back Extensions' pin-stack OVERFLOW since Sep 2026,
not the two-sided shape it was named for; `46` holds the two-sided coverage), the user-chosen load type itself (`57`–`61`, see below), PR
streaks (`47`, `48`), cardio-era history (`21`, `22`, `24`),
storage and hydration (`34`, `35`, `36`), and the day-filter
regression that started all this (`03`; its public-app twin `02` moved to
public-gym-app).

**Load type** — pin stack vs plate-loaded on one or both sides — became a
per-exercise user setting in Aug 2026, chosen from a dropdown in Settings >
Manage Exercises and saved in `exerciseConfig` alongside the display name.
It replaced two id-keyed maps in `config.js`. The cases split by what they
can catch:

| Case | What only it catches |
|---|---|
| `58-…-load-type-changes-breakdown.js` | That the setting reaches the render at all. Everything else here passes if the value is stored but never read — **start here** when touching the breakdown. |
| `57-…-load-type-dropdown-persists.js` | The dropdown shows each exercise's own value, writes one exercise, and stamps the config version. |
| `59-…-load-type-survives-version-bump.js` | The `loadType` line in `migrateExerciseConfig`. `40`, `43` and `54` all stay green without it, then every user choice silently reverts on the next unrelated bump. |
| `60-…-load-type-survives-backup-restore.js` | The import path, which saves with no version and so always rebuilds — plus the `resolveLoadType` fallback that keeps a pre-v15 backup rendering before its first reload. The only case that drives the file input. |
| `61-…-two-sided-increment-bump.js` | That a two-sided machine's PR increment lands on a real plate (1.25 → 2.5), and that only a step that doesn't halve onto a plate (1.25, 4) moves. |
| `128-…-gympin-settings.js` | The Gympin switch and "Stack tops out at" field (Sep 2026): offered on pin-loaded rows only, seeded from `PIN_STACK_CAPS`, saved by Save and not by Cancel, folded away and kept (not deleted) by a switch to plate-loaded, and read by the card — a stack turned on overflows, a seeded one turned off stops. **Start here** when touching the overflow. |
| `129-…-gympin-survives-version-bump.js` | The `gympin` / `stackMax` lines in `migrateExerciseConfig`, 59's twin: a saved pair — a saved `false` included — comes through a version bump and an unversioned import, and a config with neither field gets nothing written in and still renders the seed. |
| `65-…-exercise-timing-capture.js` | That opening a card's Weight Breakdown stamps `startedAt` and LOG stamps `loggedAt`, that a card logged without its panel opened carries no `startedAt`, and that the panel button is one-way. |
| `66-…-session-timing-derivation.js` | `getSessionTiming`'s arithmetic against fixed timestamps: logged-order sorting, the two-minute fallback and its floor at zero, and the 30-minute ceiling above which a movement reports NA and is kept out of the session total. |
| `67-…-pr-count-weight-drop.js` | That "PRs Smashed" refuses a weight drop, and reads the same `isImprovement` the PR badge does. |
| `68-…-revisited-machine-restarts-clock.js` | That the LAST Weight Breakdown tap before a log starts the clock, so walking back to a machine measures the set rather than everything done while away. Also the two anchor resets. |
| `69-…-timing-survives-cloud-sync.js` | That `startedAt`/`loggedAt` reach Firestore, come back, and survive the one-time first-sign-in import. The only case that drives the cloud repo at all. |
| `70-…-thirty-minute-ceiling.js` | The 30-minute per-movement ceiling, table-driven over 13 scenarios: the exclusive boundary, all three anchor sources, and that a refused first row is kept out of the session total. |
| `71-…-history-timing-details.js` | That a session's timing is readable after the day it was logged — each session on a History card shows its OWN total and row times, not today's; a workout carrying no stamps shows none; and the Edit gear still opens the Edit modal from a card showing times. |
| `72-…-deck-renders.js` | What the swipe deck shows and — the strong one — what it does not: no digit of any kind on a card's front face. Leaking last session's weight would remove every reason to swipe up, and the damage would surface weeks later as asterisked timings. |
| `73-…-deck-gestures.js` | The four gesture rules: neighbours mounted so a drag peeks, no swipe dropped mid-animation, commit on distance OR speed, and a drag that starts on the weight box / reps dropdown / LOG still swipes (and dragging off LOG does not log). |
| `74-…-deck-timing-capture.js` | That the swipe up reaches openWeightBreakdown and both stamps reach the record. Replaces `65`. |
| `75-…-deck-card-closes-behind-you.js` | Leaving an opened card closes it and reopening restarts the clock — a timing rule wearing a UI costume. Deliberately not cancelled by a fast return. |
| `76-…-deck-logged-card-is-a-review.js` | A logged card opens itself, and needs no exemption from `75` because it is open by virtue of being logged rather than by holding an anchor. Waits out the close timer, which is where a broken exemption shows up. |
| `77-…-deck-jumps-to-earliest-unlogged.js` | After a LOG the deck lands on the earliest unlogged card, wherever it is; the finish card only when nothing is left. Manual swiping still steps exactly one. |
| `78-…-deck-card-fits-the-screen.js` | An open card fits at three sizes with no scrollbar. Asks whether content is inside card-body's CLIP, not whether it is at the right coordinates — that distinction hid a real bug. |
| `79-…-shell-and-keyboard.js` | The page cannot scroll or be shoved. Stubs visualViewport to reproduce an iOS keyboard, because iOS pans the visual viewport rather than scrolling the document — which is why `window.scrollY` stays 0 and an earlier "cannot be scrolled" assertion passed while the phone was still shoving the card. |
| `80-…-warmup-rounding-rules.js` | Both warmup rules over ~700 weights, no browser. Replaces `28`. |
| `81-…-deck-records-reach-the-cloud.js` | That records the DECK produced survive all three Firestore paths. `69` cannot catch a UI regression: it hands the repo a hand-written workout. |
| `82-…-lab-artifacts-not-ported.js` | A source-level guard that gym-lab's isolation never lands here — a null FIREBASE_CONFIG, a pinned APP_NAMESPACE, Gym Lab branding. All three would be silent and severe. |

**The swipe deck** (August 2026) replaced the scrolling list with one exercise
per screen, the working weight hidden behind a swipe up. `lib/deck.js` holds the
vocabulary every case needs — `goToCard`, `revealCard`, `logCard`, `submitDay`,
`readDeckNames`, `readDeckCard` — because three cards are mounted at once and a
bare `.card-name` selector finds the PREVIOUS one. Scope to `ACTIVE`.

Two cases were retired rather than migrated. `28` pinned a warmup rounding rule
that no longer exists for either load type; `80` replaces it. `65` was almost
entirely about the Weight Breakdown button — one-way, no Hide arm, re-tap is a
no-op — all of which are gesture properties now, asserted in `74` and `75`; its
remaining half logged a movement with no anchor, which the deck makes
unreachable.

**Session timing.** `66` and `67` cover the August 2026 breakdown work.
The split between the first two is deliberate: `65` drives the real gestures and
asserts only that the stamps exist and are marked correctly, because the elapsed
figures are a wall clock; `66` seeds exact timestamps and asserts exact rendered
strings. Anything that needs a specific foreground stamp — the dash when the
first movement has no anchor, the 30-minute cap on either side — is a direct
`getSessionTiming` call in `66`, because staging it through the UI would make
the case pass or fail depending on the hour it ran at.

`71` is the one that says the stamps are readable at all after midnight. They
were always *saved* — persistence happens at LOG time, not on Complete Day — but
`DayBreakdownModal` keys off today's date and returns null for anything else, so
History is where a past session's times are read: each session on a History card
shows its own. Its fixture is two submitted workouts, one stamped and one not,
neither from today, so a card that reached for today's workout shows no times on
either.

The cloud cases are `69`, `81`, `104`, `156` and `169`. Every other case runs
local-only by design (`gym-local:` never initialises Firebase, and cases
`36`/`38` pin that), which left the whole Firestore repo uncovered. They hand
`createFirestoreRepo` and `migrateLocalToFirestore` the shared fake `firebase`
in `lib/fakeFirestore.js` (`installFakeFirestore(page)` before `page.goto`,
then `useFreshFakeFirestore()` inside a probe), so they test our serialisation
and our deletes rather than Firestore's behaviour, with no network or emulator.
The fake records each write and delete, single or batched, in `fake.calls`, and
keeps a write's payload as passed, so an `undefined` field stays visible. That
check runs INSIDE the page: an `undefined` property does not survive being
returned across the puppeteer boundary, so asserting it in Node would pass
unconditionally.

- `69`: the timing fields survive the three write paths, from a hand-written
  workout.
- `81`: what the real deck produced survives `saveHistory`, `loadAll` and the
  first-sign-in import, with no delete on any of them.
- `104`: logged weights reach the cloud (weight log, meta document, queries).
- `156`: the first-sign-in import groups workouts by calendar day.
- `169`: workout deletes land at their full document paths, from a backup
  import and from Reset.

`68` is the cautionary one. The timing feature shipped with first-open-wins,
on the reasoning that a one-way button cannot be opened twice — false, because
opening another card closes this one, so returning to a machine is a second
open. Durations only ever grew: five seconds of work reported as 2:11, then
3:22. `65` passed throughout, because it opens each panel once. If you are
adding coverage for a rule about *which* of several events counts, write the
case that produces several of them; a case built from the same assumption as
the code cannot test that assumption.

`67` is the one to read before touching PR logic. The modal used to hold its own
rule, `weight up OR reps up`, which scored a weight DROP as a PR whenever the
reps rose — which is precisely what a plateau-buster recovery looks like, so the
app congratulated the user for backing off. Its fixture is built so the old and
new rules disagree (4 versus 3); restoring the `||` reddens it with 4, and
dropping the `submitted` filter from the baseline search reddens it with 2.

Note that `16` is weaker than it looks now: with every exercise carrying a
`loadType`, "shows a breakdown button" is unconditionally true, so its
browser half only catches a card rendering no button at all. Its teeth are
the source-level check that every entry declares a legal type.

**The Gympin** (Sep 2026) turned the pin-stack ceiling from a code-side table
into a per-exercise Settings answer: `gympin` (on/off) and `stackMax` on each
pin-loaded exercise, seeded from `PIN_STACK_CAPS`, resolved by `resolveGympin`
in `config.js`. `calculatePinStackBreakdown` no longer reads config at all —
its second argument is the resolved ceiling or null — which is why `80` passes
`NO_CEILING` where it used to pass an id. The three overflow renderers (`08`,
`26`, `105`) run on a fresh install and so still render the seed; `128` is the
one that types a ceiling in and watches the card change, and `129` is the one
that carries the answer across a version bump.

**The PR pill, three surfaces, one rule.** A PR badge says "PR" for a lone
improvement and "PR ×N" once the run is two or more, and it says it identically
on the logged card (`90`), in History (`89`, `100`) and on the Day Breakdown
that Submit Day opens (`66`). All three count through `getPRStreakInWorkout`,
as of the entry being badged rather than as of today — the pre-log pill on a
card is the one exception, and deliberately so: `getPRStreak` holds back
today's unsubmitted row because that pill is about the set you are walking up
to, not the one you just finished. History took the count in Sep 2026 and the
other two followed a few days later; each surface has both branches seeded, so
a regression that always prints the word (or always prints a count, "PR ×1"
included) reddens all three. If you add a fourth surface, read `WeeklyView.jsx`
and copy the `> 1` test rather than inventing a rule.

**The wrist pair** — `reverse-wrist-curls` and `cable-wrist-curls` — left the
program in Sep 2026, and with them `STANDARD_REP_RANGE_OVERRIDES`, whose only
entries were their 5-8 rep range. Three cases had leaned on them and were
repointed rather than deleted: `25` lost its 5/6/7/8 probes (Preacher Curls'
mid-range 4 → 5 is what now stops the PR badge being read as a range-top
marker in `89`), `08` moved its uncapped-stack control onto Hip Adduction, and
`54` dropped them from its constructed v13 seed — that seed has to match
today's id set exactly or `setsEqual` fires and the case stops pinning the
version bump. `43` gained the assertion that a saved config carrying a retired
id has it removed.

## How to add a new test

1. Create `cases/06-something-meaningful.js`. Use an existing case as a
   template — the boilerplate is small (~50 lines). Pick a number no file in
   `cases/` uses: `run.sh` refuses to start, in every mode (filtered,
   `TEST_SHARD`, `TEST_CASES`), when two files share a number prefix, and
   lists each file involved. It starts no case and no Chrome and takes no
   test lock. Parallel branches can pick the same "next free" number, so
   expect this on a merge, and renumber one of them.
2. Decide what invariant your test locks down. Write the description at
   the top of the file as a `// What this test covers` comment. The
   description matters as much as the code: when this test fails in
   six months, the comment is what tells you whether the failure is a
   regression or an intentional behavior change.
3. Construct the minimum state that exercises the behavior. Use the
   helpers in `lib/state.js` (`seedPersonalApp`, `seedExerciseConfig`,
   `workoutEntry`). If you need a new helper, add it there.
4. Use `lib/assert.js` (`eq`, `ok`, `contains`) for assertions. Each
   assertion takes a message string — write something specific so the
   failure output reads like a sentence ("default Weight (lbs) field
   should equal recent weight, not stale Day-1 PR bump").
5. Run it: `node cases/06-something-meaningful.js`. Iterate until green.
6. **Mutation-test it** (see below) to confirm it actually catches
   the regression it claims to.

### Mutation testing — confirm the test is real

A test that passes when the code is wrong is worse than no test, because
it gives false confidence. After writing a new test, deliberately break
the code it's supposed to protect and confirm the test fails. Then
revert the break.

Example from when test 02 (now in public-gym-app) was written: I added
`if (w.day !== currentDay) return false;` back into `getMinimalistPR` in the
public app, ran the test, watched it fail with `expected: "160"  actual: "222.5"` (exactly
the buggy behavior), then removed the bad line. That confirms the test
genuinely catches the bug.

If your test stays green when you sabotage the code, the test is
asserting the wrong thing.

**UTC-day check and guardrail self-test.** `bash check-utc-days.sh` scans app
and test code (including the runner self-test cases) and fails on a workout
`.date` sliced to ten characters, or `toISOString()` sliced to ten characters or
split on `T`, naming each file and line. A chain split across lines (the next
line starts with a dot) counts as one finding. A line that really means UTC
carries `utc-ok: <reason>` in a comment; the same text inside a string clears
nothing, and a marker with no reason fails. `bash check-guardrails.sh` is the
shared self-test: it snapshots the working tree once, copies the snapshot per
fixture (a failed setup step fails the run), plants each violation in a copy,
expects the check to fail, and expects a pass on a clean copy, the sync-waits
ratchet included. Fixtures borrow Babel through `BABEL_STANDALONE` instead of
copying `node_modules`. To cover a new rule, add a planter function and one
line to its `ENTRIES` table. CI's `guardrails` job runs both.

**Pre-commit hook.** `githooks/pre-commit` runs `check-cache-bust.sh` and
`check-no-sync-waits.sh` on every commit, worktrees included, so a missing
`?v=` bump or a banned case pattern blocks the commit instead of failing CI.
A fresh clone wires it in once with `git config core.hooksPath githooks`.

The sync-waits ratchet accepts `allow-history-selector` and `allow-set-viewport`
only on the line the flagged string or call starts on; a marker on a later line
of a multiline call clears nothing.

**Shellcheck.** `bash check-shellcheck.sh` lints every `*.sh` under `tests/` at
warning severity (errors and warnings fail; info and style notes do not). Fix a
finding, or disable it on its own line with a comment giving the reason. CI
has shellcheck; on a PC without it the check prints a skip line and passes.

## Directory layout

```
tests/
├── README.md          (you are here)
├── package.json       (just puppeteer-core)
├── run.sh             (the runner)
├── check-runner.sh    (runner self-test; uses selftest-cases/)
├── runner-changed.sh  (prints true/false: did the branch change a file check-runner.sh covers)
├── check-runner-changed.sh (checks runner-changed.sh against git fixtures)
├── check-utc-days.sh  (fails on a UTC slice used as a calendar day)
├── check-shellcheck.sh (shellcheck at warning severity on every script here; skips if not installed)
├── check-guardrails.sh (shared guardrail self-test: plants violations)
├── check-cache-bust.sh (a changed asset needs a new ?v= in each HTML file that loads it)
├── check-no-sync-waits.sh (ratchet on added case lines: no synthetic .click(), fixed sleep, raw History selector or setViewport)
├── lib/
│   ├── assert.js      (eq / ok / contains)
│   ├── browser.js     (puppeteer launch + page helpers)
│   ├── cdn.js         (serves React, ReactDOM and Babel from node_modules, not unpkg)
│   ├── clock.js       (setNow and calendar-day helpers: pins the page's clock)
│   ├── deck.js        (driving the Workout swipe deck)
│   ├── fakeFirestore.js (a shared fake `firebase`: in-memory cloud, call record, per-op resolve/reject/hold)
│   ├── history.js     (driving the History deck)
│   ├── paths.js       (where the app lives on disk)
│   ├── pill.js        (reads a PR pill's visible and exposed text)
│   ├── server.js      (tiny static HTTP server)
│   ├── slot-chrome.js (a run.sh slot's long-lived Chrome)
│   └── state.js       (localStorage seed helpers)
├── tools/             (not tests: screens.js, the Screenshot check script, and its example module)
├── cases/             (each file is one test; runs independently)
├── selftest-cases/    (fake cases for check-runner.sh: pass, fail, flaky)
├── selftest-chrome-cases/ (real-Chrome cases for check-runner.sh: storage isolation, a crashed Chrome)
└── fixtures/          (JSON blobs: a real backup export, josh-backup-2026-06-30.json)
```

Each case file is a standalone Node script. `run.sh` calls them in
order and aggregates results, but you can also run one at a time:

```bash
node cases/03-personal-app-default-matches-last.js
```

That's useful when iterating on a single test.

## Screenshot script

`tools/screens.js` serves the app on its own free port, seeds the `gym-local:`
namespace, walks a list of screens and writes a phone (390x844, DPR 2) and a
desktop (1280x900) PNG of each, printing every path. It stops its server and
Chrome even when a screen fails, never touches real data, and does not take
the test lock. It is not a case: `run.sh` only runs `cases/`.

```bash
node tests/tools/screens.js <out-dir> <screens-module>
node tests/tools/screens.js /tmp/shots tests/tools/screens.example.js
```

The screens module (see `tools/screens.example.js` and the header of
`screens.js`) exports `{ seed: { workoutHistory, exerciseConfig }, screens:
[{ name, run? }] }`, the same form as public-gym-app's script. Files are
`NN-<name>-<size>.png`.

## Why no test framework?

Jest, Mocha, Vitest, etc. all work fine — but they add a dependency
graph, configuration files, and a runner abstraction. For a small set
of integration tests against a vanilla HTML app, plain Node scripts
with `process.exit(1)` on failure is simpler, easier to read, and has
zero magic. You can grep the code to know exactly what it does.

That call still holds at 57 cases. The prediction attached to it — that
parallelization would be the thing that forced a framework — turned out
to be wrong: `run.sh` runs cases concurrently in about 30 lines of bash,
because the suite was already built for it (own server on a free port,
own Chrome profile, no disk writes, no ordering between cases). Reach
for a framework when you want something a framework actually gives you,
like fixtures or sharding across machines.
