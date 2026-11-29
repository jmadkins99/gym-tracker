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
# (or the same inside /* */ or <!-- -->) and is skipped. The marker must be in
# a comment: the same text inside a string clears nothing. A `utc-ok` marker
# with no reason fails, so every exception explains itself. Comments are not
# searched for the patterns above, but a bare marker still fails. A chain split
# across lines (`.date` on one, `.slice(0, 10)` on a following line that starts
# with a dot) is one finding, and a marker on any line of it clears it.
#
# Scanned: js/, weight/, index.html and tests/cases, tests/lib and the runner
# self-test cases (tests/selftest-cases, tests/selftest-chrome-cases) (.js,
# .jsx, .html). Runs from the repo root of the script, no git needed, so the
# guardrail self-test (check-guardrails.sh) can run it in a temporary copy.
set -u
ROOT="$(cd "$(dirname "$0")/.." && pwd)" || exit 1
cd "$ROOT" || exit 1
node - <<'JS'
const fs = require('fs');
const path = require('path');

const ROOTS = ['js', 'weight', 'tests/cases', 'tests/lib', 'tests/selftest-cases', 'tests/selftest-chrome-cases', 'index.html'];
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

// A chain may continue on following lines that start with a dot, so
// `x.date\n    .slice(0, 10)` is the same finding as `x.date.slice(0, 10)`.
const SLICE10 = String.raw`\.(?:slice|substring|substr)\(\s*0\s*,\s*10\s*\)`;
const GAP = String.raw`[^;\n]*?(?:\n\s*(?=\.)[^;\n]*?)*?`;
const RULES = [
    { re: new RegExp(String.raw`\.date\b` + GAP + SLICE10),
      msg: 'a workout .date sliced to ten characters (UTC day); use the calendar day (toDateString, or localDate() in tests)' },
    { re: new RegExp(String.raw`toISOString\(\)` + GAP + SLICE10),
      msg: 'toISOString() sliced to ten characters (UTC day); use the calendar day' },
    { re: new RegExp(String.raw`toISOString\(\)` + GAP + String.raw`\.split\(\s*['"]T['"]\s*\)`),
      msg: "toISOString() split on 'T' (UTC day); use the calendar day" },
];
const MARKER = /\butc-ok\b(?:\s*:\s*([^\n]*))?/;

// Split a source into code (comments blanked, strings kept, newlines kept) and
// the comment text of each line. A marker counts only inside a comment, so
// `'utc-ok: x'` in a string does not clear a violation.
function split(src, html) {
    let code = '';
    const comments = [];   // line index -> comment text
    let line = 0, state = 'code', quote = '';
    const note = (ch) => { comments[line] = (comments[line] || '') + ch; };
    for (let i = 0; i < src.length; i++) {
        const c = src[i], n = src[i + 1];
        if (c === '\n') {
            line++; code += c;
            if (state === 'line' || state === 'sq' || state === 'dq') state = 'code';   // these end at the newline
            continue;
        }
        if (state === 'code') {
            if (c === '/' && n === '/') { state = 'line'; code += '  '; i++; note(' '); }
            else if (c === '/' && n === '*') { state = 'block'; code += '  '; i++; note(' '); }
            else if (html && src.startsWith('<!--', i)) { state = 'html'; code += '    '; i += 3; note(' '); }
            else {
                if (c === "'") state = 'sq'; else if (c === '"') state = 'dq'; else if (c === '`') state = 'tpl';
                code += c;
            }
        } else if (state === 'line') { code += ' '; note(c); }
        else if (state === 'block') {
            if (c === '*' && n === '/') { state = 'code'; code += '  '; i++; note(' '); } else { code += ' '; note(c); }
        } else if (state === 'html') {
            if (src.startsWith('-->', i)) { state = 'code'; code += '   '; i += 2; note(' '); } else { code += ' '; note(c); }
        } else {   // inside a string or template literal
            code += c;
            if (c.charCodeAt(0) === 92) { if (n !== undefined && n.charCodeAt(0) !== 10) { code += n; i++; } }
            else if ((state === 'sq' && c === "'") || (state === 'dq' && c === '"') || (state === 'tpl' && c === '`')) state = 'code';
        }
    }
    return { code, comments };
}

const files = [];
for (const r of ROOTS) walk(r, files);
files.sort();

const found = [];
for (const file of files) {
    const src = fs.readFileSync(file, 'utf8').replace(/\r\n/g, '\n');
    const { code, comments } = split(src, /\.html$/.test(file));
    const name = file.split(path.sep).join('/');
    const marked = new Set();   // lines whose comment carries a marker with a reason
    comments.forEach((text, i) => {
        if (text === undefined) return;
        const m = MARKER.exec(text);
        if (!m) return;
        const reason = (m[1] || '').trim();
        if (!/\w/.test(reason)) found.push([i + 1, name + ':' + (i + 1) + ': utc-ok marker has no reason; write `utc-ok: <why this is really UTC>`']);
        else marked.add(i);
    });
    const lineOf = (offset) => { let n = 0; for (let k = code.indexOf('\n'); k !== -1 && k < offset; k = code.indexOf('\n', k + 1)) n++; return n; };
    for (const rule of RULES) {
        const re = new RegExp(rule.re.source, 'g');
        let m;
        while ((m = re.exec(code))) {
            const first = lineOf(m.index), last = first + (m[0].match(/\n/g) || []).length;
            let clear = false;
            for (let l = first; l <= last; l++) if (marked.has(l)) clear = true;
            if (!clear) found.push([first + 1, name + ':' + (first + 1) + ': ' + rule.msg]);
        }
    }
}

if (found.length) {
    const seen = new Set();
    for (const [, f] of found) { if (!seen.has(f)) { seen.add(f); console.log('utc-days: ' + f); } }
    console.log('utc-days: ' + seen.size + ' finding(s); FAIL');
    process.exit(1);
}
console.log('utc-days: ' + files.length + ' files scanned, no UTC slice used as a calendar day; ok');
JS
