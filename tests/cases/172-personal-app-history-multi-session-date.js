// What this test covers
// ----------------------
// A History card for a date holding more than one session (after Submit Day
// the next LOG on the same date starts a second session) shows ALL of them,
// oldest first, stacked on the one card. Before this the card showed only the
// session stored last, so the other's lifts were saved and counted towards
// "Last:" and PR streaks yet invisible in History.
//
// Pinned here:
//   1. Both sessions render, oldest first, each with its own day label and
//      rows (the seeded order is newest first, so a card that takes the
//      first or last one stored fails).
//   2. Each session has its own Edit gear, and Save on the second changes
//      only that session: the first session's saved data is untouched.
//   3. A date with one session and a rest date render as before (one gear,
//      "No workout").
//   4. Navigation is unchanged: still one card per date, so Previous day
//      moves to the neighbouring date and not to a second card, and the 7-day
//      jumps land on the two-session date and leave it again.
//   5. Each session is a full History session: a current-program one lists its
//      own day's roster in its program order, and carries its own PR badge
//      and row time (a one-session card cannot show both sessions' badges).

const path = require('path');
const { start } = require('../lib/server');
const { launch, attachConsole, waitForApp, tap, waitFor, setNow } = require('../lib/browser');
const { seedPersonalApp, workoutEntry, ex } = require('../lib/state');
const { daysAgo } = require('../lib/clock');
const { ANTERIOR, POSTERIOR } = require('../lib/program');
const { eq, ok } = require('../lib/assert');
const { readHistoryCard, historyGoTo, tapHistoryEdit, historyPress, shownDate, dateKey } = require('../lib/history');
const { waitForDeckToSettle } = require('../lib/deck');

const PERSONAL_APP_ROOT = path.resolve(__dirname, '..', '..');

const NOW = '2026-11-25T20:00:00-07:00';
// The calendar day `n` days before NOW, at `hour` o'clock local time.
const at = (n, hour) => {
    const d = new Date(daysAgo(NOW, n));
    d.setHours(hour, 0, 0, 0);
    return d.toISOString();
};
const minutesAfter = (iso, m) => new Date(new Date(iso).getTime() + m * 60000).toISOString();

const CHEST = 'pecs-transverse-shoulder-adduction-with-elbow-extension';
const CURLS = 'biceps-elbow-flexion-with-shoulder-extension';

// The two-session date: a morning Anterior and an evening Posterior of the
// current program, each logging one movement that beats the earlier session
// of it (a PR) and carrying the timestamps of a 3 and a 4 minute movement.
const SPLIT = 5;
const MORNING = workoutEntry({ date: at(SPLIT, 8), day: 'anterior-2',
    exercises: [{ ...ex(CHEST, 'Chest Press', '190', '6'),
        startedAt: at(SPLIT, 8), loggedAt: minutesAfter(at(SPLIT, 8), 3) }] });
const EVENING = workoutEntry({ date: at(SPLIT, 18), day: 'posterior-2',
    exercises: [{ ...ex(CURLS, 'Recline Curls', '60', '6'),
        startedAt: at(SPLIT, 18), loggedAt: minutesAfter(at(SPLIT, 18), 4) }] });
// Earlier sessions: the baselines the two PRs beat, and a lone session on
// day 'anterior' (the program before this one), stored in the older layout.
const BASE_A = workoutEntry({ date: at(12, 8), day: 'anterior-2',
    exercises: [ex(CHEST, 'Chest Press', '180', '6')] });
const BASE_P = workoutEntry({ date: at(11, 18), day: 'posterior-2',
    exercises: [ex(CURLS, 'Recline Curls', '55', '6')] });
const LONE = workoutEntry({ date: at(7, 9), day: 'anterior',
    exercises: [ex(CHEST, 'Chest Press', '185', '6')] });

const readSessions = async (page) => (await readHistoryCard(page)).sessions;

const stored = (page) => page.evaluate(() =>
    JSON.parse(localStorage.getItem('gym-local:gymWorkoutHistory')));

