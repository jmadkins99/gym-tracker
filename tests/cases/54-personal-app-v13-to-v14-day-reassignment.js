// What this test covers
// ----------------------
// The seed's ids were translated to v25's when every movement took a new id
// (Oct 2026), keeping it what this header says it is: a constructed config
// with today's id set.
//
// That EXERCISE_CONFIG_VERSION 13 -> 14 is what actually delivers the
// Anterior/Posterior reassignment to a device that already has a saved config.
//
// This is the one case in the suite that pins the version bump itself, and it
// exists because nothing else can. migrateExerciseConfig short-circuits when
// BOTH the version matches AND the saved id set equals the default id set:
//
//     if (config.version === EXERCISE_CONFIG_VERSION && setsEqual(savedIds, defaultIds))
//         return null;
//
// The Anterior/Posterior switch moved every exercise between days and
// reordered them, but added and removed NOTHING. So the id-set half of that
// guard is true, and the version is the entire trigger. Revert the bump and every
// existing device — including the signed-in phone — keeps rendering Upper and
// Lower forever, with no error and nothing on screen to suggest anything is
// wrong.
//
// Test 43 cannot catch that: it seeds a 19-id Full Body config, so its id set
// differs from defaults and its migration re-runs on the id-set check alone.
// It passes with the bump reverted. This one does not.
//
// The seed below is therefore the v13 shape with today's id set: the v13
// Upper/Lower day assignment, the v13 order, version 13, plus one user rename
// so the reassignment cannot quietly wipe display names on its way through.
//
// It is a CONSTRUCTED v13 config, not a captured one, and it has to stay that
// way: the live v13 roster also carried `reverse-wrist-curls` and
// `cable-wrist-curls`, which left the program in Sep 2026. Leaving them in the
// seed would make the saved id set differ from defaults, the setsEqual half of
// the guard would fire on membership, and the migration would run with the
// version reverted — which is precisely the failure this case exists to catch.
// Whenever the roster changes, this seed follows it. Dropping a retired id is
// covered by test 43 instead.
//
// Since the Sep 2026 Full Body switch (v22) the same v13 seed lands on
// whatever the current program is: one 'full-body' day until v28, the Nov 2026
// 'anterior-2' / 'posterior-2' days since. Its Upper/Lower days and v13 order
// are untouched — that is the state a device migrates FROM. Only its id set
// follows the roster, as above; test 124 covers an older id set being
// reconciled.
//
// To verify this test is real: set EXERCISE_CONFIG_VERSION back to 13 in
// js/config.js. This case fails on the first day assertion; test 43 stays
// green. That asymmetry is the whole point of the case.

const path = require('path');
const fs = require('fs');
const { start } = require('../lib/server');
const { launch, attachConsole, waitForApp, selectDayType } = require('../lib/browser');
const { readDeckNames } = require('../lib/deck');
const { seedPersonalApp } = require('../lib/state');
const { eq, ok } = require('../lib/assert');

const PERSONAL_APP_ROOT = path.resolve(__dirname, '..', '..');
const NS = 'gym-local:';

function currentConfigVersion() {
    const src = fs.readFileSync(path.join(PERSONAL_APP_ROOT, 'js', 'config.js'), 'utf8');
    const m = src.match(/const EXERCISE_CONFIG_VERSION\s*=\s*(\d+)/);
    if (!m) throw new Error('could not find EXERCISE_CONFIG_VERSION in config.js');
    return Number(m[1]);
}

