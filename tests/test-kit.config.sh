#!/usr/bin/env bash
# The kit runner's settings for gym-tracker (see web-test-kit's README). The
# runner sources this file; it is not run.
# shellcheck disable=SC2034 # the kit's runner reads these after sourcing this file
KIT_LOCK_REPO=gym-tracker
KIT_JOBS=8
KIT_TIME_ZONE=America/Phoenix                 # Phoenix has no DST
KIT_PRECOMPILE_SCRIPT=lib/precompile.js
KIT_GUARDRAILS=("bash ./check-cache-bust.sh" "bash ./check-no-sync-waits.sh")
