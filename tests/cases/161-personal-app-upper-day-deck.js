// What this test covers
// ----------------------
// The Upper day (spec #96, ticket #98): the third day of the program.
//
//   - Settings' day toggle offers Anterior, Posterior and Upper.
//   - The Upper deck shows exactly its 18 movements, in Josh's order, with
//     none of the four leg movements.
//   - Anterior and Posterior keep exactly their 11 movements each, in their
//     order, once Upper exists beside them.
//
// To verify this test is real: drop 'upper-2' from PROGRAM_DAYS (the toggle
// assertion fails), or give Squats an 'upper-2' position in DEFAULT_EXERCISES
// (the Upper deck gains a leg card).

const path = require('path');
const { start } = require('../lib/server');
const { launch, attachConsole, waitForApp, selectDayType, readDayToggle } = require('../lib/browser');
const { readDeckNames } = require('../lib/deck');
const { seedPersonalApp } = require('../lib/state');
const { eq } = require('../lib/assert');

const PERSONAL_APP_ROOT = path.resolve(__dirname, '..', '..');

const ANTERIOR = [
    'Chest Flies', 'Low to High Flies', 'High to Low Flies', 'Chest Press',
    'Tricep Extensions', 'Lateral Raises', 'Overhead Tricep Extensions',
    'Lu Raises', 'JM Press', 'Leg Extensions', 'Squats',
];
const POSTERIOR = [
    'Recline Curls', 'Preacher Curls', 'Supinations', 'Sagittal Pulldowns',
    'Frontal Pulldowns', 'Ab Crunches', 'Kelso Shrugs', 'Reverse Wrist Curls',
    'Wrist Curls', 'Calf Raises', 'Stiff Legged Deadlift',
];
const UPPER = [
    'Recline Curls', 'Preacher Curls', 'Tricep Extensions', 'Lateral Raises',
    'Overhead Tricep Extensions', 'Chest Flies', 'Low to High Flies', 'High to Low Flies',
    'Chest Press', 'Supinations', 'Wrist Curls', 'Sagittal Pulldowns', 'Frontal Pulldowns',
    'Ab Crunches', 'Kelso Shrugs', 'Reverse Wrist Curls', 'Lu Raises', 'JM Press',
];
const LEGS = ['Leg Extensions', 'Squats', 'Stiff Legged Deadlift', 'Calf Raises'];

(async () => {
    const server = await start({ root: PERSONAL_APP_ROOT });
    const browser = await launch();
    try {
        const page = await browser.newPage();
        const errors = attachConsole(page);
        await page.goto(server.url + '/index.html', { waitUntil: 'networkidle0' });
        await seedPersonalApp(page, { workoutHistory: [] });
        await page.evaluate(() =>
            localStorage.setItem('gym-local:lastBackupReminder', String(Date.now())));
        await page.reload({ waitUntil: 'networkidle0' });
        await waitForApp(page);

        eq((await readDayToggle(page)).days, ['anterior-2', 'posterior-2', 'upper-2'],
            'Settings offers Anterior, Posterior and Upper');

        await selectDayType(page, 'upper-2');
        const upper = await readDeckNames(page);
        eq(upper, UPPER, 'the Upper deck is its 18 movements, in order');
        eq(upper.filter(n => LEGS.includes(n)), [], 'with no leg movements');

        await selectDayType(page, 'anterior-2');
        eq(await readDeckNames(page), ANTERIOR, 'Anterior keeps its movements and order');
        await selectDayType(page, 'posterior-2');
        eq(await readDeckNames(page), POSTERIOR, 'Posterior keeps its movements and order');

        eq(errors, [], 'no console errors');
        console.log('PASS: Upper has its 18 movements in order; Anterior and Posterior are unchanged.');
    } finally {
        await browser.close();
        await server.stop();
    }
})().catch(err => {
    console.error('FAIL:', err.message);
    if (err.stack) console.error(err.stack);
    process.exit(1);
});
