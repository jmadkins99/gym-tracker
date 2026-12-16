// Puppeteer wrapper. Centralizes browser launch + page setup so test cases
// stay focused on the *what*, not the *how*.

const kit = require('web-test-kit/lib/browser');
const { installCdnShim } = require('./cdn');
const { PILL_JS } = require('./pill');
const { setNow } = require('web-test-kit/lib/clock');

// Every page the harness opens runs in this time zone, whatever the machine's,
// so a case sees the same local date and hour everywhere. Phoenix has no DST.
// (Case 152 once failed at 8 p.m. Monday there, because the app sliced a UTC
// date and Sunday's check-in landed on Monday.) Keep it equal to
// KIT_TIME_ZONE in test-kit.config.sh, which the runner exports to Node.
const TIME_ZONE = 'America/Phoenix';

// The kit's browser core, with this app's settings: every page opened through
// browser.newPage() gets the CDN shim and the PR pill reader (the hook does not
// run for pages made any other way), and resizeTo waits on the bottom nav.
const { launch, launchChrome, resizeTo } = kit.createBrowser({
    timeZone: TIME_ZONE,
    shellSelector: '.bottom-nav',
    onNewPage: async (page) => {
        await installCdnShim(page);
        await page.evaluateOnNewDocument(PILL_JS);
    },
});
const { attachConsole, waitFor, tap, waitForPageTime } = kit;

// Waits for the workout screen to render and for today's saved session to show
// on it, which is our signal that React has finished hydrating.
//
// Two selectors because the workout screen has been both: a scrolling list of
// `.exercise-card`s and the swipe deck whose cards live inside `.deck-stage`.
// The list half dates from when this suite also covered the public app (until
// Oct 2026); asking for either costs nothing, and "the workout screen exists"
// is the same question whichever element answers it.
//
// Existing is not enough when a session was already logged today. App.jsx
// hydrates in one batch (history, active day, open card, `hydrated`), which
// mounts the deck, but the logged cards come from a separate effect on
// `[workoutHistory, today]` that runs after that commit and renders again. So
// a case reading right after the deck appears could see today's cards still
// unlogged. To see that restore from outside, we ask the app's own rule in
// the page: `storage` and `hasLoggedData` are top-level bindings of
// js/utils.js, so they are reachable by name, and `storage` reads the app's
// own namespace. The rule mirrors App's effect: the first workout dated
// today, and only when it is not submitted. If it has an exercise with
// logged data, the deck's progress bar (`.deck-bar-fill`, always rendered,
// its width is the share of the deck's cards in `loggedExercises`) must rise
// above 0%. That sees the restore for the whole deck, not just the three
// mounted cards. Without such a session, only the deck is awaited, and the
// bar is not required when there is no `.deck-stage` (the list screen).
//
// Known limit: a session whose logged rows are all off this day's deck keeps
// the bar at 0% and so times out, loudly, with the error below.
//
// The day lock needs no wait of its own: the start day is already the locked
// day (pickStartDay), so `showDay(lockedDayType)` only does anything when
// another synced device logged on the other day.
async function waitForApp(page, timeoutMs = 8000) {
    try {
        await page.waitForFunction(() => {
            const stage = document.querySelector('.deck-stage');
            if (!(stage || document.querySelector('.exercise-card'))) return false;
            if (!stage) return true;
            const today = new Date();
            today.setHours(0, 0, 0, 0);
            let history = [];
            try { history = JSON.parse(storage.getItem('gymWorkoutHistory') || '[]'); } catch (e) { /* unreadable: nothing to restore */ }
            const session = (Array.isArray(history) ? history : []).find(w => {
                const d = new Date(w.date);
                d.setHours(0, 0, 0, 0);
                return d.getTime() === today.getTime();
            });
            if (!session || session.submitted || !(session.exercises || []).some(hasLoggedData)) {
                return true;
            }
            const fill = document.querySelector('.deck-bar-fill');
            return !!fill && parseFloat(fill.style.width) > 0;
        }, { timeout: timeoutMs, polling: 50 });
    } catch (err) {
        throw new Error('timed out after ' + (timeoutMs / 1000) + 's waiting for the workout ' +
            'screen (no .deck-stage or .exercise-card, or the logged exercises of today not restored)');
    }
}

