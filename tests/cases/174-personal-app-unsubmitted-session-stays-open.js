// What this test covers
// ----------------------
// Nothing submits a session but Submit Day (ticket #116). A session left
// unsubmitted is never closed by a clock: not at midnight, not after a long
// gap on the same day. Each surface that cares about `submitted` is pinned
// against such a session here, with the page clock fixed.
//
// A. Past midnight. Yesterday (Sunday, Upper) has an unsubmitted session:
//    Chest Flies 110 x 3, 3 minutes. Today is Monday, 10:00.
//      1. The load leaves it unsubmitted, with no plateau busters.
//      2. The deck opens unlocked on the Schedule's day (Anterior), with no
//         session clock and no card logged: yesterday's session does not
//         carry over.
//      3. Progression reads it: Chest Flies' "Last:" is 110lbs x 3, not the
//         older submitted session's 100lbs x 8.
//      4. Its History card shows the 3-minute total, not a running one.
//      5. Submit Day with nothing logged today alerts and changes nothing:
//         yesterday's session cannot be submitted any more.
//      6. A LOG today and Submit Day submit only today's session; yesterday's
//         stays unsubmitted with no plateau busters, although its 3 reps are
//         below Chest Flies' start reps.
//
// B. Eight hours later on the same day. Today (Monday) has an unsubmitted
//    Anterior session logged 11:00 to 11:03; the page loads at 20:00.
//      1. The load leaves it unsubmitted.
//      2. The day is still locked on Anterior, Chest Flies is still logged,
//         and the deck's session clock reads 3m: it stopped at the last log
//         instead of running for nine hours.
//      3. History's card for today reads 3m, without "so far".
//      4. A LOG now joins that same session rather than starting a new one.
//      5. Submit Day submits that one session, morning and evening together.

const path = require('path');
const { start } = require('../lib/server');
const { launch, attachConsole, waitForApp, readDayToggle, waitFor, setNow } = require('../lib/browser');
const { ACTIVE, revealCard, logCard, goToCard, readDeckCard, submitDay, bottomNav } = require('../lib/deck');
const { seedPersonalApp, workoutEntry, ex } = require('../lib/state');
const { daysAgo } = require('../lib/clock');
const { readHistoryCard } = require('../lib/history');
const { eq, ok } = require('../lib/assert');

const PERSONAL_APP_ROOT = path.resolve(__dirname, '..', '..');
const NS = 'gym-local:';
const FLIES = 'pecs-transverse-shoulder-adduction';

// The calendar day `n` days before `now`, at hour:minute local time.
const at = (now, n, hour, minute = 0) => {
    const d = new Date(daysAgo(now, n));
    d.setHours(hour, minute, 0, 0);
    return d.toISOString();
};

// A logged Chest Flies row with a measured 3-minute clock from `startIso`.
const flies = (weight, reps, startIso) => ({
    ...ex(FLIES, 'Chest Flies', weight, reps),
    startedAt: startIso,
    loggedAt: new Date(new Date(startIso).getTime() + 3 * 60000).toISOString(),
});

const savedHistory = (page) => page.evaluate((ns) =>
    JSON.parse(localStorage.getItem(ns + 'gymWorkoutHistory') || '[]'), NS);

// The saved sessions as [local date, day, submitted, plateauBusters], newest
// first, for one comparison per check.
const sessions = async (page) => (await savedHistory(page))
    .slice()
    .sort((a, b) => new Date(b.date) - new Date(a.date))
    .map((w) => [new Date(w.date).toDateString(), w.day, !!w.submitted, w.plateauBusters || []]);

const clockText = (page) => page.evaluate(() => {
    const el = document.querySelector('[data-session-clock-total]');
    return el ? el.textContent.trim() : null;
});

async function openPage(browser, now, history) {
    const page = await browser.newPage();
    const errors = attachConsole(page);
    const alerts = [];
    page.on('dialog', (d) => { alerts.push(d.message()); d.accept(); });
    await setNow(page, now);
    await page.goto(PAGE_URL, { waitUntil: 'networkidle0' });
    await seedPersonalApp(page, { workoutHistory: history });
    await page.evaluate((ns) =>
        localStorage.setItem(ns + 'lastBackupReminder', String(Date.now())), NS);
    await page.reload({ waitUntil: 'networkidle0' });
    await waitForApp(page);
    return { page, errors, alerts };
}

let PAGE_URL;

