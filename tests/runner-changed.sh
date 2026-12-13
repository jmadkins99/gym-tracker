#!/usr/bin/env bash
# Prints "true" when the branch changed a file the runner self-test
# (check-runner.sh) covers, "false" when it did not. CI's guardrails job runs
# the self-test only on "true". Fails closed: a missing merge base, a failed
# diff or an empty diff all print "true", so an error never skips the self-test.
# Diffs HEAD against its merge base with origin/main.
#
# The covered files: the runner, the self-test and its cases, check-precompile.js
# (which the self-test runs), every lib/ helper those load (browser and what it
# requires: cdn, pill, clock; slot-chrome, server, precompile, paths), the
# package file and the workflow.
# tests/check-runner-changed.sh checks this rule against git fixtures.

base=origin/main
covered='^(tests/(run\.sh|check-runner\.sh|check-precompile\.js|package(-lock)?\.json|selftest-cases/|selftest-chrome-cases/|lib/(browser|cdn|pill|clock|paths|slot-chrome|server|precompile)\.js)|\.github/workflows/tests\.yml)'

mb=$(git merge-base "$base" HEAD 2> /dev/null) || { echo true; exit 0; }
files=$(git diff --name-only --no-renames "$mb" HEAD 2> /dev/null) || { echo true; exit 0; }
[ -n "$files" ] || { echo true; exit 0; }

if printf '%s\n' "$files" | grep -Eq "$covered"; then echo true; else echo false; fi
