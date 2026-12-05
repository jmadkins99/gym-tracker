// What this test covers
// ----------------------
// The exercise card's "Last:" line, its Rep target and its weight suggestion
// all read ONE session (#92).
//
// A newer session can hold an entry with reps but no usable weight (blank or
// "NA"). The weight suggestion (getSimplePR) has always skipped such an entry
// and worked from the older complete one, while "Last:" and the Rep target
// took the newer one, so the card paired one session's reps with a weight bump
// earned in another. The card now reads the newest COMPLETE entry (reps and
// weight both usable) for all three.
//
//   1. Older complete entry at the top of the rep range, newer reps-only
//      entry: "Last:" shows the older entry, the weight box holds the bumped
//      weight (marked as a suggestion) and the reps control is on the range's
//      start, not the newer entry's reps + 1.
//   2. Same with a newer "NA" weight, and with no bump earned (Rep target +1).
//   3. History stored oldest-first reads the same sessions as newest-first.
//   4. Ordinary history (complete entries only) is unchanged: the newest one.
//
// To verify this test is real: in App.jsx's getPreviousWorkout, make the
// standard branch accept any entry with reps (drop the weight requirement).
// (1) and (2) fail on the "Last:" line. Sort the candidates by array order
// again (drop the sort in getPreviousWorkout and in getPreviousCompleteExercise's
// caller): (4) fails. Take the first match in array order in getPreviousCompleteExercise
// (drop its sort): (4b) fails on weight, Rep target and chip. Drop the future-date skip
// in getPreviousWorkout: (5) fails.

const path = require('path');
const { start } = require('../lib/server');
const { launch, attachConsole, waitForApp, setNow } = require('../lib/browser');
const { ACTIVE, readDeckCard } = require('../lib/deck');
const { seedPersonalApp, workoutEntry } = require('../lib/state');
const { eq } = require('../lib/assert');
const { daysAgo } = require('../lib/clock');

const ROOT = path.resolve(__dirname, '..', '..');
// A Monday, 20:00 Phoenix: the Schedule opens on Anterior, which has Lateral Raises.
const NOW = '2026-11-23T20:00:00-07:00';
const LATERAL = 'delts-shoulder-abduction-stop-at-90-degrees';

const entry = (daysBack, weight, reps) => workoutEntry({
    date: daysAgo(NOW, daysBack), day: 'anterior-2',
    exercises: [{ id: LATERAL, name: 'Lateral Raises', weight, reps }],
});

async function readCard(page, history) {
    await seedPersonalApp(page, { workoutHistory: history });
    await page.reload({ waitUntil: 'networkidle0' });
    await waitForApp(page);
    const card = await readDeckCard(page, 'Lateral Raises');
    const suggested = await page.evaluate((sel) =>
        !!document.querySelector(sel + ' [data-suggested="true"]'), ACTIVE);
    return { last: card.last, weight: card.weightValue, reps: card.repsValue, suggested };
}

(async () => {
    const server = await start({ root: ROOT });
    const browser = await launch();
    try {
        const page = await browser.newPage();
        const errors = attachConsole(page);
        await setNow(page, NOW);
        await page.goto(server.url + '/index.html', { waitUntil: 'networkidle0' });
        const range = await page.evaluate((id) => getStandardRepRange(id), LATERAL);

        const top = String(range.max);
        const bumped = (await readCard(page, [entry(3, '130', top)])).weight;
        eq(Number(bumped) > 130, true, 'the top of the range earns a weight bump (' + bumped + ')');
        // The Rep target when the weight goes up is the range's start (one above its min, the failed-set bottom),
        // taken from the seeded range, not read back from the card.
        const start0 = String(range.min + 1);

        const want = { last: 'Last: 130lbs × ' + top, weight: bumped, reps: start0, suggested: true };

        eq(await readCard(page, [entry(1, '', '3'), entry(3, '130', top)]), want,
            '1. a newer blank-weight entry does not pair its reps with the older weight bump');
        eq(await readCard(page, [entry(1, 'NA', '3'), entry(3, '130', top)]), want,
            '2. nor does a newer NA-weight entry');

        // No bump earned: the Rep target is the older entry's reps + 1, not the newer's.
        const mid = String(range.max - 1);
        eq(await readCard(page, [entry(1, '', '2'), entry(3, '130', mid)]),
            { last: 'Last: 130lbs × ' + mid, weight: '130', reps: top, suggested: true },
            '1b. with no bump earned, the Rep target is the older entry reps + 1');

        // History stored oldest-first (an imported backup): same session read.
        eq(await readCard(page, [entry(3, '130', top), entry(1, '', '3')]), want,
            '4. oldest-first history: Last, Rep target and weight still read the newest complete session');
        // Two complete rows, oldest-first: the older one tops the range (a bump), the newer
        // does not. Every part of the card must follow the newer one.
        eq(await readCard(page, [entry(3, '130', top), entry(1, '120', '3')]),
            { last: 'Last: 120lbs × 3', weight: '120', reps: String(Math.max(range.min + 1, 4)), suggested: true },
            '4b. oldest-first complete entries: Last, weight, Rep target and chip all follow the newest by date');

        // A future-dated reps-only row (no complete entry anywhere) is not "previous".
        const futureWant = await readCard(page, [entry(1, '', '2')]);
        eq(await readCard(page, [entry(1, '', '2'), entry(-1, '', '5')]), futureWant,
            '5. oldest-first with a future-dated reps-only row: the card reads yesterday, not tomorrow');

        const plain = await readCard(page, [entry(1, '120', '3'), entry(3, '130', top)]);
        eq(plain.last, 'Last: 120lbs × 3', '3. complete entries: the newest one is "Last:"');
        eq(plain.weight, '120', 'at its own weight');

        eq(errors, [], 'no console errors');
        console.log('PASS: Last, Rep target and weight suggestion read one session.');
    } finally {
        await browser.close();
        await server.stop();
    }
})().catch(err => {
    console.error('FAIL:', err.message);
    process.exit(1);
});
