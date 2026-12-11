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
// Installs two gestures on the page, dispatched as pointer events on the
// stage (pointer capture is stubbed, since a synthetic pointer has nothing to
// capture). `full` is one card width plus --deck-gap, the rail's step.
//
// window.__swipe(dx): a pointer down, a move halfway that is waited for until
// the rail paints it, then a move the whole way and the release straight
// after, before any frame can paint that last move. Returns the rail's offset
// at the release (`at`) and, once its slide has begun, the transition.
//
// window.__drag(dys, end): a vertical drag through each dy in turn, each
// waited for until the active card paints `want(dy)`, then `end`
// ('pointerup' or 'pointercancel'). Returns what was painted mid-drag and the
// card's style after the release.
const installGestures = (page) => page.evaluate((active) => {
    Element.prototype.setPointerCapture = () => {};
    const until = (cond, what) => new Promise((res, rej) => {
        const t0 = performance.now();
        const tick = () => {
            if (cond()) return res();
            if (performance.now() - t0 > 5000) return rej(new Error('timed out waiting for ' + what));
            requestAnimationFrame(tick);
        };
        tick();
    });
    const tx = (el) => new DOMMatrix(getComputedStyle(el).transform).m41;
    const setup = () => {
        const stage = document.querySelector('.deck-stage');
        const r = stage.getBoundingClientRect();
        const x = r.left + r.width / 2, y = r.top + 200;
        const ev = (type, cx, cy) => stage.dispatchEvent(new PointerEvent(type,
            { bubbles: true, pointerId: 1, isPrimary: true, clientX: cx, clientY: cy }));
        const gap = parseFloat(getComputedStyle(stage).getPropertyValue('--deck-gap'));
        return { ev, x, y, full: stage.offsetWidth + gap, rail: document.querySelector('.deck-rail') };
    };
    window.__swipe = async (dx) => {
        const { ev, x, y, full, rail } = setup();
        const grabbedMidSlide = tx(rail) !== 0;
        ev('pointerdown', x, y);
        const half = Math.round(dx / 2);
        ev('pointermove', x + half, y);
        const halfPainted = 'translateX(' + half + 'px)';
        await until(() => rail.style.transform === halfPainted, 'the half drag to paint');
        ev('pointermove', x + dx, y);
        ev('pointerup', x + dx, y);
        const at = tx(rail);
        const painted = rail.style.transform;
        // The rail holds the start with an inline `transition: none` until the slide begins.
        await until(() => rail.style.transition !== 'none', 'the slide to begin');
        const cs = getComputedStyle(rail);
        return {
            full, at, painted, grabbedMidSlide,
            secs: parseFloat(cs.transitionDuration),
            property: cs.transitionProperty,
            moving: tx(rail),
        };
    };
    window.__drag = async (dys, want, end) => {
        const { ev, x, y } = setup();
        const slot = document.querySelector(active);
        const before = slot.getBoundingClientRect().top;
        const held = [];
        ev('pointerdown', x, y);
        for (const dy of dys) {
            ev('pointermove', x, y + dy);
            const w = 'translateY(' + want[dys.indexOf(dy)] + 'px)';
            await until(() => slot.style.transform === w, 'the drag to ' + dy + ' to paint ' + w);
            held.push(Math.round(slot.getBoundingClientRect().top - before));
        }
        ev(end, x, y + dys[dys.length - 1]);
        return { held, slotStyle: { transform: slot.style.transform, transition: slot.style.transition } };
    };
}, ACTIVE);

const swipe = (page, dx) => page.evaluate((dx) => window.__swipe(dx), dx);
const drag = (page, dys, want, end) => page.evaluate((dys, want, end) => window.__drag(dys, want, end), dys, want, end);

// The rail's state once the deck is at rest: home, with nothing of the last
// slide or drag left inline.
const railAtRest = (page) => page.evaluate(() => {
    const rail = document.querySelector('.deck-rail');
    return { transform: rail.style.transform, slide: rail.style.getPropertyValue('--rail-slide') };
});