// The day toggle lives in Settings (Nov 2026), above Manage Exercises. These
// open the gear, act, and close it again, so a case is left exactly where it
// was — on the deck, or on History — with only the day changed.
async function openSettings(page) {
    // An overlay already open would swallow the gear tap, and its own title
    // would then satisfy the wait below, so refuse up front.
    if (await page.evaluate(() => !!document.querySelector('.modal'))) {
        throw new Error('openSettings: a modal is already open, so the gear tap would land on it');
    }
    await tap(page, '.settings-btn');
    // The gear opens the modal with `editOnly`, titled "Settings"; the
    // "Exercises" title belongs to the Manage Exercises sub-view.
    await waitFor(page, 'the Settings modal to open', () => {
        const t = document.querySelector('.modal .modal-title');
        return !!t && t.textContent.trim() === 'Settings';
    });
}

async function closeSettings(page) {
    await tap(page, '.modal .modal-btn', { text: 'Close' });
    await waitFor(page, 'the Settings modal to close', () => !document.querySelector('.modal'));
}

// Settings > Manage Exercises, waiting for its rows. To leave it, tap Back to
// Settings, then closeSettings.
async function openManageExercises(page) {
    await openSettings(page);
    await tap(page, '.modal .modal-btn', { text: /Manage Exercises/ });
    await waitFor(page, 'the Manage Exercises rows to render',
        () => document.querySelectorAll('.modal .exercise-row').length > 0);
}

// What the Settings day toggle shows: every day it offers, which one is
// active, whether it is locked, and the note under it ('' when none).
async function readDayToggle(page) {
    await openSettings(page);
    const state = await page.evaluate(() => {
        const toggle = document.querySelector('.modal [data-day-type-toggle]');
        const pills = Array.from(document.querySelectorAll('.modal [data-day-type]'));
        return {
            days: pills.map(b => b.getAttribute('data-day-type')),
            active: (pills.find(b => b.classList.contains('active')) || { getAttribute: () => null })
                .getAttribute('data-day-type'),
            locked: !!toggle && toggle.hasAttribute('data-locked'),
            note: (document.querySelector('.modal [data-day-note]')?.textContent || '').trim(),
        };
    });
    await closeSettings(page);
    return state;
}

// Selects a day via the Settings toggle, so tests are independent of which
// day the app picked from history.
//
// Throws by default when it cannot: no pill for that day, or the toggle is
// locked on another one (something was logged today). It used to return false
// and let the caller carry on, but almost every call site ignores the return
// value, so a renamed day literal would leave ~20 cases silently testing
// whatever day the app opened on — which reads as flakiness rather than a bug.
// Failing loudly here turns that into one precise message.
//
// Asking for the day already showing is a success without a click, locked or
// not; that is the state the caller wanted.
//
// Pass { optional: true } when the absence of a toggle is the thing under test
// (e.g. asserting a retired day type is gone).
async function selectDayType(page, type, { optional = false } = {}) {
    await openSettings(page);
    const result = await page.evaluate((t) => {
        const toggle = document.querySelector('.modal [data-day-type-toggle]');
        const pills = Array.from(document.querySelectorAll('.modal [data-day-type]'));
        const available = pills.map(b => b.getAttribute('data-day-type'));
        const btn = pills.find(b => b.getAttribute('data-day-type') === t);
        if (!btn) return { canChoose: false, available };
        if (btn.classList.contains('active')) return { canChoose: false, already: true, available };
        if (toggle.hasAttribute('data-locked')) return { canChoose: false, locked: true, available };
        return { canChoose: true, available };
    }, type);
    if (result.canChoose) {
        const pill = `.modal [data-day-type="${type}"]`;
        await tap(page, pill);
        await waitFor(page, `the "${type}" pill to turn active`,
            (sel) => !!document.querySelector(sel + '.active'), pill);
    }
    await closeSettings(page);
    if (result.already) return true;

    if (!result.canChoose && !optional) {
        throw new Error(result.locked
            ? `the day toggle is locked, so "${type}" cannot be chosen (something was logged today)`
            : `no day-type toggle for "${type}" ` +
              `(available: ${result.available.length ? result.available.join(', ') : 'none'})`);
    }
    return result.canChoose;
}

