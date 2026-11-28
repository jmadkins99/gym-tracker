#!/usr/bin/env bash
# Shellcheck guardrail. Lints every shell script under the tests folder at
# warning severity: errors and warnings fail, info and style notes don't. A
# finding is fixed, or silenced on its own line with a disable directive
# comment that says why. CI's guardrails job runs it, where the linter is
# preinstalled on ubuntu-latest. Where it is missing (a dev PC) the check
# prints a skip line and passes.
set -u
cd "$(dirname "$0")" || exit 1

if ! command -v shellcheck >/dev/null 2>&1; then
    echo "shellcheck: not installed here, skipping (CI's guardrails job runs it)"
    exit 0
fi

SCRIPTS=()
while IFS= read -r -d '' f; do SCRIPTS+=("$f"); done \
    < <(find . -name '*.sh' -not -path '*/node_modules/*' -print0 | sort -z)
if [ "${#SCRIPTS[@]}" = 0 ]; then
    echo "shellcheck: found no shell scripts under tests/; FAIL"
    exit 1
fi

if shellcheck --severity=warning --external-sources --format=gcc "${SCRIPTS[@]}"; then
    echo "shellcheck: ${#SCRIPTS[@]} scripts clean at warning severity"
else
    echo "shellcheck: findings above; fix them or add a one-line disable with a reason; FAIL"
    exit 1
fi
