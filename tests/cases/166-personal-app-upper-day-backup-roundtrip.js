// What this test covers
// ----------------------
// A v29 backup with Upper sessions survives Settings -> Export then Import
// (spec #96, ticket #98): the exported file carries the Upper sessions and
// the roster's per-day positions (including a reorder made on Upper), and
// importing it into an empty install restores History's Upper card and Upper's deck (reordered until the next load
// rebuilds positions from the defaults, as an import always has).
//
// To verify this test is real: drop `days` from the exported exercises
// (exportData in App.jsx) and the import leaves Upper empty until the rebuild,
// which also loses the reorder.

const path = require('path');
const { start } = require('../lib/server');
const { launch, attachConsole, waitForApp, selectDayType, setNow } = require('../lib/browser');
const { readDeckNames, bottomNav } = require('../lib/deck');
const { seedPersonalApp, seedExerciseConfig, workoutEntry, ex } = require('../lib/state');
const { readHistoryCard } = require('../lib/history');
const { exportBackup, importBackup } = require('../lib/backup');
const { eq, ok } = require('../lib/assert');
const { daysAgo } = require('../lib/clock');

const ROOT = path.resolve(__dirname, '..', '..');
const NOW = '2026-11-25T20:00:00-07:00';

const FLIES = 'pecs-transverse-shoulder-adduction';
const LU = 'delts-shoulder-abduction-above-90-degrees';
const JM = 'triceps-elbow-extension-during-shoulder-flexion';

const session = workoutEntry({
    date: daysAgo(NOW, 2), day: 'upper-2',
    exercises: [ex(FLIES, 'Chest Flies', '45', '5')],
});

(async () => {
    const server = await start({ root: ROOT });
    const browser = await launch();
    try {
        const page = await browser.newPage();
        await setNow(page, NOW);
        const errors = attachConsole(page);
        await page.goto(server.url + '/index.html', { waitUntil: 'networkidle0' });

        // A saved v29 config with Upper's last two movements swapped.
        await seedPersonalApp(page, { workoutHistory: [session] });
        const version = await page.evaluate(() => EXERCISE_CONFIG_VERSION);
        await seedExerciseConfig(page, {
            version,
            overrides: {
                [LU]: { days: { 'anterior-2': 7, 'upper-2': 17 } },
                [JM]: { days: { 'anterior-2': 8, 'upper-2': 16 } },
            },
        });
        await page.reload({ waitUntil: 'networkidle0' });
        await waitForApp(page);

        const backup = await exportBackup(page);
        eq(backup.workoutHistory.map(w => w.day), ['upper-2'], 'the export carries the Upper session');
        const exported = Object.fromEntries(backup.exerciseConfig.exercises.map(e => [e.id, e]));
        eq([exported[JM].days['upper-2'], exported[LU].days['upper-2']], [16, 17],
            'and Upper\'s positions, reorder included');

        // An empty install takes the backup.
        await seedPersonalApp(page, { workoutHistory: [] });
        await page.evaluate((ns) => localStorage.setItem(ns + 'lastBackupReminder', String(Date.now())), 'gym-local:');
        await page.reload({ waitUntil: 'networkidle0' });
        await waitForApp(page);
        await importBackup(page, backup);

        for (const when of ['after the import', 'after a reload']) {
            await selectDayType(page, 'upper-2');
            const deck = await readDeckNames(page);
            eq(deck.length, 18, `${when}: the Upper deck has its 18 movements`);
            // importData saves the config with no version, so a reload rebuilds the
            // positions from the defaults, as it always did for `order`.
            if (when === 'after the import') eq(deck.slice(16), ['JM Press', 'Lu Raises'], `${when}: with the reorder`);
            await bottomNav(page, 'History');
            const card = await readHistoryCard(page, session.date);
            eq(card.label, 'Upper', `${when}: History shows the Upper session`);
            ok(card.rows.length === 18, `${when}: with its 18 rows`);
            await bottomNav(page, 'Workout');
            if (when === 'after the import') {
                await page.reload({ waitUntil: 'networkidle0' });
                await waitForApp(page);
            }
        }

        eq(errors, [], 'no console errors');
        console.log('PASS: a v29 backup with Upper sessions survives Export then Import.');
    } finally {
        await browser.close();
        await server.stop();
    }
})().catch(err => {
    console.error('FAIL:', err.message);
    if (err.stack) console.error(err.stack);
    process.exit(1);
});