// Reads exercise cards from the current view. Each card describes what
// the user actually sees: name, "Last:" text, default weight value, etc.
async function readCards(page) {
    return page.evaluate(() => {
        const cards = Array.from(document.querySelectorAll('.exercise-card'));
        return cards.map(c => {
            const name = c.querySelector('.exercise-name')?.textContent?.trim() || '';
            const last = c.querySelector('.previous-data')?.textContent?.trim() || '';
            const weightInput = c.querySelector('input[inputmode="decimal"], input[type="number"]');
            return {
                name,
                last,
                weightValue: weightInput?.value || '',
                weightPlaceholder: weightInput?.placeholder || '',
                hasWeightBreakdown: !!Array.from(c.querySelectorAll('button'))
                    .find(b => b.textContent.includes('Weight Breakdown')),
            };
        });
    });
}

// The weight page (/weight/) is a different app: it never shows the workout
// screen, so it is ready once its bottom nav has mounted.
async function waitForWeightApp(page) {
    await waitFor(page, "the weight app's bottom nav to render",
        () => !!document.querySelector('.bottom-nav'));
}

// Navigation and reload, the way most cases move a page (a case that needs
// the network idle calls page.goto itself, see below). They wait for the
// `load` event and then for what the next step needs, never for the network
// to go quiet (`networkidle0`), which outlasts the app by over a second a
// load. `ready` names the condition:
//   'app'     the workout screen (the default; see waitForApp)
//   'weight'  the /weight/ page
//   'seed'    only the globals a seeding case evaluates (DEFAULT_EXERCISES,
//             EXERCISE_CONFIG_VERSION, getDayMovements) are defined, no app boot: for a case
//             that seeds storage and then reloads. A page served as it ships
//             (server flags) compiles its scripts in the browser after `load`.
// A case that really needs the network idle calls page.goto itself, with a
// comment saying why.
async function waitForSeedGlobals(page) {
    await waitFor(page, 'the page scripts (DEFAULT_EXERCISES, EXERCISE_CONFIG_VERSION, getDayMovements) to be defined',
        () => typeof DEFAULT_EXERCISES !== 'undefined' && typeof EXERCISE_CONFIG_VERSION !== 'undefined' &&
            typeof getDayMovements !== 'undefined');
}

const READY = { app: waitForApp, weight: waitForWeightApp, seed: waitForSeedGlobals };

async function waitReady(page, ready) {
    if (!READY[ready]) throw new Error('unknown ready condition: ' + ready);
    await READY[ready](page);
}

async function gotoApp(page, url, ready = 'app') {
    try {
        await page.goto(url, { waitUntil: 'load' });
    } catch (err) {
        throw new Error('timed out waiting for ' + url + ' to load: ' + err.message);
    }
    await waitReady(page, ready);
}

async function reloadApp(page, ready = 'app') {
    try {
        await page.reload({ waitUntil: 'load' });
    } catch (err) {
        throw new Error('timed out waiting for the reload to load: ' + err.message);
    }
    await waitReady(page, ready);
}

// The two conditions almost every case waits on.
const waitForStorageKey = (page, ns, key) =>
    waitFor(page, `${key} to appear in localStorage`,
        (ns, key) => !!localStorage.getItem(ns + key), ns, key);

const waitForCards = (page) =>
    waitFor(page, 'exercise cards to render',
        () => document.querySelectorAll('.exercise-card').length > 0);

module.exports = { launch, launchChrome, setNow, TIME_ZONE, attachConsole, waitForApp, readCards, selectDayType, readDayToggle,
                   openSettings, closeSettings, openManageExercises,
                   resizeTo, gotoApp, reloadApp, waitForWeightApp, waitFor, waitForPageTime, tap, waitForStorageKey, waitForCards };
