// What this test covers
// ----------------------
// That what the DECK produces survives the trip to Firestore.
//
// Case 69 already covers the repo's serialisation, but it hands
// createFirestoreRepo a hand-written workout object. That is the right shape of
// test for the repo and the wrong one for this: it cannot catch a UI
// regression. If the deck ever produced a differently shaped exercise — a
// missing `startedAt` because the DOM scrape broke, a weight logged as an empty
// string because an input lost `inputmode="decimal"` — case 69 would still pass,
// because the UI is not in it.
//
// So this drives the real gestures, takes whatever the app actually wrote, and
// pushes THAT through all three cloud paths. They serialise separately, so one
// passing says nothing about the others:
//
//   1. saveHistory             — every log tap, once signed in.
//   2. loadAll                 — reading it back on the next device.
//   3. migrateLocalToFirestore — the one-time import on first sign-in, which
//      has its own copy of `sanitize` and its own batching.
//
// No network and no emulator: createFirestoreRepo reads `firebase` off the
// global and is itself global, so it can be handed a recording stub. That tests
// whether OUR code carries the fields through, rather than testing Firestore.
//
// The undefined check runs INSIDE the page. Firestore rejects undefined values
// outright, and an undefined property does not survive being returned across
// the puppeteer boundary — so asserting it out here would pass unconditionally.

const path = require('path');
const { start } = require('../lib/server');
const { launch, attachConsole, waitForApp } = require('../lib/browser');
const { seedPersonalApp } = require('../lib/state');
const { eq, ok } = require('../lib/assert');
const { installFakeFirestore } = require('../lib/fakeFirestore');
const { DEFAULT_NS, revealCard, logCard, selectDeckDay, todayWorkout } = require('../lib/deck');

const PERSONAL_APP_ROOT = path.resolve(__dirname, '..', '..');

// Swaps in a fresh shared fake `firebase` (lib/fakeFirestore.js) and exposes
// it as window.__fake. Its calls record every write and delete, single or
// batched.
const INSTALL_STUB = () => {
    window.__fake = makeFakeFirestore();
    window.firebase = window.__fake.firebase;
};

