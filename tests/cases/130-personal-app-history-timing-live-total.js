// What this test covers
// ----------------------
// That the total on TODAY'S UNSUBMITTED History card (after the day label)
// reports time at the gym so far — first Weight Breakdown tap to now, ticking
// while the card is on screen — until 30 minutes pass with no log, and that
// every other day, including a submitted one from today, still ends at its
// last log.
//
// The point of the live total is a mid-workout glance: the last log can be
// several minutes stale by the time you look, and "how long until my last set"
// is not the question being asked. Submitting is what ends the session, so a
// submitted day must read exactly what it read before this existed — nothing
// is stored at tap time for it to be overridden by.
//
// The page's clock is frozen at 20:00 Phoenix on 25 Nov 2026 (already the 26th
// in UTC, so a UTC day comparison would go wrong) and moved only by the test,
// so the expected strings do not depend on the hour the suite runs at (or on
// running near midnight, where "40 minutes ago" would be yesterday).
//
//   1. Unsubmitted, today: 19:00 -> shown at 20:00 = "1h 0m so far".
//      Breaking the live branch reads "40m" (the last log, 19:40).
//   2. A minute later it reads "1h 1m so far" with no tap — it ticks. (The
//      card shows whole minutes, so the step is a minute.)
//   3. Past 30 minutes since the last log (20:10:06) it falls back to the
//      last log, "40m", with no "so far". Dropping the cutoff reads "1h 10m".
//   4. Submitted, today (a second seed, since a History card holds one session
//      and the in-progress day is today's): 19:30 -> 19:50 = "20m", with no
//      "so far". The last log is only 10 minutes before 20:00, inside the
//      30-minute window, so dropping the `submitted` check reads "30m so far".
//   5. The per-movement rows are the same either way — the live end moves the
//      total only.

const path = require('path');
const { start } = require('../lib/server');
const { launch, attachConsole, waitForApp, tap } = require('../lib/browser');
const { seedPersonalApp, workoutEntry } = require('../lib/state');
const { waitForDeckToSettle } = require('../lib/deck');
const { readHistoryCard, historyGoTo, waitForCardTotal } = require('../lib/history');
const { eq, ok } = require('../lib/assert');

const PERSONAL_APP_ROOT = path.resolve(__dirname, '..', '..');

const NOW = '2026-11-25T20:00:00-07:00';
// The given local time on NOW's calendar day (Phoenix, as the page sees it).
const iso = (hour, min) => {
    const d = new Date(NOW);
    d.setHours(hour, min, 0, 0);
    return d.toISOString();
};

const IN_PROGRESS = [
    { id: 'pecs-transverse-shoulder-adduction-with-elbow-extension', name: 'Chest Press', weight: '200', reps: '6',
      startedAt: iso(19, 0), loggedAt: iso(19, 20) },
    { id: 'pecs-transverse-shoulder-adduction', name: 'Chest Flies', weight: '165', reps: '6',
      startedAt: iso(19, 35), loggedAt: iso(19, 40) },
];

const SUBMITTED = [
    { id: 'pecs-transverse-shoulder-adduction-with-elbow-extension', name: 'Chest Press', weight: '195', reps: '6',
      startedAt: iso(19, 30), loggedAt: iso(19, 40) },
    { id: 'pecs-transverse-shoulder-adduction', name: 'Chest Flies', weight: '160', reps: '6',
      startedAt: iso(19, 45), loggedAt: iso(19, 50) },
];

// What the shown History card says about its session's time: the total after
// the day label (" · 58m", plus " so far" while live) and each row's M:SS.
async function readTiming(page) {
    const card = await readHistoryCard(page);
    return {
        live: !!card.total && / so far$/.test(card.total),
        total: card.total ? card.total.replace(/ so far$/, '') : null,
        rows: card.rows.filter((r) => r.time !== null).map((r) => [r.id, r.time + (r.estimated ? ' *' : '')]),
    };
}

