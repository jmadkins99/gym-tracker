#!/usr/bin/env bash
# The test runner is web-test-kit's (pinned in package.json); this thin script
# starts it from this folder. Settings are in test-kit.config.sh.
cd "$(dirname "$0")" || exit 1
# Reinstall when the installed kit's version is not the pinned tag's.
pin="$(sed -n 's/.*"web-test-kit": *"[^#]*#v\([^"]*\)".*/\1/p' package.json)"
have="$(sed -n 's/.*"version": *"\([^"]*\)".*/\1/p' node_modules/web-test-kit/package.json 2>/dev/null | head -n1)"
[ "$have" = "$pin" ] || npm install --silent --no-audit --no-fund || exit 1
exec bash node_modules/web-test-kit/run.sh "$@"