(async () => {
    const server = await start({ root: PERSONAL_APP_ROOT });
    PAGE_URL = server.url + '/index.html';
    const browser = await launch();
    try {
        // ================= A. Past midnight ===============================
        // Monday 10:00 Phoenix: the Schedule's day is Anterior.
        const NOW_A = '2026-11-23T10:00:00-07:00';
        const OLD_A = workoutEntry({ date: at(NOW_A, 8, 12), day: 'upper-2',
            exercises: [flies('100', '8', at(NOW_A, 8, 12))] });
        const YESTERDAY = workoutEntry({ date: at(NOW_A, 1, 19, 3), day: 'upper-2', submitted: false,
            exercises: [flies('110', '3', at(NOW_A, 1, 19))] });
        const a = await openPage(browser, NOW_A, [YESTERDAY, OLD_A]);
        let page = a.page;

        // 1. The load submits nothing.
        eq(await sessions(page), [
            ['Sun Nov 22 2026', 'upper-2', false, []],
            ['Sun Nov 15 2026', 'upper-2', true, []],
        ], 'A1: yesterday\'s session is still unsubmitted after the load');

        // 2. Nothing of yesterday's session is on today's deck.
        let toggle = await readDayToggle(page);
        eq([toggle.active, toggle.locked], ['anterior-2', false],
            'A2: the deck opens unlocked on Anterior, the Schedule\'s Monday');
        eq(await clockText(page), null, 'A2: no session clock on the deck');
        await goToCard(page, 'Chest Flies');
        eq(await page.$$eval(ACTIVE + ' .logged-chip', (e) => e.length), 0,
            'A2: Chest Flies is not logged today');

        // 3. Progression reads the unsubmitted session.
        const card = await readDeckCard(page, 'Chest Flies');
        eq(card.last, 'Last: 110lbs × 3', 'A3: "Last:" reads yesterday\'s unsubmitted session');

        // 4. History: yesterday's total is fixed, not live.
        await bottomNav(page, 'History');
        const yCard = await readHistoryCard(page, YESTERDAY.date);
        eq([yCard.total, /so far/.test(yCard.totalText || '')], ['3m', false],
            'A4: yesterday\'s History total is 3m and not running');
        await bottomNav(page, 'Workout');

        // 5. Submit Day has nothing to submit today.
        ok(await submitDay(page), 'A5: Submit Day was tapped');
        eq(a.alerts, ['Please log at least one exercise first!'], 'A5: it alerts');
        eq((await sessions(page))[0], ['Sun Nov 22 2026', 'upper-2', false, []],
            'A5: yesterday\'s session is still unsubmitted');

        // 6. Today's LOG and Submit Day leave yesterday's session alone.
        await goToCard(page, 'Chest Flies');
        await revealCard(page);
        ok(await logCard(page), 'A6: Chest Flies logged today');
        ok(await submitDay(page), 'A6: Submit Day was tapped');
        eq((await sessions(page)).map((s) => s.slice(0, 3)), [
            ['Mon Nov 23 2026', 'anterior-2', true],
            ['Sun Nov 22 2026', 'upper-2', false],
            ['Sun Nov 15 2026', 'upper-2', true],
        ], 'A6: only today\'s session is submitted');
        eq((await sessions(page))[1][3], [],
            'A6: yesterday\'s 3 reps were never judged for plateau busting');
        eq(a.errors.length, 0, `A: no console errors (got: ${JSON.stringify(a.errors)})`);
        await page.close();

        // ============ B. Eight hours later, same day ======================
        const NOW_B = '2026-11-23T20:00:00-07:00';
        const OLD_B = workoutEntry({ date: at(NOW_B, 7, 12), day: 'anterior-2',
            exercises: [flies('100', '8', at(NOW_B, 7, 12))] });
        const MORNING = workoutEntry({ date: at(NOW_B, 0, 11, 3), day: 'anterior-2', submitted: false,
            exercises: [flies('105', '8', at(NOW_B, 0, 11))] });
        const b = await openPage(browser, NOW_B, [MORNING, OLD_B]);
        page = b.page;

        // 1. The load submits nothing.
        eq((await sessions(page))[0], ['Mon Nov 23 2026', 'anterior-2', false, []],
            'B1: the morning session is still unsubmitted at 20:00');

        // 2. Still today's open session, with its clock stopped.
        toggle = await readDayToggle(page);
        eq([toggle.active, toggle.locked], ['anterior-2', true], 'B2: still locked on Anterior');
        await goToCard(page, 'Chest Flies');
        eq(await page.$$eval(ACTIVE + ' .logged-chip', (e) => e.length), 1,
            'B2: Chest Flies still shows logged');
        await waitFor(page, 'the deck session clock to show', () =>
            !!document.querySelector('[data-session-clock-total]'));
        eq(await clockText(page), '3m', 'B2: the deck clock reads 3m, not nine hours');

        // 3. History reads the same, not "so far".
        await bottomNav(page, 'History');
        const tCard = await readHistoryCard(page, MORNING.date);
        eq([tCard.total, /so far/.test(tCard.totalText || '')], ['3m', false],
            'B3: today\'s History total is 3m and not running');
        await bottomNav(page, 'Workout');

        // 4. An evening LOG joins the morning session.
        await goToCard(page, 'Low to High Flies');
        await revealCard(page);
        ok(await logCard(page), 'B4: Low to High Flies logged at 20:00');
        let hist = await savedHistory(page);
        eq(hist.length, 2, 'B4: no new session was started');
        const today = hist.find((w) => new Date(w.date).toDateString() === 'Mon Nov 23 2026');
        eq(today.exercises.filter((e) => e.loggedAt).map((e) => e.id).sort(),
            [FLIES, 'pecs-shoulder-flexion'].sort(), 'B4: both logs are in the one session');

        // 5. Submit Day closes that one session.
        ok(await submitDay(page), 'B5: Submit Day was tapped');
        eq(b.alerts, [], 'B5: no alert');
        eq((await sessions(page)).map((s) => s.slice(0, 3)), [
            ['Mon Nov 23 2026', 'anterior-2', true],
            ['Mon Nov 16 2026', 'anterior-2', true],
        ], 'B5: the morning-and-evening session is submitted');

        eq(b.errors.length, 0, `B: no console errors (got: ${JSON.stringify(b.errors)})`);
        console.log('PASS: only Submit Day submits; an unsubmitted session stays open, past midnight and after 8 hours.');
    } finally {
        await browser.close();
        await server.stop();
    }
})();
