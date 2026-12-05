// What this test covers
// ----------------------
// The seed's ids were translated to v25's when every movement took a new id
// (Oct 2026), keeping it what this header says it is: a constructed config
// with today's id set.
//
// What a device with a saved config from an older program becomes when it
// loads the current build — the upgrade half of test 123. The seed is the
// Aug 2026 Anterior / Posterior (v21) config; it was written for the Sep 2026
// Full Body switch and now carries a device all the way to the Nov 2026 (v28)
// Anterior / Posterior program.
//
// Program switches ship with NO migration of their own. History is looked up
// by exercise id, never by day, and `day` / `category` / `order` are
// code-owned, so an EXERCISE_CONFIG_VERSION bump through the existing
// migrateExerciseConfig is the whole delivery mechanism. This case pins that
// claim end to end:
//
//   1. The saved v21 config is rebuilt: every id on its v28 day, in the new
//      order, version stamped past 21. The ids v28 retired (Dumbbell Lat
//      Pullover, Transverse Rows, Hip Adduction) are dropped, and the one it
//      added (High to Low Flies) arrives on its defaults.
//   2. The user's rename and load-type choice survive the rebuild.
//   3. Nothing wipes the saved config first. The seed deliberately does NOT
//      plant the old `migratedToFullBody2` sentinel — the one-shot wipe that
//      used to key off it is gone. If it came back, the rename in (2) would be
//      lost, because a wiped config reseeds from defaults.
//   4. Last session's weight carries over onto the new days' cards, from
//      both former days. The old 'anterior' / 'posterior' ids are not the new
//      'anterior-2' / 'posterior-2', so this is the id lookup at work, not a
//      day match.
//   5. The past sessions keep their own labels and the rows they were
//      actually performed with — history is never migrated.
//   6. A second load is a no-op.
//
// The seed is a CONSTRUCTED v21 config. Until v28 it carried today's id set,
// so only the version could trigger the rebuild (the same trick as test 54).
// v28 retired ids the seed holds and added one it lacks, so the id set now
// triggers it too; the seed is left as it is, because it is the state a
// device migrates from, and the retire/add half is worth pinning here.
//
// To verify this test is real: make migrateExerciseConfig keep saved ids that
// are missing from DEFAULT_EXERCISES. The order assertion fails on the three
// retired ids.

const path = require('path');
const fs = require('fs');
const { start } = require('../lib/server');
const { launch, attachConsole, waitForApp, selectDayType, setNow } = require('../lib/browser');
const { readDeckNames, readDeckCard } = require('../lib/deck');
const { seedPersonalApp, workoutEntry } = require('../lib/state');
const { eq, ok, contains } = require('../lib/assert');

const PERSONAL_APP_ROOT = path.resolve(__dirname, '..', '..');
const NS = 'gym-local:';
// A Monday, 20:00 Phoenix (after midnight UTC): the Schedule opens on Anterior
// whatever day the suite runs.
const NOW = '2026-11-23T20:00:00-07:00';

// The v21 layout: 12 Anterior then 11 Posterior, order 0..22. v26's four (Oct
// 2026) never existed in v21; they are added, two a day, only so the seed
// keeps today's id set.
const V21_LAYOUT = [
    ['triceps-elbow-extension', 'Tricep Extensions', 'anterior'],
    ['pecs-transverse-shoulder-adduction-with-elbow-extension', 'Chest Press', 'anterior'],
    ['pecs-shoulder-flexion', 'Incline Chest Press', 'anterior'],
    ['pecs-transverse-shoulder-adduction', 'Chest Flies', 'anterior'],
    ['triceps-elbow-extension-with-shoulder-flexion', 'Overhead Tricep Extensions', 'anterior'],
    ['abs-spinal-flexion', 'Ab Crunches', 'anterior'],
    ['delts-shoulder-abduction-stop-at-90-degrees', 'Lateral Raises', 'anterior'],
    ['delts-shoulder-abduction-above-90-degrees', 'Shoulder Press', 'anterior'],
    ['quads-knee-extension-during-hip-flexion', 'Leg Press', 'anterior'],
    ['quads-knee-extension', 'Leg Extensions', 'anterior'],
    ['triceps-elbow-extension-during-shoulder-flexion', 'JM Press', 'anterior'],
    ['biceps-wrist-supination', 'Supinations', 'anterior'],
    ['biceps-elbow-flexion-with-shoulder-extension', 'Recline Curls', 'posterior'],
    ['biceps-elbow-flexion-with-shoulder-flexion', 'Shoulder Flexion Curls', 'posterior'],
    // Still on the old name. The rename to Pullovers reached fresh installs
    // only, so a real device may well carry this.
    ['lats-sagittal-shoulder-extension', 'Sagittal Plane Pulldowns', 'posterior'],
    ['traps-scapular-retraction', 'Kelso Shrugs', 'posterior'],
    ['delts-transverse-shoulder-abduction-with-elbow-flexion', 'Transverse Plane Rows', 'posterior'],
    // Renamed by the user.
    ['lats-frontal-shoulder-adduction', 'My Renamed Pulldowns', 'posterior'],
    ['erectors-spinal-extension', 'Back Extensions', 'posterior'],
    ['adductors-transverse-hip-adduction', 'Hip Adduction', 'posterior'],
    ['calves-ankle-extension', 'Calf Raises', 'posterior'],
    ['brachioradialis-elbow-flexion', 'Reverse Wrist Curls', 'posterior'],
    ['forearm-wrist-flexion', 'Wrist Curls', 'posterior'],
    // v27 (Nov 2026), added for the same reason as v26's four.
    ['lats-sagittal-shoulder-extension-above-120-degrees', 'Dumbbell Lat Pullover', 'posterior'],
];

