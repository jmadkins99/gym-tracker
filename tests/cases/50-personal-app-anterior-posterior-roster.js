// What this test covers
// ----------------------
// The canonical roster, as declared in DEFAULT_EXERCISES and PROGRAM_DAYS.
// This is the single source-level pin on the Nov 2026 (v28) switch from one
// Full Body day to alternating Anterior / Posterior days: every movement, in
// what order, on a day PROGRAM_DAYS declares, with a `category` that agrees
// with it.
//
// Deliberately source-only — it parses config.js and never opens a browser, so
// it runs in well under a second. That makes it the first thing to run after
// any edit to the roster, ahead of the browser cases that take ~10s each.
//
// Sep–Nov 2026 this was the Full Body roster, and before that the Aug 2026
// Anterior/Posterior one; git history has both.
//
// Since v25 (Oct 2026) every id names the muscle and joint action, so ids and
// labels no longer contradict each other. Workout history references ids, so
// a different movement takes a new id rather than reusing an old one — which is
// why High to Low Flies is `pecs-shoulder-adduction` and not the retired Lat
// Pullover's id it replaced on the day.
//
// If you are here because you intentionally reordered a day or moved an
// exercise between days: update the tables below AND bump
// EXERCISE_CONFIG_VERSION in config.js. A fresh install reads DEFAULT_EXERCISES
// directly and looks right either way, but any device with a saved config
// keeps its old layout until the version changes — test 124 is the pin on that.

const path = require('path');
const fs = require('fs');
const { eq, ok } = require('../lib/assert');

const PERSONAL_APP_ROOT = path.resolve(__dirname, '..', '..');

// [id, display name], in render order, per day.
const ANTERIOR = [
    ['pecs-transverse-shoulder-adduction', 'Chest Flies'],
    ['pecs-shoulder-flexion', 'Low to High Flies'],
    ['pecs-shoulder-adduction', 'High to Low Flies'],
    ['pecs-transverse-shoulder-adduction-with-elbow-extension', 'Chest Press'],
    ['triceps-elbow-extension', 'Tricep Extensions'],
    ['delts-shoulder-abduction-stop-at-90-degrees', 'Lateral Raises'],
    ['triceps-elbow-extension-with-shoulder-flexion', 'Overhead Tricep Extensions'],
    ['delts-shoulder-abduction-above-90-degrees', 'Lu Raises'],
    ['triceps-elbow-extension-during-shoulder-flexion', 'JM Press'],
    ['quads-knee-extension', 'Leg Extensions'],
    ['quads-knee-extension-during-hip-flexion', 'Squats'],
];
const POSTERIOR = [
    ['biceps-elbow-flexion-with-shoulder-extension', 'Recline Curls'],
    ['biceps-elbow-flexion-with-shoulder-flexion', 'Preacher Curls'],
    ['biceps-wrist-supination', 'Supinations'],
    ['lats-sagittal-shoulder-extension', 'Sagittal Pulldowns'],
    ['lats-frontal-shoulder-adduction', 'Frontal Pulldowns'],
    ['abs-spinal-flexion', 'Ab Crunches'],
    ['traps-scapular-retraction', 'Kelso Shrugs'],
    ['brachioradialis-elbow-flexion', 'Reverse Wrist Curls'],
    ['forearm-wrist-flexion', 'Wrist Curls'],
    ['calves-ankle-extension', 'Calf Raises'],
    ['erectors-spinal-extension', 'Stiff Legged Deadlift'],
];

// The Upper day (v29): every Anterior and Posterior movement but the four leg
// ones, in an order of its own.
const UPPER = ['Recline Curls', 'Preacher Curls', 'Tricep Extensions', 'Lateral Raises',
    'Overhead Tricep Extensions', 'Chest Flies', 'Low to High Flies', 'High to Low Flies',
    'Chest Press', 'Supinations', 'Wrist Curls', 'Sagittal Pulldowns', 'Frontal Pulldowns',
    'Ab Crunches', 'Kelso Shrugs', 'Reverse Wrist Curls', 'Lu Raises', 'JM Press'];

