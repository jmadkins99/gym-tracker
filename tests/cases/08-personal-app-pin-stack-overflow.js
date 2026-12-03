// What this test covers
// ----------------------
// Since v25 (Oct 2026) nothing is capped by default: every movement took a new
// id with the Gympin off, and PIN_STACK_CAPS is empty. So this case switches
// the Gympin on for Calf Raises itself, at 405, through the saved config the
// way the Settings form does. The history below is about the retired ids.
//
// The pin-stack OVERFLOW path: a capped stack renders "Pin: <max> lbs" plus
// the largest plate combination that fits the excess (rounded DOWN).
//
// This case has been handed down twice. It first ran against Cable Wrist Curls
// at a 97.5 cap; in Aug 2026 the user moved to a different cable machine far
// from its ceiling and it moved onto Leg Press at a 390 cap. Leg Press then
// went back to two-side plate-loaded, taking its cap with it, which left Calf
// Raises (`calf-raise`, cap 405) as the program's only capped stack for a
// while. Sep 2026 added two more — Back Extensions at 260, covered by case 26,
// and Lateral Raises at 100, which is ~3x its working weight and so has no
// overflow to render yet. Calf Raises is still the subject here because its
// history seeds a weight that clears the cap by 95 lbs, which is what makes the
// plate arithmetic below worth asserting. If it is ever retired or uncapped,
// this coverage needs a new home rather than deletion.
//
// Calf Raises seeded at 500 lbs (cap 405): pin cards show no warmup rows, so
// the breakdown is the top set alone, 500 → overflow → 405 pin + 45 + 45 + 5
// = 500 lbs.
//
// Top set is shown only in overflow mode (otherwise redundant with the
// Weight (lbs) input field) — which is what the uncapped half of this test
// asserts the absence of. Both subjects are on Posterior now, so the case
// selects the day once and stays there; it used to hop the toggle when the
// control lived on Anterior.
//
// To verify this test is real: in js/config.js, delete the 'calf-raise' entry
// from PIN_STACK_CAPS. Top Set and the "pin 405" rows disappear and the
// test fails. Since Sep 2026 that table is the SEED for a per-exercise Gympin
// setting (on/off plus the stack's top weight, in Settings > Manage
// Exercises) rather than the authority, so this case renders the seed on a
// fresh install; 128 renders a ceiling typed into the form instead.

const path = require('path');
const { start } = require('../lib/server');
const { launch, attachConsole, waitForApp, selectDayType, waitFor } = require('../lib/browser');
const { ACTIVE, goToCard, revealCard, isRevealed } = require('../lib/deck');
const { seedPersonalApp, seedExerciseConfig, workoutEntry } = require('../lib/state');
const { eq, ok, contains } = require('../lib/assert');

const PERSONAL_APP_ROOT = path.resolve(__dirname, '..', '..');

// The breakdown is no longer behind a button: it is part of the card's revealed
// face, so "clicking" it means navigating to the card and swiping up.
async function clickBreakdown(page, exerciseName) {
    await goToCard(page, exerciseName);
    await revealCard(page);
    return isRevealed(page);
}

// The card's breakdown, as one string per row: "TOP SET | 500 lbs | pin 405 · 45 × 2, 5".
// Read straight off the open card rather than through readDeckCard, which
// walks the deck from card 1 and reopens the card, so a wait here would guard
// a render other than the one read.
async function readCard(page, exerciseName) {
    await goToCard(page, exerciseName);
    await revealCard(page);
    // Wait for the breakdown container, not its rows: an uncapped pin card
    // renders the container with no rows at all.
    await waitFor(page, `the ${exerciseName} breakdown`,
        (sel) => !!document.querySelector(sel + ' .breakdown'), ACTIVE);
    return page.evaluate((sel) => Array.from(document.querySelectorAll(sel + ' .breakdown-row'))
        .map((r) => r.innerText.split('\n').join(' | ')).join(' ~ '), ACTIVE);
}

