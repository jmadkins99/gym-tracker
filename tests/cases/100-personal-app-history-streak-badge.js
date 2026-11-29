// What this test covers
// ----------------------
// What History's PR badge SAYS once an entry sits on a run. The badge itself is
// case 89's subject — when it appears, and against which baseline. This one is
// only about its text:
//
//   a lone PR                  PR   (unchanged, and that is the point)
//   the second in a row        ×2
//   the third in a row         ×3
//
// The number is the same flame pill the Workout card wears, so one streak is
// never described two ways: the newest History row and the card for that lift
// are asserted to read the same string.
//
// Recline Curls run the user's own example — 100, 95, 105, then 110 and 115.
// The 105 broke nothing and started nothing, so its row still reads "PR"; only
// once 110 lands does a count appear.
//
// The wrong answer worth naming is reading every row against TODAY. getPRStreak
// walks back from the present, which is right for a card and wrong for a
// ledger: borrow it here and all three Recline Curls rows read "×3", because
// the run they are all part of is three long as of now. Each row has to be
// counted as of its own day, which is what getPRStreakInWorkout does.
//
// Kelso Shrugs cover the restart: 100, 105, 105, 110, 115. The repeat ends the
// first run, so 110 is a lone PR again ("PR", not "3") and 115 reads 2.
//
// Shoulder Flexion Curls are the control — five flat sessions, no badge on any row.

const path = require('path');
const { start } = require('../lib/server');
const { launch, attachConsole, waitForApp, selectDayType, setNow } = require('../lib/browser');
const { daysAgo } = require('../lib/clock');
const { ACTIVE, bottomNav, goToCardById, revealCard } = require('../lib/deck');
const { seedPersonalApp, workoutEntry } = require('../lib/state');
const { readHistoryCard } = require('../lib/history');
const { eq, ok } = require('../lib/assert');

const PERSONAL_APP_ROOT = path.resolve(__dirname, '..', '..');
const BADGE_BORDER = 'rgb(212, 175, 55)';

// The page clock is pinned to a Phoenix evening, after midnight UTC, and the
// five sessions sit on the five days Monday to Friday of last week (9 to 5 days
// before NOW), so all of them are in the past (History has a card for each date
// up to today). The case visits each date's card.
const NOW = '2026-11-25T20:00:00-07:00';
const lastWeek = (dayOffset) => daysAgo(NOW, 9 - dayOffset);

const CURLS = 'Recline Curls';
const SHRUGS = 'Kelso Shrugs';
// The display name History renders it under, which is the live config's, not
// the one stored on the seeded rows. Renamed from Preacher Curls in Sep 2026;
// `preacher-curls` is still the id the seeds below use.
const PREACHER = 'Preacher Curls';

// One row per session, oldest first. The History screen renders them newest
// first, which is the order EXPECTED below is written in.
const SESSIONS = [
    { curls: '100', shrugs: '100' },
    { curls: '95',  shrugs: '105' },
    { curls: '105', shrugs: '105' },
    { curls: '110', shrugs: '110' },
    { curls: '115', shrugs: '115' },
];

// Newest first, mirroring the History screen.
const EXPECTED = [
    { curls: '×3', shrugs: '×2' },
    { curls: '×2', shrugs: 'PR' },
    { curls: 'PR', shrugs: null },
    { curls: null,   shrugs: 'PR' },
    { curls: null,   shrugs: null },
];

function buildHistory() {
    return SESSIONS.map((s, i) => workoutEntry({
        date: lastWeek(i),
        day: 'posterior',
        submitted: true,
        exercises: [
            { id: 'biceps-elbow-flexion-with-shoulder-extension', name: CURLS, weight: s.curls, reps: '4' },
            // Four reps, not three: three is the bottom of the dropdown, which the
            // app reads as a failed set and never badges however the weight moved.
            // Nothing here is about rep counts — every run below is driven by weight —
            // so the seed just has to sit above that floor.
            { id: 'traps-scapular-retraction', name: SHRUGS, weight: s.shrugs, reps: '4' },
            { id: 'biceps-elbow-flexion-with-shoulder-flexion', name: PREACHER, weight: '60', reps: '4' },
        ],
    }));
}

