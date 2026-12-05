// What this test covers
// ----------------------
// Workout deletes reaching the cloud, each at its FULL document path
// (ticket #84). No other case covers a delete.
//
// The app runs on the cloud repo over the shared fake Firestore
// (lib/fakeFirestore.js): the page swaps the fake `firebase` in, loads the
// cloud, and makes that repo `window.repo`, which the app saves through. The
// cloud starts with three saved workouts. Two paths delete, both driven
// through the real UI:
//   1. A backup import (the real Settings file input) whose history leaves
//      one workout out: saveHistory deletes that one document, and nothing
//      else.
//   2. Reset through Settings, accepting both confirm dialogs: one batch
//      deletes every saved workout and the exercise config, and nothing else.
// Deletes are compared by full path, so one aimed at another collection
// fails, which an id-only check would let through.
//
// To verify this test is real: in saveHistory (storageRepo.js) remove the
// `workoutsCol.doc(entryId).delete()` line, or aim it at
// `userDoc.collection('weightLog').doc(entryId)`, and part 1 fails. Aim the
// clearAll config delete at `userDoc.collection('settings').doc('other')` and
// part 2 fails.

const path = require('path');
const { start } = require('../lib/server');
const { launch, attachConsole, waitForApp, tap, waitFor } = require('../lib/browser');
const { eq } = require('../lib/assert');
const { importBackup } = require('../lib/backup');
const { installFakeFirestore } = require('../lib/fakeFirestore');

const ROOT = path.resolve(__dirname, '..', '..');

const day = (n) => new Date(Date.now() - n * 86400000).toISOString();
const workout = (entryId, n) => ({
    entryId, date: day(n), day: 'anterior', week: 1, submitted: true, plateauBusters: [],
    exercises: [{ id: 'pecs-shoulder-flexion', name: 'Low to High Flies', category: 'Full Body',
        type: 'standard', weight: '110', reps: '6' }],
});
const W = [workout('w-a', 3), workout('w-b', 2), workout('w-c', 1)];
const WP = (id) => 'users/u/workouts/' + id;
const CONFIG = 'users/u/settings/exerciseConfig';

(async () => {
    const server = await start({ root: ROOT });
    const browser = await launch();
    try {
        const page = await browser.newPage();
        await page.setViewport({ width: 390, height: 844 });
        const errors = attachConsole(page);
        await installFakeFirestore(page);
        await page.goto(server.url + '/index.html', { waitUntil: 'networkidle0' });
        await page.evaluate(() => localStorage.setItem('gym-local:lastBackupReminder', String(Date.now())));
        await page.reload({ waitUntil: 'networkidle0' });
        await waitForApp(page);

        // The app on the cloud repo, with three saved workouts in the cloud.
        await page.evaluate(async (rows) => {
            const fake = makeFakeFirestore();
            window.firebase = fake.firebase;
            window.__fake = fake;
            rows.forEach((w) => fake.stored.set('users/u/workouts/' + w.entryId, w));
            fake.stored.set('users/u/settings/exerciseConfig', { version: 1 });
            const repo = createFirestoreRepo({ uid: 'u' });
            await repo.loadAll();
            window.repo = repo;
            fake.calls.length = 0;
        }, W);
        const calls = () => page.evaluate(() => window.__fake.calls);
        const deletes = (all) => all.filter((c) => c.op === 'delete');

        // === 1. A backup import that leaves w-b out ===================
        await importBackup(page, { workoutHistory: [W[0], W[2]] });
        const afterImport = await calls();
        eq(deletes(afterImport).map((c) => c.path), [WP('w-b')],
            'the import deletes exactly the left-out workout, at its full path');
        eq(await page.evaluate(() => Array.from(window.__fake.stored.keys())
            .filter((k) => k.indexOf('/workouts/') !== -1).sort()),
            [WP('w-a'), WP('w-c')], 'and the other two workouts remain in the cloud');

        // === 2. Reset, accepting both confirms ========================
        await page.evaluate(() => { window.__fake.calls.length = 0; });
        const dialogs = [];
        page.on('dialog', async (d) => { dialogs.push(d.message()); await d.accept(); });
        await tap(page, '.settings-btn');
        await waitFor(page, 'Settings to open', () => !!document.querySelector('.modal .modal-title'));
        await tap(page, '.modal-btn.danger', { text: /Reset All Data/ });
        await waitFor(page, 'Reset to reach the cloud',
            () => window.__fake.calls.some((c) => c.op === 'commit'));
        eq(dialogs.length, 2, 'both confirm dialogs were shown');
        const afterReset = await calls();
        eq(deletes(afterReset).map((c) => c.path).sort(), [CONFIG, WP('w-a'), WP('w-c')].sort(),
            'Reset deletes every saved workout and the config, at full paths, and no other doc');
        eq(deletes(afterReset).every((c) => c.batch === true), true, 'all in one batch');
        eq(afterReset.filter((c) => c.op === 'commit').length, 1, 'with a single commit');

        eq(errors, [], 'no console errors');
        console.log('PASS: cloud deletes land at their full document paths.');
    } finally {
        await browser.close();
        await server.stop();
    }
})().catch((err) => {
    console.error('FAIL:', err.message);
    if (err.stack) console.error(err.stack);
    process.exit(1);
});
