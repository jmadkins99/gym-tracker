// Driving the History deck.
//
// History is a swipe deck of History cards, one per calendar date, from the
// date of the first session ever logged through today. Like the Workout deck
// it mounts three cards at once, so a bare `.history-item` selector also finds
// the neighbours: scope to HISTORY_CARD (the card in the active slot).
//
// The footer's date label carries the shown card's date as
// `data-history-shown="YYYY-MM-DD"`, which is what every helper here waits on.

const { ACTIVE, waitForDeckToSettle } = require('./deck');
const { tap, waitFor } = require('./browser');
const { localDate } = require('web-test-kit/lib/clock');

const HISTORY_CARD = ACTIVE + ' .history-card';
// The session on the shown card, if the date has one.
const HISTORY_SESSION = HISTORY_CARD + ' .history-item';
// The session's Edit button: a gear, so it has an aria-label rather than text.
const HISTORY_EDIT = HISTORY_SESSION + ' [aria-label="Edit workout"]';

// The footer's buttons: 'prev' / 'next' move one day, 'back' / 'forward' are
// the 7-day jumps. The two jumps share a class, so their text tells them apart.
const FOOT = {
    prev: { sel: '.history-foot [aria-label="Previous day"]' },
    next: { sel: '.history-foot [aria-label="Next day"]' },
    back: { sel: '.history-foot .history-jump', text: '← Week' },
    forward: { sel: '.history-foot .history-jump', text: 'Week →' },
};

function footButton(which) {
    const b = FOOT[which];
    if (!b) throw new Error('history: unknown footer button ' + which);
    return b;
}

// A Date, ISO string or YYYY-MM-DD as the local YYYY-MM-DD key the deck uses.
// Run in Node, so it relies on the harness's pinned time zone matching the
// page's (America/Phoenix, see browser.js).
function dateKey(d) {
    if (typeof d === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(d)) return d;
    return localDate(d);
}

// Calendar dates from key `from` to key `to`: positive when `to` is later.
function daysFromTo(from, to) {
    const ms = (k) => { const [y, m, d] = k.split('-').map(Number); return Date.UTC(y, m - 1, d); };
    return Math.round((ms(to) - ms(from)) / 86400000);
}

// The YYYY-MM-DD of the card on screen, or null if History is not showing.
const shownDate = (page) => page.evaluate(() => {
    const el = document.querySelector('[data-history-shown]');
    return el ? el.getAttribute('data-history-shown') : null;
});

// Is that footer button ('prev', 'next', 'back' or 'forward') missing or disabled?
const footDisabled = (page, which) => page.evaluate(({ sel, text }) => {
    const el = Array.from(document.querySelectorAll(sel))
        .find((x) => !text || x.textContent.indexOf(text) !== -1);
    return !el || el.disabled;
}, footButton(which));

async function waitForShown(page, label, key) {
    await waitFor(page, label, (k, sel) => {
        const el = document.querySelector('[data-history-shown]');
        const card = document.querySelector(sel);
        return !!el && el.getAttribute('data-history-shown') === k
            && !!card && card.getAttribute('data-history-date') === k;
    }, key, HISTORY_CARD);
    // The index commits at once and the rail then slides for RAIL_MS; a tap
    // during the slide can miss its button, so hand back a still deck.
    await waitForDeckToSettle(page);
}

// Taps one of the footer buttons and waits for the shown date to change.
async function historyPress(page, which) {
    const { sel, text } = footButton(which);
    const before = await shownDate(page);
    await tap(page, sel, text ? { text: new RegExp(text) } : undefined);
    await waitFor(page, 'History to move off ' + before, (b) => {
        const el = document.querySelector('[data-history-shown]');
        return !!el && el.getAttribute('data-history-shown') !== b;
    }, before);
}

// Moves the deck to `date` (Date, ISO string or YYYY-MM-DD) with 7-day jumps
// and then single days, and waits for the deck to come to rest. Throws if the
// date is outside the deck.
async function historyGoTo(page, date) {
    const target = dateKey(date);
    for (let guard = 0; guard < 400; guard++) {
        const now = await shownDate(page);
        if (!now) throw new Error('historyGoTo: History is not on screen');
        const diff = daysFromTo(now, target);
        if (diff === 0) { await waitForShown(page, 'History card ' + target, target); return; }
        const which = diff <= -7 ? 'back' : diff >= 7 ? 'forward' : diff < 0 ? 'prev' : 'next';
        if (await footDisabled(page, which)) {
            throw new Error('historyGoTo: ' + target + ' is outside the deck (stuck at ' + now + ')');
        }
        await historyPress(page, which);
    }
    throw new Error('historyGoTo: gave up reaching ' + target);
}

