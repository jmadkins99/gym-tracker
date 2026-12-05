// What this test covers
// ----------------------
// The seed's ids were translated to v25's when every movement took a new id
// (Oct 2026); its July order and July names are untouched. On the old ids
// this case would only re-test the retirement case 135 covers, and it is
// here for what still happens on every bump: a saved name survives by id, a
// movement new to the device lands at its DEFAULT_EXERCISES position, and a
// retired id (the wrist pair, Stairmaster, and v28's Transverse Rows and Hip
// Adduction) drops.
//
// How a split reaches a device that already has a saved exerciseConfig — which
// is every real device, including the signed-in phone. A fresh install gets the
// layout straight from DEFAULT_EXERCISES (test 123); this is the other half.
//
// The seed here is a version-2, 19-id Full Body config in the July 2026 order
// with the real user renames applied. Note that the id set differs from
// defaults, so migrateExerciseConfig re-runs here on the id-set check ALONE —
// which means this case would still pass with the version bump reverted. Test
// 54 pins the bump itself, seeding a same-id-set config where the version is
// the only thing that can trigger the migration.
//
// Written for the Aug 2026 Anterior/Posterior split; the same July seed landed
// on the one Full Body day from Sep 2026, and on the v28 Anterior / Posterior
// days since Nov 2026. The seed is untouched — it is the state a device
// migrates FROM.
//
// What must happen on the next load:
//   1. migrateExerciseConfig re-runs and reconciles against DEFAULT_EXERCISES.
//   2. Every exercise picks up its v28 `day`, 'anterior-2' or 'posterior-2'.
//   3. Leg Extensions is ADDED mid-list under its own fresh id.
//   4. User renames survive by id (they are never overwritten by defaults).
//   5. The reconciled config is persisted with the current version, and a
//      second load is a no-op — otherwise every reload would fight an in-app
//      reorder.
//
// Phase 2 then covers the other direction, which is what Stairmaster's August
// 2026 removal actually needs: a device whose saved config HAS an id that
// defaults no longer list must have it DROPPED. Every device that ran the
// version-5 build is in exactly that state, so this is the migration the user's
// own phone runs — the removal is invisible until this branch fires.

const path = require('path');
const fs = require('fs');
const { start } = require('../lib/server');
const { launch, attachConsole, waitForApp, selectDayType } = require('../lib/browser');
const { readDeckNames } = require('../lib/deck');
const { seedPersonalApp } = require('../lib/state');
const { eq, ok } = require('../lib/assert');

const PERSONAL_APP_ROOT = path.resolve(__dirname, '..', '..');
const NS = 'gym-local:';

// Read from config.js so a future version bump doesn't rot this assertion.
function currentConfigVersion() {
    const src = fs.readFileSync(path.join(PERSONAL_APP_ROOT, 'js', 'config.js'), 'utf8');
    const m = src.match(/const EXERCISE_CONFIG_VERSION\s*=\s*(\d+)/);
    if (!m) throw new Error('could not find EXERCISE_CONFIG_VERSION in config.js');
    return Number(m[1]);
}

// The live Full Body layout immediately before the split: 19 ids in the July
// 2026 order with their July display names, and no stairmaster. Names are
// seeded explicitly rather than pulled from DEFAULT_EXERCISES because the
// migration preserves whatever the saved config holds — seeding from defaults
// would make the rename assertions vacuous.
const FULL_BODY = [
    ['biceps-elbow-flexion-with-shoulder-flexion', 'Preacher Curls'],
    // Moved from Anterior to Posterior, Aug 2026, directly after the curls.
    ['reverse-wrist-curls', 'Reverse Wrist Curls'],
    ['cable-wrist-curls', 'Cable Wrist Curls'],
    ['triceps-elbow-extension-with-shoulder-flexion', 'Overhead Tricep Extensions'],
    ['delts-shoulder-abduction-stop-at-90-degrees', 'Lateral Raises'],
    ['pecs-transverse-shoulder-adduction', 'Unilateral Chest Flies'],
    ['biceps-elbow-flexion-with-shoulder-extension', 'Recline Curls'],
    ['lats-frontal-shoulder-adduction', 'My Renamed Pulldowns'],
    ['pecs-shoulder-flexion', 'Incline Chest Press'],
    ['delts-transverse-shoulder-abduction-with-elbow-flexion', 'Transverse Plane Rows'],
    ['traps-scapular-retraction', 'Kelso Shrugs'],
    ['lats-sagittal-shoulder-extension', 'Sagittal Plane Pulldowns'],
    ['triceps-elbow-extension', 'Tricep Extensions'],
    ['abs-spinal-flexion', 'Ab Crunches'],
    ['delts-shoulder-abduction-above-90-degrees', 'Shoulder Press'],
    ['calves-ankle-extension', 'Calf Raises'],
    ['adductors-transverse-hip-adduction', 'Hip Adduction'],
    ['erectors-spinal-extension', 'Back Extensions'],
    ['quads-knee-extension-during-hip-flexion', 'My Renamed Leg Press'],
];