(async () => {
    const server = await start({ root: PERSONAL_APP_ROOT });
    const browser = await launch();
    try {
        const page = await browser.newPage();
        await page.setViewport({ width: 390, height: 844 });
        const errors = attachConsole(page);
        await installFakeFirestore(page);
        await page.goto(server.url + '/index.html', { waitUntil: 'networkidle0' });
        const roster = await page.evaluate(() => DEFAULT_EXERCISES.map(e => [e.id, e.name]));
        await seedPersonalApp(page, {
            workoutHistory: [{
                date: new Date(Date.now() - 86400000).toISOString(),
                day: 'anterior', week: 1, submitted: true, plateauBusters: [],
                // Every card needs a last session to open with a weight
                // (no starting weights since v25), whichever comes first.
                exercises: roster.map(([id, name]) => ({ id, name, category: 'Full Body',
                    type: 'standard', weight: '200', reps: '6' })),
            }],
        });
        await page.evaluate((ns) =>
            localStorage.setItem(ns + 'lastBackupReminder', String(Date.now())), DEFAULT_NS);
        await page.reload({ waitUntil: 'networkidle0' });
        await waitForApp(page);
        await selectDeckDay(page, 'anterior-2');

        // === 1. Log three movements through the real gestures =========
        for (let i = 0; i < 3; i++) {
            await revealCard(page);
            ok(await logCard(page), `movement ${i + 1} logged through the deck`);
        }

        const workout = await todayWorkout(page);
        ok(workout, 'the deck created today\'s workout');
        const logged = workout.exercises.filter((e) => e.loggedAt);
        eq(logged.length, 3, 'three movements are logged');
        eq(logged.every((e) => !!e.startedAt), true,
            'every one carries startedAt — the deck cannot log un-anchored');
        eq(logged.every((e) => e.weight && e.reps), true,
            'and real weight and reps, not blanks from a broken DOM scrape');

        // === 2. saveHistory ==========================================
        const saved = await page.evaluate((ns, install) => {
            eval('(' + install + ')()');
            const hist = JSON.parse(localStorage.getItem(ns + 'gymWorkoutHistory') || '[]');
            const repo = createFirestoreRepo({ uid: 'test-uid' });
            repo.saveHistory(hist);

            const today = new Date(); today.setHours(0, 0, 0, 0);
            const sets = window.__fake.calls
                .filter((c) => c.op === 'set' && c.path.indexOf('/workouts/') !== -1);
            const doc = sets
                .map((w) => w.data)
                .find((d) => { const t = new Date(d.date); t.setHours(0, 0, 0, 0); return t.getTime() === today.getTime(); });
            const ex = doc ? doc.exercises.filter((e) => e.loggedAt) : [];
            return {
                docs: sets.length,
                deletes: window.__fake.calls.filter((c) => c.op === 'delete').length,
                logged: ex.length,
                allStarted: ex.every((e) => Object.prototype.hasOwnProperty.call(e, 'startedAt')),
                allLogged: ex.every((e) => Object.prototype.hasOwnProperty.call(e, 'loggedAt')),
                // Asserted in the page: undefined does not cross the boundary.
                noUndefined: ex.every((e) => Object.keys(e).every((k) => e[k] !== undefined)),
                sample: ex.length ? { weight: ex[0].weight, reps: ex[0].reps } : null,
            };
        }, DEFAULT_NS, INSTALL_STUB.toString());

        eq(saved.deletes, 0, 'saveHistory sent no delete, single or batched, to the cloud');
        ok(saved.docs > 0, 'saveHistory wrote workout documents');
        eq(saved.logged, 3, 'all three deck-logged movements reached the document');
        eq(saved.allStarted, true, 'startedAt survived serialisation');
        eq(saved.allLogged, true, 'loggedAt survived serialisation');
        eq(saved.noUndefined, true,
            'no undefined value reached Firestore, which rejects them outright');
        ok(saved.sample && saved.sample.weight && saved.sample.reps,
            'and the weight and reps the deck logged came through');

        // === 3. loadAll ==============================================
        const roundTrip = await page.evaluate(() => {
            const repo = createFirestoreRepo({ uid: 'test-uid' });
            return repo.loadAll().then((loaded) => {
                const today = new Date(); today.setHours(0, 0, 0, 0);
                const w = (loaded.workoutHistory || []).find((h) => {
                    const d = new Date(h.date); d.setHours(0, 0, 0, 0);
                    return d.getTime() === today.getTime();
                });
                const ex = w ? w.exercises.filter((e) => e.loggedAt) : [];
                return { found: !!w, logged: ex.length,
                         both: ex.every((e) => !!e.startedAt && !!e.loggedAt) };
            });
        });
        eq(roundTrip.found, true, 'the workout reads back from the cloud');
        eq(roundTrip.logged, 3, 'with all three movements');
        eq(roundTrip.both, true, 'and both stamps intact');

        // === 4. The one-time first sign-in import ====================
        const migrated = await page.evaluate((install) => {
            eval('(' + install + ')()');
            return Promise.resolve(migrateLocalToFirestore({ uid: 'test-uid' })).then(() => {
                const docs = window.__fake.calls
                    .filter((c) => c.op === 'set' && c.path.indexOf('/workouts/') !== -1)
                    .map((c) => c.data);
                const all = docs.reduce((a, d) => a.concat((d.exercises || []).filter((e) => e.loggedAt)), []);
                return {
                    deletes: window.__fake.calls.filter((c) => c.op === 'delete').length,
                    docs: docs.length,
                    logged: all.length,
                    both: all.every((e) => !!e.startedAt && !!e.loggedAt),
                    noUndefined: all.every((e) => Object.keys(e).every((k) => e[k] !== undefined)),
                };
            });
        }, INSTALL_STUB.toString());

        eq(migrated.deletes, 0, 'the import sent no delete, single or batched, to the cloud');
        ok(migrated.docs > 0, 'the one-time import wrote workouts');
        ok(migrated.logged >= 3, 'including the deck-logged movements');
        eq(migrated.both, true, 'with both stamps');
        eq(migrated.noUndefined, true, 'and no undefined values');

        eq(errors.length, 0, `no console errors (got: ${JSON.stringify(errors)})`);
        console.log('PASS: records the deck produced reach Firestore intact, on all three paths.');
    } finally {
        await browser.close();
        await server.stop();
    }
})();
