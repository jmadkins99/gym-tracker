// What this test covers
// ----------------------
// The PR streak badge, built the way a user actually builds one: by typing a
// weight and picking reps on the card and tapping LOG, seven sessions running.
// Nothing here is seeded into history — if the weight field stops committing,
// or the reps select stops firing onChange, or the badge gets wired to the
// wrong value, this fails.
//
// The row that matters is round 4. Hitting the top of the rep range makes
// getSimplePR bump the weight and repsDefault reset the dropdown to the
// exercise's start reps, so the app's own progression always looks like a rep
// regression on the session right after a bump.
// getPRStreak treats any weight increase as extending the streak precisely so
// that bump keeps the run alive; read literally ("reps down breaks it") the
// badge could never climb past 2 and would mean nothing. Flip the `weight up`
// branch of extendsStreak to false and round 4 is what catches it.
//
// The numbers are improvements, not sessions: round 1 establishes the baseline
// and carries no badge, and round 2 — the first session that beats it — reads 1.
//
// Also pins that the badge never lands inside .exercise-name — roughly twenty
// other cases compare that node's textContent to the bare exercise name.

const path = require('path');
const { start } = require('../lib/server');
const { launch, attachConsole, waitForApp, selectDayType, tap, waitFor } = require('../lib/browser');
const { ACTIVE, goToCardById, revealCard, logCardById, submitDay } = require('../lib/deck');
const { seedPersonalApp } = require('../lib/state');
const { eq, ok } = require('../lib/assert');
const { setNow, daysAgo, localDate } = require('../lib/clock');

const PERSONAL_APP_ROOT = path.resolve(__dirname, '..', '..');
const NS = 'gym-local:';
// Pinned after midnight UTC (20:00 Phoenix), when the UTC date is already
// tomorrow, so a day compared by its UTC date would be off by one.
const NOW = '2026-11-25T20:00:00-07:00';
const EXERCISE = 'pecs-transverse-shoulder-adduction-with-elbow-extension';

// React installs its own value setter on the input/select prototypes, so a
// plain `el.value = x` is invisible to it. Same native-setter dance as case 23.
async function enterSet(page, exerciseId, weight, reps) {
    await goToCardById(page, exerciseId);
    await revealCard(page);
    await page.evaluate((sel, w, r) => {
        const card = document.querySelector(sel);

        const input = card.querySelector('input[type="number"]');
        const inputSetter = Object.getOwnPropertyDescriptor(
            window.HTMLInputElement.prototype, 'value').set;
        inputSetter.call(input, w);
        input.dispatchEvent(new Event('input', { bubbles: true }));

        const select = card.querySelector('select[data-field="reps"]');
        const selectSetter = Object.getOwnPropertyDescriptor(
            window.HTMLSelectElement.prototype, 'value').set;
        selectSetter.call(select, r);
        select.dispatchEvent(new Event('change', { bubbles: true }));
    }, ACTIVE, weight, reps);
    // No wait here. React 18 handles input and change as discrete events and
    // commits their state before dispatchEvent returns, and the DOM values just
    // written cannot tell whether it did. What can is the saved set: logCard
    // below waits for exactly these values to reach storage.
}

// Tap LOG on the active card and wait for the set to land in today's (not
// yet backdated) entry.
async function logCard(page, exerciseId, weight, reps) {
    await tap(page, `${ACTIVE} [data-exercise-id="${exerciseId}"] button`, { text: /LOG/i });
    await waitFor(page, `the ${weight} x ${reps} set to be saved`, (ns, id, w, r) =>
        JSON.parse(localStorage.getItem(ns + 'gymWorkoutHistory') || '[]').some(e => !e.backdated &&
            (e.exercises || []).some(x => x.id === id && x.weight === w && x.reps === r)),
    NS, exerciseId, weight, reps);
}

// completeDay only ever submits *today's* workout, and logExercise rewrites
// `date` to now on every tap, so one browser session can only ever produce one
// dated entry. Backdating the entry we just submitted and reloading is what
// lets a seven-session streak be built through the real UI.
async function backdateAndReload(page, daysBack) {
    await page.evaluate((ns, date) => {
        const key = ns + 'gymWorkoutHistory';
        const hist = JSON.parse(localStorage.getItem(key) || '[]');
        const latest = hist.find(w => w.submitted && !w.backdated);
        latest.date = date;
        latest.backdated = true;
        localStorage.setItem(key, JSON.stringify(hist));
    }, NS, daysAgo(NOW, daysBack));
    await page.reload({ waitUntil: 'networkidle0' });
    await waitForApp(page);
    await selectDayType(page, 'anterior-2');
}

