// What this test covers
// ----------------------
// A logged card says what actually happened (ticket #93). Log 5 reps on Chest
// Flies (default range 3-6, so last 4 opens at 5), then raise the range in
// Settings > Manage Exercises (through the real UI) to 8-10 while the workout is still open. Back on the card,
// the large "x N reps" line and the disabled reps dropdown must both show 5,
// even though 5 is no longer an offered option. Before the fix the dropdown
// fell back to its first option (8) and disagreed with the line.
//
// An unlogged card under the same new range still offers only 8-10 and
// defaults inside it (Lu Raises, never logged).
//
// To verify this test is real: in ExerciseCard.jsx stop adding the logged reps
// to the dropdown's options and the logged-card assertion fails.

const path = require('path');
const { start } = require('../lib/server');
const { launch, attachConsole, waitForApp, selectDayType, setNow, openManageExercises, closeSettings, tap, waitFor } = require('../lib/browser');
const { ACTIVE, readDeckCard, logCard } = require('../lib/deck');
const { seedPersonalApp, seedExerciseConfig, workoutEntry, ex } = require('../lib/state');
const { eq, ok } = require('../lib/assert');
const { daysAgo } = require('../lib/clock');

const ROOT = path.resolve(__dirname, '..', '..');
const NOW = '2026-11-25T20:00:00-07:00';
const FLIES = 'pecs-transverse-shoulder-adduction';          // Chest Flies
const LU = 'delts-shoulder-abduction-above-90-degrees';      // Lu Raises

const reps = (page) => page.evaluate((sel) => {
    const slot = document.querySelector(sel);
    const s = slot.querySelector('select[data-field="reps"]');
    return {
        line: slot.querySelector('.hero-reps').textContent.replace(/\s+/g, ' ').trim(),
        value: s.value,
        disabled: s.disabled,
        options: Array.from(s.options).map(o => o.value),
    };
}, ACTIVE);

// Native setter + change event: React ignores a plain `.value =` assignment.
async function choose(page, id, field, value) {
    await page.evaluate((id, field, value) => {
        const select = document.querySelector(
            `.exercise-row[data-exercise-id="${id}"] select[data-field="${field}"]`);
        Object.getOwnPropertyDescriptor(window.HTMLSelectElement.prototype, 'value').set.call(select, value);
        select.dispatchEvent(new Event('change', { bubbles: true }));
    }, id, field, value);
}

async function setRange(page, id, min, max) {
    const row = `.exercise-row[data-exercise-id="${id}"] button`;
    await tap(page, row, { text: 'Edit' });
    await waitFor(page, 'the rep range fields', (id) => !!document.querySelector(
        `.exercise-row[data-exercise-id="${id}"] select[data-field="repMin"]`), id);
    await choose(page, id, 'repMin', String(min));
    await choose(page, id, 'repMax', String(max));
    await tap(page, row, { text: 'Save' });
    await waitFor(page, 'the row to leave edit mode', (id) =>
        Array.from(document.querySelectorAll(`.exercise-row[data-exercise-id="${id}"] button`))
            .some(b => b.textContent.trim() === 'Edit'), id);
}

(async () => {
    const server = await start({ root: ROOT });
    const browser = await launch();
    try {
        const page = await browser.newPage();
        await setNow(page, NOW);
        const errors = attachConsole(page);
        await page.goto(server.url + '/index.html', { waitUntil: 'networkidle0' });
        await seedPersonalApp(page, { workoutHistory: [workoutEntry({
            date: daysAgo(NOW, 7), day: 'anterior-2', exercises: [ex(FLIES, 'Chest Flies', '45', '4')],
        })] });
        await seedExerciseConfig(page);
        await page.reload({ waitUntil: 'networkidle0' });
        await waitForApp(page);
        await selectDayType(page, 'anterior-2');

        await readDeckCard(page, 'Chest Flies');
        ok(await logCard(page, { waitForAutoAdvance: false }), 'LOG saved 5 reps');

        // Range raised in Settings while the workout is open, then back to the card.
        await openManageExercises(page);
        await setRange(page, FLIES, 8, 10);
        await setRange(page, LU, 8, 10);
        await tap(page, '.modal .modal-btn', { text: /Back to Settings/ });
        await closeSettings(page);

        await readDeckCard(page, 'Chest Flies');
        const logged = await reps(page);
        eq([logged.line, logged.value, logged.disabled], ['× 5 reps', '5', true],
            'the logged card shows 5 in both the line and the dropdown');
        // The Save took effect: the new 8-10 range (failed-set 7 included) is offered, with the
        // logged 5 added in front. A dropped edit would still offer the old 3-6.
        eq(logged.options, ['5', '7', '8', '9', '10'],
            'the saved 8-10 range reached the logged card, with the logged 5 added to it');

        await readDeckCard(page, 'Lu Raises');
        const open = await reps(page);
        eq(open.options, ['7', '8', '9', '10'], 'an unlogged card offers only its current range plus the failed-set option');
        ok(['8', '9', '10'].includes(open.value), 'and defaults inside 8-10, not on the failed-set option, got ' + open.value);

        eq(errors, [], 'no console errors');
        console.log('PASS: a logged card keeps its logged reps after a range change');
    } finally {
        await browser.close();
        await server.stop();
    }
})().catch(err => {
    console.error('FAIL:', err.message);
    if (err.stack) console.error(err.stack);
    process.exit(1);
});
