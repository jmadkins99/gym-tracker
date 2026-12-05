// What this test covers
// ----------------------
// Restoring the open card after a reload never changes the active day.
//
// The deck is put back on a reload from the start anchor alone, and a
// movement can sit on two days (Chest Flies is on Anterior and Upper). The
// restore used to take the movement's FIRST day, so before the first LOG of
// the day an open Chest Flies card on Upper came back on Anterior, overriding
// the Schedule or a pick. The day is chosen first (lock, pick, Schedule) and
// the restore may only open a card that is on it.
//
//   1. Friday (Schedule: Upper), Chest Flies open on Upper, reload: still on
//      Upper, and Chest Flies is still the open card.
//   2. A pick of Posterior today and a leftover Chest Flies anchor (the card
//      is not on Posterior), reload: still on Posterior and nothing opens.
//
// To verify this test is real: in App.jsx's restoreOpenCard, restore the old
// day rule (`getMovementDays(exercise)[0]` and setActiveDayType(restoreDay)).
// (1) fails on the day.

const path = require('path');
const { start } = require('../lib/server');
const { launch, attachConsole, waitForApp, readDayToggle, setNow } = require('../lib/browser');
const { activeName, isRevealed, revealCard, goToCard, startAnchors } = require('../lib/deck');
const { seedPersonalApp } = require('../lib/state');
const { eq, ok } = require('../lib/assert');

const ROOT = path.resolve(__dirname, '..', '..');
const NS = 'gym-local:';
// A Friday evening, 20:00 Phoenix: the Schedule says Upper.
const NOW = '2026-11-27T20:00:00-07:00';
const FLIES = 'pecs-transverse-shoulder-adduction';

const reload = async (page) => {
    await page.reload({ waitUntil: 'networkidle0' });
    await waitForApp(page);
};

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
        await reload(page);

        // === 1. Chest Flies open on Upper, reload =========================
        eq((await readDayToggle(page)).active, 'upper-2', 'on a Friday the app opens on Upper');
        await goToCard(page, 'Chest Flies');
        await revealCard(page);
        ok(await isRevealed(page), 'Chest Flies is open');
        ok((await startAnchors(page, NS))[FLIES], 'and anchored');
        await reload(page);
        eq((await readDayToggle(page)).active, 'upper-2', 'after the reload the deck is still on Upper');
        eq(await activeName(page), 'Chest Flies', 'with Chest Flies the open card');
        ok(await isRevealed(page), 'still open');

        // === 2. A card that is not on the picked day ======================
        const date = await page.evaluate(() => new Date().toDateString());
        await page.evaluate((ns, date, id) => {
            localStorage.setItem(ns + 'dayPick', JSON.stringify({ date, day: 'posterior-2' }));
            localStorage.setItem(ns + 'exerciseStartTimes', JSON.stringify({
                date, times: { [id]: new Date().toISOString() },
            }));
        }, NS, date, FLIES);
        await reload(page);
        eq((await readDayToggle(page)).active, 'posterior-2', 'a pick of Posterior stands');
        eq(await isRevealed(page), false, 'and a card that is not on Posterior opens nothing');

        eq(errors, [], 'no console errors');
        console.log('PASS: restoring the open card never changes the day.');
    } finally {
        await browser.close();
        await server.stop();
    }
})().catch(err => {
    console.error('FAIL:', err.message);
    console.error(err);
    process.exit(1);
});