// The v13 layout as it shipped, minus ids the roster has since retired:
// 17 Upper then 5 Lower, order 0..21. Same id set as the current defaults —
// that is the point. v26's four (Oct 2026) never existed in v13; they sit at
// the end of Upper only so the seed keeps today's id set, and so does v28's
// High to Low Flies (Nov 2026). v28 retired Transverse Plane Rows and Hip
// Adduction, which v13 had, and v27's Dumbbell Lat Pullover, which it did not;
// all three are out for the same reason as the wrist pair.
const V13_LAYOUT = [
    ['pecs-transverse-shoulder-adduction', 'Chest Flies', 'upper'],
    ['pecs-shoulder-flexion', 'Incline Chest Press', 'upper'],
    ['biceps-elbow-flexion-with-shoulder-extension', 'Recline Curls', 'upper'],
    ['triceps-elbow-extension-with-shoulder-flexion', 'Overhead Tricep Extensions', 'upper'],
    ['pecs-transverse-shoulder-adduction-with-elbow-extension', 'Chest Press', 'upper'],
    ['delts-shoulder-abduction-stop-at-90-degrees', 'Lateral Raises', 'upper'],
    ['delts-shoulder-abduction-above-90-degrees', 'Shoulder Press', 'upper'],
    // Renamed by the user. Lands on Posterior in v14, so this also proves a
    // rename survives a move across days.
    ['lats-frontal-shoulder-adduction', 'My Renamed Pulldowns', 'upper'],
    ['traps-scapular-retraction', 'Kelso Shrugs', 'upper'],
    ['lats-sagittal-shoulder-extension', 'Sagittal Plane Pulldowns', 'upper'],
    ['triceps-elbow-extension', 'Tricep Extensions', 'upper'],
    ['biceps-elbow-flexion-with-shoulder-flexion', 'Preacher Curls', 'upper'],
    ['biceps-wrist-supination', 'Supinations', 'upper'],
    ['triceps-elbow-extension-during-shoulder-flexion', 'JM Press', 'upper'],
    ['brachioradialis-elbow-flexion', 'Reverse Wrist Curls', 'upper'],
    ['forearm-wrist-flexion', 'Wrist Curls', 'upper'],
    // v28 (Nov 2026), added for the same reason as v26's four.
    ['pecs-shoulder-adduction', 'High to Low Flies', 'upper'],
    // The wrist pair sat here in the real v13 config. See the header for why
    // this constructed seed leaves them out. The third column is the LEGACY
    // Upper/Lower day the old config recorded, which does not change.
    ['erectors-spinal-extension', 'Back Extensions', 'lower'],
    ['abs-spinal-flexion', 'Ab Crunches', 'lower'],
    ['quads-knee-extension', 'Leg Extensions', 'lower'],
    ['calves-ankle-extension', 'Calf Raises', 'lower'],
    ['quads-knee-extension-during-hip-flexion', 'Leg Press', 'lower'],
];

// Where each id must end up after the migration: its v28 day. Key order
// matters here: the assertion compares serialised maps, so these lists track
// the roster order in DEFAULT_EXERCISES and have to be resorted on every
// reorder.
const EXPECTED_DAY_BY_ID = Object.fromEntries([
    ...[
        'pecs-transverse-shoulder-adduction',
        'pecs-shoulder-flexion',
        'pecs-shoulder-adduction',
        'pecs-transverse-shoulder-adduction-with-elbow-extension',
        'triceps-elbow-extension',
        'delts-shoulder-abduction-stop-at-90-degrees',
        'triceps-elbow-extension-with-shoulder-flexion',
        'delts-shoulder-abduction-above-90-degrees',
        'triceps-elbow-extension-during-shoulder-flexion',
        'quads-knee-extension',
        'quads-knee-extension-during-hip-flexion',
    ].map(id => [id, 'anterior-2']),
    ...[
        'biceps-elbow-flexion-with-shoulder-extension',
        'biceps-elbow-flexion-with-shoulder-flexion',
        'biceps-wrist-supination',
        'lats-sagittal-shoulder-extension',
        'lats-frontal-shoulder-adduction',
        'abs-spinal-flexion',
        'traps-scapular-retraction',
        'brachioradialis-elbow-flexion',
        'forearm-wrist-flexion',
        'calves-ankle-extension',
        'erectors-spinal-extension',
    ].map(id => [id, 'posterior-2']),
]);

async function readSavedConfig(page) {
    return page.evaluate((ns) => {
        const raw = localStorage.getItem(ns + 'gymExerciseConfig');
        if (!raw) return null;
        const cfg = JSON.parse(raw);
        return {
            version: cfg.version,
            dayById: Object.fromEntries((cfg.exercises || []).map(e => [e.id, Object.keys(e.days)[0]])),
            nameById: Object.fromEntries((cfg.exercises || []).map(e => [e.id, e.name])),
            ids: (cfg.exercises || []).map(e => e.id),
            orders: (cfg.exercises || []).map(e => e.days['upper-2']).filter(p => p !== undefined).sort((a, b) => a - b),
        };
    }, NS);
}