// Waits until that footer button ('prev', 'next', 'back' or 'forward') exists
// and is enabled, such as 'next' once the deck has grown by a date.
const waitForFootEnabled = (page, which) => waitFor(page, 'the ' + which + ' button to be enabled', (b) => {
    const el = Array.from(document.querySelectorAll(b.sel))
        .find((x) => !b.text || x.textContent.indexOf(b.text) !== -1);
    return !!el && !el.disabled;
}, footButton(which));

// Scrolls the shown card down by `top` px inside itself and measures it:
// whether it holds more than fits (`overflows`), whether it scrolled
// (`scrolled`) and whether the footer sits fully on screen below it
// (`footOnScreen`). Scroll back with scrollHistoryCard(page, 0).
const scrollHistoryCard = (page, top) => page.evaluate((sel, t) => {
    const el = document.querySelector(sel);
    el.scrollTop = t;
    const foot = document.querySelector('.history-foot').getBoundingClientRect();
    return {
        overflows: el.scrollHeight > el.clientHeight,
        scrolled: el.scrollTop > 0,
        footOnScreen: foot.bottom <= window.innerHeight && foot.top >= el.getBoundingClientRect().bottom - 1,
    };
}, HISTORY_CARD, top);

// Reads the History card on screen as plain data, so a case asserts on values
// and never on History's DOM; a History UI change then touches only this
// function. With `date` (Date, ISO string or YYYY-MM-DD) it goes to that card
// first with historyGoTo; without, it waits for a card and reads the one shown.
// A field a case needs that is missing here is added here, not read raw.
//
//   { date,      'YYYY-MM-DD' of the card (data-history-date)
//     heading,   the full date as shown, 'Tuesday, November 24, 2026'
//     rest,      true on a date with no session ("No workout"); then label,
//                total and note are null, rows is [] and edit is false
//     label,     the day label alone ('Posterior'), or null
//     total,     the session's total without its dot ('4m', '12m so far'),
//                or null when the session has no timestamps
//     totalText, the total as drawn, dot included (' · 4m'), or null
//     restText,  the rest card's message ('No workout'), or null on a session
//     buttons,   how many buttons the card holds (0 on a rest card: no Edit gear)
//     rows: [{ id,        exercise id, read from the row's time stamp, so null
//                         on a row with no time (an untimed session)
//              name,      the exercise name
//              data,      the logged value as shown ('190lbs × 5', 'BW × 8',
//                         '45:00 / Level 7', 'NA' for nothing logged)
//              time,      'M:SS' without its asterisk, or null
//              estimated, true when the time carries the asterisk
//              pr,        null, 'PR' (a lone one) or the run length as a
//                         string ('2'): the badge's data-streak
//              badge }],  null, or { text (the visible pill text: 'PR' or
//                         '×2'), streak (data-streak or null), className,
//                         view (window.pillView), bg, border, afterName }
//     note,      the footnote text ('* estimated, ...'), or null
//     text,      the card's whole text, for "this never appears" assertions
//     edit,      true when the card offers the Edit gear
//     sessions } one { label, data (each row's first line), edit (gear count),
//                rows (as above, this session's own) } per session on the
//                card, oldest first
//
// Rows come in the card's order. A case that wants one row finds it by name.
async function readHistoryCard(page, date) {
    if (date !== undefined) await historyGoTo(page, date);
    else await waitFor(page, 'a History card', (sel) => !!document.querySelector(sel), HISTORY_CARD);
    return page.evaluate((cardSel) => {
        const card = document.querySelector(cardSel);
        if (!card) return null;
        const text = (el) => (el ? el.textContent.trim() : null);
        const rest = !!card.querySelector('.history-rest');
        const labelEl = card.querySelector('.history-day-label');
        const totalEl = card.querySelector('[data-history-total]');
        const note = card.querySelector('.history-time-note');
        const readRow = (row) => {
            const name = row.querySelector('.history-exercise-name');
            const timeEl = row.querySelector('[data-history-time]');
            const badge = row.querySelector('[data-pr-badge]');
            const rawTime = text(timeEl);
            const streak = badge ? badge.getAttribute('data-streak') : null;
            const view = badge ? window.pillView(badge) : null;
            return {
                id: timeEl ? timeEl.getAttribute('data-history-time') : null,
                name: text(name),
                data: text(row.querySelector('.history-exercise-data > div')),
                time: rawTime === null ? null : rawTime.replace(/\s*\*$/, ''),
                estimated: rawTime !== null && /\*$/.test(rawTime),
                pr: badge ? (streak || 'PR') : null,
                badge: badge ? {
                    text: view.visible,
                    streak,
                    className: badge.className,
                    view,
                    bg: getComputedStyle(badge).backgroundColor,
                    border: getComputedStyle(badge).borderTopColor,
                    afterName: name.nextElementSibling === badge,
                } : null,
            };
        };
        const rows = Array.from(card.querySelectorAll('.history-exercise')).map(readRow);
        return {
            date: card.getAttribute('data-history-date'),
            heading: text(card.querySelector('.history-date-full')),
            rest,
            label: labelEl ? labelEl.firstChild.textContent.trim() : null,
            totalText: totalEl ? totalEl.textContent : null,
            restText: text(card.querySelector('.history-rest')),
            buttons: card.querySelectorAll('button').length,
            total: totalEl ? totalEl.textContent.replace(/^\s*·\s*/, '').trim() : null,
            rows,
            note: text(note),
            text: card.textContent,
            edit: !!card.querySelector('[aria-label="Edit workout"]'),
            sessions: Array.from(card.querySelectorAll('.history-item')).map((s) => ({
                label: s.querySelector('.history-day-label').firstChild.textContent.trim(),
                data: Array.from(s.querySelectorAll('.history-exercise-data > div:first-child'))
                    .map((d) => d.textContent.trim()),
                edit: s.querySelectorAll('[aria-label="Edit workout"]').length,
                rows: Array.from(s.querySelectorAll('.history-exercise')).map(readRow),
            })),
        };
    }, HISTORY_CARD);
}

