// What this test covers
// ----------------------
// The v28 -> current (v30) upgrade that adds the Upper day (spec #96, ticket #98;
// v30 is EXERCISE_CONFIG_VERSION after #78 reordered the posterior movements):
//
//   - A saved v28 config (one `day` and a flat `order` per movement) with
//     user-owned settings (a rename, a switched-off movement, a PR increment)
//     loads, is rewritten as the current version with Upper present, and keeps every one of
//     those settings; the Upper deck then shows its movements, less the one
//     that is switched off.
//   - A v28 backup (config with no version) imports cleanly: the app is
//     has Upper with the settings kept.
//   - The same backup imported while Upper is the active day (a Friday) fills
//     the Upper deck at once, and after a setting is edited and the page
//     reloaded Upper is still there: the import migrates the roster and saves
//     it stamped current, so neither the edit nor the reload sees a v28 roster
//     wearing the current version.
//
// To verify this test is real: drop `enabled` from the result.push in
// migrateExerciseConfig and the switched-off movement is back on both decks;
// leave EXERCISE_CONFIG_VERSION at 28 and the saved config never gains Upper;
// make importData in App.jsx set and save the backup's roster without running
// migrateExerciseConfig and the Upper deck is empty right after the import.

const path = require('path');
const { start } = require('../lib/server');
const { launch, attachConsole, waitForApp, selectDayType, setNow, tap, waitFor, openManageExercises } = require('../lib/browser');
const { readDeckNames } = require('../lib/deck');
const { seedPersonalApp, v28Roster } = require('../lib/state');
const { importBackup } = require('../lib/backup');
const { eq, ok } = require('../lib/assert');

const ROOT = path.resolve(__dirname, '..', '..');
const NS = 'gym-local:';
// A Friday evening, 20:00 Phoenix: the Schedule opens on Upper.
const NOW = '2026-11-27T20:00:00-07:00';

const FLIES = 'pecs-transverse-shoulder-adduction';           // Chest Flies
const CURLS = 'biceps-elbow-flexion-with-shoulder-extension'; // Recline Curls
const LATERAL = 'delts-shoulder-abduction-stop-at-90-degrees'; // Lateral Raises
const OVERRIDES = {
    [FLIES]: { name: 'My Flies' },
    [CURLS]: { enabled: false },
    [LATERAL]: { increment: 5 },
};

const readSaved = (page) => page.evaluate((ns) => {
    const cfg = JSON.parse(localStorage.getItem(ns + 'gymExerciseConfig'));
    return { version: cfg.version, byId: Object.fromEntries(cfg.exercises.map(e => [e.id, e])) };
}, NS);

async function expectUpgraded(page, label) {
    const saved = await readSaved(page);
    const version = await page.evaluate(() => EXERCISE_CONFIG_VERSION);
    eq(saved.version, version, `${label}: stamped with the current version`);
    eq(version, 30, `${label}: that version is 30`);
    eq(Object.values(saved.byId).filter(e => e.days && 'upper-2' in e.days).length, 18,
        `${label}: 18 movements are on Upper`);
    eq(saved.byId[FLIES].name, 'My Flies', `${label}: the rename is kept`);
    eq(saved.byId[CURLS].enabled, false, `${label}: the switched-off movement is kept off`);
    eq(saved.byId[LATERAL].increment, 5, `${label}: the PR increment is kept`);

    await selectDayType(page, 'upper-2');
    const upper = await readDeckNames(page);
    eq(upper.length, 17, `${label}: the Upper deck is 18 less the switched-off movement`);
    ok(upper.includes('My Flies') && !upper.includes('Recline Curls'),
        `${label}: the Upper deck shows the rename and not Recline Curls`);
}