// The user switched Kelso Shrugs to plate one-sided in Settings. Kelso seeds
// 'pin' since v25, so the user's choice has to be something else.
const LOAD_TYPE_OVERRIDE = { id: 'traps-scapular-retraction', loadType: 'plate-one-sided' };

// v28, Anterior then Posterior.
const EXPECTED_ANTERIOR = [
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
];
const EXPECTED_POSTERIOR = [
    'biceps-elbow-flexion-with-shoulder-extension',
    'biceps-elbow-flexion-with-shoulder-flexion',
    'biceps-wrist-supination',
    'forearm-wrist-flexion',
    'lats-sagittal-shoulder-extension',
    'lats-frontal-shoulder-adduction',
    'abs-spinal-flexion',
    'traps-scapular-retraction',
    'brachioradialis-elbow-flexion',
    'erectors-spinal-extension',
    'calves-ankle-extension',
];
const EXPECTED_ORDER = [...EXPECTED_ANTERIOR, ...EXPECTED_POSTERIOR];
const RETIRED_V28 = [
    'lats-sagittal-shoulder-extension-above-120-degrees',
    'delts-transverse-shoulder-abduction-with-elbow-flexion',
    'adductors-transverse-hip-adduction',
];

const HISTORY = [
    workoutEntry({
        date: '2026-09-19T15:00:00.000Z', day: 'anterior',
        exercises: [
            { id: 'pecs-transverse-shoulder-adduction-with-elbow-extension', name: 'Chest Press', weight: 150, reps: 8 },
            { id: 'delts-shoulder-abduction-stop-at-90-degrees', name: 'Lateral Raises', weight: 45, reps: 7 },
        ],
    }),
    workoutEntry({
        date: '2026-09-20T15:00:00.000Z', day: 'posterior',
        exercises: [
            { id: 'lats-frontal-shoulder-adduction', name: 'Frontal Plane Pulldowns', weight: 160, reps: 7 },
            { id: 'calves-ankle-extension', name: 'Calf Raises', weight: 205, reps: 8 },
        ],
    }),
];

function currentConfigVersion() {
    const src = fs.readFileSync(path.join(PERSONAL_APP_ROOT, 'js', 'config.js'), 'utf8');
    const m = src.match(/const EXERCISE_CONFIG_VERSION\s*=\s*(\d+)/);
    if (!m) throw new Error('could not find EXERCISE_CONFIG_VERSION in config.js');
    return Number(m[1]);
}

async function readSavedConfig(page) {
    return page.evaluate((ns) => {
        const raw = localStorage.getItem(ns + 'gymExerciseConfig');
        return raw ? JSON.parse(raw) : null;
    }, NS);
}

