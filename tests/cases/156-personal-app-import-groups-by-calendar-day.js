// What this test covers
// ----------------------
// The first sign-in import groups workouts by calendar day, not by the UTC
// date of the saved timestamp (spec #63, ticket #65, refines #50).
//
// A workout's timestamp is UTC, so in Phoenix anything logged after 17:00 is
// already "tomorrow" in UTC. Grouping by the sliced UTC date merged a Monday
// 18:00 workout with a Tuesday 09:00 one and silently dropped one of them.
//
// The page clock is pinned to 20:00 Phoenix (after midnight UTC) and
// `migrateLocalToFirestore` is driven through the shared fake `firebase`
// (lib/fakeFirestore.js). Three runs, each on a fresh fake cloud, and in each
// the import deletes nothing and writes each workout to its own doc:
//   1. Monday 18:00 and Tuesday 09:00 both upload.
//   2. A cloud workout from Monday blocks only the local Monday workout; the
//      Tuesday one still uploads.
//   3. Two local workouts on one calendar day: the submitted one wins. An old
//      row with no type, no submitted flag and no entryId still imports.
//
// To verify this test is real: put `.slice(0, 10)` back into `dayOf` in
// migrateLocalToFirestore (storageRepo.js) and runs 1 and 2 fail. Give two
// local workouts from different days one shared entryId and run 1 fails.

const path = require('path');
const { start } = require('../lib/server');
const { launch, attachConsole, waitForApp, setNow } = require('../lib/browser');
const { eq, ok } = require('../lib/assert');
const { localDate, daysAgo } = require('../lib/clock');
const { installFakeFirestore } = require('../lib/fakeFirestore');

const ROOT = path.resolve(__dirname, '..', '..');

const NOW = '2026-11-25T20:00:00-07:00';   // 2026-11-26 03:00 UTC

// Local times on Phoenix calendar days (no daylight saving), derived from NOW.
const at = (n, hhmm) => localDate(daysAgo(NOW, n)) + 'T' + hhmm + ':00-07:00';
const MON_18 = at(2, '18:00');   // UTC: the next day, 01:00
const TUE_09 = at(1, '09:00');   // UTC: the same day, 16:00
const TUE_15 = at(1, '15:00');
const MON_10 = at(2, '10:00');
const DAY_MON = localDate(MON_18);
const DAY_TUE = localDate(TUE_09);
const DAY_OLD = localDate(daysAgo(NOW, 4));

// Runs one import against a fresh fake cloud (lib/fakeFirestore.js) and
// returns what it did: every delete it made (single or batched), every
// workout it uploaded with the doc it landed on, and whether the seeded cloud
// docs are unchanged. `cloud` rows are stored under made-up ids (cloud-0, ...).
const IMPORT_PROBE = async (scenario) => {
    const fake = makeFakeFirestore();
    window.firebase = fake.firebase;
    const cloudPaths = scenario.cloud.map((w, i) => 'users/u/workouts/cloud-' + i);
    scenario.cloud.forEach((w, i) => fake.stored.set(cloudPaths[i], w));
    localStorage.setItem('gym-local:gymWorkoutHistory', JSON.stringify(scenario.local));
    await migrateLocalToFirestore({ uid: 'u' });
    const uploads = fake.calls.filter(c => c.op === 'set' && c.path.indexOf('/workouts/') !== -1);
    return {
        deleted: fake.calls.filter(c => c.op === 'delete').map(c => c.path),
        uploads: uploads.map(c => ({ path: c.path, entryId: c.data.entryId })),
        cloudKept: cloudPaths.every((p, i) =>
            JSON.stringify(fake.stored.get(p)) === JSON.stringify(scenario.cloud[i])),
        landed: uploads.map(c => fake.stored.get(c.path)),
    };
};

