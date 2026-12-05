// What this test covers
// ----------------------
// Which day the app opens on: the weekday Schedule (Monday and Wednesday
// Anterior, Tuesday and Thursday Posterior, Friday to Sunday Upper), and the
// lock that fixes the day from the first LOG until Submit Day.
//
//   1. With the page clock pinned to each of the seven weekdays at 20:00
//      Phoenix (already the next day in UTC, so a weekday taken from the UTC
//      date is wrong for every one), the app opens on the Schedule's day.
//   2. History does not decide it: a skipped day, the same day logged twice
//      in a row, or another program's days change nothing. Only an open
//      (unsubmitted) session of today does, and it wins.
//   3. Log one card: the Settings toggle is locked on today's day with
//      "Today is Anterior. It switches after Submit Day.", a tap on Posterior
//      does nothing, and a reload keeps both the day and the lock. The workout
//      is stamped with its day at the first LOG, so letting the day change
//      after that would put the rest of the session's cards under the wrong
//      day.
//   4. Submit Day: the session is closed, so the lock lifts. The app moves to
//      the Schedule's day for today, which here is the day just submitted
//      (alternation would have said Posterior), and a reload agrees. A LOG
//      after that starts a second session today and locks on it. On a
//      Monday with a gear pick of Posterior, Submit Day lands on the
//      Schedule's Anterior, not the day just submitted, and a reload agrees.
//
// The day is derived from the calendar rather than stored, so there is no flag
// to drift between devices: a second synced phone opens on the same day. A
// gear pick holding until midnight is cases 144 and 145.
//
// To verify this test is real: make getDefaultDayType alternate from history
// again, or read the UTC weekday. (1) and (2) fail on the active day. Or drop
// the lock from the Settings toggle: (3) fails on `locked`. Or count submitted
// sessions in getLockedDayType: (4) fails on `locked`. Or keep the deck on the
// submitted day after Submit Day: the Monday path (4b) fails on `active`.

const path = require('path');
const { start } = require('../lib/server');
const { launch, attachConsole, waitForApp, readDayToggle, openSettings, closeSettings, waitFor, tap, setNow, selectDayType } = require('../lib/browser');
const { activeName, revealCard, logCard, submitDay } = require('../lib/deck');
const { seedPersonalApp, workoutEntry } = require('../lib/state');
const { eq, ok } = require('../lib/assert');
const { daysAgo, localDate } = require('../lib/clock');

const PERSONAL_APP_ROOT = path.resolve(__dirname, '..', '..');
const NS = 'gym-local:';

// Page clocks, 20:00 Phoenix, after midnight UTC (README, Calendar days):
// Monday 23 Nov 2026 to Sunday 29 Nov 2026.
const WEEK = [
    ['Monday',    '2026-11-23T20:00:00-07:00', 'anterior-2'],
    ['Tuesday',   '2026-11-24T20:00:00-07:00', 'posterior-2'],
    ['Wednesday', '2026-11-25T20:00:00-07:00', 'anterior-2'],
    ['Thursday',  '2026-11-26T20:00:00-07:00', 'posterior-2'],
    ['Friday',    '2026-11-27T20:00:00-07:00', 'upper-2'],
    ['Saturday',  '2026-11-28T20:00:00-07:00', 'upper-2'],
    ['Sunday',    '2026-11-29T20:00:00-07:00', 'upper-2'],
];
const NOW = WEEK[2][1]; // a Wednesday, for the rest of the case

const daysAgoAt17 = (n) => {
    const d = new Date(daysAgo(NOW, n));
    d.setHours(17, 0, 0, 0);
    return d.toISOString();
};
// Invented sessions: one movement each, enough to carry a `day`.
const session = (n, day) => workoutEntry({
    date: daysAgoAt17(n), day,
    exercises: [{ id: 'quads-knee-extension', name: 'Leg Extensions', weight: '100', reps: '6' }],
});