(async () => {
    const server = await start({ root: PERSONAL_APP_ROOT });
    const browser = await launch();
    try {
        const page = await browser.newPage();
        const errors = attachConsole(page);
        await setNow(page, NOW);
        await page.goto(server.url + '/index.html', { waitUntil: 'networkidle0' });
        await seedPersonalApp(page, { workoutHistory: HISTORY });

        await page.evaluate((ns, layout, override) => {
            const exercises = layout.map(([id, name, day], i) => ({
                id, name, day,
                category: day === 'anterior' ? 'Anterior' : 'Posterior',
                type: 'standard',
                order: i,
                ...(id === override.id ? { loadType: override.loadType } : {}),
            }));
            localStorage.setItem(ns + 'gymExerciseConfig', JSON.stringify({ exercises, version: 21 }));
            localStorage.removeItem(ns + 'migratedToFullBody2');
            localStorage.setItem(ns + 'lastBackupReminder', String(Date.now()));
        }, NS, V21_LAYOUT, LOAD_TYPE_OVERRIDE);

        await page.reload({ waitUntil: 'networkidle0' });
        await waitForApp(page);

        // 1. Rebuilt onto the v28 days, in the new order.
        const saved = await readSavedConfig(page);
        ok(saved, 'the saved config still exists after load');
        eq(saved.version, currentConfigVersion(), 'stamped with the current version');
        ok(saved.version > 21, 'past 21, so the old layout really was stale');
        // The saved array keeps its old flat order; a movement's place is its
        // per-day position (`days`), so sort by day then that position.
        const dayRank = (e) => { const d = Object.keys(e.days)[0]; return [d === 'anterior-2' ? 0 : 1, e.days[d]]; };
        eq(saved.exercises.slice().sort((x, y) => dayRank(x)[0] - dayRank(y)[0] || dayRank(x)[1] - dayRank(y)[1]).map(e => e.id),
            EXPECTED_ORDER, 'ids are in the v30 day order');
        eq(saved.exercises.filter(e => RETIRED_V28.includes(e.id)), [], 'the three retired ids are dropped');
        eq(saved.exercises.map(e => Object.keys(e.days)[0]),
            [...EXPECTED_ANTERIOR.map(() => 'anterior-2'), ...EXPECTED_POSTERIOR.map(() => 'posterior-2')],
            "each id is on its Anterior or Posterior day, not the old 'anterior' / 'posterior'");
        eq([...new Set(saved.exercises.map(e => e.category))], ['Anterior', 'Posterior'], 'categories follow the days');
        eq(saved.exercises.filter(e => e.days["upper-2"] !== undefined).length, 18, "the Upper day is on the rebuilt roster");

        // 2 + 3. User-owned fields survived, which also proves no wipe ran.
        const byId = Object.fromEntries(saved.exercises.map(e => [e.id, e]));
        eq(byId['lats-frontal-shoulder-adduction'].name, 'My Renamed Pulldowns', 'the rename survives (no config wipe)');
        eq(byId['lats-sagittal-shoulder-extension'].name, 'Sagittal Plane Pulldowns', "the device's own name for lats-sagittal-shoulder-extension survives");
        eq(byId['traps-scapular-retraction'].loadType, 'plate-one-sided', 'the load-type choice survives');
        eq([byId['pecs-shoulder-adduction'].name, byId['pecs-shoulder-adduction'].loadType],
            ['High to Low Flies', 'pin'], 'the added movement arrives on its defaults');

        // It reaches the screen. The old 'anterior' / 'posterior' sessions are
        // another program's days, so the deck opens on Anterior.
        let names = await readDeckNames(page);
        eq(names.length, EXPECTED_ANTERIOR.length, 'the deck holds the 11 Anterior movements');
        contains((await readDeckCard(page, 'Chest Press')).last, '150', 'Chest Press keeps its Anterior last weight');
        contains((await readDeckCard(page, 'Lateral Raises')).last, '45', 'Lateral Raises keeps its Anterior last weight');

        await selectDayType(page, 'posterior-2');
        names = await readDeckNames(page);
        eq(names[EXPECTED_POSTERIOR.indexOf('lats-frontal-shoulder-adduction')], 'My Renamed Pulldowns',
            'the renamed card sits at its Posterior position');

        // 4. Last session's weight, from both former days.
        contains((await readDeckCard(page, 'My Renamed Pulldowns')).last, '160', 'Pulldowns keep their Posterior last weight');
        contains((await readDeckCard(page, 'Calf Raises')).last, '205', 'Calf Raises keep their Posterior last weight');

        // 5. History is untouched and still renders as it was performed.
        const past = await page.evaluate((ns) => {
            const hist = JSON.parse(localStorage.getItem(ns + 'gymWorkoutHistory'));
            const cfg = JSON.parse(localStorage.getItem(ns + 'gymExerciseConfig'));
            return hist.map(w => ({
                day: w.day,
                label: getWorkoutDayLabel(w),
                rows: getWorkoutExerciseList(w, cfg.exercises).map(e => e.name),
            }));
        }, NS);
        eq(past, [
            { day: 'anterior', label: 'Anterior', rows: ['Chest Press', 'Lateral Raises'] },
            { day: 'posterior', label: 'Posterior', rows: ['My Renamed Pulldowns', 'Calf Raises'] },
        ], 'past sessions keep their day, label and performed rows (names still follow renames)');

        // 6. Idempotent.
        await page.reload({ waitUntil: 'networkidle0' });
        await waitForApp(page);
        eq(await readSavedConfig(page), saved, 'a second load is a no-op');

        eq(errors, [], 'no console errors during load');
        console.log('PASS: a v21 device lands on the v28 program with its history intact.');
    } finally {
        await browser.close();
        await server.stop();
    }
})().catch(err => {
    console.error('FAIL:', err.message);
    if (err.stack) console.error(err.stack);
    process.exit(1);
});
