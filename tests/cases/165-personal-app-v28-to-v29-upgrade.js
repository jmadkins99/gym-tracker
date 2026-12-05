// What this test covers
// ----------------------
// The v28 -> v29 upgrade that adds the Upper day (spec #96, ticket #98):
//
//   - A saved v28 config (one `day` and a flat `order` per movement) with
//     user-owned settings (a rename, a switched-off movement, a PR increment)
//     loads, is rewritten as v29 with Upper present, and keeps every one of
//     those settings; the Upper deck then shows its movements, less the one
//     that is switched off.
//   - A v28 backup (config with no version) imports cleanly: the app is
//     usable at once on Anterior and, after the rebuild a reload brings,
//     has Upper with the settings kept.
//
// To verify this test is real: drop `enabled` from the result.push in
// migrateExerciseConfig and the switched-off movement is back on both decks;
// leave EXERCISE_CONFIG_VERSION at 28 and the saved config never gains Upper.

const path = require('path');
const { start } = require('../lib/server');
const { launch, attachConsole, waitForApp, selectDayType } = require('../lib/browser');
const { readDeckNames } = require('../lib/deck');
const { seedPersonalApp } = require('../lib/state');
const { v28Roster, importBackup } = require('../lib/backup');
const { eq, ok } = require('../lib/assert');

const ROOT = path.resolve(__dirname, '..', '..');
const NS = 'gym-local:';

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
    eq(version, 29, `${label}: that version is 29`);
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

        eq(errors, [], 'no console errors');
        console.log('PASS: a v28 config and a v28 backup both arrive at v29 with Upper and every setting kept.');
    } finally {
        await browser.close();
        await server.stop();
    }
})().catch(err => {
    console.error('FAIL:', err.message);
    if (err.stack) console.error(err.stack);
    process.exit(1);
});
