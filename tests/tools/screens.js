// Screenshot check script. Seeds a client state in the app's `gym-local:`
// namespace, walks a list of screens and writes a PNG of each at phone
// (390x844, mobile, DPR 2) and desktop (1280x900) sizes. The walking is
// web-test-kit's lib/screens.js; this file is gym-tracker's hook for it.
//
// Usage (from anywhere; needs `npm install --no-package-lock` in tests/):
//
//   node tests/tools/screens.js <out-dir> <screens-module>
//   node tests/tools/screens.js /tmp/shots tests/tools/screens.example.js
//
// <screens-module> is a CommonJS file exporting a function that receives the
// lib helpers (so a copy outside the repo needs no repo-relative require) and
// returns the spec:
//
//   module.exports = ({ workoutEntry }) => ({
//     seed: { workoutHistory, exerciseConfig },  // workoutHistory: lib/state.js seedPersonalApp;
//                                                // exerciseConfig: a saved gymExerciseConfig
//                                                // object, else the app reseeds its defaults
//                                                // (always gym-local:; another `ns` is refused)
//     screens: [
//       { name: 'deck' },                                   // shoot as loaded
//       { name: 'history', run: async (page, h) => { ... } }, // act, then shoot
//     ],
//   });
//
// Screens run in order on one page per size, so a step builds on the last
// (reload inside `run` to start over). In `run`, `h` is { pause, clickText,
// reload, deck } where `deck` is tests/lib/deck.js. The function's argument
// is { workoutEntry, deck, pause } (workoutEntry is from tests/lib/state.js). Files are `NN-<name>-<size>.png`;
// each path is printed. Omit `seed` to start from an empty app.
//
// It serves the repo on its own free port with tests/lib/server.js and never
// touches real data: the page is always on 127.0.0.1, so localStorage is the
// `gym-local:` namespace, and the script refuses to run if it is not. The
// server and Chrome are stopped in a `finally`, even when a screen throws. It does not take the machine-wide test lock.

const fs = require('fs');
const path = require('path');
const TESTS = path.join(__dirname, '..');
const pkg = require(path.join(TESTS, 'package.json'));
const stale = Object.keys({ ...pkg.dependencies, ...pkg.devDependencies })
    .filter((n) => !fs.existsSync(path.join(TESTS, 'node_modules', n, 'package.json')));
if (stale.length) {
    console.error('Test dependencies are not installed (' + stale.join(', ') + '). Run: cd tests && npm install');
    process.exit(1);
}
const LIB = path.join(__dirname, '..', 'lib');
const { main } = require('web-test-kit/lib/screens');
const { launch, waitForApp } = require(path.join(LIB, 'browser'));
const { seedPersonalApp, workoutEntry } = require(path.join(LIB, 'state'));
const { start } = require(path.join(LIB, 'server'));
const { PERSONAL_APP_ROOT } = require(path.join(LIB, 'paths'));
const deck = require(path.join(LIB, 'deck'));

const NS = 'gym-local:';

main({
    start: async () => {
        const server = await start({ root: PERSONAL_APP_ROOT });
        return { url: server.url + '/index.html', stop: () => server.stop() };
    },
    launch,
    waitForApp,
    checkPage: (page) => {
        if (new URL(page.url()).hostname !== '127.0.0.1') throw new Error('page is not on 127.0.0.1: ' + page.url());
    },
    seed: async (page, seed) => {
        if (!seed) return;
        if (seed.ns !== undefined && seed.ns !== NS) throw new Error(`seed.ns must be ${NS} (got ${seed.ns}); real data is never touched`);
        await seedPersonalApp(page, Object.assign({}, seed, { ns: NS }));
        await page.evaluate((ns, config) => {
            if (config) localStorage.setItem(ns + 'gymExerciseConfig', JSON.stringify(config));
            localStorage.setItem(ns + 'lastBackupReminder', String(Date.now()));
            localStorage.setItem(ns + 'hasSeenTutorial', 'true');
        }, NS, seed.exerciseConfig || null);
    },
    helpers: { workoutEntry, deck },
}).catch((e) => { console.error(e); process.exit(1); });
