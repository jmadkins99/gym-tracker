// What this test covers
// ----------------------
// History as a swipe deck of History cards (#38): one card per calendar date,
// from the date of the first session ever logged through today.
//
//   (0) With no sessions at all, the deck is a single History card for today, a rest day.
//   (1) It opens on the newest session's date (24 Nov), not on today (25 Nov),
//       so a day with nothing logged does not open on a History card for a rest day. › goes
//       forward to today's rest day: the date and "No workout", with no day
//       label, total or Edit gear, and the forward controls are disabled.
//   (2) ‹ and › move one date; a session's card shows its full date and day
//       label ("Posterior"), and no "Day N" counter.
//   (3) "← Week" and "Week →" move exactly 7 calendar dates, and a jump that
//       would pass the first date stops on it; at either end the buttons that
//       point off the deck are disabled.
//   (4) A horizontal swipe moves one date each way; a vertical drag does not
//       move the deck.
//   (5) A timed past card shows its total after the day label and each row's
//       time; its Edit gear opens that session's Edit modal.
//   (6) Tapping the History tab, from Workout or from History itself, puts the
//       deck back on the newest session's date.
//   (7) When the date rolls over with History open, the deck gains the new
//       today at the end and stays on the card being read.
//
// The clock starts at Wed 25 Nov 2026, 20:00 in the harness's Phoenix time
// zone (already the 26th in UTC, so a UTC day comparison would go wrong), and
// can be pushed forward by the case, as in case 145.

const path = require('path');
const { start } = require('../lib/server');
const { launch, attachConsole, waitForApp, tap, waitFor, resizeTo } = require('../lib/browser');
const { bottomNav, swipe } = require('../lib/deck');
const { seedPersonalApp, workoutEntry } = require('../lib/state');
const { HISTORY_EDIT, shownDate, footDisabled, historyPress, historyGoTo, readHistoryCard,
    waitForShown, waitForFootEnabled, scrollHistoryCard } = require('../lib/history');
const { eq, ok } = require('../lib/assert');

const PERSONAL_APP_ROOT = path.resolve(__dirname, '..', '..');
const NS = 'gym-local:';
const START = Date.parse('2026-11-25T20:00:00-07:00');
const DAY_MS = 24 * 60 * 60 * 1000;

const CURLS = 'biceps-elbow-flexion-with-shoulder-extension';
const FLIES = 'pecs-transverse-shoulder-adduction';

function history() {
    return [
        // The newest session on or before today, late in the evening: 25 Nov
        // 03:00 in UTC, so a UTC comparison would call it the 25th. Listed
        // out of order, so the last array entry is not the newest.
        workoutEntry({ date: '2026-11-24T20:00:00-07:00', day: 'posterior-2',
            exercises: [{ id: CURLS, weight: '105', reps: '6' }] }),
        // The first session ever logged: the deck's first card.
        workoutEntry({ date: '2026-11-02T09:00:00-07:00', day: 'posterior-2',
            exercises: [{ id: CURLS, weight: '100', reps: '6' }] }),
        // Carries startedAt and loggedAt, so its card shows times.
        workoutEntry({ date: '2026-11-18T09:00:00-07:00', day: 'anterior-2',
            exercises: [{ id: FLIES, weight: '80', reps: '7',
                startedAt: '2026-11-18T09:00:00-07:00', loggedAt: '2026-11-18T09:04:00-07:00' }] }),
        // Dated after today (an import, say): never the opening date.
        workoutEntry({ date: '2026-11-30T09:00:00-07:00', day: 'anterior-2',
            exercises: [{ id: FLIES, weight: '90', reps: '5' }] }),
    ];
}

// Each timed row's time, keyed by its exercise id.
const timesOf = (card) => Object.fromEntries(card.rows.filter((r) => r.time !== null).map((r) => [r.id, r.time]));

const disabled = async (page) => ({
    back: await footDisabled(page, 'back'), prev: await footDisabled(page, 'prev'),
    next: await footDisabled(page, 'next'), forward: await footDisabled(page, 'forward'),
});

async function setVisibility(page, state) {
    await page.evaluate((s) => {
        Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => s });
        document.dispatchEvent(new Event('visibilitychange'));
    }, state);
}

