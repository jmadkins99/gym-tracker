// What this test covers
// ----------------------
// Auto-submit (ticket #116). On a load, and on a return to the foreground,
// the app closes every open session whose calendar day has passed or whose
// last LOG is 8 hours old, as if Submit Day had been tapped then: the session
// keeps its own date and rows, gets `submitted: true` and its plateau
// busters, and nothing shows on screen (no Day Breakdown, no alert). The page
// clock is pinned after midnight UTC, so a UTC-date slip fails.
//
// A. Past midnight, on load. Monday 18:00. Three days ago (Friday, Upper) is
//    open, Chest Flies 110 x 5, with a submitted session after it (Saturday,
//    120 x 5); yesterday (Sunday, Upper) is open, 110 x 3.
//      1. Both open sessions are saved submitted, with their own dates and
//         rows unchanged.
//      2. Friday's plateau busters are judged as of Friday: Saturday's later
//         120 x 5 is not its previous session, so it is not a buster (it beat
//         the week-old 100 x 4). Sunday's 3 reps, below Chest Flies' start of
//         4, are a buster.
//      3. The deck opens unlocked on the Schedule's Monday (Anterior), with
//         nothing logged, and no Day Breakdown or alert appears.
//      4. Settings Export then Import leaves the saved sessions as they were.
//
// B. The gap, on load. Today's Anterior session was logged 11:00 to 11:03.
//      1. Loaded at 18:59 (under 8 hours): still open, the day locked on
//         Anterior, Chest Flies still logged.
//      2. Loaded at 20:00 (9 hours): saved submitted with its date, the deck
//         unlocked with nothing logged, no Day Breakdown.
//      3. A LOG then starts a second session on the same date, open, and the
//         date's History card shows both.
//
// C. The page left open, no reload. Loaded at 11:05, two minutes after the
//    last log.
//      1. Back at 20:05: the session is submitted, the deck unlocked with
//         nothing logged.
//      2. A LOG at 20:05 starts a new session; back at 01:05 Tuesday, past
//         midnight, it is submitted too and the deck is on Posterior.
//
// D. Several open sessions close oldest first. A submitted 110 x 5, then two
//    open 110 x 5 sessions after it. The first open one made no progress, so
//    it is a buster; the second follows a buster session, which is recovery,
//    so it is not. Closed newest first, the second would see a first that
//    had no busters yet and be marked one.
//
// E. Old rows with no `loggedAt` stamps. Loaded at 23:00: today's unstamped
//    open session has no last LOG to measure, so it stays open; yesterday's
//    unstamped one is closed by its date. No console errors.
//
// F. Saved rep ranges, on load. Chest Flies is saved at 7 to 8 reps, and
//    yesterday's open session, its first, did 110 x 5. Under the saved range
//    5 is below the start of 7, so it is a buster; under the default range
//    (start 4) it would not be. Auto-submit on load must see the saved range.

const path = require('path');
const { start } = require('web-test-kit/lib/server');
const { launch, attachConsole, readDayToggle, setNow, gotoApp, reloadApp, waitFor } = require('../lib/browser');
const { ACTIVE, goToCard, goToCardAndLog, bottomNav } = require('../lib/deck');
const { seedPersonalApp, seedExerciseConfig, workoutEntry, ex } = require('../lib/state');
const { daysAgo, localDate, backgroundFor } = require('web-test-kit/lib/clock');
const { readHistoryCard } = require('../lib/history');
const { exportBackup, importBackup } = require('../lib/backup');
const { ANTERIOR, POSTERIOR } = require('../lib/program');
const { eq, ok } = require('web-test-kit/lib/assert');

const PERSONAL_APP_ROOT = path.resolve(__dirname, '..', '..');
const NS = 'gym-local:';
const FLIES = 'pecs-transverse-shoulder-adduction';
const FLIES_NAME = ANTERIOR[0];
const HOUR = 60 * 60 * 1000;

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

// A session whose Chest Flies row was logged `n` days before `now` at
// hour:00 to hour:03, dated at its last log, as a LOG dates it.
const session = (now, n, hour, day, weight, reps, submitted) => workoutEntry({
    date: at(now, n, hour, 3), day, submitted,
    exercises: [flies(weight, reps, at(now, n, hour))],
});

const savedHistory = (page) => page.evaluate((ns) =>
    JSON.parse(localStorage.getItem(ns + 'gymWorkoutHistory') || '[]'), NS);

// The saved sessions, newest first, as { date, type, submitted, busters }.
const sessions = async (page) => (await savedHistory(page))
    .slice()
    .sort((a, b) => new Date(b.date) - new Date(a.date))
    .map((w) => ({ date: w.date, type: w.day, submitted: !!w.submitted,
        busters: w.plateauBusters || [] }));
const brief = (list) => list.map((s) => [localDate(s.date), s.type, s.submitted]);

const loggedChips = (page) => page.$$eval(ACTIVE + ' .logged-chip', (e) => e.length);
const breakdownShown = (page) => page.evaluate(() =>
    Array.from(document.querySelectorAll('.modal .modal-title'))
        .some((t) => /Day Breakdown\s*$/.test(t.textContent)));

