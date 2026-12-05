// What this test covers
// ----------------------
// Reordering is scoped to the day section it was made in (spec #96, ticket
// #98). Lu Raises and JM Press sit side by side on both Anterior (8th and
// 9th) and Upper (17th and 18th):
//
//   - Lu Raises down in Upper's section swaps them in Upper only; Anterior's
//     section and deck are unchanged, and the new order survives a reload.
//   - JM Press up in Anterior's section swaps them in Anterior only; Upper
//     keeps the order it was just given.
//
// To verify this test is real: have moveExercise write the position for every
// day the movement is on (not just `day`) and the "left alone" assertions fail.

const path = require('path');
const { start } = require('../lib/server');
const { launch, attachConsole, waitForApp, selectDayType, openManageExercises, closeSettings, tap, waitFor } = require('../lib/browser');
const { readDeckNames } = require('../lib/deck');
const { seedPersonalApp } = require('../lib/state');
const { eq } = require('../lib/assert');

const PERSONAL_APP_ROOT = path.resolve(__dirname, '..', '..');

const ANTERIOR_LEN = 11;
const POSTERIOR_LEN = 11;

async function leaveManage(page) {
    await tap(page, '.modal-btn', { text: /Back to Settings/ });
    await closeSettings(page);
}

const readRows = (page) => page.evaluate(() =>
    Array.from(document.querySelectorAll('.modal .exercise-row'))
        .map(el => el.querySelector('.exercise-row-name')?.textContent.trim()));
const sections = async (page) => {
    const rows = await readRows(page);
    return {
        anterior: rows.slice(0, ANTERIOR_LEN),
        upper: rows.slice(ANTERIOR_LEN + POSTERIOR_LEN),
    };
};

// Taps the arrow of a name's row in section `n` (0 Anterior, 1 Posterior, 2 Upper).
async function arrow(page, section, name, glyph) {
    const before = await readRows(page);
    await tap(page, await page.evaluateHandle((section, name, glyph, a, p) => {
        const start = [0, a, a + p][section];
        const rows = Array.from(document.querySelectorAll('.modal .exercise-row')).slice(start);
        const row = rows.find(r => r.querySelector('.exercise-row-name')?.textContent.trim() === name);
        return Array.from(row.querySelectorAll('button')).find(b => b.textContent.trim() === glyph);
    }, section, name, glyph, ANTERIOR_LEN, POSTERIOR_LEN));
    await waitFor(page, 'the list to reorder', (was) =>
        JSON.stringify(Array.from(document.querySelectorAll('.modal .exercise-row-name'))
            .map(e => e.textContent.trim())) !== was, JSON.stringify(before));
}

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

        await openManageExercises(page);
        const start0 = await sections(page);
        eq(start0.anterior.slice(7, 9), ['Lu Raises', 'JM Press'], 'Anterior starts with Lu Raises before JM Press');
        eq(start0.upper.slice(16), ['Lu Raises', 'JM Press'], 'and so does Upper');

        // === Upper's arrow moves Upper only =================================
        await arrow(page, 2, 'Lu Raises', '↓');
        let now = await sections(page);
        eq(now.upper.slice(16), ['JM Press', 'Lu Raises'], 'Upper: Lu Raises moved below JM Press');
        eq(now.anterior, start0.anterior, 'Anterior\'s section is unchanged');
        await leaveManage(page);
        await selectDayType(page, 'anterior-2');
        eq((await readDeckNames(page)).slice(7, 9), ['Lu Raises', 'JM Press'], 'and so is Anterior\'s deck');
        await selectDayType(page, 'upper-2');
        eq((await readDeckNames(page)).slice(16), ['JM Press', 'Lu Raises'], 'while Upper\'s deck follows');

        await page.reload({ waitUntil: 'networkidle0' });
        await waitForApp(page);
        await selectDayType(page, 'upper-2');
        eq((await readDeckNames(page)).slice(16), ['JM Press', 'Lu Raises'], 'the Upper order survives a reload');

        // === Anterior's arrow leaves Upper alone ============================
        await openManageExercises(page);
        await arrow(page, 0, 'JM Press', '↑');
        now = await sections(page);
        eq(now.anterior.slice(7, 9), ['JM Press', 'Lu Raises'], 'Anterior: JM Press moved above Lu Raises');
        eq(now.upper.slice(16), ['JM Press', 'Lu Raises'], 'Upper\'s section keeps the order Upper gave it');
        await leaveManage(page);
        await selectDayType(page, 'upper-2');
        eq((await readDeckNames(page)).slice(16), ['JM Press', 'Lu Raises'], 'and so does its deck');

        eq(errors, [], 'no console errors');
        console.log('PASS: a reorder changes the day section it was made in and no other.');
    } finally {
        await browser.close();
        await server.stop();
    }
})().catch(err => {
    console.error('FAIL:', err.message);
    if (err.stack) console.error(err.stack);
    process.exit(1);
});
