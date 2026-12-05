// Fixes the page's clock, so a case can pick its date instead of depending on
// the day and hour the suite happens to run.
//
//   await setNow(page, '2026-11-23T20:00:00-07:00');   // before page.goto
//
// Installed with evaluateOnNewDocument, so it is in place before any page
// script runs and survives reloads. `new Date()` and Date.now() start at the
// given instant and then keep ticking with real time, so timers, animations
// and "elapsed" arithmetic still behave; only the starting point is pinned.
// Combined with the harness's America/Phoenix time zone, the same instant
// is the same local date and hour on every machine.

function CLOCK_JS(startMs) {
    const RealDate = Date;
    const t0 = performance.now();
    let jump = 0;
    const now = () => startMs + jump + (performance.now() - t0);
    window.__advanceClock = (ms) => { jump += ms; };
    function FakeDate(...args) {
        if (!new.target) return new RealDate(now()).toString();
        return args.length === 0 ? new RealDate(Math.floor(now())) : new RealDate(...args);
    }
    FakeDate.prototype = RealDate.prototype;
    FakeDate.now = () => Math.floor(now());
    FakeDate.parse = RealDate.parse;
    FakeDate.UTC = RealDate.UTC;
    Object.setPrototypeOf(FakeDate, RealDate);
    RealDate.prototype.constructor = FakeDate;
    window.Date = FakeDate;
}

async function setNow(page, isoString) {
    const ms = Date.parse(isoString);
    if (Number.isNaN(ms)) throw new Error('setNow: not a date: ' + isoString);
    await page.evaluateOnNewDocument(CLOCK_JS, ms);
}

// ISO timestamp of local noon, n calendar days before the instant `now` (an
// ISO string or anything Date accepts). Noon keeps the stamp well away from a
// day boundary in either direction. Local means the harness's America/Phoenix
// zone, which run.sh and lib/browser.js set for Node as well.
function daysAgo(now, n) {
    const d = new Date(now);
    d.setHours(12, 0, 0, 0);
    d.setDate(d.getDate() - n);
    return d.toISOString();
}

// The local calendar day of a timestamp, as YYYY-MM-DD. After 17:00 Phoenix
// the UTC date is already tomorrow, so never compare iso.slice(0, 10).
function localDate(iso) {
    const d = new Date(iso);
    const pad = (n) => String(n).padStart(2, '0');
    return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
}

// Moves the running page clock forward, with no reload (a tab left open
// overnight). Needs setNow to have been called before the page loaded.
function advanceClock(page, ms) {
    return page.evaluate((ms) => window.__advanceClock(ms), ms);
}

// Backgrounds the tab, moves the clock on by `ms` and brings the tab back to
// the foreground, as a phone restoring a tab left open overnight does.
async function backgroundFor(page, ms) {
    const setVisibility = (state) => page.evaluate((s) => {
        Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => s });
        document.dispatchEvent(new Event('visibilitychange'));
    }, state);
    await setVisibility('hidden');
    await advanceClock(page, ms);
    await setVisibility('visible');
}

module.exports = { setNow, advanceClock, backgroundFor, daysAgo, localDate };