// Positions are DEFAULT_EXERCISES' (v28 order); names are the saved ones
// wherever the seed has the id, and the fresh-install ones for the movements it
// predates. Nothing below is the seed's own order.
const EXPECTED_ANTERIOR = [
    // The saved config below says "Unilateral Chest Flies" while the current
    // DEFAULT_EXERCISES says "Chest Flies". The saved name has to win — the
    // migration takes order/day/category from defaults but never the name, so
    // changing a default label can't silently rewrite what a device displays.
    'Unilateral Chest Flies',
    'Incline Chest Press',
    'High to Low Flies',      // v28, arrives via the migration
    // Arrives purely via migrateExerciseConfig — the saved config below predates
    // it — and lands at its DEFAULT_EXERCISES position, not appended at the end.
    'Chest Press',
    'Tricep Extensions',
    'Lateral Raises',
    'Overhead Tricep Extensions',
    'Shoulder Press',
    'JM Press',               // v26, arrives via the migration
    'Leg Extensions',         // like Chest Press, added by the migration
    // Renamed by the user below. Its position comes from DEFAULT_EXERCISES,
    // not from the saved config — the migration takes order and day from
    // defaults while preserving the user's name, and this row is where those
    // two rules meet. The saved config has it last; landing here proves
    // defaults won on position.
    'My Renamed Leg Press',
];
const EXPECTED_POSTERIOR = [
    'Recline Curls',
    // The Sep 2026 renames do NOT appear here, and that is the point: the saved
    // config below carries "Preacher Curls" and "Sagittal Plane Pulldowns", and
    // migrateExerciseConfig preserves a saved name by id even when the default
    // label has since changed. These rows take the new *position* from
    // DEFAULT_EXERCISES and the old *name* from the device.
    'Preacher Curls',
    'Supinations',            // v26, arrives via the migration
    'Wrist Curls',            // v26, arrives via the migration
    'Sagittal Plane Pulldowns',
    'My Renamed Pulldowns',   // lats-frontal-shoulder-adduction, renamed by the user below
    'Ab Crunches',
    'Kelso Shrugs',
    // A new id under an old name. The seed's retired `reverse-wrist-curls`
    // drops; this one arrives with the migration and inherits nothing from it.
    'Reverse Wrist Curls',
    // The seed calls erectors-spinal-extension "Back Extensions"; the
    // default became "Stiff Legged Deadlift" in v27 and the saved name wins.
    'Back Extensions',
    'Calf Raises',
];

async function readDays(page) {
    await selectDayType(page, 'anterior-2');
    const anterior = await readDeckNames(page);
    await selectDayType(page, 'posterior-2');
    return { anterior, posterior: await readDeckNames(page) };
}
const EXPECTED_DAYS = { anterior: EXPECTED_ANTERIOR, posterior: EXPECTED_POSTERIOR };