(async () => {
    const server = await start({ root: PERSONAL_APP_ROOT });
    const browser = await launch();
    try {
        const page = await browser.newPage();
        const errors = attachConsole(page);
        await page.goto(server.url + '/index.html', { waitUntil: 'networkidle0' });
        await seedPersonalApp(page, { workoutHistory: [] });

        await page.evaluate((ns, layout) => {
            const exercises = layout.map(([id, name, day], i) => ({
                id, name, day,
                category: day === 'upper' ? 'Upper' : 'Lower',
                type: 'standard',
                order: i,
            }));
            localStorage.setItem(ns + 'gymExerciseConfig',
                JSON.stringify({ exercises, version: 13 }));
            localStorage.setItem(ns + 'lastBackupReminder', String(Date.now()));
        }, NS, V13_LAYOUT);

        // Sanity-check the premise: the seed must have the same id SET as
        // defaults, or this case is not testing the version bump at all.
        const configSrc = fs.readFileSync(path.join(PERSONAL_APP_ROOT, 'js', 'config.js'), 'utf8');
        // Scoped to DEFAULT_EXERCISES: PROGRAM_DAYS also has `{ id: ... }` entries.
        const rosterSrc = configSrc.slice(configSrc.indexOf('const DEFAULT_EXERCISES ='));
        const defaultIds = [...rosterSrc.slice(0, rosterSrc.indexOf('];')).matchAll(/\{\s*id:\s*'([^']+)'/g)].map(m => m[1]);
        eq([...new Set(V13_LAYOUT.map(([id]) => id))].sort(), [...new Set(defaultIds)].sort(),
            'the seeded v13 config has exactly the default id set, so only the version can trigger the migration');

        await page.reload({ waitUntil: 'networkidle0' });
        await waitForApp(page);

        const saved = await readSavedConfig(page);

        // 1. The migration ran and stamped the new version.
        eq(saved.version, currentConfigVersion(),
            'the reconciled config is persisted with the current EXERCISE_CONFIG_VERSION');
        // Deliberately not `eq(saved.version, 14)`. What this case is about is
        // that the v13 seed was stale and the bump is what moved it — pinning
        // the exact number just makes this line rot on the next bump, which is
        // how it broke once already.
        ok(saved.version > 13, 'that version is past 13, so the v13 layout really was stale');

        // 2. Every one of the 22 ids moved to its current day.
        eq(saved.dayById, EXPECTED_DAY_BY_ID,
            'all 22 ids are reassigned to their Anterior or Posterior day');

        // 3. Nothing was added or dropped on the way through.
        eq(saved.ids.length, 22, 'the saved config still holds exactly 22 ids');

        // 4. The user's rename survived a move across days.
        eq(saved.nameById['lats-frontal-shoulder-adduction'], 'My Renamed Pulldowns',
            'a user rename survives the reassignment, including across a day change');

        // 5. order is re-densified in the new layout.
        eq(saved.orders, Array.from({ length: 18 }, (_, i) => i),
            'Upper positions are a dense 0..17 run in the new layout');

        // 6. It reaches the screen, not just storage.
        ok(await selectDayType(page, 'posterior-2'), 'Posterior is on screen after the migration');
        const posterior = await readDeckNames(page);
        eq(posterior.length, 11, 'Posterior renders 11 cards');
        ok(posterior.includes('My Renamed Pulldowns'),
            'the renamed pulldowns card renders on its new day');

        // 7. A second load must not fight the migration.
        await page.reload({ waitUntil: 'networkidle0' });
        await waitForApp(page);
        eq(await readSavedConfig(page), saved,
            'a second load is a no-op — the migration is idempotent');

        eq(errors, [], 'no console errors during load');
        console.log('PASS: the v14 bump carries the day reassignment to a saved v13 config.');
    } finally {
        await browser.close();
        await server.stop();
    }
})().catch(err => {
    console.error('FAIL:', err.message);
    if (err.stack) console.error(err.stack);
    process.exit(1);
});
