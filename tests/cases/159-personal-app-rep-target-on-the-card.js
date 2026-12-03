// What this test covers
// ----------------------
// The Rep target on the revealed exercise card (spec #86, ticket #89): the
// number of reps Josh is chasing this session, shown large under the weight as
// "x N reps", with a "+1 rep" chip when it is one more than last time at the
// same weight (or the "+N lbs" chip when the weight goes up instead).
//
// What is asserted, through the card's own text, reps control and LOG:
//   - last 4 on the default 3-6 range opens at 5 with a "+1 rep" chip, and an
//     untouched LOG records 5;
//   - last at the max (6) opens at a heavier weight and the range's min (4),
//     with a "+N lbs" chip and no "+1 rep" chip;
//   - a failed set last time (3, one below the min) opens at 4 with a chip;
//   - no history opens at the min with no chip;
//   - a no-range exercise (PR increment 0) opens with last reps plus one in
//     its typed box, with a chip; with no history the box stays empty;
//   - a Dutch cable stack at its top with the max reached opens at the max with
//     no chip;
//   - a range changed in Settings since last session gives a target inside
//     the new range's start..max (never the dropdown's failed-set option),
//     with no chip, also when last + 1 equals the failed-set option (5 under
//     7-10 opens at 7);
//   - the large reps line follows the reps control when it is changed.
//
// To verify this test is real: in plateauLogic.js make getRepTarget return
// last reps (no plus one) and the 5, 4 and typed-box assertions fail.

const path = require('path');
const { start } = require('../lib/server');
const { launch, attachConsole, waitForApp, selectDayType, waitFor, setNow } = require('../lib/browser');
const { ACTIVE, readDeckCard, logCard } = require('../lib/deck');
const { seedPersonalApp, seedExerciseConfig, workoutEntry, ex } = require('../lib/state');
const { eq, ok } = require('../lib/assert');
const { daysAgo } = require('../lib/clock');

const ROOT = path.resolve(__dirname, '..', '..');
const NS = 'gym-local:';
const NOW = '2026-11-25T20:00:00-07:00';

const FLIES = 'pecs-transverse-shoulder-adduction';          // Chest Flies
const LOW_HIGH = 'pecs-shoulder-flexion';                    // Low to High Flies
const HIGH_LOW = 'pecs-shoulder-adduction';                  // High to Low Flies
const TRICEP = 'triceps-elbow-extension';                    // Tricep Extensions
const LATERAL = 'delts-shoulder-abduction-stop-at-90-degrees'; // Lateral Raises
const OVERHEAD = 'triceps-elbow-extension-with-shoulder-flexion'; // Overhead Tricep Extensions
const LU = 'delts-shoulder-abduction-above-90-degrees';      // Lu Raises
const JM = 'triceps-elbow-extension-during-shoulder-flexion'; // JM Press

const card = (page) => page.evaluate((sel) => {
    const slot = document.querySelector(sel);
    const line = slot.querySelector('.hero-reps');
    return {
        line: line ? line.textContent.replace(/\s+/g, ' ').trim() : null,
        chips: Array.from(slot.querySelectorAll('.hero-tag')).map(t => t.textContent.trim()),
    };
}, ACTIVE);

const setReps = async (page, value) => {
    await page.evaluate((sel, value) => {
        const s = document.querySelector(sel + ' [data-field="reps"]');
        Object.getOwnPropertyDescriptor(window.HTMLSelectElement.prototype, 'value').set.call(s, value);
        s.dispatchEvent(new Event('change', { bubbles: true }));
    }, ACTIVE, value);
    await waitFor(page, `the reps control to show ${value}`, (sel, value) =>
        document.querySelector(sel + ' [data-field="reps"]').value === value, ACTIVE, value);
};

