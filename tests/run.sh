#!/usr/bin/env bash
# The test runner is web-test-kit's (pinned in package.json); this thin script
# starts it from this folder. Settings are in test-kit.config.sh.
cd "$(dirname "$0")" || exit 1
[ -f node_modules/web-test-kit/run.sh ] || npm install --silent --no-audit --no-fund || exit 1
exec bash node_modules/web-test-kit/run.sh "$@"