// A slide that starts where the finger let go and takes 0.3s for a full card
// width, less for what is left, on a transform transition.
function expectCarryOn(f, dx, label) {
    const expected = -Math.sign(dx) * f.full + dx;
    ok(Math.abs(f.at - expected) < 1.5,
        label + ': the slide starts where the finger let go (' + expected + '), not where the last frame painted it: ' + JSON.stringify(f));
    ok(Math.abs(f.secs - 0.3 * Math.abs(f.at) / f.full) < 0.005,
        label + ': and takes 0.3s for a full card-width, less for what is left: ' + JSON.stringify(f));
    eq(f.property, 'transform', label + ': and slides the rail sideways');
}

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
        await installGestures(page);
        const width = await page.$eval('.deck-stage', (s) => s.offsetWidth);

        // === 1 + 2. Carry-on and scaled duration ========================
        // [drag as a fraction of the card, direction it moves the deck]
        for (const [frac, moves] of [[-0.7, 1], [0.7, -1], [-0.3, 1]]) {
            const was = await deckIndex(page);
            const dx = Math.round(frac * width);
            const f = await swipe(page, dx);
            eq(await deckIndex(page) - was, moves, 'a ' + frac + ' drag moves the deck by ' + moves);
            expectCarryOn(f, dx, 'a ' + frac + ' drag');
            await waitForDeckToSettle(page);
            await waitFor(page, 'the slide length to leave the rail', () =>
                document.querySelector('.deck-rail').style.getPropertyValue('--rail-slide') === '');
            eq(await railAtRest(page), { transform: 'translateX(0px)', slide: '' }, 'a finished slide leaves nothing inline');
        }

        // === 3. The start never passes one card-width ==================
        {
            // A quick second swipe, made while the first is still sliding:
            // both run in one evaluate, so no round trip sits between them.
            const dx = -Math.round(0.6 * width);
            const was = await deckIndex(page);
            const f = await page.evaluate(async (dx) => { await window.__swipe(dx); return window.__swipe(dx); }, dx);
            ok(f.grabbedMidSlide, 'the second swipe grabbed the rail while the first was still sliding: ' + JSON.stringify(f));
            eq(await deckIndex(page) - was, 2, 'both quick swipes count');
            expectCarryOn(f, dx, 'a quick second swipe');
            ok(Math.abs(f.at) <= f.full, 'and starts within one card-width: ' + JSON.stringify(f));
            await waitForDeckToSettle(page);

            // A drag that overshot the new card starts home, not from the far side.
            const before = await deckIndex(page);
            const over = await swipe(page, -Math.round(2.5 * width));
            eq(await deckIndex(page) - before, 1, 'an overlong drag still moves one card');
            eq(over.at, 0, 'an overlong drag starts its slide home, not past the new card: ' + JSON.stringify(over));
            await waitForDeckToSettle(page);
        }

        // === 4. Drag up damped, drag down still ========================
        {
            const up = await drag(page, [-50, -100], [-10, -20], 'pointercancel');
            eq(up.held, [-10, -20], 'a drag up moves the card at 0.2 of the finger');
            // === 5. Cancel leaves nothing behind ===
            eq(up.slotStyle, { transform: 'translateY(0px)', transition: '' }, 'a cancelled drag up leaves the card at rest');
            await waitForDeckToSettle(page);
            eq(await railAtRest(page), { transform: 'translateX(0px)', slide: '' }, 'and the rail at home');

            // Up first, so the drag down has a painted move to undo.
            const down = await drag(page, [-50, 100], [-10, 0], 'pointerup');
            eq(down.held, [-10, 0], 'a drag down does not move the card at all');
            eq(down.slotStyle, { transform: 'translateY(0px)', transition: '' }, 'and its release leaves the card at rest');
            await waitFor(page, 'Exercise settings to open on a drag down', () => !!document.querySelector('.modal.quick-edit'));
        }
        // It slides down from above; tap Cancel once it has landed.
        await waitFor(page, 'Exercise settings to finish sliding in', () =>
            !document.getAnimations().some((an) => an.animationName === 'quickEditIn'));
        await tap(page, '.modal.quick-edit button', { text: 'Cancel' });
        await waitFor(page, 'Exercise settings to close', () => !document.querySelector('.modal.quick-edit'));
        await waitForDeckToSettle(page);

        // === 6. Reduced motion =========================================
        await page.emulateMediaFeatures([{ name: 'prefers-reduced-motion', value: 'reduce' }]);
        {
            const f = await swipe(page, -Math.round(0.5 * width));
            eq(f.property, 'none', 'with reduced motion the rail has no transition');
            eq(f.moving, 0, 'and is home as soon as the slide starts');
        }
        await page.emulateMediaFeatures([{ name: 'prefers-reduced-motion', value: 'no-preference' }]);
        await waitForDeckToSettle(page);

        // === 7. History carries on too =================================
        await bottomNav(page, 'History');
        await waitFor(page, 'the History deck', () => !!document.querySelector('.deck-stage .deck-rail'));
        await installGestures(page);
        {
            const dx = Math.round(0.6 * width);
            const f = await swipe(page, dx);
            expectCarryOn(f, dx, 'History');
        }

        eq(errors.length, 0, `no console errors (got: ${JSON.stringify(errors)})`);
        console.log('PASS: swipes carry on from the release, scale their time, and the card stays still on a drag down.');
    } finally {
        await browser.close();
        await server.stop();
    }
})();
