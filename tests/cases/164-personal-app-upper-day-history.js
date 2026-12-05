// What this test covers
// ----------------------
// How an Upper session reads back (spec #96, ticket #98):
//
//   - History labels it "Upper" and shows only Upper's 18 rows, in Upper's
//     order (not padded with the leg movements, nor in Anterior's order),
//     even though the session only stored a few rows.
//   - Editing it from History opens the same 18 rows in Upper's order, and
//     saving a changed weight writes it to the session.
//   - A session logged on Upper and submitted opens a "Upper Day Breakdown"
//     out of the 18 movements.
//   - An old Aug 2026 'upper' session still renders from its stored rows,
//     under the label it always had.
//
// To verify this test is real: make getWorkoutExerciseList (utils.js) ignore
// the session's day and the Upper card is padded with other days' rows; drop
// the 'upper-2' line from getWorkoutDayLabel and the label reads "Full Body".

const path = require('path');
const { start } = require('../lib/server');
const { launch, attachConsole, waitForApp, selectDayType, waitFor, tap, setNow } = require('../lib/browser');
const { bottomNav, setWeightAndOpen, logCard, submitDay } = require('../lib/deck');
const { seedPersonalApp, workoutEntry, ex } = require('../lib/state');
const { readHistoryCard, historyGoTo, HISTORY_EDIT } = require('../lib/history');
const { eq, ok } = require('../lib/assert');
const { daysAgo } = require('../lib/clock');

const ROOT = path.resolve(__dirname, '..', '..');
const NS = 'gym-local:';
const NOW = '2026-11-25T20:00:00-07:00';

const FLIES = 'pecs-transverse-shoulder-adduction';
const WRIST = 'forearm-wrist-flexion';
const SQUATS = 'quads-knee-extension-during-hip-flexion';

const UPPER = [
    'Recline Curls', 'Preacher Curls', 'Tricep Extensions', 'Lateral Raises',
    'Overhead Tricep Extensions', 'Chest Flies', 'Low to High Flies', 'High to Low Flies',
    'Chest Press', 'Supinations', 'Wrist Curls', 'Sagittal Pulldowns', 'Frontal Pulldowns',
    'Ab Crunches', 'Kelso Shrugs', 'Reverse Wrist Curls', 'Lu Raises', 'JM Press',
];

const upperSession = workoutEntry({
    date: daysAgo(NOW, 3), day: 'upper-2',
    exercises: [ex(WRIST, 'Wrist Curls', '30', '5'), ex(FLIES, 'Chest Flies', '45', '5')],
});
// The Aug 2026 Upper/Lower program's session: its own day id, its own rows.
const oldUpper = workoutEntry({
    date: daysAgo(NOW, 5), day: 'upper',
    exercises: [ex(FLIES, 'Chest Flies', '40', '5'), ex(SQUATS, 'Squats', '60', '5')],
});

(async () => {
    const server = await start({ root: ROOT });
    const browser = await launch();
    try {
        const page = await browser.newPage();
        await setNow(page, NOW);
        const errors = attachConsole(page);
        await page.goto(server.url + '/index.html', { waitUntil: 'networkidle0' });
        await seedPersonalApp(page, { workoutHistory: [upperSession, oldUpper] });
        await page.evaluate(() =>
            localStorage.setItem('gym-local:lastBackupReminder', String(Date.now())));
        await page.reload({ waitUntil: 'networkidle0' });
        await waitForApp(page);

        // === History ========================================================
        await bottomNav(page, 'History');
        let card = await readHistoryCard(page, upperSession.date);
        eq(card.label, 'Upper', 'History labels the session "Upper"');
        eq(card.rows.map(r => r.name), UPPER, 'with only Upper\'s 18 rows, in Upper\'s order');

        card = await readHistoryCard(page, oldUpper.date);
        eq(card.label, 'Upper', 'an old Upper/Lower session keeps its label');
        eq(card.rows.map(r => r.name), ['Chest Flies', 'Squats'], 'and renders from its stored rows');

        // === Edit ===========================================================
        await historyGoTo(page, upperSession.date);
        await tap(page, HISTORY_EDIT);
        await waitFor(page, 'the edit modal', () => !!document.querySelector('.modal [data-field="reps"]'));
        const names = await page.evaluate(() => Array.from(document.querySelectorAll('.modal > div'))
            .map(d => d.firstElementChild && d.firstElementChild.textContent.trim())
            .filter(n => n));
        eq(names.filter(n => UPPER.includes(n)), UPPER, 'the edit modal lists Upper\'s rows in Upper\'s order');
        await page.evaluate(() => {
            const block = Array.from(document.querySelectorAll('.modal > div')).find(d =>
                d.firstElementChild && d.firstElementChild.textContent.trim() === 'Chest Flies');
            const input = block.querySelector('input[type="number"]:not([data-field])');
            Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set.call(input, '47.5');
            input.dispatchEvent(new Event('input', { bubbles: true }));
        });
        await tap(page, '.modal-btn.primary');
        await waitFor(page, 'the edit modal to close', () => !document.querySelector('.modal'));
        const stored = await page.evaluate((ns) => JSON.parse(localStorage.getItem(ns + 'gymWorkoutHistory')), NS);
        const edited = stored.find(w => w.day === 'upper-2');
        eq(edited.exercises.find(e => e.id === FLIES).weight, '47.5', 'the edit is saved on the Upper session');

        // === Day Breakdown ==================================================
        await bottomNav(page, 'Workout');
        await selectDayType(page, 'upper-2');
        await setWeightAndOpen(page, 'Chest Flies', 50);
        ok(await logCard(page), 'logged Chest Flies on Upper');
        ok(await submitDay(page), 'pressed Submit Day');
        await page.waitForSelector('[data-pr-count]', { timeout: 8000 });
        const modal = await page.evaluate(() => {
            const m = document.querySelector('[data-pr-count]').closest('.modal');
            const completed = /Exercises Completed\s*(\d+)\s*\/\s*(\d+)/.exec(m.innerText);
            return { title: m.querySelector('.modal-title').textContent.trim(), total: completed && completed[2] };
        });
        eq(modal.title, 'Upper Day Breakdown', 'the Day Breakdown is "Upper"');
        eq(modal.total, '18', 'out of Upper\'s 18');

        eq(errors, [], 'no console errors');
        console.log('PASS: an Upper session reads, edits and breaks down as Upper; an old upper session is unchanged.');
    } finally {
        await browser.close();
        await server.stop();
    }
})().catch(err => {
    console.error('FAIL:', err.message);
    if (err.stack) console.error(err.stack);
    process.exit(1);
});
