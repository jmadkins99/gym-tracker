// What this test covers
// ----------------------
// Smoother swipes on the Workout deck and History (#109), as kanban's Play
// deck has them since kanban#169:
//
//   1. CARRY-ON. A swipe that moves to the next or previous card slides on
//      from where the finger let go (the drag's own distance, even when no
//      frame has painted its last move yet), not from a whole card-width away.
//   2. SCALED DURATION. The slide takes the stylesheet's rail duration (0.3s)
//      times the distance left over one card width plus the gap.
//   3. CAPPED START. However far the drag went, the slide starts at most one
//      card width plus the gap away, since the rail only holds the new card's
//      neighbours.
//   4. DRAG UP is damped at 0.2; DRAG DOWN leaves the card still, and its
//      release still opens Exercise settings.
//   5. Release and cancel leave no stuck inline styles on the rail or card.
//   6. Reduced motion still switches the motion off.
//   7. History rides the same rail, so it carries on too.
//
// The gestures are dispatched as pointer events inside the page, so a release
// can land before the frame that would paint its last move, which is the case
// the carry-on has to get right.
//
// To verify this test is real: in SwipeRail's onPointerUp, call go() without
// the release offset. Phase 1 fails with the slide starting a card-width away.

const path = require('path');
const { start } = require('../lib/server');
const { launch, attachConsole, waitForApp, waitFor, tap, resizeTo } = require('../lib/browser');
const { seedPersonalApp, workoutEntry } = require('../lib/state');
const { eq, ok } = require('../lib/assert');
const { ACTIVE, DEFAULT_NS, deckIndex, selectDeckDay, waitForDeckToSettle, bottomNav } = require('../lib/deck');

const PERSONAL_APP_ROOT = path.resolve(__dirname, '..', '..');
const CURLS = 'biceps-elbow-flexion-with-shoulder-extension';
const DECK_GAP = 14; // --deck-gap

// Installs window.__drag(dx, dy, { end, hold }) on the page: a pointer down
// on the stage, a move halfway, a move the whole way, then `end` ('pointerup'
// or 'pointercancel', or none) dispatched straight after, before any frame
// paints the last move. Pointer capture is stubbed, since a synthetic pointer
// has no real pointer to capture. Returns the rail's offset right after the
// release and, two frames on, its transition duration.
const installDrag = (page) => page.evaluate((gap, active) => {
    Element.prototype.setPointerCapture = () => {};
    const frames = (n = 2) => new Promise((res) => {
        const step = (k) => (k ? requestAnimationFrame(() => step(k - 1)) : res());
        step(n);
    });
    const tx = (el) => new DOMMatrix(getComputedStyle(el).transform).m41;
    window.__drag = async (dx, dy, { end = 'pointerup' } = {}) => {
        const stage = document.querySelector('.deck-stage');
        const r = stage.getBoundingClientRect();
        const x = r.left + r.width / 2, y = r.top + 200;
        const ev = (type, cx, cy) => stage.dispatchEvent(new PointerEvent(type,
            { bubbles: true, pointerId: 1, isPrimary: true, clientX: cx, clientY: cy }));
        const full = stage.offsetWidth + gap;
        const slot = document.querySelector(active);
        const before = slot.getBoundingClientRect().top;
        ev('pointerdown', x, y);
        ev('pointermove', x + dx / 2, y + dy / 2);
        await frames();
        ev('pointermove', x + dx, y + dy);
        if (!end) return { full };
        await frames();
        const held = {
            slotTransform: slot.style.transform,
            slotMoved: slot.getBoundingClientRect().top - before,
        };
        ev(end, x + dx, y + dy);
        const rail = document.querySelector('.deck-rail');
        const at = tx(rail);
        await frames(3);
        const cs = getComputedStyle(rail);
        return {
            full, at, held,
            secs: parseFloat(cs.transitionDuration),
            property: cs.transitionProperty,
            afterFrames: tx(rail),
            railTransition: rail.style.transition,
            slotStyle: { transform: slot.style.transform, transition: slot.style.transition },
        };
    };
}, DECK_GAP, ACTIVE);

const drag = (page, dx, dy, opts) => page.evaluate((dx, dy, opts) => window.__drag(dx, dy, opts), dx, dy, opts || {});

