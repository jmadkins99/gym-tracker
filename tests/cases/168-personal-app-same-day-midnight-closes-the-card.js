// What this test covers
// ----------------------
// Crossing midnight resets the deck even when the day id does not change.
//
// Friday and Saturday are both Upper on the Schedule, so a tab left open
// overnight with a card open on Friday finds the same day on Saturday. The
// rollover used to stop there (the day switch returns early on an unchanged
// id), leaving yesterday's open panel and its timing anchor live: the first
// LOG of Saturday would then be timed from Friday evening.
//
//   1. Friday 20:00: open Chest Flies, well past card one (a start anchor is
//      stamped).
//   2. Move the clock past midnight and bring the tab back to the
//      foreground: still Upper, but the card is shut, the anchor gone and
//      the deck back on card one.
//
// To verify this test is real: drop `true` from the showDay(...) call in
// App.jsx's new-date effect. (2) fails on the anchor staying. Or delete
// setDeckIndex(0) from showDay: (2) fails on the deck position.

const path = require('path');
const { start } = require('../lib/server');
const { launch, attachConsole, waitForApp, readDayToggle, waitFor, setNow } = require('../lib/browser');
const { backgroundFor } = require('../lib/clock');
const { isRevealed, revealCard, startAnchors, readDeckNames, goToCard, activeName, deckPosition } = require('../lib/deck');
const { seedPersonalApp } = require('../lib/state');
const { eq, ok } = require('../lib/assert');

const ROOT = path.resolve(__dirname, '..', '..');
const NS = 'gym-local:';
const NOW = '2026-11-27T20:00:00-07:00';
const DAY_MS = 24 * 60 * 60 * 1000;

(async () => {
    const server = await start({ root: ROOT });
    const browser = await launch();
    try {
        const page = await browser.newPage();
        await setNow(page, NOW);
        const errors = attachConsole(page);
        await page.goto(server.url + '/index.html', { waitUntil: 'networkidle0' });
        await seedPersonalApp(page, { workoutHistory: [] });
        await page.evaluate((ns) => localStorage.setItem(ns + 'lastBackupReminder', String(Date.now())), NS);
        await page.reload({ waitUntil: 'networkidle0' });
        await waitForApp(page);

        // === 1. Friday evening, a card open ===============================
        eq((await readDayToggle(page)).active, 'upper-2', 'Friday is Upper');
        const names = await readDeckNames(page);
        // A card well into the deck, so that the reset to card one is visible.
        await goToCard(page, 'Chest Flies');
        await revealCard(page);
        ok(await isRevealed(page), 'Chest Flies is open');
        ok((await deckPosition(page)).startsWith('1 of') === false, 'and it is not card one');
        eq(Object.keys(await startAnchors(page, NS)).length, 1, 'with an anchor');

        // === 2. Past midnight, Saturday is Upper too ======================
        await backgroundFor(page, DAY_MS);
        await waitFor(page, 'yesterday\'s anchor to be dropped', (ns) => {
            const raw = JSON.parse(localStorage.getItem(ns + 'exerciseStartTimes') || 'null');
            return !raw || !raw.times || Object.keys(raw.times).length === 0;
        }, NS);
        eq((await readDayToggle(page)).active, 'upper-2', 'Saturday is still Upper');
        eq(await isRevealed(page), false, 'but yesterday\'s open card is shut');
        eq(await deckPosition(page), `1 of ${names.length}`, 'and the deck is back on card one');
        eq(await activeName(page), names[0], 'which is the first Upper card');

        eq(errors, [], 'no console errors');
        console.log('PASS: crossing midnight resets the deck on an unchanged day.');
    } finally {
        await browser.close();
        await server.stop();
    }
})().catch(err => {
    console.error('FAIL:', err.message);
    console.error(err);
    process.exit(1);
});