// Every seeded session's card, newest first, read one date at a time, each as
// { exercise name -> row }.
async function readHistory(page, history) {
    const dates = history.map((w) => w.date).reverse();
    const items = [];
    for (const date of dates) {
        const card = await readHistoryCard(page, date);
        items.push(Object.fromEntries(card.rows.map((r) => [r.name, r])));
    }
    return items;
}

async function readCardBadge(page, exerciseId) {
    await goToCardById(page, exerciseId);
    await revealCard(page);
    return page.evaluate((sel) => {
        const badge = document.querySelector(sel + ' .streak-badge');
        return badge ? window.pillView(badge).visible : null;
    }, ACTIVE);
}

(async () => {
    const server = await start({ root: PERSONAL_APP_ROOT });
    const browser = await launch();
    try {
        const page = await browser.newPage();
        const errors = attachConsole(page);
        await setNow(page, NOW);
        await page.goto(server.url + '/index.html', { waitUntil: 'networkidle0' });
        await seedPersonalApp(page, { workoutHistory: buildHistory() });
        await page.evaluate(() => localStorage.setItem('gym-local:lastBackupReminder', String(Date.now())));
        await page.reload({ waitUntil: 'networkidle0' });
        await waitForApp(page);
        await selectDayType(page, 'posterior-2');

        eq(await readCardBadge(page, 'biceps-elbow-flexion-with-shoulder-extension'), '×3',
            'the card counts the Recline Curls run at three');
        eq(await readCardBadge(page, 'traps-scapular-retraction'), '×2',
            'the card counts the Kelso Shrugs run at two, the repeat having ended the first');
        eq(await readCardBadge(page, 'biceps-elbow-flexion-with-shoulder-flexion'), null,
            'five flat sessions earn no card badge');

        // History opens on today; visit each seeded session's date, newest first.
        await bottomNav(page, 'History');
        const items = await readHistory(page, buildHistory());
        eq(items.length, SESSIONS.length, 'History shows all five seeded sessions');

        EXPECTED.forEach((want, i) => {
            const age = i === 0 ? 'newest' : `${i} session(s) back`;
            for (const name of [CURLS, SHRUGS, PREACHER]) {
                ok(items[i][name], `${name}, ${age}: the exercise has a row on its card`);
            }
            eq(items[i][CURLS].badge?.text ?? null, want.curls,
                `Recline Curls, ${age}: badge reads the run as of that session`);
            eq(items[i][SHRUGS].badge?.text ?? null, want.shrugs,
                `Kelso Shrugs, ${age}: badge reads the run as of that session`);
            eq(items[i][PREACHER].badge?.text ?? null, null,
                `${PREACHER}, ${age}: a flat session never badges`);
        });

        // The counted badge is the card's pill, not a second thing that happens
        // to say a number: same container class, same gold outline, and the
        // count is on data-streak exactly as the card puts it there.
        const newest = items[0][CURLS].badge;
        ok(newest.className.includes('streak-badge'),
            'the counted History badge reuses the streak-badge container class');
        eq(newest.border, BADGE_BORDER, 'the counted History badge keeps the shared gold border');
        eq(newest.streak, '3', 'the counted History badge carries the count on data-streak');
        eq(items[2][CURLS].badge.streak, null,
            'a lone PR is not a run, so its badge carries no data-streak');

        eq(errors, [], 'no console errors');
        console.log('PASS: History PR badges count the run as of each session.');
    } finally {
        await browser.close();
        await server.stop();
    }
})().catch(err => {
    console.error('FAIL:', err.message);
    if (err.stack) console.error(err.stack);
    process.exit(1);
});