// Taps the Edit gear of the `index`th session (0-based) on the shown card.
async function tapHistoryEdit(page, index) {
    await waitFor(page, 'session ' + index + "'s Edit gear", (sel, i) =>
        document.querySelectorAll(sel).length > i, HISTORY_EDIT, index);
    const gears = await page.$$(HISTORY_EDIT);
    await tap(page, gears[index]);
}

// Waits until the shown History card's total reads `total` ('1h 1m'), without
// its dot or its " so far"; with no `total`, until the card has any total.
const waitForCardTotal = (page, total) => waitFor(page,
    total === undefined ? 'the History card total to appear' : 'the History card total to read ' + total,
    (sel, want) => {
        const card = document.querySelector(sel);
        const el = card && card.querySelector('[data-history-total]');
        if (!el) return false;
        const t = el.textContent.replace(/^\s*·\s*/, '').trim().replace(/ so far$/, '');
        return want === null || t === want;
    }, HISTORY_CARD, total === undefined ? null : total);

// The `name` row's PR badge (its streak, 'PR' for a lone one, null for none)
// on the History card of every date in the saved history, newest first. Opens
// History first. A card without that exercise adds nothing, so the list is
// as long as the number of rows found.
async function exercisePrs(page, name) {
    const stored = await page.evaluate(() => JSON.parse(localStorage.getItem('gym-local:gymWorkoutHistory')) || []);
    const dates = [...new Set(stored.map((w) => dateKey(w.date)))].sort().reverse();
    await tap(page, '.bottom-nav-btn', { text: /History/ });
    await readHistoryCard(page);
    const prs = [];
    for (const date of dates) {
        const card = await readHistoryCard(page, date);
        prs.push(...card.rows.filter((r) => r.name === name).map((r) => r.pr));
    }
    return prs;
}

// The dates of the mounted History cards that draw a PR flame. The deck mounts
// a card and its neighbours at once, so this spans more than the shown card.
const flameCardDates = (page) => page.evaluate(() => Array.from(new Set(
    Array.from(document.querySelectorAll('.pr-flame'))
        .map((f) => f.closest('[data-history-date]').getAttribute('data-history-date')))));

module.exports = { flameCardDates, waitForCardTotal, exercisePrs, readHistoryCard, waitForShown, waitForFootEnabled, scrollHistoryCard, HISTORY_CARD, HISTORY_SESSION, HISTORY_EDIT, dateKey, shownDate, footDisabled, historyPress, historyGoTo, tapHistoryEdit };
