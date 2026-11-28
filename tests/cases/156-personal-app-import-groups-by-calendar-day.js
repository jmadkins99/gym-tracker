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
// `migrateLocalToFirestore` is driven through a fake `firebase`, as cases 69,
// 81 and 104 do. Three runs, each on a fresh fake cloud:
//   1. Monday 18:00 and Tuesday 09:00 both upload.
//   2. A cloud workout from Monday blocks only the local Monday workout; the
//      Tuesday one still uploads.
//   3. Two local workouts on one calendar day: the submitted one wins. An old
//      row with no type, no submitted flag and no entryId still imports.
//
// To verify this test is real: put `.slice(0, 10)` back into `dayOf` in
// migrateLocalToFirestore (storageRepo.js) and runs 1 and 2 fail.

const path = require('path');
const { start } = require('../lib/server');
const { launch, attachConsole, waitForApp, setNow } = require('../lib/browser');
const { eq } = require('../lib/assert');

const ROOT = path.resolve(__dirname, '..', '..');
// The calendar day (YYYY-MM-DD) of a timestamp, on the harness's Phoenix clock.
const localDate = (iso) => {
    const d = new Date(iso);
    const p = (n) => String(n).padStart(2, '0');
    return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate());
};

const NOW = '2026-11-25T20:00:00-07:00';   // 2026-11-26 03:00 UTC

// Local times on Phoenix calendar days (no daylight saving).
const MON_18 = '2026-11-23T18:00:00-07:00';   // UTC: the 24th, 01:00
const TUE_09 = '2026-11-24T09:00:00-07:00';   // UTC: the 24th, 16:00
const TUE_15 = '2026-11-24T15:00:00-07:00';
const MON_10 = '2026-11-23T10:00:00-07:00';

const IMPORT_PROBE = async (scenario) => {
    const written = [];
    const stored = new Map();
    const makeDoc = (p) => ({
        set: (data) => { written.push({ path: p, data }); stored.set(p, data); return Promise.resolve(); },
        get: () => Promise.resolve({ exists: stored.has(p), data: () => stored.get(p) }),
        collection: (name) => makeCol(p + '/' + name),
        _path: p,
    });
    const makeCol = (p) => ({
        doc: (id) => makeDoc(p + '/' + id),
        get: () => Promise.resolve({
            docs: Array.from(stored.keys())
                .filter(k => k.indexOf(p + '/') === 0)
                .map(k => ({ data: () => stored.get(k) })),
        }),
    });
    window.firebase = {
        firestore: () => ({
            collection: (name) => makeCol(name),
            batch: () => {
                const ops = [];
                return {
                    set: (ref, data) => { ops.push([ref._path, data]); },
                    commit: () => {
                        ops.forEach(([p, d]) => { written.push({ path: p, data: d }); stored.set(p, d); });
                        return Promise.resolve();
                    },
                };
            },
        }),
    };
    stored.clear();
    scenario.cloud.forEach((w, i) => stored.set('users/u/workouts/cloud-' + i, w));
    localStorage.setItem('gym-local:gymWorkoutHistory', JSON.stringify(scenario.local));
    await migrateLocalToFirestore({ uid: 'u' });
    return written
        .filter(w => w.path.indexOf('/workouts/') !== -1 && w.path.indexOf('/cloud-') === -1)
        .map(w => w.data);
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
        await page.goto(server.url + '/index.html', { waitUntil: 'networkidle0' });
        await page.evaluate(() => {
            localStorage.setItem('gym-local:lastBackupReminder', String(Date.now()));
        });
        await page.reload({ waitUntil: 'networkidle0' });
        await waitForApp(page);

        // The pinned instant is the next day in UTC, so a UTC slice differs
        // from the calendar day here.
        eq(await page.evaluate(() => new Date().toISOString().slice(0, 10)), '2026-11-26',
            'the pinned clock is already the next day in UTC');
        eq(localDate(NOW), '2026-11-25', 'and still the 25th on the calendar');

        // 1. Both days upload.
        const r1 = await page.evaluate(IMPORT_PROBE,
            { cloud: [], local: [row(MON_18), row(TUE_09)] });
        eq(r1.map(w => localDate(w.date)).sort(), ['2026-11-23', '2026-11-24'],
            'Monday 18:00 and Tuesday 09:00 both upload');

        // 2. A cloud workout blocks only the same calendar day.
        const r2 = await page.evaluate(IMPORT_PROBE,
            { cloud: [row(MON_10)], local: [row(MON_18), row(TUE_09)] });
        eq(r2.map(w => localDate(w.date)), ['2026-11-24'],
            'a cloud Monday blocks the local Monday and nothing else');

        // 3. Duplicates on one day: the submitted one wins; old rows import.
        const old = { date: iso('2026-11-21T12:00:00-07:00'),
            exercises: [{ id: 'pecs-shoulder-flexion', name: 'Low to High Flies', weight: '100', reps: '5' }] };
        const r3 = await page.evaluate(IMPORT_PROBE, { cloud: [], local: [
            row(TUE_09, { submitted: false, week: 7 }), row(TUE_15, { week: 9 }), old] });
        eq(r3.length, 2, 'two calendar days upload');
        eq(r3.find(w => localDate(w.date) === '2026-11-24').week, 9,
            'the submitted workout wins the duplicate day');
        const oldUp = r3.find(w => localDate(w.date) === '2026-11-21');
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
