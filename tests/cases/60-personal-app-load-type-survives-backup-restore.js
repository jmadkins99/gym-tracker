// What this test covers
// ----------------------
// Restoring a backup, driven through the real file input in Settings, and what
// happens to loadType on the way through.
//
// Import is a sharper path than it looks. App.jsx's importData runs the
// restored config through migrateExerciseConfig, on the backup's own version,
// and saves the result stamped with the current one — the exact rebuild that
// case 59 covers, reached without anyone bumping anything. No other case
// drives this input at all.
//
// The pre-reload checks still matter: what `exercises` holds in React state
// right after the import has to render, whatever the file carried. A
// backup written before v15 has no loadType on any entry, so for that session
// every exercise's setting is undefined. resolveLoadType in config.js is what
// covers it, falling back to the code seed by id; without it the breakdown
// renders empty for the rest of the session. The pre-reload assertions below
// are the pin on that, and they are the reason this case reads the breakdown
// before reloading rather than after.
//
// Backup shape mirrors App.jsx's exportData:
//   { workoutHistory, exerciseConfig: { exercises }, exportDate }
//
// To verify this test is real: revert the migrations.js preservation line and
// the second half fails; make WorkoutView read exercise.loadType directly
// instead of resolveLoadType(exercise) and the pre-reload half fails.

const path = require('path');
const fs = require('fs');
const { start } = require('../lib/server');
const { launch, attachConsole, waitForApp, selectDayType, tap, waitFor } = require('../lib/browser');
const { setWeightAndOpen, breakdownRendered } = require('../lib/deck');
const { seedPersonalApp } = require('../lib/state');
const { eq, ok, contains } = require('../lib/assert');

const PERSONAL_APP_ROOT = path.resolve(__dirname, '..', '..');
const NS = 'gym-local:';

function extractLiteral(source, name, open, close) {
    const start = source.indexOf(`const ${name} =`);
    if (start === -1) throw new Error(`could not find ${name} in config.js`);
    const openIdx = source.indexOf(open, start);
    const closeIdx = source.indexOf(close + ';', openIdx);
    return new Function(`return ${source.slice(openIdx, closeIdx + 1)}`)();
}

function currentConfigVersion(src) {
    const m = src.match(/const EXERCISE_CONFIG_VERSION\s*=\s*(\d+)/);
    if (!m) throw new Error('could not find EXERCISE_CONFIG_VERSION in config.js');
    return Number(m[1]);
}

// Feeds a JSON string to the real <input class="file-input"> that
// SettingsModal renders, the way a user picking a file would. Built in-page
// with DataTransfer so the backup lives next to the assertions that read it
// rather than in a committed fixture.
async function importBackup(page, backup) {
    await tap(page, '.settings-btn');
    await waitFor(page, 'the Settings modal to open',
        () => !!document.querySelector('.modal .modal-title'));
    const fed = await page.evaluate((json) => {
        const input = document.querySelector('input.file-input');
        if (!input) return 'no file input';
        const dt = new DataTransfer();
        dt.items.add(new File([json], 'gym-tracker-backup-2026-08-27.json',
            { type: 'application/json' }));
        input.files = dt.files;
        input.dispatchEvent(new Event('change', { bubbles: true }));
        return 'ok';
    }, JSON.stringify(backup));
    eq(fed, 'ok', 'fed the backup to the Settings file input');
    // importData reads the file through FileReader.onload, so the state update
    // lands a tick or two after the event. The same callback closes Settings,
    // so the modal going away is the sign that the import has landed.
    await waitFor(page, 'the import to land and close Settings',
        () => !document.querySelector('.modal'));
}

// Navigate to a card, open it, set the weight, and return its warmup rows.
// The breakdown moved onto the card's revealed face, so there is no button.
async function readBreakdownText(page, name, weight) {
    return setWeightAndOpen(page, name, weight);
}

async function readSavedLoadTypes(page) {
    return page.evaluate((ns) => {
        const raw = localStorage.getItem(ns + 'gymExerciseConfig');
        if (!raw) return null;
        const cfg = JSON.parse(raw);
        return {
            version: cfg.version,
            loadTypeById: Object.fromEntries(
                (cfg.exercises || []).map(e => [e.id, e.loadType])),
        };
    }, NS);
}