async function openPage(browser, url, now, history, overrides) {
    const page = await browser.newPage();
    const errors = attachConsole(page);
    const alerts = [];
    page.on('dialog', (d) => { alerts.push(d.message()); d.accept(); });
    await setNow(page, now);
    await gotoApp(page, url, 'seed');
    await seedPersonalApp(page, { workoutHistory: history });
    if (overrides) await seedExerciseConfig(page, { overrides });
    await page.evaluate((ns) =>
        localStorage.setItem(ns + 'lastBackupReminder', String(Date.now())), NS);
    await reloadApp(page);
    return { page, errors, alerts };
}

async function noErrors(opened, label) {
    eq(opened.errors.length, 0, `${label}: no console errors (got: ${JSON.stringify(opened.errors)})`);
    eq(opened.alerts, [], `${label}: no alert`);
    ok(!(await breakdownShown(opened.page)), `${label}: no Day Breakdown`);
}

(async () => {
    const server = await start({ root: PERSONAL_APP_ROOT });
    const url = server.url + '/index.html';
    const browser = await launch();
    try {
        // ================= A. Past midnight, on load ======================
        const NOW_A = '2026-11-23T18:00:00-07:00';
        const OLD = session(NOW_A, 10, 12, 'upper-2', '100', '4', true);
        const FRIDAY = session(NOW_A, 3, 19, 'upper-2', '110', '5', false);
        const SATURDAY = session(NOW_A, 2, 19, 'upper-2', '120', '5', true);
        const SUNDAY = session(NOW_A, 1, 19, 'upper-2', '110', '3', false);
        const a = await openPage(browser, url, NOW_A, [SUNDAY, SATURDAY, FRIDAY, OLD]);
        let page = a.page;

        const afterA = await sessions(page);
        eq(afterA, [
            { date: SUNDAY.date, type: 'upper-2', submitted: true, busters: [FLIES] },
            { date: SATURDAY.date, type: 'upper-2', submitted: true, busters: [] },
            { date: FRIDAY.date, type: 'upper-2', submitted: true, busters: [] },
            { date: OLD.date, type: 'upper-2', submitted: true, busters: [] },
        ], 'A1/A2: both open sessions closed on their own dates, judged as of them');
        const saved = await savedHistory(page);
        eq(saved.find((w) => w.date === FRIDAY.date).exercises, FRIDAY.exercises,
            'A1: Friday\'s rows are unchanged');
        eq(Object.keys(saved.find((w) => w.date === SUNDAY.date)).sort(), Object.keys(SUNDAY).sort(),
            'A1: no field was added');

        const toggle = await readDayToggle(page);
        eq([toggle.active, toggle.locked], ['anterior-2', false],
            'A3: the deck opens unlocked on Anterior, the Schedule\'s Monday');
        await goToCard(page, FLIES_NAME);
        eq(await loggedChips(page), 0, 'A3: nothing is logged today');
        await noErrors(a, 'A');

        const backup = await exportBackup(page);
        await importBackup(page, backup);
        eq(await sessions(page), afterA, 'A4: Export then Import leaves the sessions as they were');
        await page.close();

        // ================= B. The gap, on load ============================
        const morning = (now) => session(now, 0, 11, 'anterior-2', '105', '8', false);
        const OLD_B = session('2026-11-23T20:00:00-07:00', 7, 12, 'anterior-2', '100', '8', true);

        // 1. Under 8 hours: still open.
        const NOW_B1 = '2026-11-23T18:59:00-07:00';
        const b1 = await openPage(browser, url, NOW_B1, [morning(NOW_B1), OLD_B]);
        page = b1.page;
        eq(brief(await sessions(page))[0], ['2026-11-23', 'anterior-2', false],
            'B1: 7h56m after the last log the session is still open');
        let t = await readDayToggle(page);
        eq([t.active, t.locked], ['anterior-2', true], 'B1: still locked on Anterior');
        await goToCard(page, FLIES_NAME);
        eq(await loggedChips(page), 1, 'B1: Chest Flies still shows logged');
        await page.close();

        // 2. Nine hours: closed on its own date.
        const NOW_B2 = '2026-11-23T20:00:00-07:00';
        const MORNING = morning(NOW_B2);
        const b2 = await openPage(browser, url, NOW_B2, [MORNING, OLD_B]);
        page = b2.page;
        const afterB = await sessions(page);
        eq(brief(afterB)[0], ['2026-11-23', 'anterior-2', true], 'B2: the morning session is submitted');
        eq(afterB[0].date, MORNING.date, 'B2: it keeps its own date');
        t = await readDayToggle(page);
        eq([t.active, t.locked], ['anterior-2', false], 'B2: the deck is unlocked on the Schedule\'s day');
        await goToCard(page, FLIES_NAME);
        eq(await loggedChips(page), 0, 'B2: nothing shows logged');
        await noErrors(b2, 'B2');

        // 3. A LOG starts a second session on the same date.
        ok(await goToCardAndLog(page, FLIES_NAME), 'B3: Chest Flies logged at 20:00');
        eq(brief(await sessions(page)), [
            ['2026-11-23', 'anterior-2', false],
            ['2026-11-23', 'anterior-2', true],
            ['2026-11-16', 'anterior-2', true],
        ], 'B3: a new open session on the same date');
        await bottomNav(page, 'History');
        const card = await readHistoryCard(page, MORNING.date);
        eq(card.sessions.length, 2, 'B3: the date\'s History card shows both sessions');
        await page.close();

        // ============ C. The page left open, no reload ====================
        const NOW_C = '2026-11-23T11:05:00-07:00';
        const c = await openPage(browser, url, NOW_C,
            [morning(NOW_C), session(NOW_C, 7, 12, 'anterior-2', '100', '8', true)]);
        page = c.page;
        t = await readDayToggle(page);
        eq([t.active, t.locked], ['anterior-2', true], 'C: locked on Anterior at 11:05');

        // 1. Back at 20:05.
        await backgroundFor(page, 9 * HOUR);
        await waitFor(page, 'the morning session to be saved submitted', (ns) =>
            JSON.parse(localStorage.getItem(ns + 'gymWorkoutHistory') || '[]')
                .some((w) => w.day === 'anterior-2' && w.submitted && new Date(w.date).getDate() === 23
                    && new Date(w.date).getHours() === 11), NS);
        t = await readDayToggle(page);
        eq([t.active, t.locked], ['anterior-2', false], 'C1: the deck is unlocked at 20:05');
        await goToCard(page, FLIES_NAME);
        eq(await loggedChips(page), 0, 'C1: nothing shows logged');

        // 2. A LOG at 20:05, then back at 01:05 Tuesday.
        ok(await goToCardAndLog(page, FLIES_NAME), 'C2: Chest Flies logged at 20:05');
        eq(brief(await sessions(page))[0], ['2026-11-23', 'anterior-2', false], 'C2: a new open session');
        await backgroundFor(page, 5 * HOUR);
        await waitFor(page, 'the deck to roll over to Posterior', (sel, first) => {
            const slot = document.querySelector(sel);
            const el = slot && (slot.querySelector('.card-open-name') || slot.querySelector('.card-name'));
            return !!el && el.textContent.trim() === first;
        }, ACTIVE, POSTERIOR[0]);
        await waitFor(page, 'every session to be saved submitted', (ns) =>
            JSON.parse(localStorage.getItem(ns + 'gymWorkoutHistory') || '[]').every((w) => w.submitted), NS);
        eq(brief(await sessions(page)), [
            ['2026-11-23', 'anterior-2', true],
            ['2026-11-23', 'anterior-2', true],
            ['2026-11-16', 'anterior-2', true],
        ], 'C2: the evening session closed past midnight, on its own date');
        t = await readDayToggle(page);
        eq([t.active, t.locked], ['posterior-2', false], 'C2: unlocked on Posterior on Tuesday');
        await noErrors(c, 'C');
        await page.close();

        // ============ D. Oldest first ======================================
        const NOW_D = '2026-11-23T18:00:00-07:00';
        const BASE = session(NOW_D, 9, 19, 'upper-2', '110', '5', true);
        const FIRST = session(NOW_D, 3, 19, 'upper-2', '110', '5', false);
        const SECOND = session(NOW_D, 2, 19, 'upper-2', '110', '5', false);
        const d = await openPage(browser, url, NOW_D, [SECOND, FIRST, BASE]);
        page = d.page;
        eq((await sessions(page)).map((s) => [s.date, s.submitted, s.busters]), [
            [SECOND.date, true, []],
            [FIRST.date, true, [FLIES]],
            [BASE.date, true, []],
        ], 'D: the first is a buster, the second is recovery after it');
        await page.close();

        // ============ E. Rows with no loggedAt =============================
        const NOW_E = '2026-11-23T23:00:00-07:00';
        const bare = (n, hour) => workoutEntry({ date: at(NOW_E, n, hour), day: 'anterior-2', submitted: false,
            exercises: [ex(FLIES, FLIES_NAME, '105', '8')] });
        const e = await openPage(browser, url, NOW_E, [bare(0, 9), bare(1, 9)]);
        page = e.page;
        eq(brief(await sessions(page)), [
            ['2026-11-23', 'anterior-2', false],
            ['2026-11-22', 'anterior-2', true],
        ], 'E: today\'s unstamped session stays open; yesterday\'s closes by its date');
        await noErrors(e, 'E');
        await page.close();

        // ============ F. Saved rep ranges ==================================
        const NOW_F = '2026-11-23T18:00:00-07:00';
        const ONLY = session(NOW_F, 1, 19, 'upper-2', '110', '5', false);
        const f = await openPage(browser, url, NOW_F, [ONLY], { [FLIES]: { repMin: 7, repMax: 8 } });
        page = f.page;
        eq(await sessions(page), [
            { date: ONLY.date, type: 'upper-2', submitted: true, busters: [FLIES] },
        ], 'F: 5 reps is below the saved start of 7, so a buster');
        await noErrors(f, 'F');
        await page.close();

        console.log('PASS: open sessions auto-submit past their date or 8 hours after the last LOG, on load and on foreground.');
    } finally {
        await browser.close();
        await server.stop();
    }
})();