(async () => {
    const server = await start({ root: ROOT });
    const browser = await launch();
    try {
        const page = await browser.newPage();
        await setNow(page, NOW);
        const errors = attachConsole(page);
        await page.goto(server.url + '/index.html', { waitUntil: 'networkidle0' });

        // === 1. A saved v28 config ==========================================
        await seedPersonalApp(page, { workoutHistory: [] });
        const v28 = await v28Roster(page, OVERRIDES);
        eq(v28.length, 22, 'fixture: the v28 roster is 22 movements');
        await page.evaluate((ns, exercises) => {
            localStorage.setItem(ns + 'gymExerciseConfig', JSON.stringify({ exercises, version: 28 }));
            localStorage.setItem(ns + 'lastBackupReminder', String(Date.now()));
        }, NS, v28);
        await page.reload({ waitUntil: 'networkidle0' });
        await waitForApp(page);
        await expectUpgraded(page, 'saved v28 config');

        // === 2. A v28 backup ================================================
        await seedPersonalApp(page, { workoutHistory: [] });
        await page.evaluate((ns) => localStorage.setItem(ns + 'lastBackupReminder', String(Date.now())), NS);
        await page.reload({ waitUntil: 'networkidle0' });
        await waitForApp(page);
        await importBackup(page, {
            workoutHistory: [],
            exerciseConfig: { exercises: v28 },
            exportDate: '2026-11-30T00:00:00.000Z',
        });
        await selectDayType(page, 'anterior-2');
        const anterior = await readDeckNames(page);
        eq(anterior.length, 11, 'right after the import Anterior shows its 11 movements');
        ok(anterior.includes('My Flies'), 'with the imported rename');
        await page.reload({ waitUntil: 'networkidle0' });
        await waitForApp(page);
        await expectUpgraded(page, 'v28 backup after a reload');

        // === 3. A v28 backup imported while Upper is the active day =========
        // The Schedule opens a Friday on Upper, so the import must give the
        // Upper deck its cards at once, and a setting edited before any reload
        // must not stamp the old roster as current.
        await seedPersonalApp(page, { workoutHistory: [] });
        await page.evaluate((ns) => {
            localStorage.removeItem(ns + 'dayPick');
            localStorage.setItem(ns + 'lastBackupReminder', String(Date.now()));
        }, NS);
        await page.reload({ waitUntil: 'networkidle0' });
        await waitForApp(page);
        await importBackup(page, {
            workoutHistory: [],
            exerciseConfig: { exercises: v28 },
            exportDate: '2026-11-30T00:00:00.000Z',
        });
        // The import alone stamped the saved roster current and gave it Upper,
        // before any edit or reload could.
        const stamped = await readSaved(page);
        eq(stamped.version, 30, 'the import itself saved the roster stamped v30');
        eq(Object.values(stamped.byId).filter(e => e.days && 'upper-2' in e.days).length, 18,
            'with Upper on 18 movements');
        const upperNow = await readDeckNames(page);
        eq(upperNow.length, 17, 'importing while on Upper: the Upper deck is full at once, no reload');
        ok(upperNow.includes('My Flies'), 'with the imported rename');
        // Switch one more movement off through the real form, then reload.
        await openManageExercises(page);
        const row = `.exercise-row[data-exercise-id="${LATERAL}"]`;
        await tap(page, row + ' button', { text: 'Edit' });
        await waitFor(page, 'the Lateral Raises form', (sel) => !!document.querySelector(sel + ' input[data-field="enabled"]'), row);
        await tap(page, row + ' input[data-field="enabled"] + .switch-track');
        await tap(page, row + ' button', { text: 'Save' });
        await waitFor(page, 'the edit to be saved', (ns, id) => {
            const cfg = JSON.parse(localStorage.getItem(ns + 'gymExerciseConfig'));
            return cfg.exercises.find(e => e.id === id).enabled === false;
        }, NS, LATERAL);
        await tap(page, '.modal-btn', { text: /Back to Settings/ });
        await tap(page, '.modal-btn', { text: 'Close' });
        await waitFor(page, 'Settings to close', () => !document.querySelector('.modal'));
        await page.reload({ waitUntil: 'networkidle0' });
        await waitForApp(page);
        const saved = await readSaved(page);
        eq(Object.values(saved.byId).filter(e => e.days && 'upper-2' in e.days).length, 18,
            'after the edit and a reload Upper is still on 18 movements');
        const upperAfter = await readDeckNames(page);
        eq(upperAfter.length, 16, 'and the Upper deck has both switched-off movements gone');
        ok(upperAfter.includes('My Flies'), 'with the rename kept');

        eq(errors, [], 'no console errors');
        console.log('PASS: a v28 config and a v28 backup both arrive at the current version (v30) with Upper and every setting kept.');
    } finally {
        await browser.close();
        await server.stop();
    }
})().catch(err => {
    console.error('FAIL:', err.message);
    if (err.stack) console.error(err.stack);
    process.exit(1);
});