(async () => {
    const server = await start({ root: PERSONAL_APP_ROOT });
    const browser = await launch();
    try {
        const page = await browser.newPage();
        const errors = attachConsole(page);
        await page.evaluateOnNewDocument((startMs) => {
            const RealDate = Date;
            let offset = startMs - RealDate.now();
            class ShiftedDate extends RealDate {
                constructor(...args) {
                    if (args.length === 0) super(RealDate.now() + offset);
                    else super(...args);
                }
                static now() { return RealDate.now() + offset; }
            }
            window.Date = ShiftedDate;
            window.__advanceClock = (ms) => { offset += ms; };
        }, START);

        await page.goto(server.url + '/index.html', { waitUntil: 'networkidle0' });

        // === (0) No sessions at all: one History card, today, a rest day ===
        await seedPersonalApp(page, { workoutHistory: [] });
        await page.evaluate((ns) => localStorage.setItem(ns + 'lastBackupReminder', String(Date.now())), NS);
        await page.reload({ waitUntil: 'networkidle0' });
        await waitForApp(page);
        await bottomNav(page, 'History');
        eq(await shownDate(page), '2026-11-25', 'with no sessions History is today');
        const empty = await readHistoryCard(page);
        eq(empty.restText, 'No workout', 'a rest day');
        eq(empty.buttons, 0, 'with no buttons');
        eq(await disabled(page), { back: true, prev: true, next: true, forward: true },
            'and the only card, so every footer button is disabled');

        await seedPersonalApp(page, { workoutHistory: history() });
        await page.evaluate((ns) => localStorage.setItem(ns + 'lastBackupReminder', String(Date.now())), NS);
        await page.reload({ waitUntil: 'networkidle0' });
        await waitForApp(page);

        // === (1) Opens on the newest session; › reaches today's rest day ====
        await bottomNav(page, 'History');
        eq(await shownDate(page), '2026-11-24', 'History opens on the newest session, not today');
        let card = await readHistoryCard(page);
        ok(!card.rest, 'the newest date has its session');
        eq(card.label, 'Posterior', 'with its day label');
        eq(await disabled(page), { back: false, prev: false, next: false, forward: false },
            'the deck still runs on to today, so every footer button is live');
        await historyPress(page, 'next');
        eq(await shownDate(page), '2026-11-25', '› goes forward to today');
        card = await readHistoryCard(page);
        ok(card.rest, 'today has no session: a rest day');
        eq(card.restText, 'No workout', 'and reads "No workout"');
        eq(card.heading, 'Wednesday, November 25, 2026', 'with its full date');
        eq(card.label, null, 'and no day label');
        eq(card.edit, false, 'and no Edit gear');
        eq(card.buttons, 0, 'and no buttons at all');
        eq(card.total, null, 'and no total');
        eq(await disabled(page), { back: false, prev: false, next: true, forward: true },
            'on today only the backward controls are live');

        // === (2) One date back: a session card ============================
        await historyPress(page, 'prev');
        eq(await shownDate(page), '2026-11-24', '‹ moves back one date');
        card = await readHistoryCard(page);
        ok(!card.rest, '24 Nov has its session');
        eq(card.heading, 'Tuesday, November 24, 2026', 'the card shows the full date');
        eq(card.label, 'Posterior', 'and the session\'s day label');
        ok(!/Day \d/.test(card.text), 'and no "Day N" counter');
        ok(!/Week \d/.test(card.text), 'and no training "Week N"');
        ok(card.edit, 'a session offers the Edit gear');
        eq(card.total, null, 'a session without timestamps shows no total');
        eq(timesOf(card), {}, 'and no row times');
        // On a screen too short for its rows, the card scrolls inside itself
        // and the footer stays on screen below it.
        const viewport = page.viewport();
        await resizeTo(page, 390, 420);
        const short = await scrollHistoryCard(page, 40);
        eq(short, { overflows: true, scrolled: true, footOnScreen: true },
            'a card taller than the stage scrolls inside itself above the footer instead of clipping');
        await scrollHistoryCard(page, 0);
        await resizeTo(page, viewport.width, viewport.height);

        // === (3) 7-day jumps ===============================================
        await historyPress(page, 'back');
        eq(await shownDate(page), '2026-11-17', '← Week moves exactly 7 dates');
        card = await readHistoryCard(page);
        eq(card.restText, 'No workout', '17 Nov is a rest day');
        eq(card.buttons, 0, 'with no buttons');
        await historyPress(page, 'forward');
        eq(await shownDate(page), '2026-11-24', 'Week → moves exactly 7 dates forward');
        await historyPress(page, 'forward');
        eq(await shownDate(page), '2026-11-25', 'a jump that would pass today stops on today');

        await historyGoTo(page, '2026-11-05');
        await historyPress(page, 'back');
        eq(await shownDate(page), '2026-11-02', 'a jump that would pass the first date stops on it');
        eq((await readHistoryCard(page)).label, 'Posterior', 'the first card is the first session');
        eq(await disabled(page), { back: true, prev: true, next: false, forward: false },
            'on the first date only the forward controls are live');
        await historyPress(page, 'forward');
        eq(await shownDate(page), '2026-11-09', 'Week → from the first date moves 7');

        // === (4) Swipes ====================================================
        await historyGoTo(page, '2026-11-18');
        await swipe(page, -220, 0);
        eq(await shownDate(page), '2026-11-19', 'a swipe left moves forward one date');
        await swipe(page, 220, 0);
        eq(await shownDate(page), '2026-11-18', 'a swipe right moves back one date');
        await swipe(page, 0, -160);
        eq(await shownDate(page), '2026-11-18', 'a vertical drag does not move the deck');

        // === (5) Times and the Edit gear ===================================
        card = await readHistoryCard(page);
        eq(card.label, 'Anterior', '18 Nov is the Anterior session');
        eq(card.totalText, ' · 4m', 'its total follows the day label, after the dot');
        eq(card.total, '4m', 'and reads 4m');
        eq(timesOf(card), { [FLIES]: '4:00' }, 'and the row shows its own time');
        ok(card.edit, 'the timed session offers the Edit gear');
        await tap(page, HISTORY_EDIT);
        await waitFor(page, 'the Edit modal for 18 Nov', () => {
            const t = document.querySelector('.modal-title');
            return !!t && t.textContent.indexOf('Edit Workout') !== -1;
        });
        ok(await page.evaluate(() =>
            document.querySelector('.modal').textContent.indexOf('Wednesday, November 18, 2026') !== -1),
            'the gear opens the Edit modal on its own card\'s session');
        await page.evaluate(() => document.querySelector('.modal-overlay').dispatchEvent(new MouseEvent('click', { bubbles: true })));
        await waitFor(page, 'the Edit modal to close', () => !document.querySelector('.modal-overlay'));
        eq(await shownDate(page), '2026-11-18', 'the deck stays on the card after the modal');

        // === (6) The History tab puts it back on the newest session =======
        await bottomNav(page, 'History');
        eq(await shownDate(page), '2026-11-24', 'tapping History while on History returns to the newest session');
        await historyGoTo(page, '2026-11-20');
        await bottomNav(page, 'Workout');
        await bottomNav(page, 'History');
        eq(await shownDate(page), '2026-11-24', 'coming back from Workout opens on the newest session');

        // === (7) Midnight with History open ================================
        await historyGoTo(page, '2026-11-20');
        await page.evaluate((ms) => window.__advanceClock(ms), DAY_MS);
        await setVisibility(page, 'hidden');
        await setVisibility(page, 'visible');
        await waitForFootEnabled(page, 'next');
        eq(await shownDate(page), '2026-11-20', 'the rollover leaves you on the card you were reading');
        await historyGoTo(page, '2026-11-26');
        card = await readHistoryCard(page);
        eq(card.restText, 'No workout', 'the new today is a rest day');
        eq(card.buttons, 0, 'with no buttons');
        eq((await disabled(page)).forward, true, 'and is the deck\'s last card');

        // Another midnight passes with the app on screen (no visibilitychange):
        // a tap on History still opens on the newest session, and the deck
        // has grown to the real today.
        await page.evaluate((ms) => window.__advanceClock(ms), DAY_MS);
        await bottomNav(page, 'History');
        await waitForShown(page, 'History to open on 24 Nov', '2026-11-24');
        await historyGoTo(page, '2026-11-27');
        eq((await disabled(page)).forward, true, '27 Nov, the real today, is the last card');

        eq(errors, [], 'no page errors');
        console.log('PASS');
    } finally {
        await browser.close();
        await server.stop();
    }
})().catch(err => {
    console.error("FAIL:", err.message);
    console.error(err);
    process.exit(1);
});
