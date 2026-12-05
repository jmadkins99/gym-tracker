        const { useState, useEffect, useMemo, useRef } = React;

        // The last time this app was actually in front of the user: page load,
        // plus every return to the foreground after that. It feeds exactly one
        // case — the first movement of a day, logged without its Weight
        // Breakdown ever being opened, which has no previous log to measure back
        // to (see getSessionTiming in utils.js).
        //
        // Page load alone would not do. On a phone the tab is usually restored
        // from the background rather than reloaded, so the last real load can be
        // a day stale; visibilitychange is what makes "pulled the phone out at
        // the machine" register at all. getSessionTiming still caps how old this
        // may be before it stops counting as evidence.
        let lastForegroundAt = new Date().toISOString();
        document.addEventListener('visibilitychange', () => {
            if (document.visibilityState === 'visible') {
                lastForegroundAt = new Date().toISOString();
            }
        });

        function App() {
            const [currentView, setCurrentView] = useState('workout');
            const [workoutData, setWorkoutData] = useState({});
            const [loggedExercises, setLoggedExercises] = useState({});
            const [workoutHistory, setWorkoutHistory] = useState([]);
            const [showSuccess, setShowSuccess] = useState(false);
            const [successMessage, setSuccessMessage] = useState('');
            // Gold toast for a PR log, matching the card's celebration.
            const [successIsPR, setSuccessIsPR] = useState(false);
            const [exercises, setExercises] = useState(DEFAULT_EXERCISES);
            // Set during render, before any child renders, so the id-keyed rep
            // range lookups in config.js always see the saved ranges.
            setActiveExercises(exercises);
            const [showSettings, setShowSettings] = useState(false);
            // The exercise a downward swipe on its card opened in Settings.
            const [quickEditId, setQuickEditId] = useState(null);
            const [showDayBreakdown, setShowDayBreakdown] = useState(false);
            const [showEditWorkout, setShowEditWorkout] = useState(false);
            const [editingWorkout, setEditingWorkout] = useState(null);
            // The history entry whose Time button was tapped, or null. Distinct from
            // showDayBreakdown, which is always today's session.
            // The History card on screen, as a YYYY-MM-DD date key. The History
            // tab puts it back on the newest session's date; see HistoryDeck.
            const [viewingDate, setViewingDate] = useState(() => historyOpeningDateKey(workoutHistory, new Date()));
            const [expandedWeightBreakdown, setExpandedWeightBreakdown] = useState(null);
            // Which card the deck is parked on. It lives up here for the same
            // reason expandedWeightBreakdown does: SwipeDeck is unmounted while
            // History is on screen, so anything it holds itself is gone by the
            // time you come back. Keeping the position and the open panel
            // together is what makes a trip to History a detour rather than a
            // restart — you look something up, you come back, the card you were
            // standing at is still open in front of you, its clock still
            // running. Reaching for History mid-set is normal, and it is not a
            // reason to make the user find their machine again.
            const [deckIndex, setDeckIndex] = useState(0);
            // When each exercise's Weight Breakdown panel was first opened
            // today, keyed by id — the start half of every movement's clock.
            //
            // Mirrored to a device-local storage key rather than through the
            // repo, alongside firstWorkoutMonday: this is
            // scaffolding for the session in progress, not history. Once an
            // exercise is logged its start is baked into the workout record and
            // this map stops mattering for it, so all the mirror buys is
            // surviving a mid-session reload with un-logged movements still
            // anchored — which case 37 shows is a real thing to do on a phone.
            // Stamped with the date and dropped on a new day (todayOnlyStorage),
            // so yesterday's anchors can never leak into today's numbers.
            // Persist the map alongside setting it. Returns the map so the
            // state updaters below can `return saveStartTimes(...)` directly.
            const saveStartTimes = (times) => {
                todayOnlyStorage.save('exerciseStartTimes', { times });
                return times;
            };

            // Wipe every anchor. Called when a day is closed out, so the next
            // session cannot inherit a stamp from the one before it — the same
            // reason loggedExercises and workoutData are cleared there.
            const clearStartTimes = () => {
                setExerciseStartTimes({});
                todayOnlyStorage.remove('exerciseStartTimes');
            };

            const [exerciseStartTimes, setExerciseStartTimes] = useState(() =>
                (todayOnlyStorage.load('exerciseStartTimes') || {}).times || {});
            // Which PROGRAM_DAYS entry the workout view shows (the active day).
            // Set once history has loaded, by pickStartDay below; the initial
            // value only covers the frames before hydration, which render no
            // deck.
            const [activeDayType, setActiveDayType] = useState(() => PROGRAM_DAYS[0].id);
            const [hydrated, setHydrated] = useState(false);
            const [showSyncPrompt, setShowSyncPrompt] = useState(false);
            // Is a keyboard up? Ask focus, not arithmetic.
            //
            // This was a viewport-height heuristic — keyboard open if the visual
            // viewport shrank by more than 120px — and on a real iPhone it never
            // fired, so the card went on showing everything and simply clipped
            // the field being typed into. Whatever iOS does to innerHeight, it
            // is not something to infer a keyboard from.
            //
            // A field having focus IS the keyboard being up, on every platform,
            // with no thresholds to be wrong about. focusin/focusout bubble, so
            // one pair of listeners covers every card the deck ever mounts.
            useEffect(() => {
                // Deliberately NOT select. A dropdown raises a picker, not a
                // text keyboard, and it closes on the first tap — so reshaping
                // the card for it means hiding the hero, the warmup rows, the
                // day toggle and the footer for a fraction of a second, which
                // reads as the page lurching. Only something that summons a
                // keyboard is worth rebuilding the card for.
                const isField = (el) => !!el && el.matches && el.matches('input, textarea');
                const open = (e) => {
                    if (isField(e.target)) document.documentElement.classList.add('kb-open');
                };
                const close = (e) => {
                    if (!isField(e.target)) return;
                    // A blur that immediately re-focuses another field (weight
                    // to reps) must not flicker the layout, so settle first and
                    // ask what actually has focus.
                    setTimeout(() => {
                        if (!isField(document.activeElement)) {
                            document.documentElement.classList.remove('kb-open');
                        }
                    }, 0);
                };
                document.addEventListener('focusin', open);
                document.addEventListener('focusout', close);
                return () => {
                    document.removeEventListener('focusin', open);
                    document.removeEventListener('focusout', close);
                };
            }, []);

            // Keep --vvh on <html> equal to the VISUAL viewport height, which
            // is what the app shell is sized to.
            //
            // The layout viewport and the visual viewport are the same until
            // something covers part of the screen. Then they diverge: iOS
            // shrinks the visual viewport for the keyboard and, if the page is
            // taller than what is left, scrolls the focused input into view —
            // which is what dragged the card up and took the exercise name off
            // the top. Sizing to the visual viewport means everything already
            // fits, so there is nothing for the browser to scroll. The card body
            // scales itself down inside that, as it already did.
            //
            // visualViewport also fires on the address bar collapsing, which is
            // the other reason 100vh was wrong on a phone.
            //
            // The `scroll` listener is the load-bearing one for the keyboard:
            // iOS pans the visual viewport rather than scrolling the document,
            // so that event is the only notification that anything moved.
            useEffect(() => {
                const vv = window.visualViewport;
                const apply = () => {
                    const style = document.documentElement.style;
                    style.setProperty('--vvh', (vv ? vv.height : window.innerHeight) + 'px');
                    // How far iOS has panned the visible area down the page.
                    // Zero everywhere else, and zero here too until a keyboard
                    // opens — which is exactly when it stops being zero and the
                    // app would otherwise slide out from under it.
                    style.setProperty('--vvo', (vv ? vv.offsetTop : 0) + 'px');
                };
                apply();
                if (vv) {
                    vv.addEventListener('resize', apply);
                    vv.addEventListener('scroll', apply);
                }
                window.addEventListener('resize', apply);
                window.addEventListener('orientationchange', apply);
                return () => {
                    if (vv) {
                        vv.removeEventListener('resize', apply);
                        vv.removeEventListener('scroll', apply);
                    }
                    window.removeEventListener('resize', apply);
                    window.removeEventListener('orientationchange', apply);
                };
            }, []);

            const currentWeek = useMemo(() => getCurrentWeek(workoutHistory), [workoutHistory]);
            const hasMigratedWeeks = useRef(false);

            useEffect(() => {
                window.repoReady.then((repo) => {
                    // Legacy localStorage-era key move. Only meaningful in local
                    // mode: cloud data is imported post-migration. It reshapes
                    // the stored keys, so it runs before loadAll reads them.
                    //
                    // There used to be one-shot config wipes here too, keyed on
                    // sentinel flags (`migratedToFullBody2` was the last). They
                    // are gone as of v22: a split change is delivered by
                    // EXERCISE_CONFIG_VERSION through migrateExerciseConfig
                    // below, which keeps the user's names and load types where
                    // a wipe threw them away. Do not bring the pattern back.
                    if (repo.mode === 'local') {
                        migrateToNamespacedStorage();
                    }

                    return repo.loadAll().then(({ workoutHistory: savedHistory, exerciseConfig: savedConfig }) => {
                        if (savedHistory) {
                            let history = savedHistory;
                            // One-time: discard the abandoned assault bike `rounds` metric.
                            const migrated = migrateAssaultBikeRoundsToIntensity(history);
                            if (migrated.changed) {
                                history = migrated.history;
                                repo.saveHistory(history);
                            }
                            setWorkoutHistory(history);
                        }

                        // Reconcile the loaded config against DEFAULT_EXERCISES
                        // (new exercises added/removed since it was saved).
                        const migratedConfig = migrateExerciseConfig(savedConfig);
                        if (migratedConfig) {
                            setExercises(migratedConfig.exercises);
                            repo.saveExerciseConfig(migratedConfig);
                        } else if (savedConfig && savedConfig.exercises) {
                            setExercises(savedConfig.exercises);
                        }

                        // Cloud sync available but signed out: offer sign-in once
                        // (dismissible, never blocks the workout flow).
                        if (window.FIREBASE_READY && repo.mode === 'local' &&
                            !storage.getItem('syncPromptDismissed')) {
                            setShowSyncPrompt(true);
                        }

                        const startDay = pickStartDay(savedHistory || []);
                        setActiveDayType(startDay);
                        restoreOpenCard(
                            startDay,
                            migratedConfig ? migratedConfig.exercises
                                : (savedConfig && savedConfig.exercises) || DEFAULT_EXERCISES,
                            savedHistory || []);

                        setHydrated(true);
                    });
                });
            }, []);

            useEffect(() => {
                if (workoutHistory.length > 0 && !hasMigratedWeeks.current) {
                    storage.removeItem('firstWorkoutMonday');

                    const migratedHistory = workoutHistory.map(workout => ({
                        ...workout,
                        week: getWeekNumber(workout.date, workoutHistory)
                    }));

                    const hasChanges = migratedHistory.some((workout, idx) =>
                        workout.week !== workoutHistory[idx].week
                    );

                    if (hasChanges) {
                        setWorkoutHistory(migratedHistory);
                        window.repo.saveHistory(migratedHistory);
                    }

                    hasMigratedWeeks.current = true;
                }
            }, [workoutHistory.length, currentWeek]);

            // The date the app is on, re-read on every return to the
            // foreground. A phone restores a backgrounded tab instead of
            // reloading it, so without this, everything keyed to "today" (the
            // logged cards, the day lock, the start day) would stay on the date
            // the page was loaded until something else re-rendered it.
            const [today, setToday] = useState(() => new Date().toDateString());
            useEffect(() => {
                const onVisible = () => {
                    if (document.visibilityState === 'visible') setToday(new Date().toDateString());
                };
                document.addEventListener('visibilitychange', onVisible);
                return () => document.removeEventListener('visibilitychange', onVisible);
            }, []);

            // Restore logged state and workout data from today's unsubmitted workout
            useEffect(() => {
                const today = new Date();
                today.setHours(0, 0, 0, 0);

                const todayWorkout = workoutHistory.find(w => {
                    const workoutDate = new Date(w.date);
                    workoutDate.setHours(0, 0, 0, 0);
                    return workoutDate.getTime() === today.getTime();
                });

                if (todayWorkout && !todayWorkout.submitted) {
                    const newLoggedExercises = {};
                    const newWorkoutData = {};

                    todayWorkout.exercises.forEach(exercise => {
                        const hasData = hasLoggedData(exercise);

                        if (hasData) {
                            newLoggedExercises[exercise.id] = true;

                            if (exercise.type === 'assault-bike') {
                                newWorkoutData[exercise.id] = { intensity: exercise.intensity, watts: exercise.watts || '25' };
                            } else if (exercise.type === 'stairmaster') {
                                newWorkoutData[exercise.id] = { time: exercise.time, level: exercise.level || 'Level 7' };
                            } else if (exercise.type === 'bodyweight') {
                                newWorkoutData[exercise.id] = { reps: exercise.reps };
                            } else {
                                newWorkoutData[exercise.id] = {
                                    weight: exercise.weight,
                                    reps: exercise.reps
                                };
                            }
                        }
                    });

                    setLoggedExercises(newLoggedExercises);
                    setWorkoutData(newWorkoutData);
                } else {
                    setLoggedExercises({});
                    setWorkoutData({});
                }
            }, [workoutHistory, today]);

            // The cards on the deck, and so the rows a new day is saved with.
            // A disabled exercise (Settings, Oct 2026) is left out here and
            // nowhere else, so it keeps its place in `exercises` and its order.
            const getDayExercises = (day) =>
                getDayMovements(exercises, day, { enabledOnly: true });
            const getCurrentExercises = () => getDayExercises(activeDayType);

            // The day today's session is on, once anything is logged; the
            // Settings toggle is locked while this is set.
            const lockedDayType = useMemo(() => getLockedDayType(workoutHistory), [workoutHistory, today]);

            // The day a load opens on, before any open card is restored: a
            // logged session's day first, then a day picked by hand earlier
            // today on this device, then the Schedule's day for today.
            const pickStartDay = (history) => {
                const locked = getLockedDayType(history);
                if (locked) return locked;
                const pick = (todayOnlyStorage.load('dayPick') || {}).day;
                if (PROGRAM_DAYS.some(d => d.id === pick)) return pick;
                return getDefaultDayType(history);
            };

            // Show another day's cards, from the top, with nothing open. The
            // reset lives here rather than only in the deck because Settings
            // can be opened over History, when the deck is not mounted to see
            // the change. Closing the open card drops its anchor, which is what
            // stops restoreOpenCard dragging a reload back to the old day.
            //
            // `force` runs the reset even when the day id is unchanged: Friday
            // to Saturday and Saturday to Sunday are both Upper, but
            // yesterday's open panel and timing anchor must not live on.
            const showDay = (day, force = false) => {
                if (day === activeDayType && !force) return;
                setActiveDayType(day);
                setDeckIndex(0);
                closeWeightBreakdown();
            };

            // A pick from the Settings toggle. Refused once anything is logged
            // today; otherwise remembered on this device until midnight, so a
            // reload before the first set does not flip it back.
            const chooseDay = (day) => {
                if (lockedDayType || day === activeDayType) return;
                todayOnlyStorage.save('dayPick', { day });
                showDay(day);
            };

            // Keep the active day on the locked one. They only disagree when
            // another synced device logged today on the other day; this device
            // would otherwise go on adding sets to that session from the wrong
            // day's cards.
            useEffect(() => {
                if (hydrated && lockedDayType && lockedDayType !== activeDayType) showDay(lockedDayType);
            }, [hydrated, lockedDayType]);

            // A new date with the page still open: yesterday's lock and pick
            // have lapsed, so choose the day again exactly as a load would.
            const dateDaysWereChosenOn = useRef(today);
            useEffect(() => {
                if (!hydrated || dateDaysWereChosenOn.current === today) return;
                dateDaysWereChosenOn.current = today;
                showDay(pickStartDay(workoutHistory), true);
            }, [hydrated, today]);

            const getTodayWorkout = () => {
                const today = new Date();
                today.setHours(0, 0, 0, 0);
                return workoutHistory.find(w => {
                    const workoutDate = new Date(w.date);
                    workoutDate.setHours(0, 0, 0, 0);
                    return workoutDate.getTime() === today.getTime();
                });
            };

            const isWorkoutSubmitted = () => {
                const todayWorkout = getTodayWorkout();
                return todayWorkout && todayWorkout.submitted;
            };

            // Stamp the version so an in-app rename/reorder survives the next
            // load: migrateExerciseConfig treats a missing version as stale and
            // would otherwise reset the list to the DEFAULT_EXERCISES order.
            const saveExerciseConfig = (updated = exercises) => {
                window.repo.saveExerciseConfig({ exercises: updated, version: EXERCISE_CONFIG_VERSION });
            };

            const updateExerciseName = (exerciseId, newName) => {
                setExercises(prev => {
                    const updated = prev.map(ex =>
                        ex.id === exerciseId ? { ...ex, name: newName } : ex
                    );
                    saveExerciseConfig(updated);
                    return updated;
                });
            };

            // How the machine is loaded — pin stack, or plate-loaded on one or
            // both sides. The second user-owned field after `name`, and the
            // reason migrateExerciseConfig preserves it rather than taking it
            // from defaults.
            const updateExerciseLoadType = (exerciseId, loadType) => {
                setExercises(prev => {
                    const updated = prev.map(ex =>
                        ex.id === exerciseId ? { ...ex, loadType } : ex
                    );
                    saveExerciseConfig(updated);
                    return updated;
                });
            };

            // The raw PR step, the third user-owned field. Absent means "use the
            // code seed" (resolveIncrement), so only an explicit choice is saved.
            const updateExerciseIncrement = (exerciseId, increment) => {
                setExercises(prev => {
                    const updated = prev.map(ex =>
                        ex.id === exerciseId ? { ...ex, increment } : ex
                    );
                    saveExerciseConfig(updated);
                    return updated;
                });
            };

            // The Gympin pair, the fourth and fifth user-owned fields, written
            // together because the form saves them together. `gympin` is a
            // boolean and `stackMax` a number or undefined; absent means "use
            // the seed" (resolveGympin), and an explicit false is how a seeded
            // machine is switched off.
            const updateExerciseGympin = (exerciseId, { gympin, stackMax }) => {
                setExercises(prev => {
                    const updated = prev.map(ex =>
                        ex.id === exerciseId ? { ...ex, gympin, stackMax } : ex
                    );
                    saveExerciseConfig(updated);
                    return updated;
                });
            };

            // The rep range pair, the sixth and seventh user-owned fields,
            // written together like the Gympin pair. Absent means the default
            // range (getStandardRepRange).
            const updateExerciseRepRange = (exerciseId, { repMin, repMax }) => {
                setExercises(prev => {
                    const updated = prev.map(ex =>
                        ex.id === exerciseId ? { ...ex, repMin, repMax } : ex
                    );
                    saveExerciseConfig(updated);
                    return updated;
                });
            };

            // Whether the exercise is on the workout, the eighth user-owned
            // field. Absent means on; only the switch in Settings writes it.
            const updateExerciseEnabled = (exerciseId, enabled) => {
                setExercises(prev => {
                    const updated = prev.map(ex =>
                        ex.id === exerciseId ? { ...ex, enabled } : ex
                    );
                    saveExerciseConfig(updated);
                    return updated;
                });
            };

            // A short note shown under the name on the open card, the ninth
            // user-owned field. Undefined means none; Settings never saves a
            // blank one.
            const updateExerciseHint = (exerciseId, hint) => {
                setExercises(prev => {
                    const updated = prev.map(ex =>
                        ex.id === exerciseId ? { ...ex, hint } : ex
                    );
                    saveExerciseConfig(updated);
                    return updated;
                });
            };

            // The Dutch cable stack switch, the tenth user-owned field. Absent
            // means off (resolveCableStack); only Settings writes it.
            const updateExerciseCableStack = (exerciseId, cableStack) => {
                setExercises(prev => {
                    const updated = prev.map(ex =>
                        ex.id === exerciseId ? { ...ex, cableStack } : ex
                    );
                    saveExerciseConfig(updated);
                    return updated;
                });
            };

            // Reordering is scoped to the exercise's own day. Swapping across
            // a day boundary would move a card in the settings list without
            // changing which day it belongs to, so the arrow would look like it
            // did nothing. On a one-day program this is the whole list.
            const moveExercise = (exerciseId, direction, day) => {
                const current = exercises.find(ex => ex.id === exerciseId);
                if (!current) return;

                const sameDay = getDayMovements(exercises, day);
                const indexInDay = sameDay.findIndex(ex => ex.id === exerciseId);
                const targetInDay = direction === 'up' ? indexInDay - 1 : indexInDay + 1;
                if (targetInDay < 0 || targetInDay >= sameDay.length) return;

                // Only this day's positions change: the movement's place on
                // its other days is its own.
                const reorderedDay = [...sameDay];
                [reorderedDay[indexInDay], reorderedDay[targetInDay]] = [reorderedDay[targetInDay], reorderedDay[indexInDay]];
                const newPosition = new Map(reorderedDay.map((ex, idx) => [ex.id, idx]));

                const updated = exercises.map(ex => newPosition.has(ex.id)
                    ? { ...ex, days: { ...getDayPositions(ex), [day]: newPosition.get(ex.id) } }
                    : ex);
                setExercises(updated);
                saveExerciseConfig(updated);
            };

            const getPreviousWorkout = (exerciseId) => {
                if (workoutHistory.length === 0) return null;

                const today = new Date();
                today.setHours(0, 0, 0, 0);

                const candidates = [];
                // Newest first by timestamp, as getSimplePR reads it, whatever
                // order the history array is in.
                const newestFirst = [...workoutHistory].sort((a, b) => new Date(b.date) - new Date(a.date));
                for (let workout of newestFirst) {
                    const workoutDate = new Date(workout.date);
                    workoutDate.setHours(0, 0, 0, 0);

                    // A future-dated session is not "previous" (getPreviousCompleteExercise skips it too).
                    if (workoutDate > today) continue;

                    // Skip today's workout only if it's not submitted yet
                    if (workoutDate.getTime() === today.getTime() && !workout.submitted) {
                        continue;
                    }

                    const exercise = workout.exercises.find(e => e.id === exerciseId);
                    if (exercise) {
                        candidates.push(exercise);
                    }
                }

                // "Last:", the Rep target and the weight suggestion (getSimplePR)
                // must read one session, so a standard lift's previous is the
                // newest entry with reps AND weight; a newer reps-only entry
                // would pair its reps with a bump earned in an older session.
                // With none complete, the loop below falls back as before.
                const complete = getPreviousCompleteExercise(exerciseId, workoutHistory);
                if (complete && (complete.type || 'standard') === 'standard') return complete;

                for (let candidate of candidates) {
                    if (candidate.type === 'assault-bike') {
                        if (candidate.intensity && candidate.intensity !== 'NA') return candidate;
                    } else if (candidate.type === 'stairmaster') {
                        if (candidate.time && candidate.time !== 'NA') return candidate;
                    } else {
                        if (candidate.reps && candidate.reps !== 'NA') return candidate;
                    }
                }

                return candidates.length > 0 ? candidates[0] : null;
            };

            // Opening a card's Weight Breakdown starts that exercise's clock.
            //
            // The stamp is taken every time the panel goes from CLOSED to OPEN
            // for that exercise, and the newest one wins. Coming back to a
            // machine you walked away from — because it was taken, or because
            // you did something else first — is a normal thing to do, and the
            // set you are about to perform starts when you come back, not when
            // you first glanced at the panel twenty minutes earlier.
            //
            // This was first-open-wins until it was tried in the gym, on the
            // reasoning that a one-way button cannot be opened twice. That is
            // false: it cannot be opened twice in a ROW, but opening another
            // card closes this one, so returning to it is a second open. The
            // symptom was durations that only ever grew — five seconds of work
            // reported as two minutes, then as three on the next attempt.
            //
            // The already-open card is still exempt. Tapping its button changes
            // nothing on screen, so it must not silently restart the clock
            // either; that ambiguity is why the Hide arm was removed.
            // At most ONE anchor exists at a time, and it belongs to whichever
            // panel is open: opening a card discards the previous card's anchor
            // rather than accumulating them. An anchor is a claim that a set is
            // under way at that machine, and that stops being true the moment
            // you walk to another one.
            //
            // Without this, a movement whose panel was opened and then left —
            // logged later WITHOUT being reopened — measured from that first
            // tap and silently swallowed everything done in between. Peek at
            // Chest Press, go do Incline, come back and tap LOG on Chest Press,
            // and it reported the Incline work as part of the Chest Press set.
            // Dropping the anchor means that log has none, so it falls back to
            // the estimate and is marked as one, which is the honest answer.
            const openWeightBreakdown = (exerciseId) => {
                if (expandedWeightBreakdown === exerciseId) return;
                setExpandedWeightBreakdown(exerciseId);
                setExerciseStartTimes(() => saveStartTimes({
                    [exerciseId]: new Date().toISOString()
                }));
            };

            // Closing a panel drops its anchor too. The anchor is the claim that
            // a set is under way at that machine, and a shut card makes no such
            // claim: LOG only exists on the open face, so a closed card cannot
            // be logged against it, and reopening stamps a fresh one anyway.
            // What this buys is that storage only ever names a card that is
            // actually open — which is what lets restoreOpenCard trust it.
            // No id closes whatever is open (a day switch), and drops every
            // anchor with it.
            const closeWeightBreakdown = (exerciseId) => {
                setExpandedWeightBreakdown(cur =>
                    (exerciseId === undefined || cur === exerciseId ? null : cur));
                setExerciseStartTimes(prev => {
                    if (exerciseId === undefined) {
                        return Object.keys(prev).length ? saveStartTimes({}) : prev;
                    }
                    if (!prev[exerciseId]) return prev;
                    const updated = { ...prev };
                    delete updated[exerciseId];
                    return saveStartTimes(updated);
                });
            };

            // Reopen the card that was open when the page went away. Phones
            // reload a backgrounded tab on their own — screen off between sets,
            // patchy gym signal — and the open panel, the deck position and the
            // day toggle are all plain state, so a reload used to land on card
            // one, shut. The anchor survived in storage, but you had to swipe
            // up again to reach LOG, and that swipe re-stamped it: a set that
            // took two minutes logged as a few seconds.
            //
            // The surviving anchor is enough to put it all back. At most one
            // exists, it only exists while its card is open (closeWeightBreakdown
            // and logExercise both drop it), and it is date-stamped, so it names
            // exactly the card to reopen. Its day and position follow from the
            // roster. Because the panel is restored as already open,
            // openWeightBreakdown's no-op on an open card keeps the original
            // stamp rather than replacing it.
            //
            // Called during hydration, before the deck mounts, with the day
            // already chosen. Skipped for an anchor
            // whose exercise is gone from the roster or already logged today
            // (possible via another synced device): there is nothing to resume.
            const restoreOpenCard = (day, roster, history) => {
                const today = new Date().toDateString();
                const todayWorkout = history.find(w => new Date(w.date).toDateString() === today);
                // Same rule as the loggedExercises derivation: a row with data,
                // in a day not yet submitted (submitting re-enables every LOG).
                const loggedToday = new Set(todayWorkout && !todayWorkout.submitted
                    ? todayWorkout.exercises.filter(hasLoggedData).map(e => e.id)
                    : []);
                const exercise = Object.keys(exerciseStartTimes)
                    .map(id => roster.find(ex => ex.id === id))
                    .find(ex => ex && ex.enabled !== false && !loggedToday.has(ex.id));
                if (!exercise) return;
                // Never changes the day: the logged session, a pick or the
                // Schedule has already chosen it. A card that is not on it (an
                // anchor from the other day, or a movement opened on a day
                // that is no longer the active one) has nothing to resume here.
                if (!isOnDay(exercise, day)) return;
                const restoreDay = day;

                // The deck's own list, so the index lands on the right card
                // when a disabled one sits before it.
                const dayRoster = getDayMovements(roster, restoreDay, { enabledOnly: true });
                setDeckIndex(dayRoster.findIndex(ex => ex.id === exercise.id));
                setExpandedWeightBreakdown(exercise.id);
            };

            const handleInputChange = (exerciseId, field, value) => {
                setWorkoutData(prev => ({
                    ...prev,
                    [exerciseId]: {
                        ...prev[exerciseId],
                        [field]: value
                    }
                }));
            };

            const logExercise = (exerciseId) => {
                const exercise = getCurrentExercises().find(e => e.id === exerciseId);
                if (!exercise) return { logged: false, isPR: false };
                let data = workoutData[exerciseId] || {};

                if (exercise.type === 'standard') {
                    const exerciseCard = document.querySelector(`[data-exercise-id="${exerciseId}"]`);
                    // Capture pre-filled (untouched) values so one-tap LOG works:
                    // the weight from its input, the reps from the range dropdown.
                    if (!data.weight) {
                        const weightInput = exerciseCard?.querySelector('input[type="number"][inputmode="decimal"]');
                        if (weightInput && weightInput.value) {
                            data = { ...data, weight: weightInput.value };
                        }
                    }
                    // The reps shown in the box or dropdown. A typed-reps exercise
                    // reads its box (a pre-filled, untouched value counts);
                    // a ranged one only saves a value its dropdown offers, so a
                    // draft left over from a typed-reps spell is dropped.
                    const typed = usesTypedReps(exerciseId);
                    const repsControl = exerciseCard?.querySelector('[data-field="reps"]');
                    if (typed) {
                        const shown = data.reps !== undefined ? data.reps : (repsControl ? repsControl.value : '');
                        if (!isValidTypedReps(shown)) return { logged: false, isPR: false };
                        data = { ...data, reps: normalizeTypedReps(shown) };
                    } else if (!data.reps || !getStandardRepOptions(exerciseId).includes(String(data.reps))) {
                        if (repsControl && repsControl.value) {
                            data = { ...data, reps: repsControl.value };
                        } else {
                            data = { ...data, reps: '' };
                        }
                    }
                }
                if (exercise.type === 'stairmaster') {
                    const exerciseCard = document.querySelector(`[data-exercise-id="${exerciseId}"]`);
                    if (!data.time) {
                        const timeSelect = exerciseCard?.querySelector('select[data-field="time"]');
                        if (timeSelect && timeSelect.value) {
                            data = { ...data, time: timeSelect.value };
                        }
                    }
                    if (!data.level) {
                        const levelSelect = exerciseCard?.querySelector('select[data-field="level"]');
                        if (levelSelect && levelSelect.value) {
                            data = { ...data, level: levelSelect.value };
                        }
                    }
                }
                if (exercise.type === 'bodyweight' && !data.reps) {
                    const exerciseCard = document.querySelector(`[data-exercise-id="${exerciseId}"]`);
                    const repsSelect = exerciseCard?.querySelector('select[data-field="reps"]');
                    if (repsSelect && repsSelect.value) {
                        data = { ...data, reps: repsSelect.value };
                    }
                }
                if (exercise.type === 'assault-bike') {
                    const exerciseCard = document.querySelector(`[data-exercise-id="${exerciseId}"]`);
                    if (!data.intensity) {
                        const intensitySelect = exerciseCard?.querySelector('select[data-field="intensity"]');
                        if (intensitySelect && intensitySelect.value) {
                            data = { ...data, intensity: intensitySelect.value };
                        }
                    }
                    if (!data.watts) {
                        const wattsSelect = exerciseCard?.querySelector('select[data-field="watts"]');
                        if (wattsSelect && wattsSelect.value) {
                            data = { ...data, watts: wattsSelect.value };
                        }
                    }
                }

                if (!data || Object.keys(data).length === 0) return { logged: false, isPR: false };

                if (exercise.type === 'assault-bike' && !data.intensity) return { logged: false, isPR: false };
                if (exercise.type === 'stairmaster' && !data.time) return { logged: false, isPR: false };
                if (exercise.type === 'bodyweight' && !data.reps) return { logged: false, isPR: false };
                if (exercise.type === 'standard' && !data.weight && !data.reps) return { logged: false, isPR: false };

                let finalData = { ...data };
                const timestamp = new Date().toISOString();
                finalData.timestamp = timestamp;

                // The two ends of this movement's clock. `startedAt` comes from
                // the Weight Breakdown tap and is absent when the panel was
                // never opened — getSessionTiming decides what stands in.
                // `timestamp` itself has always been computed here; until August
                // 2026 it was assigned to finalData above and then dropped on
                // the floor, because exerciseToSave never copied it out.
                const stamps = { loggedAt: timestamp };
                if (exerciseStartTimes[exerciseId]) {
                    stamps.startedAt = exerciseStartTimes[exerciseId];
                }

                const today = new Date();
                today.setHours(0, 0, 0, 0);
                const todayWeek = getWeekNumber(today, workoutHistory);

                let existingWorkoutIndex = workoutHistory.findIndex(w => {
                    const workoutDate = new Date(w.date);
                    workoutDate.setHours(0, 0, 0, 0);
                    return workoutDate.getTime() === today.getTime() && !w.submitted;
                });

                let exerciseToSave;
                if (exercise.type === 'assault-bike') {
                    exerciseToSave = {
                        id: exercise.id,
                        name: exercise.name,
                        category: exercise.category,
                        type: exercise.type,
                        watts: finalData.watts || '25',
                        intensity: finalData.intensity || '20/40',
                        ...stamps
                    };
                } else if (exercise.type === 'stairmaster') {
                    exerciseToSave = {
                        id: exercise.id,
                        name: exercise.name,
                        category: exercise.category,
                        type: exercise.type,
                        level: finalData.level || 'Level 7',
                        time: finalData.time || '',
                        ...stamps
                    };
                } else if (exercise.type === 'bodyweight') {
                    exerciseToSave = {
                        id: exercise.id,
                        name: exercise.name,
                        category: exercise.category,
                        type: exercise.type,
                        weight: 'Body Weight',
                        reps: finalData.reps || '',
                        ...stamps
                    };
                } else {
                    // The rep range the set was done under, so isFailedSet judges
                    // it by that range even after the setting changes.
                    exerciseToSave = {
                        id: exercise.id,
                        name: exercise.name,
                        category: exercise.category,
                        type: exercise.type,
                        weight: finalData.weight || '',
                        reps: finalData.reps || '',
                        ...stampRepRange(exercise.id),
                        ...stamps
                    };
                }

                let updatedHistory;
                let savedWorkout;
                if (existingWorkoutIndex !== -1) {
                    updatedHistory = [...workoutHistory];
                    const workout = updatedHistory[existingWorkoutIndex];
                    const exerciseIndex = workout.exercises.findIndex(e => e.id === exerciseId);

                    if (exerciseIndex !== -1) {
                        workout.exercises[exerciseIndex] = exerciseToSave;
                    } else {
                        workout.exercises.push(exerciseToSave);
                    }

                    workout.date = timestamp;
                    savedWorkout = workout;
                } else {
                    const allExercises = getCurrentExercises().map(ex => {
                        if (ex.id === exerciseId) {
                            return exerciseToSave;
                        } else {
                            if (ex.type === 'assault-bike') {
                                return { id: ex.id, name: ex.name, category: ex.category, type: ex.type, watts: '', intensity: '' };
                            } else if (ex.type === 'stairmaster') {
                                return { id: ex.id, name: ex.name, category: ex.category, type: ex.type, level: 'Level 7', time: '' };
                            } else if (ex.type === 'bodyweight') {
                                return { id: ex.id, name: ex.name, category: ex.category, type: ex.type, weight: 'Body Weight', reps: '' };
                            } else {
                                return { id: ex.id, name: ex.name, category: ex.category, type: ex.type, weight: '', reps: '' };
                            }
                        }
                    });

                    const newWorkout = {
                        date: timestamp,
                        day: activeDayType,
                        week: todayWeek,
                        exercises: allExercises,
                        submitted: false,
                        plateauBusters: []
                    };

                    updatedHistory = [newWorkout, ...workoutHistory];
                    savedWorkout = newWorkout;
                }

                const isPR = isExercisePRInWorkout(exerciseToSave, savedWorkout, updatedHistory);

                setWorkoutHistory(updatedHistory);
                window.repo.saveHistory(updatedHistory);

                setLoggedExercises(prev => ({
                    ...prev,
                    [exerciseId]: true
                }));

                // The open panel belongs to the movement just logged, so logging
                // is what closes it — there is no Hide button any more.
                setExpandedWeightBreakdown(prev => (prev === exerciseId ? null : prev));

                // The anchor has done its job: it is written into the workout
                // record above. Dropping it means a SECOND log of the same
                // movement — possible once a day has been submitted, which
                // re-enables the buttons — measures itself afresh instead of
                // reaching back to a panel tap from the previous session.
                setExerciseStartTimes(prev => {
                    if (!prev[exerciseId]) return prev;
                    const updated = { ...prev };
                    delete updated[exerciseId];
                    return saveStartTimes(updated);
                });

                setSuccessMessage('Exercise logged!');
                setSuccessIsPR(isPR);
                setShowSuccess(true);
                setTimeout(() => setShowSuccess(false), 2000);

                return { logged: true, isPR };
            };

            const completeDay = () => {
                const todayWorkout = getTodayWorkout();

                if (!todayWorkout) {
                    alert('Please log at least one exercise first!');
                    return;
                }

                // Submission is not a condition on either history walk below:
                // a day that was logged and never submitted is still a session
                // that happened, and plateau busting reads the same history the
                // PR badges do (see getPreviousExerciseForPR in plateauLogic).
                // The day being submitted right now is excluded by date — it is
                // the thing being judged, not a precedent for itself.
                const findPreviousValidExercise = (exerciseId) => {
                    const previousWorkouts = workoutHistory
                        .filter(w => w.date !== todayWorkout.date)
                        .sort((a, b) => new Date(b.date) - new Date(a.date))
                        .slice(0, 5);

                    for (const workout of previousWorkouts) {
                        const exercise = workout.exercises.find(e => e.id === exerciseId);
                        if (exercise && exercise.reps && exercise.reps !== 'NA' &&
                            (exercise.type === 'bodyweight' || (exercise.weight && exercise.weight !== 'NA'))) {
                            return exercise;
                        }
                    }
                    return null;
                };

                const plateauBusters = [];
                console.log('[completeDay] Checking for plateau busters in:', todayWorkout);
                todayWorkout.exercises.forEach(exercise => {
                    if ((exercise.type === 'standard' || exercise.type === 'bodyweight') && exercise.reps && exercise.reps !== 'NA') {
                        const reps = parseInt(exercise.reps, 10);
                        console.log('[completeDay] Exercise:', exercise.name, 'Reps:', reps);

                        if (isNaN(reps)) return;
                        // No rep range, so nothing to fall below or fall short of.
                        if (exercise.type === 'standard' && exercise.noRange === true) return;

                        const startReps = exercise.type === 'standard'
                            ? parseInt(getStandardRepStart(exercise.id), 10) : 4;
                        const topReps = exercise.type === 'standard'
                            ? getStandardRepRange(exercise.id).max : 6;

                        if (reps < startReps) {
                            console.log('[completeDay] PLATEAU BUSTER (below start reps) detected for:', exercise.name);
                            plateauBusters.push(exercise.id);
                            return;
                        }

                        if (reps >= startReps && reps < topReps) {
                            const previousWorkoutWithPlateau = workoutHistory
                                .filter(w => {
                                    if (w.date === todayWorkout.date) return false;
                                    const ex = w.exercises.find(e => e.id === exercise.id);
                                    return ex && ex.reps && ex.reps !== 'NA';
                                })
                                .sort((a, b) => new Date(b.date) - new Date(a.date))[0];

                            if (previousWorkoutWithPlateau?.plateauBusters?.includes(exercise.id)) {
                                console.log('[completeDay] Already in plateau buster recovery, skipping chain for:', exercise.name);
                                return;
                            }

                            const previousExercise = findPreviousValidExercise(exercise.id);

                            if (previousExercise) {
                                const previousReps = parseInt(previousExercise.reps, 10) || 0;

                                if (exercise.type === 'bodyweight') {
                                    if (reps <= previousReps) {
                                        console.log('[completeDay] PLATEAU BUSTER (bodyweight below top, no rep improvement) detected for:', exercise.name);
                                        plateauBusters.push(exercise.id);
                                    }
                                    return;
                                }

                                const currentWeight = parseFloat(exercise.weight) || 0;
                                const previousWeight = parseFloat(previousExercise.weight) || 0;

                                if (currentWeight <= previousWeight && reps <= previousReps) {
                                    console.log('[completeDay] PLATEAU BUSTER (below top, no progress) detected for:', exercise.name);
                                    plateauBusters.push(exercise.id);
                                }
                            }
                        }
                    }
                });
                console.log('[completeDay] Total plateau busters:', plateauBusters);

                const updatedHistory = workoutHistory.map(w => {
                    if (w === todayWorkout) {
                        return { ...w, submitted: true, plateauBusters };
                    }
                    return w;
                });

                setWorkoutHistory(updatedHistory);
                window.repo.saveHistory(updatedHistory);

                setLoggedExercises({});
                setWorkoutData({});
                clearStartTimes();

                // The session is closed, so the lock lifts. Move to the day a
                // load would now open on, the Schedule's for today, and drop any pick
                // made for the session just submitted, so a reload agrees.
                todayOnlyStorage.remove('dayPick');
                showDay(getDefaultDayType(updatedHistory));
                // The Schedule's day may be the one just submitted, which
                // showDay leaves alone; the deck still starts it from card one.
                setDeckIndex(0);

                setShowDayBreakdown(true);
            };

            const updateWorkout = (workoutDate, updatedExercises) => {
                const updatedHistory = workoutHistory.map(w => {
                    if (w.date === workoutDate) {
                        return { ...w, exercises: updatedExercises };
                    }
                    return w;
                });

                setWorkoutHistory(updatedHistory);
                window.repo.saveHistory(updatedHistory);
                setSuccessMessage('Workout updated!');
                setSuccessIsPR(false);
                setShowSuccess(true);
                setTimeout(() => setShowSuccess(false), 2000);
            };

            const exportData = () => {
                const exportObj = {
                    workoutHistory,
                    exerciseConfig: { exercises, version: EXERCISE_CONFIG_VERSION },
                    exportDate: new Date().toISOString()
                };
                const dataStr = JSON.stringify(exportObj, null, 2);
                const dataBlob = new Blob([dataStr], { type: 'application/json' });
                const url = URL.createObjectURL(dataBlob);
                const link = document.createElement('a');
                link.href = url;
                link.download = `gym-tracker-backup-${new Date().toISOString().split('T')[0]}.json`; // utc-ok: backup file name, not a calendar day
                link.click();
                URL.revokeObjectURL(url);
            };

            const importData = (event) => {
                const file = event.target.files[0];
                if (!file) return;

                const reader = new FileReader();
                reader.onload = (e) => {
                    try {
                        const imported = JSON.parse(e.target.result);

                        if (Array.isArray(imported)) {
                            setWorkoutHistory(imported);
                            window.repo.saveHistory(imported);
                        } else {
                            if (imported.workoutHistory) {
                                setWorkoutHistory(imported.workoutHistory);
                                window.repo.saveHistory(imported.workoutHistory);
                            }
                            if (imported.exerciseConfig) {
                                // Run the load-time migration now, on the backup's
                                // own version, so the roster in use is already the
                                // current one (a v28 backup gains Upper at once) and
                                // is saved stamped current, so a later edit or reload
                                // cannot mistake it for older or newer than it is.
                                // A v29 backup keeps its per-day positions; a backup
                                // with no version (older exports) is rebuilt from the
                                // code's defaults, as a version bump always is.
                                let config = null;
                                if (imported.exerciseConfig.exercises) {
                                    // New Full Body shape: { exercises: [...] }
                                    config = {
                                        exercises: [...imported.exerciseConfig.exercises]
                                            .sort((a, b) => (a.order ?? 0) - (b.order ?? 0)),
                                        version: imported.exerciseConfig.version
                                    };
                                } else if (imported.exerciseConfig.day1 || imported.exerciseConfig.day2) {
                                    // Legacy split shape: merge day1+day2 into a single list;
                                    // having no version, the migration reconciles it
                                    // against DEFAULT_EXERCISES.
                                    const merged = [
                                        ...(imported.exerciseConfig.day1 || []),
                                        ...(imported.exerciseConfig.day2 || [])
                                    ];
                                    config = {
                                        exercises: merged.map((ex, idx) => ({ ...ex, order: idx, category: 'Full Body' }))
                                    };
                                }
                                if (config) {
                                    const roster = (migrateExerciseConfig(config) || config).exercises;
                                    setExercises(roster);
                                    saveExerciseConfig(roster);
                                }
                            }
                        }

                        setSuccessMessage('Data imported successfully!');
                        setSuccessIsPR(false);
                        setShowSuccess(true);
                        setTimeout(() => setShowSuccess(false), 3000);
                        setShowSettings(false);
                    } catch (error) {
                        alert('Invalid backup file');
                    }
                };
                reader.readAsText(file);
            };

            const resetData = () => {
                if (confirm('ARE YOU VERY SURE? This will delete ALL your workout data AND exercise customizations permanently. This cannot be undone!')) {
                    if (confirm('FINAL WARNING: All your progress and custom exercise names/order will be lost forever. Continue?')) {
                        window.repo.clearAll();
                        setWorkoutHistory([]);
                        setWorkoutData({});
                        setLoggedExercises({});
                        setExercises(DEFAULT_EXERCISES);
                        setShowSettings(false);
                        setSuccessMessage('All data has been reset');
                        setSuccessIsPR(false);
                        setShowSuccess(true);
                        setTimeout(() => setShowSuccess(false), 3000);
                    }
                }
            };


            // Storage not read yet: render nothing rather than a flash of
            // default state (avoids acting on data that is about to change).
            if (!hydrated) {
                return <div className="app" />;
            }

            return (
                <div className="app">
                    {showSyncPrompt && (
                        <div style={{
                            background: '#1a1a2a',
                            border: '1px solid var(--accent)',
                            borderRadius: '8px',
                            padding: '10px 12px',
                            margin: '10px',
                            display: 'flex',
                            alignItems: 'center',
                            gap: '10px',
                            fontSize: '14px'
                        }}>
                            <span style={{ flex: 1 }}>Sign in to sync your workouts across devices</span>
                            <button
                                onClick={() => window.repoSignIn()}
                                style={{
                                    padding: '6px 14px', minHeight: '44px', background: 'var(--accent)', border: 'none',
                                    borderRadius: '4px', color: '#b8b8d0', cursor: 'pointer'
                                }}
                            >
                                Sign in
                            </button>
                            <button
                                onClick={() => {
                                    storage.setItem('syncPromptDismissed', 'true');
                                    setShowSyncPrompt(false);
                                }}
                                style={{
                                    padding: '6px 14px', minHeight: '44px', background: 'transparent',
                                    border: '1px solid #2a2a3a', borderRadius: '4px',
                                    color: '#8a8aa0', cursor: 'pointer'
                                }}
                            >
                                Dismiss
                            </button>
                        </div>
                    )}
                    {showSuccess && <div className={"success-message" + (successIsPR ? " pr-toast" : "")}>{successMessage}</div>}


                    {(showSettings || quickEditId) && (
                        <SettingsModal
                            onClose={() => { setShowSettings(false); setQuickEditId(null); }}
                            editOnly={quickEditId}
                            startedAt={quickEditId ? exerciseStartTimes[quickEditId] : null}
                            onExport={exportData}
                            onImport={importData}
                            onReset={resetData}
                            exercises={exercises}
                            updateExerciseName={updateExerciseName}
                            updateExerciseLoadType={updateExerciseLoadType}
                            updateExerciseIncrement={updateExerciseIncrement}
                            updateExerciseGympin={updateExerciseGympin}
                            updateExerciseCableStack={updateExerciseCableStack}
                            updateExerciseRepRange={updateExerciseRepRange}
                            updateExerciseEnabled={updateExerciseEnabled}
                            updateExerciseHint={updateExerciseHint}
                            moveExercise={moveExercise}
                            activeDayType={activeDayType}
                            lockedDayType={lockedDayType}
                            onChooseDay={chooseDay}
                        />
                    )}

                    {showDayBreakdown && (
                        <DayBreakdownModal
                            onClose={() => setShowDayBreakdown(false)}
                            workoutHistory={workoutHistory}
                            getDayExercises={getDayExercises}
                            getPreviousWorkout={getPreviousWorkout}
                            foregroundAt={lastForegroundAt}
                        />
                    )}

                    {showEditWorkout && editingWorkout && (
                        <EditWorkoutModal
                            workout={editingWorkout}
                            onClose={() => {
                                setShowEditWorkout(false);
                                setEditingWorkout(null);
                            }}
                            onSave={updateWorkout}
                            exercises={exercises}
                        />
                    )}

                    <div className="header">
                        <div className="header-top">
                            <div className="wordmark">
                                <h1>Gym Tracker</h1>
                                <div className="week-indicator">Week {currentWeek}</div>
                            </div>
                            <SettingsButton onClick={() => setShowSettings(true)} />
                        </div>
                    </div>

                    <div className="content">
                        {currentView === 'workout' && <SwipeDeck
                            workoutData={workoutData}
                            loggedExercises={loggedExercises}
                            handleInputChange={handleInputChange}
                            getPreviousWorkout={getPreviousWorkout}
                            logExercise={logExercise}
                            completeDay={completeDay}
                            getCurrentExercises={getCurrentExercises}
                            currentWeek={currentWeek}
                            workoutHistory={workoutHistory}
                            expandedWeightBreakdown={expandedWeightBreakdown}
                            openWeightBreakdown={openWeightBreakdown}
                            closeWeightBreakdown={closeWeightBreakdown}
                            deckIndex={deckIndex}
                            setDeckIndex={setDeckIndex}
                            activeDayType={activeDayType}
                            foregroundAt={lastForegroundAt}
                            onEditExercise={setQuickEditId}
                        />}
                        {currentView === 'weekly' && <HistoryDeck
                            workoutHistory={workoutHistory}
                            today={today}
                            viewingDate={viewingDate}
                            setViewingDate={setViewingDate}
                            exercises={exercises}
                            onEditWorkout={(workout) => {
                                setEditingWorkout(workout);
                                setShowEditWorkout(true);
                            }}
                            foregroundAt={lastForegroundAt}
                        />}
                    </div>

                    {/* The nav lives at the bottom now: the workout screen is a
                        full-height card and the thumb is already down here. */}
                    <nav className="bottom-nav">
                        <button
                            className={`bottom-nav-btn ${currentView === 'workout' ? 'active' : ''}`}
                            onClick={() => setCurrentView('workout')}
                        >
                            <span className="bottom-nav-icon">◉</span>
                            Workout
                        </button>
                        <button
                            className={`bottom-nav-btn ${currentView === 'weekly' ? 'active' : ''}`}
                            onClick={() => {
                                // Re-read the date, as a return to the foreground
                                // does: History opens on the newest session even when the app
                                // stayed on screen across midnight.
                                const now = new Date();
                                setToday(now.toDateString());
                                setCurrentView('weekly');
                                setViewingDate(historyOpeningDateKey(workoutHistory, now));
                                window.scrollTo(0, 0);
                            }}
                        >
                            <span className="bottom-nav-icon">≡</span>
                            History
                        </button>
                    </nav>
                </div>
            );
        }

        ReactDOM.render(<App />, document.getElementById('root'));