(async () => {
    const server = await start({ root: PERSONAL_APP_ROOT });
    const browser = await launch();
    try {
        const page = await browser.newPage();
        const errors = attachConsole(page);
        await setNow(page, NOW);
        await page.goto(server.url + '/index.html', { waitUntil: 'networkidle0' });
        // Newest first, as the app stores it.
        await seedPersonalApp(page, { workoutHistory: [EVENING, MORNING, LONE, BASE_P, BASE_A] });
        await page.evaluate(() =>
            localStorage.setItem('gym-local:lastBackupReminder', String(Date.now())));
        await page.reload({ waitUntil: 'networkidle0' });
        await waitForApp(page);
        await tap(page, '.bottom-nav-btn', { text: /History/ });

        const DAY = dateKey(MORNING.date);

        // === 1. Both sessions, oldest first ============================
        await readHistoryCard(page, DAY);
        const two = await readSessions(page);
        eq(two.map((s) => s.label), ['Anterior', 'Posterior'], 'both sessions show, oldest first');
        ok(two[0].data.some((d) => d.includes('190lbs × 6')), 'the older session shows its own rows');
        ok(two[1].data.some((d) => d.includes('60lbs × 6')), 'the newer session shows its own rows');
        eq(two.map((s) => s.edit), [1, 1], 'each session has its own Edit gear');

        // === 2. Edit on the second changes only the second ============
        await tapHistoryEdit(page, 1);
        await waitFor(page, 'the edit modal', () =>
            !!document.querySelector('.modal input[placeholder="Weight"]'));
        await page.evaluate(() => {
            const block = Array.from(document.querySelectorAll('.modal > div')).find((d) =>
                d.firstElementChild && d.firstElementChild.textContent.trim() === 'Recline Curls');
            const input = block.querySelector('input[type="number"]:not([data-field])');
            const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
            setter.call(input, '65');
            input.dispatchEvent(new Event('input', { bubbles: true }));
        });
        await tap(page, '.modal button', { text: /save/i });
        await waitFor(page, 'the edit modal to close', () => !document.querySelector('.modal'));
        const after = await stored(page);
        const weightOf = (date) => after.find((w) => w.date === date).exercises[0].weight;
        eq(weightOf(EVENING.date), '65', 'Edit on the second session saved its change');
        eq(weightOf(MORNING.date), '190', 'the first session is untouched');
        const edited = await readSessions(page);
        ok(edited[0].data.some((d) => d.includes('190lbs')) && edited[1].data.some((d) => d.includes('65lbs')),
            'the card shows the edit on the second session only');

        // === 3. One session and a rest date look as before ==========
        await historyGoTo(page, LONE.date);
        const lone = await readSessions(page);
        eq(lone.length, 1, 'a date with one session shows one session');
        eq(lone[0].edit, 1, 'with one Edit gear');
        await historyGoTo(page, at(SPLIT + 1, 9));
        const rest = await readHistoryCard(page);
        ok(rest.rest && rest.buttons === 0, 'a rest date still reads "No workout"');

        // === 4. Navigation: one card per date ========================
        await historyGoTo(page, DAY);
        await waitForDeckToSettle(page);
        await historyPress(page, 'prev');
        eq(await shownDate(page), dateKey(at(SPLIT + 1, 9)), 'Previous day from a two-session date moves one date');
        await historyPress(page, 'next');
        eq(await shownDate(page), DAY, 'and Next day comes back to it');

        // The 7-day jumps: from the first date (12 days back) one jump forward
        // is the two-session date (5 back), and one jump back leaves it.
        await historyGoTo(page, BASE_A.date);
        await historyPress(page, 'forward');
        eq(await shownDate(page), DAY, 'Week forward from 7 days earlier lands on the two-session date');
        eq((await readSessions(page)).length, 2, 'and shows both its sessions');
        await historyPress(page, 'back');
        eq(await shownDate(page), dateKey(BASE_A.date), 'Week back leaves it for the date 7 days earlier');

        // === 5. Each session is a full History session ================
        // (The curls PR still holds after the edit in 2: 65 beats 55.)
        await readHistoryCard(page, DAY);
        const [am, pm] = await readSessions(page);
        eq(am.rows.map((r) => r.name), ANTERIOR, 'the morning session lists Anterior\'s roster in its order');
        eq(pm.rows.map((r) => r.name), POSTERIOR, 'the evening session lists Posterior\'s roster in its order');
        const row = (session, name) => session.rows.find((r) => r.name === name);
        eq(row(am, 'Chest Press').pr, '2', 'the morning session\'s Chest Press carries its own run of 2 (180, 185, 190)');
        eq(row(pm, 'Recline Curls').pr, 'PR', 'the evening session\'s Recline Curls carries its PR badge');
        eq(am.rows.filter((r) => r.pr).length, 1, 'the morning session has no other badge');
        eq(pm.rows.filter((r) => r.pr).length, 1, 'the evening session has no other badge');
        eq(row(am, 'Chest Press').time, '3:00', 'the morning row shows its own time');
        eq(row(pm, 'Recline Curls').time, '4:00', 'the evening row shows its own time');

        eq(errors.length, 0, `no console errors (got: ${JSON.stringify(errors)})`);
        console.log('PASS: a History card shows every session on its date, oldest first.');
    } finally {
        await browser.close();
        await server.stop();
    }
})().catch((err) => {
    console.error('FAIL:', err.message);
    if (err.stack) console.error(err.stack);
    process.exit(1);
});