(async () => {
    // Gympin is shelved behind GYMPIN_ENABLED (Nov 2026); serve it switched on.
    const server = await start({ root: PERSONAL_APP_ROOT, flags: { GYMPIN_ENABLED: true } });
    const browser = await launch();
    try {
        const page = await browser.newPage();
        const errors = attachConsole(page);
        await page.goto(server.url + '/index.html', { waitUntil: 'networkidle0' });

        // Seed Calf Raises at 500 lbs — over the 405 pin cap, so the top set
        // overflows. Frontal Pulldowns is seeded at 115 as the uncapped control: an uncapped stack must render
        // plain pin positions at any weight, so the contrast is what proves the
        // overflow rows above come from the CAP rather than from the weight.
        const workoutHistory = [
            workoutEntry({
                date: '2026-05-27T20:00:00Z', day: 1,
                exercises: [
                    { id: 'calves-ankle-extension', name: 'Calf Raises', weight: '500', reps: '5' },
                    { id: 'lats-frontal-shoulder-adduction', name: 'Frontal Pulldowns', weight: '115', reps: '5' },
                ],
            }),
        ];
        await seedPersonalApp(page, { workoutHistory });
        await seedExerciseConfig(page, {
            overrides: { 'calves-ankle-extension': { gympin: true, stackMax: 405 } },
        });
        await page.reload({ waitUntil: 'networkidle0' });
        await waitForApp(page);
        await selectDayType(page, 'posterior-2');

        // --- Capped stack: Calf Raises at 500 over a 405 cap ---
        const clickedCalf = await clickBreakdown(page, 'Calf Raises');
        ok(clickedCalf, 'Calf Raises card has a Weight Breakdown button');

        const calfRaises = await readCard(page, 'Calf Raises');

        ok(/top set/i.test(calfRaises), 'the overflowing card renders a Top Set row (innerText uppercases it)');

        // Pin cards drop their warmup rows: no Warmup label, no 350 or 450.
        ok(!/warmup/i.test(calfRaises), 'a pin-loaded card shows no Warmup rows');

        // Top set 500 → overflow. Excess 95 = 45 + 45 + 5.
        contains(calfRaises, '500 lbs',
            'top set shown at 500 (overflow mode triggers top-set display)');

        // The top-set row names the pin at its cap: "pin 405 · 45 × 2, 5".
        const pinCount = (calfRaises.match(/pin 405/g) || []).length;
        eq(pinCount, 1, 'exactly one "pin 405" row: the top set');

        ok(/45 × 2/.test(calfRaises), 'the top set needs two 45s, so it says so explicitly');
        // The top set's 5 lb plate gets no regex of its own: each plate line is
        // its own div, so textContent runs them together as "45s - 25s - 1" and
        // any pattern for the 5 either collides with the 45 line's count or
        // depends on that concatenation. It is already covered exactly — the
        // rendered total is computed as pin + plate total, so a dropped 5 would
        // print "495 lbs" and fail the 500 assertion above.

        // A stack has no per-side split, so the excess is one pile — the
        // plate-loaded branch must stay unreachable for a pin-stack id.
        ok(!/\/side/.test(calfRaises),
            'overflow plates render as a single pile, never "Per side"');

        // --- Un-capped stack: Frontal Pulldowns must NOT overflow at 115 ---
        // This half ran against Cable Wrist Curls for as long as that movement
        // existed — first at its 97.5 cap, then as the proof the cap was really
        // gone — then moved to Hip Adduction when the wrist pair left the
        // program in Sep 2026, and to Frontal Pulldowns when v28 (Nov 2026)
        // retired Hip Adduction. Any uncapped stack on this day serves: what is
        // being pinned is that a stack with no PIN_STACK_CAPS entry never
        // renders the overflow shape, however heavy the set.

        const clickedControl = await clickBreakdown(page, 'Frontal Pulldowns');
        ok(clickedControl, 'Frontal Pulldowns card has a Weight Breakdown button');

        const cable = await readCard(page, 'Frontal Pulldowns');

        ok(!/pin \d/.test(cable),
            'Frontal Pulldowns (uncapped) renders no pin-at-max overflow row at 115');
        // innerText uppercases the label (CSS text-transform), so match case-insensitively.
        ok(!/top set/i.test(cable),
            'Frontal Pulldowns shows no Top Set row (top set is overflow-only)');

        ok(!/warmup/i.test(cable), 'Frontal Pulldowns shows no Warmup rows either');

        eq(errors, [], 'no console errors during load');
        console.log('PASS: Calf Raises renders pin+plate overflow at 500 over a 405 cap; an uncapped stack never overflows.');
    } finally {
        await browser.close();
        await server.stop();
    }
})().catch(err => {
    console.error('FAIL:', err.message);
    if (err.stack) console.error(err.stack);
    process.exit(1);
});
