// What this test covers
// ----------------------
// The progression hints on the revealed exercise card follow the suggestion
// (spec #86, ticket #90). A "+1 rep" target highlights the reps box, a
// weight-up suggestion highlights the weight box, and the chip says which.
// Each highlighted box carries data-suggested="true"; the chip is
// .hero-tag.up. The test reads those markers, never a computed colour.
//
// What is asserted:
//   - last 45 x 4: reps box marked, weight box not, "+1 rep" chip;
//   - last at the range max: weight box marked, reps box not, "+N lbs" chip;
//   - the markers and chip stay after the reps control changes and after LOG
//     (both the +1 rep card and the weight-up card);
//   - editing the weight box away from the suggested weight hides the chip
//     and both markers; editing it back restores them (both cases above);
//   - a card logged at an edited weight shows none of them, also after a
//     reload, while ones logged at the suggested weight keep them, weight-up included.
//
// To verify this test is real: in ExerciseCard.jsx make the "hints match the
// weight" check always true and the edited-weight assertions fail.

const path = require('path');
const { start } = require('../lib/server');
const { launch, attachConsole, waitForApp, selectDayType, waitFor, setNow } = require('../lib/browser');
const { ACTIVE, readDeckCard, logCard } = require('../lib/deck');
const { seedPersonalApp, workoutEntry, ex } = require('../lib/state');
const { eq, ok } = require('../lib/assert');
const { daysAgo } = require('../lib/clock');

const ROOT = path.resolve(__dirname, '..', '..');
const NOW = '2026-11-25T20:00:00-07:00';

const FLIES = 'pecs-transverse-shoulder-adduction';          // Chest Flies
const LOW_HIGH = 'pecs-shoulder-flexion';                    // Low to High Flies
const HIGH_LOW = 'pecs-shoulder-adduction';                  // High to Low Flies

const marks = (page) => page.evaluate((sel) => {
    const slot = document.querySelector(sel);
    const marked = (field) => {
        const box = slot.querySelector('[data-field="' + field + '"]');
        return !!box && box.getAttribute('data-suggested') === 'true';
    };
    return {
        weight: marked('weight'),
        reps: marked('reps'),
        chips: Array.from(slot.querySelectorAll('.hero-tag.up')).map(t => t.textContent.trim().replace(/^\+[\d.]+ lbs$/, '+N lbs')),
    };
}, ACTIVE);

const setField = async (page, field, value) => {
    await page.evaluate((sel, field, value) => {
        const el = document.querySelector(sel + ' [data-field="' + field + '"]');
        const proto = el.tagName === 'SELECT' ? window.HTMLSelectElement.prototype : window.HTMLInputElement.prototype;
        Object.getOwnPropertyDescriptor(proto, 'value').set.call(el, value);
        el.dispatchEvent(new Event(el.tagName === 'SELECT' ? 'change' : 'input', { bubbles: true }));
    }, ACTIVE, field, value);
    await waitFor(page, `${field} to show ${value}`, (sel, field, value) =>
        document.querySelector(sel + ' [data-field="' + field + '"]').value === value, ACTIVE, field, value);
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
            ],
        })] });
        await page.reload({ waitUntil: 'networkidle0' });
        await waitForApp(page);
        await selectDayType(page, 'anterior-2');

        const none = { weight: false, reps: false, chips: [] };
        const repsUp = { weight: false, reps: true, chips: ['+1 rep'] };

        // +1 rep: the reps box.
        await readDeckCard(page, 'Chest Flies');
        eq(await marks(page), repsUp, 'a +1 rep target marks the reps box');
        await setField(page, 'reps', '6');
        eq(await marks(page), repsUp, 'still marked after the reps control changes');
        await setField(page, 'weight', '50');
        eq(await marks(page), none, 'a different weight hides the chip and the marker');
        await setField(page, 'weight', '45');
        eq(await marks(page), repsUp, 'the suggested weight brings them back');
        ok(await logCard(page, { waitForAutoAdvance: false }), 'LOG saved the card');
        eq(await marks(page), repsUp, 'still marked after LOG at the suggested weight');

        // Weight up: the weight box.
        const lbs = { weight: true, reps: false, chips: ['+N lbs'] };
        const c = await readDeckCard(page, 'Low to High Flies');
        eq(await marks(page), lbs, 'a weight-up suggestion marks the weight box');
        await setField(page, 'reps', '5');
        eq(await marks(page), lbs, 'still marked after the reps control changes');
        await setField(page, 'weight', '100');
        eq(await marks(page), none, 'a different weight hides the chip and the marker');
        await setField(page, 'weight', c.weightValue);
        eq(await marks(page), lbs, 'the suggested weight brings them back');
        ok(await logCard(page, { waitForAutoAdvance: false }), 'LOG saved the weight-up card');
        eq(await marks(page), lbs, 'still marked after LOG at the suggested weight');

        // Logged at an edited weight: nothing, also after a reload.
        await readDeckCard(page, 'High to Low Flies');
        eq(await marks(page), repsUp, 'a failed set opens with the +1 rep marker');
        await setField(page, 'weight', '50');
        ok(await logCard(page, { waitForAutoAdvance: false }), 'LOG saved the card');
        eq(await marks(page), none, 'logged at an edited weight shows nothing');
        await page.reload({ waitUntil: 'networkidle0' });
        await waitForApp(page);
        await selectDayType(page, 'anterior-2');
        await readDeckCard(page, 'High to Low Flies');
        eq(await marks(page), none, 'and shows nothing after a reload');
        await readDeckCard(page, 'Chest Flies');
        eq(await marks(page), repsUp, 'while the card logged at the suggested weight keeps them');
        await readDeckCard(page, 'Low to High Flies');
        eq(await marks(page), lbs, 'and the weight-up card keeps its chip and weight marker after a reload');

        eq(errors, [], 'no console errors');
        console.log('PASS: suggestion highlights follow the suggestion and hide on an edited weight');
    } finally {
        await browser.close();
        await server.stop();
    }
})().catch(err => {
    console.error('FAIL:', err.message);
    if (err.stack) console.error(err.stack);
    process.exit(1);
});
