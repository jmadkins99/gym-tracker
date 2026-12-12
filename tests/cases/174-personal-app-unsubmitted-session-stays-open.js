// What this test covers
// ----------------------
// Nothing submits a session but Submit Day (ticket #116). A session left
// unsubmitted is not closed by a clock: not at midnight, not after a long gap
// on the same day. The deck, History, Submit Day and its Day Breakdown, and
// the "Last:" line are checked against such a session, with the page clock
// pinned after midnight UTC so a UTC-date slip fails.
//
// A. Past midnight. Yesterday (Sunday, Upper) has an unsubmitted session:
//    Chest Flies 110 x 3, 3 minutes, at 19:00. Today is Monday, 18:00.
//      1. The load leaves it unsubmitted, with no plateau busters.
//      2. The deck opens unlocked on the Schedule's day (Anterior), with no
//         session clock and no card logged: yesterday's session does not
//         carry over.
//      3. Progression reads it: Chest Flies' "Last:" is 110lbs x 3, not the
//         older submitted session's 100lbs x 8.
//      4. Its History card shows the 3-minute total, not a running one.
//      5. Submit Day with nothing logged today alerts and saves nothing:
//         yesterday's session can no longer be submitted.
//      6. A LOG today starts an unsubmitted session of its own; Submit Day
//         then submits only that one. Yesterday's stays unsubmitted with no
//         plateau busters, although its 3 reps are below Chest Flies' start.
//
// B. Nine hours later on the same day. Today (Monday) has an unsubmitted
//    Anterior session logged 11:00 to 11:03; the page loads at 20:00.
//      1. The load leaves it unsubmitted.
//      2. The day is still locked on Anterior, Chest Flies is still logged,
//         and the deck's session clock reads 3m: it stopped at the last log
//         instead of running for nine hours.
//      3. History's card for today reads 3m, without "so far".
//      4. A LOG now joins that same session, still unsubmitted.
//      5. Submit Day submits that one session, morning and evening rows
//         together, and its Day Breakdown lists both.

const path = require('path');
const { start } = require('../lib/server');
const { launch, attachConsole, waitForApp, readDayToggle, waitFor, setNow } = require('../lib/browser');
const { ACTIVE, goToCard, goToCardAndLog, readDeckCard, submitDay, bottomNav } = require('../lib/deck');
const { seedPersonalApp, workoutEntry, ex } = require('../lib/state');
const { daysAgo, localDate } = require('../lib/clock');
const { readHistoryCard } = require('../lib/history');
const { ANTERIOR } = require('../lib/program');
const { eq, ok } = require('../lib/assert');

const PERSONAL_APP_ROOT = path.resolve(__dirname, '..', '..');
const NS = 'gym-local:';
const FLIES = 'pecs-transverse-shoulder-adduction';
const FLIES_NAME = ANTERIOR[0];
const LOW_HIGH = 'pecs-shoulder-flexion';
const LOW_HIGH_NAME = ANTERIOR[1];

// The calendar day `n` days before `now`, at hour:minute local time.
const at = (now, n, hour, minute = 0) => {
    const d = new Date(daysAgo(now, n));
    d.setHours(hour, minute, 0, 0);
    return d.toISOString();
};

// A logged Chest Flies row with a measured 3-minute clock from `startIso`.
const flies = (weight, reps, startIso) => ({
    ...ex(FLIES, FLIES_NAME, weight, reps),
    startedAt: startIso,
    loggedAt: new Date(new Date(startIso).getTime() + 3 * 60000).toISOString(),
});

const savedHistory = (page) => page.evaluate((ns) =>
    JSON.parse(localStorage.getItem(ns + 'gymWorkoutHistory') || '[]'), NS);

// The saved sessions, newest first, as { day: local date, type, submitted,
// busters }.
const sessions = async (page) => (await savedHistory(page))
    .slice()
    .sort((a, b) => new Date(b.date) - new Date(a.date))
    .map((w) => ({ day: localDate(w.date), type: w.day, submitted: !!w.submitted,
        busters: w.plateauBusters || [] }));
const brief = (list) => list.map((s) => [s.day, s.type, s.submitted]);

const clockText = (page) => page.evaluate(() => {
    const el = document.querySelector('[data-session-clock-total]');
    return el ? el.textContent.trim() : null;
});

