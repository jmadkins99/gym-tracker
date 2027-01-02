# AGENTS.md

Working agreement for gym-tracker.

## Web apps

This file holds only gym-tracker's own facts. The test tooling it shares with my
other web apps is in [web-test-kit](https://github.com/jmadkins99/web-test-kit).

## Getting to main

`main` is protected by the ruleset "protect main"
(https://github.com/jmadkins99/gym-tracker/rules/25770859): merge only by
squash, once the `kit / test` check is green on a branch up to date with `main`.

## Screenshots

Take them with `node tests/tools/screens.js <out-dir> <screens-module>`, which
serves the app itself and seeds the `gym-local:` namespace (usage under
"Screenshot script" in `tests/README.md`, example module
`tests/tools/screens.example.js`).

## Tests

Mechanics, runner policy and the lock are in `tests/README.md`. The suite
covers this app only; public-gym-app's cases live in its own `tests/`.

## CI

`tests.yml` calls web-test-kit's shared workflow (`kit`). On a branch push,
`kit / test` passes only if all eight shards and the app's extra jobs
(`guardrails`, `lint`, `firestore rules`) did. On the merge push
to `main` they are skipped and `kit / test` accepts that, since the ruleset
merges only an up-to-date green branch, and `deploy` publishes to GitHub Pages
in about 30 seconds.

## Firestore rules

This repo owns the Firestore rules for both gym-tracker and public-gym-app.
Read `firebase/README.md` before changing them. Never commit a real email, and
never deploy them without Josh's OK for that deploy.

## Notes on the app

- A change to saved data must handle old rows that lack newer fields (such
  as a set with no `type`) and survive Settings → Export then Import.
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