// Reads the shown History card once its total is on screen (a card holds one
// session, so a day that needs both an in-progress and a submitted session
// gets its own seed).
async function openTiming(page) {
    await waitForDeckToSettle(page);
    await waitForCardTotal(page);
    return readTiming(page);
}

// Move the page's clock on, then wait for the card's next tick to show it.
async function advanceTo(page, ms, expectedTotal) {
    await page.evaluate((ms) => window.__advanceClock(ms), ms);
    await waitForCardTotal(page, expectedTotal);
    return readTiming(page);
}

(async () => {
    const server = await start({ root: PERSONAL_APP_ROOT });
    const browser = await launch();
    try {
        const page = await browser.newPage();
        const errors = attachConsole(page);

        // Freeze the page's "now", movable only by __advanceClock; dates built
        // from a value are untouched.
        await page.evaluateOnNewDocument((fixed) => {
            const RealDate = Date;
            let offset = 0;
            class FrozenDate extends RealDate {
                constructor(...args) {
                    if (args.length === 0) super(fixed + offset);
                    else super(...args);
                }
                static now() { return fixed + offset; }
            }
            window.Date = FrozenDate;
            window.__advanceClock = (ms) => { offset += ms; };
        }, Date.parse(NOW));

        await page.goto(server.url + '/index.html', { waitUntil: 'networkidle0' });

        await seedPersonalApp(page, {
            workoutHistory: [
                workoutEntry({ date: iso(19, 0), day: 'full-body', submitted: false, exercises: IN_PROGRESS }),
            ],
        });
        await page.evaluate(() =>
            localStorage.setItem('gym-local:lastBackupReminder', String(Date.now())));
        await page.reload({ waitUntil: 'networkidle0' });
        await waitForApp(page);

        // History opens on today's card.
        await tap(page, '.bottom-nav-btn', { text: /History/ });
        await historyGoTo(page, new Date(NOW));

        // === 1. Today, unsubmitted: runs to now ==========================
        const live = await openTiming(page);
        eq(live.total, '1h 0m',
            'an unsubmitted day today runs from the first tap to now');
        ok(live.live, 'the live total says it is a running figure (so far)');
        eq(live.rows, [['pecs-transverse-shoulder-adduction-with-elbow-extension', '20:00'], ['pecs-transverse-shoulder-adduction', '5:00']],
            'the per-movement rows are unchanged by the live end');

        // === 2. It ticks while open ======================================
        // The card shows whole minutes, so tick a full minute.
        const ticked = await advanceTo(page, 60000, '1h 1m');
        ok(ticked.live, 'still live a minute on');

        // === 3. 30 minutes with no log: back to the last log =============
        // 12:01 + 9m06s = 12:10:06, which is 30m06s after the 11:40 log.
        const stale = await advanceTo(page, 9 * 60000 + 6000, '40m');
        ok(!stale.live,
            'past 30 minutes with no log the total is the finished session again');

        // === 4. Today, submitted: ends at the last log ===================
        await seedPersonalApp(page, {
            workoutHistory: [workoutEntry({ date: iso(19, 30), day: 'full-body', exercises: SUBMITTED })],
        });
        await page.reload({ waitUntil: 'networkidle0' });
        await waitForApp(page);
        await tap(page, '.bottom-nav-btn', { text: /History/ });
        await historyGoTo(page, new Date(NOW));
        const done = await openTiming(page);
        eq(done.total, '20m',
            'a submitted day ends at its last log, whatever the time now');
        ok(!done.live, 'a finished session is not marked so far');
        eq(done.rows, [['pecs-transverse-shoulder-adduction-with-elbow-extension', '10:00'], ['pecs-transverse-shoulder-adduction', '5:00']],
            'the submitted day\'s rows are as logged');

        eq(errors.length, 0, `no console errors (got: ${JSON.stringify(errors)})`);
        console.log('PASS: History total reads time so far mid-workout and the last log once submitted.');
    } finally {
        await browser.close();
        await server.stop();
    }
})();