async function loadWith(page, history) {
    await seedPersonalApp(page, { workoutHistory: history });
    await page.evaluate((ns) => {
        localStorage.setItem(ns + 'lastBackupReminder', String(Date.now()));
        localStorage.removeItem(ns + 'dayPick');
    }, NS);
    await page.reload({ waitUntil: 'networkidle0' });
    await waitForApp(page);
}

(async () => {
    const server = await start({ root: PERSONAL_APP_ROOT });
    const browser = await launch();
    try {
        // === 1. Each weekday ===============================================
        for (const [name, now, day] of WEEK) {
            const p = await browser.newPage();
            const errs = attachConsole(p);
            await setNow(p, now);
            await p.goto(server.url + '/index.html', { waitUntil: 'networkidle0' });
            await loadWith(p, []);
            const t = await readDayToggle(p);
            if (name === 'Monday') {
                eq(t.days, ['anterior-2', 'posterior-2', 'upper-2'], 'Settings offers Anterior, Posterior and Upper');
            }
            eq([t.active, t.locked, t.note], [day, false, ''], `on a ${name} the app opens on ${day}, unlocked`);
            eq(errs, [], `no console errors on ${name}`);
            await p.close();
        }

        const page = await browser.newPage();
        const errors = attachConsole(page);
        await setNow(page, NOW);
        await page.goto(server.url + '/index.html', { waitUntil: 'networkidle0' });

        // === 2. History does not decide it =================================
        // Wednesday after a skipped Tuesday: Monday's Anterior is the latest.
        await loadWith(page, [session(2, 'anterior-2')]);
        eq((await readDayToggle(page)).active, 'anterior-2', 'a skipped Tuesday does not shift Wednesday');
        eq(await activeName(page), 'Chest Flies', 'and the deck is the Anterior day');
        // The same day twice in a row, with other programs' days around it.
        await loadWith(page, [session(1, 'anterior-2'), session(2, 'anterior-2'),
            session(3, 'full-body'), session(4, 'posterior')]);
        eq((await readDayToggle(page)).active, 'anterior-2',
            'the same day twice in a row, or other programs\' days, change nothing');
        await loadWith(page, [session(1, 'posterior-2'), session(2, 'upper-2')]);
        eq((await readDayToggle(page)).active, 'anterior-2', 'nor does a Posterior or Upper session');
        // An open session today is the exception: it fixes the day.
        const open = workoutEntry({
            date: NOW, day: 'upper-2', submitted: false,
            exercises: [{ id: 'pecs-transverse-shoulder-adduction', name: 'Chest Flies', weight: '100', reps: '6' }],
        });
        await loadWith(page, [open]);
        let toggle = await readDayToggle(page);
        eq([toggle.active, toggle.locked], ['upper-2', true], 'an open Upper session today beats the Schedule');

        // === 3. A LOG locks the day ========================================
        await loadWith(page, [session(1, 'upper-2')]);
        await revealCard(page);
        ok(await logCard(page), 'logged the first Anterior card');

        toggle = await readDayToggle(page);
        eq([toggle.active, toggle.locked], ['anterior-2', true], 'after a LOG the toggle is locked on Anterior');
        eq(toggle.note, 'Today is Anterior. It switches after Submit Day.', 'and says why');

        await openSettings(page);
        await waitFor(page, 'the Posterior pill to be disabled by the lock',
            () => document.querySelector('.modal [data-day-type="posterior-2"]')?.disabled === true);
        await tap(page, '.modal [data-day-type="posterior-2"]');
        // Two frames: a day change from the tap would have rendered by now.
        await page.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))));
        await closeSettings(page);
        eq((await readDayToggle(page)).active, 'anterior-2', 'a tap on Posterior changes nothing');
        eq(await page.evaluate(() => document.querySelector('.deck-count')?.textContent.trim().split(' ')[2]),
            '11', 'the deck is still the 11 Anterior cards');

        await page.reload({ waitUntil: 'networkidle0' });
        await waitForApp(page);
        toggle = await readDayToggle(page);
        eq([toggle.active, toggle.locked], ['anterior-2', true], 'a reload keeps the day and the lock');

        // === 4. Submit Day lifts the lock ==================================
        ok(await submitDay(page), 'submitted the Anterior day');
        // Submit Day opens the Day Breakdown; close it.
        await tap(page, '.modal .modal-btn', { text: 'Close' });
        await waitFor(page, 'the Day Breakdown to close', () => !document.querySelector('.modal'));
        toggle = await readDayToggle(page);
        eq([toggle.active, toggle.locked, toggle.note], ['anterior-2', false, ''],
            'after Submit Day the toggle is unlocked, on the Schedule\'s Anterior');
        eq(await activeName(page), 'Chest Flies', 'and the deck is the Anterior day from the top');

        await page.reload({ waitUntil: 'networkidle0' });
        await waitForApp(page);
        eq([(await readDayToggle(page)).active, (await readDayToggle(page)).locked], ['anterior-2', false],
            'a reload agrees: Anterior, unlocked');

        await revealCard(page);
        ok(await logCard(page), 'logged an Anterior card after submitting');
        const saved = await page.evaluate((ns) =>
            JSON.parse(localStorage.getItem(ns + 'gymWorkoutHistory') || '[]'), NS);
        const todays = saved
            .filter(w => localDate(w.date) === localDate(NOW))
            .map(w => [w.day, !!w.submitted]);
        eq(todays.sort(), [['anterior-2', false], ['anterior-2', true]],
            'that is a second session today, beside the submitted one');
        toggle = await readDayToggle(page);
        eq([toggle.active, toggle.locked], ['anterior-2', true], 'and it locks on Anterior');

        // === 4b. Submit Day lands on the Schedule, not the submitted day ====
        // On a Monday the Schedule says Anterior. Pick Posterior by gear, log
        // and submit it: the app must move to Anterior, which the submitted
        // Posterior session cannot explain by staying put.
        const mon = await browser.newPage();
        const monErrors = attachConsole(mon);
        await setNow(mon, WEEK[0][1]);
        await mon.goto(server.url + '/index.html', { waitUntil: 'networkidle0' });
        await loadWith(mon, []);
        eq((await readDayToggle(mon)).active, 'anterior-2', 'on a Monday the app opens on Anterior');
        await selectDayType(mon, 'posterior-2');
        eq(await activeName(mon), 'Recline Curls', 'a gear pick of Posterior shows the Posterior deck');
        await revealCard(mon);
        ok(await logCard(mon), 'logged a Posterior card');
        eq((await readDayToggle(mon)).locked, true, 'the Posterior session locks the day');
        ok(await submitDay(mon), 'submitted the Posterior day');
        await tap(mon, '.modal .modal-btn', { text: 'Close' });
        await waitFor(mon, 'the Day Breakdown to close', () => !document.querySelector('.modal'));
        toggle = await readDayToggle(mon);
        eq([toggle.active, toggle.locked], ['anterior-2', false],
            "after Submit Day the app is on the Schedule's Anterior, not the submitted Posterior");
        eq(await activeName(mon), 'Chest Flies', 'and the deck is the Anterior day');
        await mon.reload({ waitUntil: 'networkidle0' });
        await waitForApp(mon);
        toggle = await readDayToggle(mon);
        eq([toggle.active, toggle.locked], ['anterior-2', false], 'a reload agrees: Anterior, unlocked');
        eq(monErrors, [], 'no console errors on the Monday path');

        eq(errors, [], 'no console errors');
        console.log('PASS: the Schedule picks the day, it locks after a LOG and unlocks on Submit Day');
    } finally {
        await browser.close();
        await server.stop();
    }
})().catch(err => {
    console.error('FAIL:', err.message);
    console.error(err);
    process.exit(1);
});