(async () => {
    const server = await start({ root: ROOT });
    const browser = await launch();
    try {
        const page = await browser.newPage();
        await setNow(page, NOW);
        const errors = attachConsole(page);
        await page.goto(server.url + '/index.html', { waitUntil: 'networkidle0' });

        await seedPersonalApp(page, { workoutHistory: [workoutEntry({
            date: daysAgo(NOW, 7), day: 'anterior-2', exercises: [
                ex(FLIES, 'Chest Flies', '45', '4'),
                ex(LOW_HIGH, 'Low to High Flies', '100', '6'),
                ex(HIGH_LOW, 'High to Low Flies', '45', '3'),
                ex(TRICEP, 'Tricep Extensions', '30', '7'),
                ex(OVERHEAD, 'Overhead Tricep Extensions', '84.5', '6'),
                ex(LU, 'Lu Raises', '100', '5'),
                ex(JM, 'JM Press', '60', '5'),
            ],
        })] });
        await seedExerciseConfig(page, { overrides: {
            [TRICEP]: { increment: 0 },
            [LATERAL]: { increment: 0 },
            [OVERHEAD]: { increment: 2.5, cableStack: true },
            [LU]: { repMin: 8, repMax: 10 },
            [JM]: { repMin: 7, repMax: 10 },
        } });
        await page.reload({ waitUntil: 'networkidle0' });
        await waitForApp(page);
        await selectDayType(page, 'anterior-2');

        // Last plus one, and the line follows the control.
        let c = await readDeckCard(page, 'Chest Flies');
        eq([c.weightValue, c.repsValue], ['45', '5'], '45 x 4 opens at 45 x 5');
        eq(await card(page), { line: '× 5 reps', chips: ['+1 rep'] }, 'the line says 5 and the chip says +1 rep');
        ok(await logCard(page, { waitForAutoAdvance: false }), 'LOG saved the untouched card');
        const saved = await page.evaluate((ns) => JSON.parse(localStorage.getItem(ns + 'gymWorkoutHistory')), NS);
        eq(saved.find(w => !w.submitted).exercises.find(e => e.id === FLIES).reps, '5',
            'an untouched LOG records the target');

        // Top of the range: heavier weight, back to the min.
        c = await readDeckCard(page, 'Low to High Flies');
        ok(parseFloat(c.weightValue) > 100, 'at the max the weight goes up, got ' + c.weightValue);
        eq(c.repsValue, '4', 'and the reps drop to the range min');
        const up = await card(page);
        eq(up.line, '× 4 reps', 'the line says 4');
        ok(up.chips.length === 1 && /^\+[\d.]+ lbs$/.test(up.chips[0]), 'only the +N lbs chip shows: ' + up.chips);

        // Failed set last time.
        c = await readDeckCard(page, 'High to Low Flies');
        eq([c.weightValue, c.repsValue], ['45', '4'], 'a failed 3 opens at the min, same weight');
        eq((await card(page)).chips, ['+1 rep'], 'with a +1 rep chip');
        // The large line follows the control, and back.
        await setReps(page, '6');
        eq((await card(page)).line, '× 6 reps', 'the large line follows the reps control');
        await setReps(page, '4');
        eq((await card(page)).line, '× 4 reps', 'and follows it back');

        // No history.
        c = await readDeckCard(page, 'Chest Press');
        eq(c.repsValue, '4', 'no history opens at the min');
        eq(await card(page), { line: '× 4 reps', chips: [] }, 'with no chip');

        // No-range exercises: typed box.
        const typed = () => page.evaluate((sel) =>
            document.querySelector(sel + ' input[data-field="reps"]').value, ACTIVE);
        await readDeckCard(page, 'Tricep Extensions');
        eq(await typed(), '8', 'a no-range exercise opens at last reps plus one');
        eq((await card(page)).chips, ['+1 rep'], 'with a +1 rep chip');
        await readDeckCard(page, 'Lateral Raises');
        eq(await typed(), '', 'a no-range exercise with no history stays empty');
        eq((await card(page)).chips, [], 'with no chip');

        // Dutch cable stack at its top.
        c = await readDeckCard(page, 'Overhead Tricep Extensions');
        eq([c.weightValue, c.repsValue], ['84.5', '6'], 'cable stack top carries weight and the max');
        eq((await card(page)).chips, [], 'with no chip');

        // Range changed in Settings.
        c = await readDeckCard(page, 'Lu Raises');
        const options = await page.evaluate((sel) => Array.from(
            document.querySelector(sel + ' select[data-field="reps"]').options).map(o => o.value), ACTIVE);
        ok(options.includes(c.repsValue), 'the target ' + c.repsValue + ' is inside the new range ' + options);
        eq(c.repsValue, '8', 'last 5 under a new 8-10 range opens at 8, not the failed-set option 7');
        eq((await card(page)).chips, [], 'a clamped target gets no chip');

        // Boundary: last + 1 equals the failed-set option (7).
        c = await readDeckCard(page, 'JM Press');
        eq([c.weightValue, c.repsValue], ['60', '7'], 'last 5 under a new 7-10 range opens at 7, not 6');
        eq((await card(page)).chips, [], 'a clamped target gets no +1 rep chip');

        eq(errors, [], 'no console errors');
        console.log('PASS: the card shows the Rep target, its chip, and starts the reps control on it');
    } finally {
        await browser.close();
        await server.stop();
    }
})().catch(err => {
    console.error('FAIL:', err.message);
    if (err.stack) console.error(err.stack);
    process.exit(1);
});