async function readBadge(page, exerciseId) {
    // The streak badge sits beside the exercise name on the card's REVEALED
    // face, so the card has to be navigated to and opened to read it. On the
    // old list every badge was on screen at once.
    await goToCardById(page, exerciseId);
    await revealCard(page);
    return page.evaluate((sel) => {
        const el = document.querySelector(sel + ' .streak-badge');
        return el ? window.pillView(el).visible : null;
    }, ACTIVE);
}

// The most recently backdated entry's values for our exercise, read straight
// out of storage: a badge computed from values the user never entered would
// otherwise look like a pass.
async function readStored(page, exerciseId, daysBack) {
    const hist = await page.evaluate((ns) =>
        JSON.parse(localStorage.getItem(ns + 'gymWorkoutHistory') || '[]'), NS);
    const target = localDate(daysAgo(NOW, daysBack));
    const entry = hist.find(w => localDate(w.date) === target);
    if (!entry) return null;
    const ex = entry.exercises.find(e => e.id === exerciseId);
    return ex ? { weight: ex.weight, reps: ex.reps } : null;
}

// weight, reps, days-ago to backdate to, expected badge after the reload.
const ROUNDS = [
    { weight: '140', reps: '4', daysAgo: 13, badge: null,   why: 'the first session is a baseline, not an improvement' },
    { weight: '140', reps: '5', daysAgo: 11, badge: 'PR', why: 'reps up at the same weight is the first improvement; the badge turns on at 1' },
    { weight: '140', reps: '6', daysAgo: 9,  badge: '×2', why: 'reps up again keeps it climbing' },
    { weight: '145', reps: '4', daysAgo: 7,  badge: '×3', why: 'weight up with reps down STILL extends (the whole rule)' },
    { weight: '145', reps: '5', daysAgo: 5,  badge: '×4', why: 'climbing resumes after the bump' },
    { weight: '145', reps: '5', daysAgo: 3,  badge: null,   why: 'an identical session breaks the streak' },
    { weight: '135', reps: '6', daysAgo: 1,  badge: null,   why: 'a weight drop breaks it even though reps rose' },
];

(async () => {
    const server = await start({ root: PERSONAL_APP_ROOT });
    const browser = await launch();
    try {
        const page = await browser.newPage();
        const errors = attachConsole(page);
        await setNow(page, NOW);
        await page.goto(server.url + '/index.html', { waitUntil: 'networkidle0' });
        await seedPersonalApp(page, { workoutHistory: [] });
        await page.evaluate((ns) => localStorage.setItem(ns + 'lastBackupReminder', String(Date.now())), NS);
        await page.reload({ waitUntil: 'networkidle0' });
        await waitForApp(page);
        await selectDayType(page, 'anterior-2');

        for (let i = 0; i < ROUNDS.length; i++) {
            const round = ROUNDS[i];
            const label = `round ${i + 1} (${round.weight}x${round.reps})`;

            await enterSet(page, EXERCISE, round.weight, round.reps);
            await logCard(page, EXERCISE, round.weight, round.reps);
            await submitDay(page);
            await backdateAndReload(page, round.daysAgo);

            const stored = await readStored(page, EXERCISE, round.daysAgo);
            ok(stored, `${label}: the session persisted`);
            eq(stored.weight, round.weight, `${label}: stored the typed weight`);
            eq(stored.reps, round.reps, `${label}: stored the picked reps`);

            const badge = await readBadge(page, EXERCISE);
            eq(badge, round.badge, `${label}: ${round.why}`);

            // The badge must be a sibling of .exercise-name, never a child.
            if (round.badge) {
                // The name node is .card-open-name on the deck. The invariant
                // is unchanged and still worth pinning: the badge is a SIBLING
                // of the name, never a child, so this reads the bare name.
                const name = await page.evaluate((sel) => {
                    const el = document.querySelector(sel + ' .card-open-name');
                    return el ? window.pillView(el).visible : null;
                }, ACTIVE);
                eq(name, 'Chest Press',
                    `${label}: .exercise-name is still the bare name with a badge showing`);
            }
        }

        eq(errors, [], 'no console errors while building the streak');
        console.log('PASS: a PR streak builds through the real weight/reps inputs, survives a weight bump, and breaks on a repeat or a drop.');
    } finally {
        await browser.close();
        await server.stop();
    }
})().catch(err => {
    console.error('FAIL:', err.message);
    if (err.stack) console.error(err.stack);
    process.exit(1);
});
