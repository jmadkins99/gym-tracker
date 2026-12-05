// What this test covers
// ----------------------
// A movement on two days is one movement (spec #96, ticket #98). Upper uses
// Anterior's and Posterior's ids, so everything keyed by id follows it:
//
//   - An Upper session's Chest Flies are the "Last:" and set the Rep target on
//     the next Anterior day (45 x 4 opens at 45 x 5), and the other way:
//     Low to High Flies logged on
//     Anterior (100 x 6, the top of the range) open Upper at a heavier weight
//     and the range's min.
//   - A PR streak continues across days: Chest Flies 45 on Anterior, 50 on
//     Upper and 55 on Anterior read null, PR, 2 in History.
//   - A user-owned setting shows on every day the movement is on: a rename
//     reaches both decks, and a movement switched off is gone from both.
//
// To verify this test is real: filter getPreviousWorkout (App.jsx) on the
// session's day and the "Last:" and Rep target assertions fail; do the same in
// the PR streak lookup and the History streak fails.

const path = require('path');
const { start } = require('../lib/server');
const { launch, attachConsole, waitForApp, selectDayType, setNow } = require('../lib/browser');
const { readDeckCard, readDeckNames } = require('../lib/deck');
const { seedPersonalApp, seedExerciseConfig, workoutEntry, ex } = require('../lib/state');
const { exercisePrs } = require('../lib/history');
const { eq, ok } = require('../lib/assert');
const { daysAgo } = require('../lib/clock');

const ROOT = path.resolve(__dirname, '..', '..');
const NOW = '2026-11-25T20:00:00-07:00';

const FLIES = 'pecs-transverse-shoulder-adduction';   // Chest Flies
const LOW_HIGH = 'pecs-shoulder-flexion';             // Low to High Flies
const CURLS = 'biceps-elbow-flexion-with-shoulder-extension'; // Recline Curls

async function load(page, history, overrides = {}) {
    await seedPersonalApp(page, { workoutHistory: history });
    const version = await page.evaluate(() => EXERCISE_CONFIG_VERSION);
    await seedExerciseConfig(page, { version, overrides });
    await page.reload({ waitUntil: 'networkidle0' });
    await waitForApp(page);
}

(async () => {
    const server = await start({ root: ROOT });
    const browser = await launch();
    try {
        const page = await browser.newPage();
        await setNow(page, NOW);
        const errors = attachConsole(page);
        await page.goto(server.url + '/index.html', { waitUntil: 'networkidle0' });

        // === 1. Upper -> Anterior ==========================================
        await load(page, [workoutEntry({
            date: daysAgo(NOW, 7), day: 'upper-2',
            exercises: [ex(FLIES, 'Chest Flies', '45', '4')],
        })]);
        await selectDayType(page, 'anterior-2');
        let c = await readDeckCard(page, 'Chest Flies');
        ok(/45/.test(c.last) && /4/.test(c.last), 'the Upper session is the "Last:" on Anterior: ' + c.last);
        eq([c.weightValue, c.repsValue], ['45', '5'], 'and sets the Rep target, 45 x 4 opening at 45 x 5');

        // === 2. Anterior -> Upper ==========================================
        await load(page, [workoutEntry({
            date: daysAgo(NOW, 7), day: 'anterior-2',
            exercises: [ex(LOW_HIGH, 'Low to High Flies', '100', '6')],
        })]);
        await selectDayType(page, 'upper-2');
        c = await readDeckCard(page, 'Low to High Flies');
        ok(/100/.test(c.last), 'the Anterior session is the "Last:" on Upper: ' + c.last);
        ok(parseFloat(c.weightValue) > 100, 'and, at the top of the range, Upper opens heavier: ' + c.weightValue);
        eq(c.repsValue, '4', 'at the range min');

        // === 3. A PR streak crosses days ===================================
        await load(page, [
            workoutEntry({ date: daysAgo(NOW, 6), day: 'anterior-2', exercises: [ex(FLIES, 'Chest Flies', '45', '6')] }),
            workoutEntry({ date: daysAgo(NOW, 4), day: 'upper-2', exercises: [ex(FLIES, 'Chest Flies', '50', '6')] }),
            workoutEntry({ date: daysAgo(NOW, 2), day: 'anterior-2', exercises: [ex(FLIES, 'Chest Flies', '55', '6')] }),
        ]);
        eq(await exercisePrs(page, 'Chest Flies'), ['2', 'PR', null],
            'Anterior 45, Upper 50, Anterior 55: the streak runs across days');

        // === 4. User-owned settings follow the movement ====================
        await load(page, [], {
            [FLIES]: { name: 'My Flies' },
            [CURLS]: { enabled: false },
        });
        await selectDayType(page, 'anterior-2');
        ok((await readDeckNames(page)).includes('My Flies'), 'the rename shows on Anterior');
        await selectDayType(page, 'upper-2');
        const upper = await readDeckNames(page);
        ok(upper.includes('My Flies') && !upper.includes('Chest Flies'), 'and on Upper');
        ok(!upper.includes('Recline Curls'), 'Recline Curls, switched off, is gone from Upper');
        await selectDayType(page, 'posterior-2');
        ok(!(await readDeckNames(page)).includes('Recline Curls'), 'and from Posterior');

        eq(errors, [], 'no console errors');
        console.log('PASS: Last, the Rep target, PR streaks and user-owned settings follow a movement across days.');
    } finally {
        await browser.close();
        await server.stop();
    }
})().catch(err => {
    console.error('FAIL:', err.message);
    if (err.stack) console.error(err.stack);
    process.exit(1);
});
