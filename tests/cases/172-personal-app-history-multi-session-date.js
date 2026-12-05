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
//      moves to the neighbouring date and not to a second card.

const path = require('path');
const { start } = require('../lib/server');
const { launch, attachConsole, waitForApp, tap, waitFor, setNow } = require('../lib/browser');
const { seedPersonalApp, workoutEntry } = require('../lib/state');
const { eq, ok } = require('../lib/assert');
const { HISTORY_CARD, readHistoryCard, historyGoTo, historyPress, shownDate, dateKey } = require('../lib/history');
const { waitForDeckToSettle } = require('../lib/deck');

const PERSONAL_APP_ROOT = path.resolve(__dirname, '..', '..');

const NOW = '2026-11-25T20:00:00-07:00';
const at = (day, hour) => new Date(2026, 10, day, hour, 0, 0, 0).toISOString();

const CHEST = 'pecs-transverse-shoulder-adduction-with-elbow-extension';
const MORNING = workoutEntry({ date: at(20, 8), day: 'anterior',
    exercises: [{ id: CHEST, name: 'Chest Press', weight: '190', reps: '5' }] });
const EVENING = workoutEntry({ date: at(20, 18), day: 'posterior',
    exercises: [{ id: CHEST, name: 'Chest Press', weight: '200', reps: '6' }] });
const LONE = workoutEntry({ date: at(18, 9), day: 'anterior',
    exercises: [{ id: CHEST, name: 'Chest Press', weight: '185', reps: '5' }] });

const readSessions = (page) => page.evaluate((sel) =>
    Array.from(document.querySelector(sel).querySelectorAll('.history-item')).map((s) => ({
        label: s.querySelector('.history-day-label').firstChild.textContent.trim(),
        data: Array.from(s.querySelectorAll('.history-exercise-data > div:first-child')).map((d) => d.textContent.trim()),
        edit: s.querySelectorAll('[aria-label="Edit workout"]').length,
    })), HISTORY_CARD);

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
        await seedPersonalApp(page, { workoutHistory: [EVENING, MORNING, LONE] });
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
        ok(two[0].data.some((d) => d.includes('190lbs × 5')), 'the older session shows its own rows');
        ok(two[1].data.some((d) => d.includes('200lbs × 6')), 'the newer session shows its own rows');
        eq(two.map((s) => s.edit), [1, 1], 'each session has its own Edit gear');

        // === 2. Edit on the second changes only the second ============
        await page.evaluate((sel) => {
            document.querySelector(sel).querySelectorAll('[aria-label="Edit workout"]')[1].click();
        }, HISTORY_CARD);
        await waitFor(page, 'the edit modal', () =>
            !!document.querySelector('.modal input[placeholder="Weight"]'));
        await page.evaluate(() => {
            const input = document.querySelector('.modal input[placeholder="Weight"]');
            const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
            setter.call(input, '210');
            input.dispatchEvent(new Event('input', { bubbles: true }));
        });
        await tap(page, '.modal button', { text: /save/i });
        await waitFor(page, 'the edit modal to close', () => !document.querySelector('.modal'));
        const after = await stored(page);
        const weightOf = (date) => after.find((w) => w.date === date).exercises[0].weight;
        eq(weightOf(EVENING.date), '210', 'Edit on the second session saved its change');
        eq(weightOf(MORNING.date), '190', 'the first session is untouched');
        const edited = await readSessions(page);
        ok(edited[0].data.some((d) => d.includes('190lbs')) && edited[1].data.some((d) => d.includes('210lbs')),
            'the card shows the edit on the second session only');

        // === 3. One session and a rest date look as before ==========
        await historyGoTo(page, LONE.date);
        const lone = await readSessions(page);
        eq(lone.length, 1, 'a date with one session shows one session');
        eq(lone[0].edit, 1, 'with one Edit gear');
        await historyGoTo(page, at(19, 9));
        const rest = await readHistoryCard(page);
        ok(rest.rest && rest.buttons === 0, 'a rest date still reads "No workout"');

        // === 4. Navigation: one card per date ========================
        await historyGoTo(page, DAY);
        await waitForDeckToSettle(page);
        await historyPress(page, 'prev');
        eq(await shownDate(page), dateKey(at(19, 9)), 'Previous day from a two-session date moves one date');
        await historyPress(page, 'next');
        eq(await shownDate(page), DAY, 'and Next day comes back to it');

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
