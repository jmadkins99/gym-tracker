# AGENTS.md

Working agreement for gym-tracker.

## Getting to main

`main` is protected by the ruleset "protect main"
(https://github.com/jmadkins99/gym-tracker/rules/25770859): no direct pushes;
merge only by squash, once the `test` check is green on a branch up to date
with `main`. So start each ticket on a fresh branch off an up-to-date `main`
(`git checkout main && git pull && git checkout -b feat/<name>`), and merge
it as `C:/Users/josh/Documents/programming/workflow/docs/merging/merging-a-pr.md`
says.

## Screenshot check: only what tests can't cover

If a change has something the E2E tests can't verify (how it looks or feels),
screenshot the changed screens at phone and desktop sizes and show them to
Josh as the root AGENTS.md says (Showing Josh screenshots). Take them with
`node tests/tools/screens.js <out-dir> <screens-module>`, which serves the
app itself and seeds the `gym-local:` namespace (usage under "Screenshot
script" in `tests/README.md`, example module `tests/tools/screens.example.js`).
Wait for his OK before the PR is marked ready or merged; a change the tests
fully cover needs no check.

A change to how something feels (a gesture, an animation) also gets a hand
test, without asking first: serve localhost as below and have Josh try it at
phone size and in his own desktop window before the PR is marked ready.

When Josh asks for localhost, or a hand test needs it, serve the app with
this command, and stop the server once he has replied:

```bash
python -m http.server 8000 --directory /c/Users/josh/Documents/programming/gym-tracker
```

When localhost is up, end the reply with the link and a short list
of what to click and what should happen.

## Tests

Locally, run only the cases your ticket touches, by a substring of the case
name (`run.sh 50`, `run.sh personal-app`):

```bash
cd tests && bash run.sh <pattern>
```

The CI shards (`shard 1`-`shard 4`) run the full suite and are the gate before
merge, so push and let them run; a full local `bash run.sh` is optional
(`TEST_JOBS=n` sets the job count, `TEST_SHARD=i/n` runs one slice).

Every run replaces `tests/.last-run/` (git-ignored) with one `<case>.log` per
case run plus `summary.txt` (failed, FLAKY and passed cases with timings).
After a failure, read `tests/.last-run/<case>.log` instead of rerunning the
suite, and never pipe a run through `tail` or `head` (redirect it to a file
instead).

A case that failed and passed on its retry is listed as FLAKY and does not
fail the run, but look into it rather than ignoring it.

`TEST_CASES` set but empty, or naming a case that doesn't exist, exits
non-zero before anything runs: check the list it came from rather than
unsetting it, unless you do mean a full run.

After changing `tests/run.sh`, run `bash tests/check-runner.sh`, the
runner's own self-test (CI's `guardrails` job runs it too).

Only one test run happens at a time across gym-tracker and kanban, through a
lock (`machine-test-run.lock` in the temp folder) described under
"Machine-wide test lock" in `tests/README.md`. If a run waits on a holder
that is not a test run (a crash left a pid that was reused), delete that
lock.

The suite covers this app only; public-gym-app's cases live in its own
`tests/`.

## CI

On a branch push, `shard 1`–`shard 4` split the full suite across four
runners (`TEST_SHARD` in `tests/run.sh`), and `test` passes only if all four
did. On the merge push to `main` the shards are skipped and `test` accepts
that, which is safe since the ruleset merges only an up-to-date green
branch, and `deploy` publishes to GitHub Pages in about 30 seconds. Port
**8000** is gym-tracker's; public-gym-app owns 8001, kanban 8003.

## Notes on the app

- Static site: React 18 + Babel standalone from a CDN, no build step, so
  editing a file and reloading is the whole dev cycle.
- Phones render the app at 0.75 scale, so a 44px tap target is 59 CSS px.
- A change to saved data must handle old rows that lack newer fields (such
  as a set with no `type`) and survive Settings → Export then Import.
- `localStorage` is namespaced by path (`js/utils.js`): served from
  `localhost` it is `gym-local:`, so **the local tab starts empty and never
  touches the real `gym-tracker:` data**. Seed state by hand or via
  Settings → import when a check needs history.
- On `gym-local:` Firebase stays uninitialized (no sign-in, no network
  calls) unless you opt in with
  `localStorage.setItem('gym-local:enableFirebaseDev', 'true')` to test
  sign-in itself.
- Jessi follows Josh's program: a program change here goes to Jessi too
  (`JESSI_PROGRAM` in public-gym-app's `js/migrations.jessi.js`), unless
  Josh says it is "just for me". Jessi's PR increments stay his own.

## Agent skills

### Issue tracker

Issues live in this repo's GitHub Issues (jmadkins99/gym-tracker), managed with `gh`. See `docs/agents/issue-tracker.md`.

### Triage labels

The five default triage labels (`needs-triage`, `needs-info`, `ready-for-agent`, `ready-for-human`, `wontfix`). See `docs/agents/triage-labels.md`.

### Domain docs

Single-context: one `GLOSSARY.md` and `docs/adr/` at the repo root, created only when a term or decision gets settled. See `docs/agents/domain.md`.