// Retired in v28. Their history stays; they must not come back on the roster.
const RETIRED_V28 = [
    'lats-sagittal-shoulder-extension-above-120-degrees',  // Dumbbell Lat Pullover
    'delts-transverse-shoulder-abduction-with-elbow-flexion',  // Transverse Rows
    'adductors-transverse-hip-adduction',  // Hip Adduction
];

// Every day literal an earlier program stored. None may be reused by the
// current program, or History would render an old session as a current one.
const PAST_DAY_IDS = ['anterior', 'posterior', 'upper', 'lower', 'fullbody', 'full-body', 'cardio'];

function extractLiteral(source, name, open, close) {
    const start = source.indexOf(`const ${name} =`);
    if (start === -1) throw new Error(`could not find ${name} in config.js`);
    const openIdx = source.indexOf(open, start);
    const closeIdx = source.indexOf(close + ';', openIdx);
    return new Function(`return ${source.slice(openIdx, closeIdx + 1)}`)();
}

(() => {
    const configSrc = fs.readFileSync(
        path.join(PERSONAL_APP_ROOT, 'js', 'config.js'), 'utf8');
    const exercises = extractLiteral(configSrc, 'DEFAULT_EXERCISES', '[', ']');
    const programDays = extractLiteral(configSrc, 'PROGRAM_DAYS', '[', ']');

    // 1. The program: Anterior, Posterior then Upper, on day ids no earlier
    // era used.
    eq(programDays, [{ id: 'anterior-2', label: 'Anterior' }, { id: 'posterior-2', label: 'Posterior' },
        { id: 'upper-2', label: 'Upper' }],
        'the program is an Anterior, a Posterior and an Upper day');
    for (const d of programDays) {
        ok(!PAST_DAY_IDS.includes(d.id), `"${d.id}" is not a day id an earlier era stored`);
    }

    // 2. The roster, in each day's order (`days` maps a day id to the
    // movement's position on it).
    const onDay = (day) => exercises.filter(e => day in e.days)
        .sort((a, b) => a.days[day] - b.days[day]).map(e => [e.id, e.name]);
    eq(onDay('anterior-2'), ANTERIOR, 'the Anterior day, in canonical order');
    eq(onDay('posterior-2'), POSTERIOR, 'the Posterior day, in canonical order');
    eq(onDay('upper-2').map(r => r[1]), UPPER, 'the Upper day, in canonical order');
    eq(exercises.length, ANTERIOR.length + POSTERIOR.length,
        `the program is ${ANTERIOR.length + POSTERIOR.length} movements`);
    eq(exercises.filter(e => RETIRED_V28.includes(e.id)).map(e => e.id), [],
        'Lat Pullover, Transverse Rows and Hip Adduction are off the roster');

    // 3. Every exercise sits on declared days, and every declared day is used.
    const dayIds = programDays.map(d => d.id);
    eq(exercises.filter(e => Object.keys(e.days).some(d => !dayIds.includes(d))).map(e => e.id), [],
        'every exercise is on PROGRAM_DAYS days only');
    eq(dayIds.filter(id => !exercises.some(e => id in e.days)), [],
        'every PROGRAM_DAYS day has exercises');

    // 4. `category` must agree with the label of the movement's Anterior or
    // Posterior day. Nothing else checks this: category is copied onto every
    // logged workout row, so a mismatch quietly poisons history rather than
    // showing up on screen.
    const labelById = Object.fromEntries(programDays.map(d => [d.id, d.label]));
    const home = (e) => ('anterior-2' in e.days ? 'anterior-2' : 'posterior-2');
    eq(exercises.filter(e => e.category !== labelById[home(e)]).map(e => `${e.id}: ${e.category}`), [],
        'every exercise category agrees with its Anterior or Posterior day');

    // 5. Each day's positions are a dense 0..N run.
    for (const id of dayIds) {
        const positions = exercises.filter(e => id in e.days).map(e => e.days[id]).sort((a, b) => a - b);
        eq(positions, positions.map((_, i) => i), `${id} positions are a dense 0..N run`);
    }

    console.log(`PASS: the Anterior/Posterior/Upper roster is canonical — ${exercises.length} movements, in order.`);
})();
