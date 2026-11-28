#!/usr/bin/env bash
# UTC-day guardrail. A saved timestamp is UTC, so in Phoenix anything logged
# after 17:00 already reads as the next day. Turning one into a calendar day
# by slicing or splitting the string is the #48 / #50 bug. This check scans the
# whole tree (app code and test code, not just added lines) and fails on
#   - a workout `.date` followed by a ten-character slice
#     (`w.date.slice(0, 10)`, `String(w.date || '').slice(0, 10)`), and
#   - `toISOString()` sliced to ten characters or split on 'T'.
# Each finding is printed as `file:line`. For a day on the user's own clock use
# localDate() from tests/lib/clock.js in tests, and toDateString() in the app.
#
# A line that really means UTC (a seed string, a label, a file name) carries
#     // utc-ok: <reason>
# (or the same inside /* */ or <!-- -->) and is skipped. A `utc-ok` marker with
# no reason fails, so every exception explains itself. Comment-only lines are
# not searched for the patterns above, but a bare marker anywhere still fails.
#
# Scanned: js/, weight/, index.html and tests/cases, tests/lib (.js, .jsx,
# .html). Runs from the repo root of the script, no git needed, so the
# guardrail self-test (check-guardrails.sh) can run it in a temporary copy.
set -u
ROOT="$(cd "$(dirname "$0")/.." && pwd)" || exit 1
cd "$ROOT" || exit 1
node - <<'JS'
const fs = require('fs');
const path = require('path');

const ROOTS = ['js', 'weight', 'tests/cases', 'tests/lib', 'index.html'];
const EXT = /\.(js|jsx|html)$/;

function walk(p, out) {
    if (!fs.existsSync(p)) return;
    const st = fs.statSync(p);
    if (st.isFile()) { if (EXT.test(p)) out.push(p); return; }
    for (const name of fs.readdirSync(p)) {
        if (name === 'node_modules' || name === '.git') continue;
        walk(path.join(p, name), out);
    }
}

const SLICE10 = String.raw`\.(?:slice|substring|substr)\(\s*0\s*,\s*10\s*\)`;
const RULES = [
    { re: new RegExp(String.raw`\.date\b[^;]*?` + SLICE10),
      msg: 'a workout .date sliced to ten characters (UTC day); use the calendar day (toDateString, or localDate() in tests)' },
    { re: new RegExp(String.raw`toISOString\(\)[^;]*?` + SLICE10),
      msg: 'toISOString() sliced to ten characters (UTC day); use the calendar day' },
    { re: /toISOString\(\)[^;]*?\.split\(\s*['"]T['"]\s*\)/,
      msg: "toISOString() split on 'T' (UTC day); use the calendar day" },
];
const MARKER = /\butc-ok\b(?:\s*:\s*([^\n]*))?/;
const COMMENT_ONLY = /^\s*(\/\/|\/\*|\*|<!--)/;

const files = [];
for (const r of ROOTS) walk(r, files);
files.sort();

const found = [];
for (const file of files) {
    const lines = fs.readFileSync(file, 'utf8').split('\n');
    lines.forEach((line, i) => {
        const where = file.split(path.sep).join('/') + ':' + (i + 1);
        const m = MARKER.exec(line);
        if (m) {
            const reason = (m[1] || '').replace(/\*\/|-->/g, '').trim();
            if (!/\w/.test(reason)) found.push(where + ': utc-ok marker has no reason; write `utc-ok: <why this is really UTC>`');
            return;   // a marker with a reason clears the line
        }
        if (COMMENT_ONLY.test(line)) return;
        for (const rule of RULES) {
            if (rule.re.test(line)) { found.push(where + ': ' + rule.msg); break; }
        }
    });
}

if (found.length) {
    for (const f of found) console.log('utc-days: ' + f);
    console.log('utc-days: ' + found.length + ' finding(s); FAIL');
    process.exit(1);
}
console.log('utc-days: ' + files.length + ' files scanned, no UTC slice used as a calendar day; ok');
JS