(async () => {
    const configSrc = fs.readFileSync(
        path.join(PERSONAL_APP_ROOT, 'js', 'config.js'), 'utf8');
    const DEFAULT_EXERCISES = extractLiteral(configSrc, 'DEFAULT_EXERCISES', '[', ']');
    const VERSION = currentConfigVersion(configSrc);
    const seededById = Object.fromEntries(DEFAULT_EXERCISES.map(e => [e.id, e.loadType]));

    // A current-shape backup carrying an override.
    const withOverride = {
        workoutHistory: [],
        exerciseConfig: {
            exercises: DEFAULT_EXERCISES.map(ex => (
                ex.id === 'pecs-transverse-shoulder-adduction' ? { ...ex, loadType: 'plate-two-sided' } : { ...ex }
            )),
        },
        exportDate: new Date().toISOString(),
    };

    // A pre-v15 backup: no loadType on any entry, exactly what exportData
    // produced before this feature shipped.
    const preV15 = {
        workoutHistory: [],
        exerciseConfig: {
            exercises: DEFAULT_EXERCISES.map(({ loadType, ...rest }) => rest),
        },
        exportDate: '2026-06-30T00:00:00.000Z',
    };
    ok(preV15.exerciseConfig.exercises.every(e => e.loadType === undefined),
        'the old-shape backup genuinely carries no loadType');

    const server = await start({ root: PERSONAL_APP_ROOT });
    const browser = await launch();
    try {
        const page = await browser.newPage();
        const errors = attachConsole(page);
        await page.goto(server.url + '/index.html', { waitUntil: 'networkidle0' });
        await seedPersonalApp(page, { workoutHistory: [] });
        await page.evaluate((ns) => {
            localStorage.setItem(ns + 'lastBackupReminder', String(Date.now()));
        }, NS);
        await page.reload({ waitUntil: 'networkidle0' });
        await waitForApp(page);

        // === Half 1: a backup carrying an override =========================
        await importBackup(page, withOverride);
        await selectDayType(page, 'anterior-2');

        // Before any reload: the imported override is live immediately.
        let text = await readBreakdownText(page, 'Chest Flies', '200');
        contains(text, '70/side',
            'the imported override renders immediately, before any reload');

        // Import migrates the roster and saves it stamped current, so the
        // override has to come through that migration at once, and a reload
        // then has nothing left to rebuild.
        const afterImport = await readSavedLoadTypes(page);
        eq(afterImport.version, VERSION,
            'importData saves the migrated config stamped with the current version');
        eq(afterImport.loadTypeById['pecs-transverse-shoulder-adduction'], 'plate-two-sided',
            'and the restored override is already in it');

        await page.reload({ waitUntil: 'networkidle0' });
        await waitForApp(page);

        const afterReload = await readSavedLoadTypes(page);
        eq(afterReload.version, VERSION, 'the reload leaves the current version stamped');
        eq(afterReload.loadTypeById['pecs-transverse-shoulder-adduction'], 'plate-two-sided',
            'the restored override survived the reload');

        // === Half 2: a backup from before the field existed ================
        await importBackup(page, preV15);
        await selectDayType(page, 'anterior-2');

        // This is the resolveLoadType window: state holds entries with no
        // loadType at all, and the breakdown must still render its seeded shape
        // rather than a blank panel.
        text = await readBreakdownText(page, 'Chest Flies', '200');
        ok(await breakdownRendered(page),
            'a pre-v15 import still renders the breakdown panel, not a blank card');
        eq(text, '',
            'a pre-v15 import falls back to the seeded pin shape (no warmup rows), ' +
            'not a stale two-sided render with per-side plates');

        // Until v25 a seeded two-sided machine (Leg Press) and a seeded cap
        // (Calf Raises) were checked here too. Every seed is 'pin' with no cap
        // since Oct 2026, so there is no other seed for the fallback to reach.

        await page.reload({ waitUntil: 'networkidle0' });
        await waitForApp(page);

        const restored = await readSavedLoadTypes(page);
        const missing = Object.entries(restored.loadTypeById)
            .filter(([id, lt]) => lt !== seededById[id])
            .map(([id, lt]) => `${id}: ${lt} (expected seed ${seededById[id]})`);
        eq(missing, [],
            'after the reload every exercise carries its seeded load type again');

        eq(errors, [], 'no console errors');
        console.log('PASS: load type survives a backup restore, old backups included');
    } finally {
        await browser.close();
        await server.stop();
    }
})().catch(err => {
    console.error('FAIL:', err.message);
    console.error(err);
    process.exit(1);
});
