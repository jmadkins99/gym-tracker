# AGENTS.md

Working agreement for gym-tracker.

## Web apps

Follow `C:/Users/josh/Documents/programming/workflow/docs/web-apps/web-app-playbook.md`.
This file holds only gym-tracker's own facts and where it differs.

## Getting to main

`main` is protected by the ruleset "protect main"
(https://github.com/jmadkins99/gym-tracker/rules/25770859): merge only by
squash, once the `test` check is green on a branch up to date with `main`.

## Screenshots

Take them with `node tests/tools/screens.js <out-dir> <screens-module>`, which
serves the app itself and seeds the `gym-local:` namespace (usage under
"Screenshot script" in `tests/README.md`, example module
`tests/tools/screens.example.js`).

## Tests

Mechanics are in `tests/README.md`. Run only the cases your ticket touches
(`cd tests && bash run.sh <pattern>`). The suite covers this app only;
public-gym-app's cases live in its own `tests/`. kanban's runner and machine-wide
lock copy this repo's, so change both together.

## CI

On a branch push, `shard 1`-`shard 4` split the full suite across four
runners, and `test` passes only if all four did. On the merge push to `main`
the shards are skipped and `test` accepts that, since the ruleset merges only
an up-to-date green branch, and `deploy` publishes to GitHub Pages in about 30
seconds.

## Notes on the app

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