async function readSavedConfig(page) {
    return page.evaluate((ns) => {
        const raw = localStorage.getItem(ns + 'gymExerciseConfig');
        if (!raw) return null;
        const cfg = JSON.parse(raw);
        return {
            version: cfg.version,
            byId: Object.fromEntries((cfg.exercises || []).map(e => [e.id, { day: Object.keys(e.days)[0], name: e.name }])),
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
        await page.evaluate((ns, fullBody) => {
            const exercises = fullBody.map(([id, name], idx) => ({
                id,
                name,
                category: 'Full Body',
                type: 'standard',
                order: idx,
            }));
            // version 2 = the last Full Body revision. The id set is otherwise
            // 19/20 correct, so without the version bump migrateExerciseConfig
            // would still re-run here (leg extensions is new) — but it would
            // NOT on a config that somehow already had it. The version is what
            // makes this deterministic.
            localStorage.setItem(ns + 'gymExerciseConfig', JSON.stringify({ exercises, version: 2 }));
            localStorage.setItem(ns + 'lastBackupReminder', String(Date.now()));
        }, NS, FULL_BODY);

        await page.reload({ waitUntil: 'networkidle0' });
        await waitForApp(page);

        // 1 + 3 + 4. The layout applied, leg extensions arrived, renames survived.
        eq(await readDays(page), EXPECTED_DAYS,
            'saved config lands on Anterior and Posterior in canonical order, renames preserved');

        // 2 + 5. What actually got persisted.
        const saved = await readSavedConfig(page);
        eq(saved.version, currentConfigVersion(),
            'reconciled config is persisted with the current EXERCISE_CONFIG_VERSION');
        // 19 in, 22 out, and not a superset: leg extensions, chest press, v26's
        // four and v28's High to Low Flies arrive, and the wrist pair (retired
        // Sep 2026), Transverse Rows and Hip Adduction (v28) leave. The count
        // alone would hide that, so both halves are asserted.
        eq(saved.ids.length, 22, 'seven in, four out: 22 ids');
        ok(!saved.byId['reverse-wrist-curls'] && !saved.byId['cable-wrist-curls'],
            'the retired wrist pair is dropped from a saved config that still carried it');
        ok(!saved.byId['delts-transverse-shoulder-abduction-with-elbow-flexion']
            && !saved.byId['adductors-transverse-hip-adduction'],
            'and so are v28\'s Transverse Rows and Hip Adduction');
        ok(!saved.byId['stairmaster'],
            'stairmaster is not added — it is retired from the active program');
        // The fresh id is what keeps this distinct from `leg-extensions`, which
        // the same config already holds under the name Hip Adduction.
        ok(saved.byId['quads-knee-extension'],
            'leg extensions was added to the saved config under its own id');
        eq(saved.byId['quads-knee-extension'].day, 'anterior-2',
            'leg extensions lives on Anterior');
        eq(saved.byId['lats-frontal-shoulder-adduction'].name, 'My Renamed Pulldowns',
            'rename survives the migration in storage, not just on screen');
        eq(saved.byId['pecs-transverse-shoulder-adduction'].name, 'Unilateral Chest Flies',
            'a changed DEFAULT_EXERCISES label does not overwrite the saved name');
        // Every exercise is on a v28 day; which one is pinned by position in
        // EXPECTED_DAYS above.
        eq([...new Set(Object.values(saved.byId).map(e => e.day))], ['anterior-2', 'posterior-2'],
            'every exercise is on Anterior or Posterior');

        // `order` must stay a dense 0..21 run, since moveExercise and the
        // load-time sort both index off it.
        eq(saved.orders, Array.from({ length: 18 }, (_, i) => i),
            'Upper positions are a dense 0..17 sequence');

        // 5. Second load changes nothing.
        await page.reload({ waitUntil: 'networkidle0' });
        await waitForApp(page);
        const secondLoad = await readSavedConfig(page);
        eq(secondLoad, saved, 'a second load is a no-op — the migration is idempotent');

        eq(await readDays(page), EXPECTED_DAYS, 'both days are stable across the reload');

        // ---- Phase 2: an id the defaults dropped must leave a saved config ----
        // Rebuild the version-5 state every real device was in: the migrated
        // config above plus Stairmaster appended past the end of the roster.
        await page.evaluate((ns) => {
            const cfg = JSON.parse(localStorage.getItem(ns + 'gymExerciseConfig'));
            cfg.exercises.push({
                id: 'stairmaster', name: 'Stairmaster', category: 'Cardio',
                day: 'full-body', type: 'stairmaster', order: 22,
            });
            cfg.version = 5;
            localStorage.setItem(ns + 'gymExerciseConfig', JSON.stringify(cfg));
        }, NS);

        await page.reload({ waitUntil: 'networkidle0' });
        await waitForApp(page);

        const dropped = await readSavedConfig(page);
        ok(!dropped.byId['stairmaster'],
            'stairmaster is dropped from a saved config that still carried it');
        eq(dropped.version, currentConfigVersion(),
            'the drop is persisted with the current EXERCISE_CONFIG_VERSION');
        eq(dropped.ids.length, 22, 'the saved config is back to 22 ids');
        eq(dropped.orders, Array.from({ length: 18 }, (_, i) => i),
            'order stays dense after the removal — no hole where stairmaster sat');
        eq(dropped, saved, 'the dropped config matches the canonical one exactly');

        eq(await readDays(page), EXPECTED_DAYS,
            'both days render without a Stairmaster card after the drop');
        eq(await page.evaluate(() =>
            Array.from(document.querySelectorAll('.section-title')).map(e => e.textContent.trim())),
            [], 'the "Cardio" heading goes with it — no empty section is left behind');

        eq(errors, [], 'no console errors during load');
        console.log('PASS: an existing Full Body config lands on Anterior/Posterior and drops retired ids, idempotently.');
    } finally {
        await browser.close();
        await server.stop();
    }
})().catch(err => {
    console.error('FAIL:', err.message);
    if (err.stack) console.error(err.stack);
    process.exit(1);
});
