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
const { eq } = require('../lib/assert');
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
// returns every workout it uploaded, read back from the doc it landed on.
// The run fails if the import deletes anything (single or batched), or if an
// upload is not its own direct child of users/u/workouts/, named by its
// entryId: two imports written to one document fail here.
// `cloud` rows are stored under made-up ids (cloud-0, cloud-1, ...).
const IMPORT_PROBE = async (scenario) => {
    const fake = makeFakeFirestore();
    window.firebase = fake.firebase;
    scenario.cloud.forEach((w, i) => fake.stored.set('users/u/workouts/cloud-' + i, w));
    localStorage.setItem('gym-local:gymWorkoutHistory', JSON.stringify(scenario.local));
    await migrateLocalToFirestore({ uid: 'u' });

    const deleted = fake.calls.filter(c => c.op === 'delete').map(c => c.path);
    if (deleted.length) throw new Error('the import deleted cloud docs: ' + deleted.join(', '));

    const uploads = fake.calls.filter(c => c.op === 'set' && c.path.indexOf('/workouts/') !== -1);
    const paths = uploads.map(c => c.path);
    uploads.forEach((c) => {
        if (c.path !== 'users/u/workouts/' + c.data.entryId) {
            throw new Error('a workout landed off its own doc: ' + c.path +
                ' (entryId ' + c.data.entryId + ')');
        }
    });
    if (new Set(paths).size !== paths.length) {
        throw new Error('two uploads landed on one doc: ' + paths.join(', '));
    }
    return paths.map(p => fake.stored.get(p));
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
        const r1 = await page.evaluate(IMPORT_PROBE,
            { cloud: [], local: [row(MON_18), row(TUE_09)] });
        eq(r1.map(w => localDate(w.date)).sort(), [DAY_MON, DAY_TUE],
            'Monday 18:00 and Tuesday 09:00 both upload');

        // 2. A cloud workout blocks only the same calendar day.
        const r2 = await page.evaluate(IMPORT_PROBE,
            { cloud: [row(MON_10)], local: [row(MON_18), row(TUE_09)] });
        eq(r2.map(w => localDate(w.date)), [DAY_TUE],
            'a cloud Monday blocks the local Monday and nothing else');

        // 3. Duplicates on one day: the submitted one wins; old rows import.
        const old = { date: daysAgo(NOW, 4),
            exercises: [{ id: 'pecs-shoulder-flexion', name: 'Low to High Flies', weight: '100', reps: '5' }] };
        const r3 = await page.evaluate(IMPORT_PROBE, { cloud: [], local: [
            row(TUE_09, { submitted: false, week: 7 }), row(TUE_15, { week: 9 }), old] });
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
