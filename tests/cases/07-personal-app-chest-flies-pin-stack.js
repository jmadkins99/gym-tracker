// What this test covers
// ----------------------
// Chest Flies was reclassified from two-sided plate-loaded to plain pin-stack.
// The Weight Breakdown popover should now show the pin-stack format
// (no warmup rows at all), NOT the
// plate-loaded format ("Warmup Set #1 (NNN lbs - ~70%):" + per-plate lines).
//
// To verify this test is real: in js/config.js, change chest-flies's seeded
// loadType in DEFAULT_EXERCISES from 'pin' to 'plate-two-sided'. This test
// fails. Note it pins the SEED only — the user can change the setting in
// Settings > Manage Exercises, and case 58 is what covers that path.

const path = require('path');
const { start } = require('../lib/server');
const { launch, attachConsole, waitForApp, selectDayType } = require('../lib/browser');
const { readDeckCard } = require('../lib/deck');
const { seedPersonalApp, workoutEntry } = require('../lib/state');
const { eq, ok, contains } = require('../lib/assert');

const PERSONAL_APP_ROOT = path.resolve(__dirname, '..', '..');

(async () => {
    const server = await start({ root: PERSONAL_APP_ROOT });
    const browser = await launch();
    try {
        const page = await browser.newPage();
        const errors = attachConsole(page);
        await page.goto(server.url + '/index.html', { waitUntil: 'networkidle0' });

        // Seed a Chest Flies history so the input has a known weight.
        const workoutHistory = [
            workoutEntry({
                date: '2026-05-27T20:00:00Z', day: 1,
                exercises: [{ id: 'pecs-transverse-shoulder-adduction', name: 'Chest Flies', weight: '165', reps: '5' }],
            }),
        ];
        await seedPersonalApp(page, { workoutHistory });
        await page.reload({ waitUntil: 'networkidle0' });
        await waitForApp(page);
        await selectDayType(page, 'anterior-2');

        // The breakdown is no longer behind its own button: it is part of the
        // card's revealed face, so this navigates to Chest Flies and swipes up.
        const card = await readDeckCard(page, 'Chest Flies');
        const rows = card.breakdown;
        // A pin card shows no warmup rows; a plate-loaded card would show
        // "Warmup 1" / "Warmup 2" with per-side figures and plate lists.
        ok(card.hasWeightBreakdown, 'Chest Flies renders its breakdown panel (an absent one is not an empty one)');
        eq(rows, [], 'Chest Flies (pin-loaded, fits the stack) renders no breakdown rows at all');

        eq(errors, [], 'no console errors during load');

        console.log('PASS: Chest Flies renders pin-stack weight breakdown (not plate-loaded).');
    } finally {
        await browser.close();
        await server.stop();
    }
})().catch(err => {
    console.error('FAIL:', err.message);
    if (err.stack) console.error(err.stack);
    process.exit(1);
});