// Runs IMPORT_PROBE and returns the uploaded workouts as the cloud now holds
// them. Every run also checks that the import deleted nothing, left the
// seeded cloud docs as they were, and wrote each workout to its own doc,
// named by its entryId, directly under users/u/workouts/: two imports
// written to one document fail here.
const runImport = async (page, scenario, label) => {
    const r = await page.evaluate(IMPORT_PROBE, scenario);
    eq(r.deleted, [], label + ': the import deletes no cloud doc');
    eq(r.cloudKept, true, label + ': the seeded cloud docs are unchanged');
    r.uploads.forEach(u => eq(u.path, 'users/u/workouts/' + u.entryId,
        label + ': a workout lands on the doc named by its entryId'));
    r.uploads.forEach(u => ok(/^[^/]+$/.test(String(u.entryId)),
        label + ': an entryId is one path segment, not ' + u.entryId));
    eq(new Set(r.uploads.map(u => u.path)).size, r.uploads.length,
        label + ': each upload lands on its own doc, not ' + r.uploads.map(u => u.path).join(', '));
    return r.landed;
};

// The app saves timestamps as UTC ISO strings (toISOString), so seed the same.
const iso = (t) => new Date(t).toISOString();

const row = (date, extra = {}) => ({
    date: iso(date), day: 'anterior', week: 1, submitted: true, plateauBusters: [],
    exercises: [{ id: 'pecs-shoulder-flexion', name: 'Low to High Flies', type: 'standard',
        weight: '110', reps: '6' }],
    ...extra,
});

(async () => {
    const server = await start({ root: ROOT });
    const browser = await launch();
    try {
        const page = await browser.newPage();
        const errors = attachConsole(page);
        await setNow(page, NOW);
        await installFakeFirestore(page);
        await page.goto(server.url + '/index.html', { waitUntil: 'networkidle0' });
        await page.evaluate(() => {
            localStorage.setItem('gym-local:lastBackupReminder', String(Date.now()));
        });
        await page.reload({ waitUntil: 'networkidle0' });
        await waitForApp(page);

        // The pinned instant is the next day in UTC, so the UTC day differs
        // from the calendar day here.
        eq(await page.evaluate(() => new Date().getUTCDate()), 26,
            'the pinned clock is already the next day in UTC');
        eq(localDate(NOW), '2026-11-25', 'and still the 25th on the calendar');

        // 1. Both days upload.
        const r1 = await runImport(page,
            { cloud: [], local: [row(MON_18), row(TUE_09)] }, 'run 1');
        eq(r1.map(w => localDate(w.date)).sort(), [DAY_MON, DAY_TUE],
            'Monday 18:00 and Tuesday 09:00 both upload');

        // 2. A cloud workout blocks only the same calendar day.
        const r2 = await runImport(page,
            { cloud: [row(MON_10)], local: [row(MON_18), row(TUE_09)] }, 'run 2');
        eq(r2.map(w => localDate(w.date)), [DAY_TUE],
            'a cloud Monday blocks the local Monday and nothing else');

        // 3. Duplicates on one day: the submitted one wins; old rows import.
        const old = { date: daysAgo(NOW, 4),
            exercises: [{ id: 'pecs-shoulder-flexion', name: 'Low to High Flies', weight: '100', reps: '5' }] };
        const r3 = await runImport(page, { cloud: [], local: [
            row(TUE_09, { submitted: false, week: 7 }), row(TUE_15, { week: 9 }), old] }, 'run 3');
        eq(r3.length, 2, 'two calendar days upload');
        eq(r3.find(w => localDate(w.date) === DAY_TUE).week, 9,
            'the submitted workout wins the duplicate day');
        const oldUp = r3.find(w => localDate(w.date) === DAY_OLD);
        eq(oldUp.exercises[0].weight, '100', 'an old row without newer fields still imports');
        eq(typeof oldUp.entryId, 'string', 'and gets an entryId');

        eq(errors, [], 'no console errors');
        console.log('PASS: first sign-in import groups workouts by calendar day.');
    } finally {
        await browser.close();
        await server.stop();
    }
})().catch(err => {
    console.error('FAIL:', err.message);
    if (err.stack) console.error(err.stack);
    process.exit(1);
});