(async () => {
    const server = await start({ root: PERSONAL_APP_ROOT });
    const browser = await launch();
    try {
        const page = await browser.newPage();
        const errors = attachConsole(page);
        await page.goto(server.url + '/index.html', { waitUntil: 'networkidle0' });
        await seedPersonalApp(page, {
            workoutHistory: [
                workoutEntry({ date: new Date(Date.now() - 3 * 86400000).toISOString(), day: 'posterior-2',
                    exercises: [{ id: CURLS, weight: '100', reps: '6' }] }),
                workoutEntry({ date: new Date(Date.now() - 86400000).toISOString(), day: 'posterior-2',
                    exercises: [{ id: CURLS, weight: '105', reps: '6' }] }),
            ],
        });
        await page.evaluate((ns) =>
            localStorage.setItem(ns + 'lastBackupReminder', String(Date.now())), DEFAULT_NS);
        await page.reload({ waitUntil: 'networkidle0' });
        await waitForApp(page);
        await resizeTo(page, 390, 844);
        await selectDeckDay(page, 'anterior-2');
        await installDrag(page);
        const width = await page.$eval('.deck-stage', (s) => s.offsetWidth);

        // === 1 + 2. Carry-on and scaled duration ========================
        // [drag as a fraction of the card, direction it moves the deck]
        for (const [frac, moves] of [[-0.7, 1], [0.7, -1], [-0.3, 1]]) {
            const was = await deckIndex(page);
            const dx = Math.round(frac * width);
            const f = await drag(page, dx, 0);
            eq(await deckIndex(page) - was, moves, 'a ' + frac + ' drag moves the deck by ' + moves);
            const expected = -Math.sign(dx) * f.full + dx;
            ok(Math.abs(f.at - expected) < 1.5,
                'the slide starts where the finger let go (' + expected + '), not a card-width away: ' + JSON.stringify(f));
            ok(Math.abs(f.secs - 0.3 * Math.abs(f.at) / f.full) < 0.005,
                'and takes 0.3s for a full card-width, less for what is left: ' + JSON.stringify(f));
            eq(f.railTransition, '', 'mid-slide the rail runs on the stylesheet transition');
            await waitForDeckToSettle(page);
        }

        // === 3. The start is capped at one card-width ==================
        {
            const was = await deckIndex(page);
            const f = await drag(page, -Math.round(2.5 * width), 0);
            eq(await deckIndex(page) - was, 1, 'an overlong drag moves one card');
            ok(Math.abs(f.at + f.full) < 1, 'and its slide starts no more than one card-width away: ' + JSON.stringify(f));
            await waitForDeckToSettle(page);
        }

        // === 4. Drag up damped, drag down still ========================
        {
            const up = await drag(page, 0, -100, { end: 'pointercancel' });
            eq(up.held.slotTransform, 'translateY(-20px)', 'a drag up moves the card at 0.2 of the finger');
            ok(Math.abs(up.held.slotMoved + 20) < 1, 'and the card is painted 20px up: ' + JSON.stringify(up));
            // === 5. Cancel leaves nothing behind ===
            eq(up.slotStyle, { transform: 'translateY(0px)', transition: '' }, 'a cancelled drag up leaves the card at rest');
            eq([up.railTransition, up.afterFrames], ['', 0], 'and the rail at home on the stylesheet\'s transition');
            await waitForDeckToSettle(page);

            const down = await drag(page, 0, 100);
            eq(down.held.slotTransform, 'translateY(0px)', 'a drag down does not move the card');
            ok(Math.abs(down.held.slotMoved) < 0.5, 'not even by a pixel: ' + JSON.stringify(down));
            eq(down.slotStyle, { transform: 'translateY(0px)', transition: '' }, 'and its release leaves the card at rest');
            await waitFor(page, 'Exercise settings to open on a drag down', () => !!document.querySelector('.modal.quick-edit'));
        }
        // It slides down from above; tap Cancel once it has landed.
        await waitFor(page, 'Exercise settings to finish sliding in', () =>
            !document.getAnimations().some((an) => an.animationName === 'quickEditIn'));
        await tap(page, '.modal.quick-edit button', { text: 'Cancel' });
        await waitFor(page, 'Exercise settings to close', () => !document.querySelector('.modal.quick-edit'));
        await waitForDeckToSettle(page);

        // A short drag that does not commit springs back and leaves no styles.
        {
            const was = await deckIndex(page);
            const f = await drag(page, -15, 0);
            eq(await deckIndex(page), was, 'a short slow drag does not move the deck');
            eq(f.slotStyle, { transform: 'translateY(0px)', transition: '' }, 'and leaves the card at rest');
            await waitForDeckToSettle(page);
        }

        // === 6. Reduced motion =========================================
        await page.emulateMediaFeatures([{ name: 'prefers-reduced-motion', value: 'reduce' }]);
        {
            const f = await drag(page, -Math.round(0.5 * width), 0);
            eq(f.property, 'none', 'with reduced motion the rail has no transition');
            eq(f.afterFrames, 0, 'and is home as soon as the slide starts');
        }
        await page.emulateMediaFeatures([{ name: 'prefers-reduced-motion', value: 'no-preference' }]);
        await waitForDeckToSettle(page);

        // === 7. History carries on too =================================
        await bottomNav(page, 'History');
        await waitFor(page, 'the History deck', () => !!document.querySelector('.deck-stage .deck-rail'));
        await installDrag(page);
        {
            const dx = Math.round(0.6 * width);
            const f = await drag(page, dx, 0);
            ok(Math.abs(f.at - (-f.full + dx)) < 1.5, 'History\'s slide starts where the finger let go: ' + JSON.stringify(f));
            ok(Math.abs(f.secs - 0.3 * Math.abs(f.at) / f.full) < 0.005, 'and its duration scales too: ' + JSON.stringify(f));
        }

        eq(errors.length, 0, `no console errors (got: ${JSON.stringify(errors)})`);
        console.log('PASS: swipes carry on from the release, scale their time, and the card stays still on a drag down.');
    } finally {
        await browser.close();
        await server.stop();
    }
})();