const loggedChips = (page) => page.$$eval(ACTIVE + ' .logged-chip', (e) => e.length);

async function openPage(browser, url, now, history) {
    const page = await browser.newPage();
    const errors = attachConsole(page);
    const alerts = [];
    page.on('dialog', (d) => { alerts.push(d.message()); d.accept(); });
    await setNow(page, now);
    await page.goto(url, { waitUntil: 'networkidle0' });
    await seedPersonalApp(page, { workoutHistory: history });
    await page.evaluate((ns) =>
        localStorage.setItem(ns + 'lastBackupReminder', String(Date.now())), NS);
    await page.reload({ waitUntil: 'networkidle0' });
    await waitForApp(page);
    return { page, errors, alerts };
}

(async () => {
    const server = await start({ root: PERSONAL_APP_ROOT });
    const url = server.url + '/index.html';
    const browser = await launch();
    try {
        // ================= A. Past midnight ===============================
        // Monday 18:00 Phoenix, already Tuesday in UTC. The Schedule's
        // Monday is Anterior.
        const NOW_A = '2026-11-23T18:00:00-07:00';
        const OLD_A = workoutEntry({ date: at(NOW_A, 8, 12, 3), day: 'upper-2',
            exercises: [flies('100', '8', at(NOW_A, 8, 12))] });
        const YESTERDAY = workoutEntry({ date: at(NOW_A, 1, 19, 3), day: 'upper-2', submitted: false,
            exercises: [flies('110', '3', at(NOW_A, 1, 19))] });
        const pastMidnight = await openPage(browser, url, NOW_A, [YESTERDAY, OLD_A]);
        let page = pastMidnight.page;

        // 1. The load submits nothing.
        eq(await sessions(page), [
            { day: '2026-11-22', type: 'upper-2', submitted: false, busters: [] },
            { day: '2026-11-15', type: 'upper-2', submitted: true, busters: [] },
        ], 'A1: yesterday\'s session is still unsubmitted after the load');

        // 2. Nothing of yesterday's session is on today's deck.
        let toggle = await readDayToggle(page);
        eq([toggle.active, toggle.locked], ['anterior-2', false],
            'A2: the deck opens unlocked on Anterior, the Schedule\'s Monday');
        await goToCard(page, FLIES_NAME);
        eq(await loggedChips(page), 0, 'A2: Chest Flies is not logged today');
        // A clock that must NOT appear: wait past one tick of its 1 s
        // interval first, as case 132 does.
        const lookedAt = await page.evaluate(() => performance.now());
        await waitFor(page, 'one 1 s clock tick to pass (margin for a clock that must not appear)',
            (t) => performance.now() >= t, lookedAt + 1200);
        eq(await clockText(page), null, 'A2: no session clock on the deck');

        // 3. Progression reads the unsubmitted session.
        const card = await readDeckCard(page, FLIES_NAME);
        eq(card.last, 'Last: 110lbs × 3', 'A3: "Last:" reads yesterday\'s unsubmitted session');

        // 4. History: yesterday's total is fixed, not live.
        await bottomNav(page, 'History');
        const yCard = await readHistoryCard(page, YESTERDAY.date);
        eq([yCard.total, /so far/.test(yCard.totalText || '')], ['3m', false],
            'A4: yesterday\'s History total is 3m and not running');
        await bottomNav(page, 'Workout');

        // 5. Submit Day has nothing to submit today, and saves nothing.
        const beforeEmptySubmit = await savedHistory(page);
        ok(await submitDay(page), 'A5: Submit Day was tapped');
        eq(pastMidnight.alerts, ['Please log at least one exercise first!'], 'A5: it alerts');
        eq(await savedHistory(page), beforeEmptySubmit, 'A5: the saved history is unchanged');

        // 6. Today's LOG opens a session of its own; Submit Day closes only it.
        ok(await goToCardAndLog(page, FLIES_NAME), 'A6: Chest Flies logged today');
        eq(brief(await sessions(page)), [
            ['2026-11-23', 'anterior-2', false],
            ['2026-11-22', 'upper-2', false],
            ['2026-11-15', 'upper-2', true],
        ], 'A6: the LOG starts today\'s session unsubmitted');
        ok(await submitDay(page), 'A6: Submit Day was tapped');
        const afterA = await sessions(page);
        eq(brief(afterA), [
            ['2026-11-23', 'anterior-2', true],
            ['2026-11-22', 'upper-2', false],
            ['2026-11-15', 'upper-2', true],
        ], 'A6: only today\'s session is submitted');
        eq(afterA[1].busters, [], 'A6: yesterday\'s 3 reps were never judged for plateau busting');
        eq(pastMidnight.errors.length, 0,
            `A: no console errors (got: ${JSON.stringify(pastMidnight.errors)})`);
        await page.close();

        // ============ B. Nine hours later, same day =======================
        const NOW_B = '2026-11-23T20:00:00-07:00';
        const OLD_B = workoutEntry({ date: at(NOW_B, 7, 12, 3), day: 'anterior-2',
            exercises: [flies('100', '8', at(NOW_B, 7, 12))] });
        const MORNING = workoutEntry({ date: at(NOW_B, 0, 11, 3), day: 'anterior-2', submitted: false,
            exercises: [flies('105', '8', at(NOW_B, 0, 11))] });
        const sameDay = await openPage(browser, url, NOW_B, [MORNING, OLD_B]);
        page = sameDay.page;

        // 1. The load submits nothing.
        eq(brief(await sessions(page))[0], ['2026-11-23', 'anterior-2', false],
            'B1: the morning session is still unsubmitted at 20:00');

        // 2. Still today's open session, with its clock stopped.
        toggle = await readDayToggle(page);
        eq([toggle.active, toggle.locked], ['anterior-2', true], 'B2: still locked on Anterior');
        await goToCard(page, FLIES_NAME);
        eq(await loggedChips(page), 1, 'B2: Chest Flies still shows logged');
        // A running clock would read about nine hours and never 3m.
        await waitFor(page, 'the deck clock to read 3m, not nine hours', () => {
            const el = document.querySelector('[data-session-clock-total]');
            return !!el && el.textContent.trim() === '3m';
        });

        // 3. History reads the same, not "so far".
        await bottomNav(page, 'History');
        const tCard = await readHistoryCard(page, MORNING.date);
        eq([tCard.total, /so far/.test(tCard.totalText || '')], ['3m', false],
            'B3: today\'s History total is 3m and not running');
        await bottomNav(page, 'Workout');

        // 4. An evening LOG joins the morning session, which stays open.
        ok(await goToCardAndLog(page, LOW_HIGH_NAME), 'B4: Low to High Flies logged at 20:00');
        const hist = await savedHistory(page);
        eq(brief(await sessions(page)), [
            ['2026-11-23', 'anterior-2', false],
            ['2026-11-16', 'anterior-2', true],
        ], 'B4: no new session, and the morning one is still unsubmitted');
        const todays = hist.find((w) => localDate(w.date) === '2026-11-23');
        eq(todays.exercises.filter((e) => e.loggedAt).map((e) => e.id).sort(),
            [FLIES, LOW_HIGH].sort(), 'B4: both logs are in the one session');

        // 5. Submit Day closes that one session, both rows kept.
        ok(await submitDay(page), 'B5: Submit Day was tapped');
        eq(sameDay.alerts, [], 'B5: no alert');
        eq(brief(await sessions(page)), [
            ['2026-11-23', 'anterior-2', true],
            ['2026-11-16', 'anterior-2', true],
        ], 'B5: the morning-and-evening session is submitted');
        const submitted = (await savedHistory(page)).find((w) => localDate(w.date) === '2026-11-23');
        eq(submitted.exercises.filter((e) => e.loggedAt).map((e) => e.id).sort(),
            [FLIES, LOW_HIGH].sort(), 'B5: both rows survive the submit');
        const breakdown = await page.evaluate(() => {
            const title = Array.from(document.querySelectorAll('.modal .modal-title'))
                .find((t) => /Day Breakdown\s*$/.test(t.textContent));
            return title ? title.closest('.modal').textContent : '';
        });
        ok(breakdown.includes(FLIES_NAME) && breakdown.includes(LOW_HIGH_NAME),
            'B5: the Day Breakdown lists the morning and the evening rows');

        eq(sameDay.errors.length, 0, `B: no console errors (got: ${JSON.stringify(sameDay.errors)})`);
        console.log('PASS: only Submit Day submits; an unsubmitted session stays open, past midnight and nine hours on.');
    } finally {
        await browser.close();
        await server.stop();
    }
})();
