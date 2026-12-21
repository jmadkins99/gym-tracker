        // Namespace localStorage based on app path to prevent conflicts between gym-tracker and public-gym-app
        const APP_NAMESPACE = (() => {
            const path = window.location.pathname;
            if (path.includes('/gym-tracker/')) return 'gym-tracker:';
            if (path.includes('/public-gym-app/')) return 'public-gym-app:';
            // Fallback for local development or other paths
            return 'gym-local:';
        })();

        // Helper functions for namespaced localStorage
        const storage = {
            getItem: (key) => localStorage.getItem(APP_NAMESPACE + key),
            setItem: (key, value) => localStorage.setItem(APP_NAMESPACE + key, value),
            removeItem: (key) => localStorage.removeItem(APP_NAMESPACE + key),
        };

        // Get the Monday of the week containing a given date
        function getMondayOfWeek(date) {
            const d = new Date(date);
            d.setHours(0, 0, 0, 0);
            const day = d.getDay();
            const diff = day === 0 ? -6 : 1 - day; // If Sunday (0), go back 6 days; otherwise go to Monday
            d.setDate(d.getDate() + diff);
            return d;
        }

        // Get the Monday of the first workout (Week 1 start date)
        // This is cached in localStorage to avoid recalculating
        function getFirstWorkoutMonday(workoutHistory) {
            // Try to get cached value first
            const cached = storage.getItem('firstWorkoutMonday');
            if (cached) {
                return new Date(cached);
            }

            // If no cache and no workout history, use today as default
            if (!workoutHistory || workoutHistory.length === 0) {
                const today = getMondayOfWeek(new Date());
                storage.setItem('firstWorkoutMonday', today.toISOString());
                return today;
            }

            // Find the earliest workout date
            const earliestWorkout = workoutHistory.reduce((earliest, workout) => {
                const workoutDate = new Date(workout.date);
                return !earliest || workoutDate < earliest ? workoutDate : earliest;
            }, null);

            // Get the Monday of that week
            const firstMonday = getMondayOfWeek(earliestWorkout);

            // Cache it for future use
            storage.setItem('firstWorkoutMonday', firstMonday.toISOString());

            return firstMonday;
        }

        // Calculate consecutive week number starting from first workout
        // Week 1 = the week of the first workout, incrementing indefinitely
        function getConsecutiveWeek(date, workoutHistory) {
            const d = new Date(date);
            d.setHours(0, 0, 0, 0);

            const firstMonday = getFirstWorkoutMonday(workoutHistory);
            const currentMonday = getMondayOfWeek(d);

            // Calculate weeks difference
            const diffTime = currentMonday - firstMonday;
            const diffWeeks = Math.floor(diffTime / (7 * 24 * 60 * 60 * 1000));

            return diffWeeks + 1; // Week 1 is the first week
        }

        // Calculate current week number (consecutive weeks starting from first workout)
        function getCurrentWeek(workoutHistory) {
            return getConsecutiveWeek(new Date(), workoutHistory);
        }

        // Device-local storage that only answers on the date it was written.
        // For session scaffolding that must survive a reload but never leak
        // into tomorrow: the open card's start anchor (exerciseStartTimes) and
        // a day picked by hand (dayPick). Each caller keeps its own key, since
        // the two mean different things and are cleared at different times.
        // Stored as { date, ...fields }; load() hands back that object, or
        // null when it is missing, unreadable or from another date.
        const todayOnlyStorage = {
            load(key) {
                try {
                    const saved = JSON.parse(storage.getItem(key) || 'null');
                    return saved && saved.date === new Date().toDateString() ? saved : null;
                } catch (e) {
                    return null;
                }
            },
            save(key, fields) {
                storage.setItem(key, JSON.stringify({ date: new Date().toDateString(), ...fields }));
            },
            remove(key) {
                storage.removeItem(key);
            },
        };

        // The day today's open session is on, or null. A session is written at
        // the first LOG and stamped with its day then, so from that moment
        // until Submit Day or an auto-submit closes it the day is fixed: the Settings toggle
        // locks on it. A submitted session locks nothing, and a LOG after it
        // starts a new session that locks on its own day. Only a current
        // PROGRAM_DAYS day counts; a session on a retired day (the switchover
        // date) locks nothing.
        function getLockedDayType(history, date = new Date()) {
            const days = PROGRAM_DAYS.map(d => d.id);
            const today = date.toDateString();
            const session = history.find(w => !w.submitted
                && new Date(w.date).toDateString() === today && days.includes(w.day));
            return session ? session.day : null;
        }

        // Which day the app opens on: today's open session's day if there is
        // one, otherwise the Schedule's day for today's LOCAL weekday
        // (PROGRAM_SCHEDULE; never the UTC date). History decides nothing
        // here beyond the lock, so a skipped day shifts nothing. Derived, not
        // stored, so every synced device agrees.
        //
        // A day picked by hand in Settings overrides the Schedule until
        // midnight; that lives in App.jsx, since it is device state.
        function getDefaultDayType(history = [], date = new Date()) {
            return getLockedDayType(history, date) || PROGRAM_SCHEDULE[date.getDay()];
        }

        // Auto-submit (#116): close every open session whose calendar day has
        // passed, or whose last LOG is AUTO_SUBMIT_GAP_HOURS old, as if Submit
        // Day had been tapped then. Each keeps its own date and rows; only
        // `submitted` and `plateauBusters` change, and no field is added. They
        // close oldest first, so each one's plateau check reads the sessions
        // already closed before it. A session with no `loggedAt` on any row
        // (older data) has no last LOG to measure, so only its date closes it.
        //
        // Returns null when nothing qualifies, otherwise the new history and
        // whether today's session was among those closed (the deck then has
        // to let go of it, as after Submit Day).
        function autoSubmitOpenSessions(history, now = new Date()) {
            const today = now.toDateString();
            const gapMs = AUTO_SUBMIT_GAP_HOURS * 60 * 60 * 1000;
            const gapPassed = (w) => {
                const stamps = (w.exercises || [])
                    .map(e => new Date(e.loggedAt).getTime())
                    .filter(ms => !isNaN(ms));
                return stamps.length > 0 && now.getTime() - Math.max(...stamps) >= gapMs;
            };
            const isToday = (w) => new Date(w.date).toDateString() === today;
            const due = history
                .filter(w => !w.submitted && (!isToday(w) || gapPassed(w)))
                .sort((a, b) => new Date(a.date) - new Date(b.date));
            if (due.length === 0) return null;

            let next = history;
            for (const session of due) {
                const plateauBusters = getPlateauBusters(session, next);
                next = next.map(w => w === session ? { ...w, submitted: true, plateauBusters } : w);
            }
            return { history: next, closedToday: due.some(isToday) };
        }

        // Human label for a stored workout's `day`, across every split this app
        // has shipped. Pre-Feb-2026 workouts used numeric day indexes whose
        // meaning depended on the split in force at the time, so those need the
        // date; everything since Jun 2026 stores a self-describing string.
        // Note the two words "Anterior" and "Posterior" now reach this function
        // by three different routes: the current string literals below, and the
        // numeric Feb-2026 and Apr-2026 rotations further down. That is correct
        // at the display layer — the user did call all three by those names —
        // but it does mean the label alone no longer identifies which program a
        // session came from. The code paths stay distinct; do not "simplify"
        // them together.
        function getWorkoutDayLabel(workout) {
            // The current program (Nov 2026 on) reads its labels from
            // PROGRAM_DAYS. Same words as the Aug 2026 'anterior', 'posterior'
            // and 'upper' branches below, on ids of their own.
            const programDay = PROGRAM_DAYS.find(d => d.id === workout.day);
            if (programDay) return programDay.label;
            // Sep–Nov 2026 Full Body. Not the Jun–Aug 2026 'fullbody' below, which
            // reaches the same label by falling through; see PROGRAM_DAYS.
            if (workout.day === 'full-body') return 'Full Body';
            // Aug–Sep 2026 Anterior/Posterior. Load-bearing forever, like the
            // Upper/Lower pair below.
            if (workout.day === 'anterior') return 'Anterior';
            if (workout.day === 'posterior') return 'Posterior';
            // Aug 2026 Upper/Lower. Stored history is never migrated, so these
            // two lines are load-bearing forever even though no exercise
            // carries an 'upper'/'lower' day any more. Delete them and every
            // workout from that era silently starts rendering as "Full Body",
            // by falling through the `typeof !== 'number'` check below.
            if (workout.day === 'lower') return 'Lower';
            if (workout.day === 'upper') return 'Upper';
            if (workout.day === 'cardio') return 'Cardio';
            if (typeof workout.day !== 'number') return 'Full Body';

            const d = new Date(workout.date);
            d.setHours(0, 0, 0, 0);
            const on = (y, m, day) => { const x = new Date(y, m, day); x.setHours(0, 0, 0, 0); return x; };
            if (d < on(2026, 1, 2))  return workout.day === 1 ? 'Upper' : 'Lower';
            if (d < on(2026, 2, 14)) return workout.day === 1 ? 'Anterior' : 'Posterior';
            if (d < on(2026, 3, 16)) return workout.day === 1 ? 'Push' : workout.day === 2 ? 'Pull' : 'Legs';
            if (d < on(2026, 5, 1))  return workout.day === 1 ? 'Anterior' : 'Posterior';
            if (d < on(2026, 5, 21)) return workout.day === 1 ? 'Torso' : 'Limbs';
            return 'Full Body';
        }

        // Whether a row in today's workout was actually logged. The first log
        // of a day writes a row for EVERY exercise on it, blank ones
        // included, so being present in the record means nothing on its
        // own — only data does. Shared by App's loggedExercises derivation
        // and restoreOpenCard (which got this wrong by checking presence and
        // so never restored anything once a set was logged), and by
        // getWorkoutExerciseList below.
        function hasLoggedData(exercise) {
            const filled = (v) => !!v && v !== 'NA';
            if (exercise.type === 'assault-bike') return filled(exercise.intensity);
            if (exercise.type === 'stairmaster') return filled(exercise.time);
            if (exercise.type === 'bodyweight') return filled(exercise.reps);
            return filled(exercise.weight) || filled(exercise.reps);
        }

        // The one place that reads which day a movement is on. Every "the
        // movements on day X, in that day's order" question goes through
        // getDayMovements, and every "which days is this movement on" question
        // through getMovementDays, so how membership is stored can change here
        // alone. Since v29 an entry carries `days`, a map of day id to its
        // position on that day. An entry from before (a v28 backup imported
        // and not yet rebuilt) has one `day` and a flat `order`, which reads
        // as the same thing for that one day.
        // Disabled movements stay in the answer unless `enabledOnly` is set:
        // the deck leaves them off, Settings and reordering keep them.
        function getDayPositions(exercise) {
            if (!exercise) return {};
            if (exercise.days) return exercise.days;
            return exercise.day ? { [exercise.day]: exercise.order ?? 0 } : {};
        }

        function getMovementDays(exercise) {
            return Object.keys(getDayPositions(exercise));
        }

        function isOnDay(exercise, day) {
            return getMovementDays(exercise).includes(day);
        }

        function getDayMovements(exercises, day, { enabledOnly = false } = {}) {
            return exercises
                .filter(e => isOnDay(e, day) && (!enabledOnly || e.enabled !== false))
                .sort((a, b) => getDayPositions(a)[day] - getDayPositions(b)[day]);
        }

        // Which exercise definitions a stored workout should render against, in
        // the History tab and the Edit modal.
        //
        // A workout from the CURRENT program — its `day` is one some live
        // exercise still carries, and every movement it logged is on that day —
        // renders against that day in the current config, so renames, reorders
        // and not-yet-logged movements all show through. The day filter is
        // load-bearing whenever the program has more than one day: "are all
        // this workout's ids in `exercises`?" is then true for either day, and
        // a day-blind check pads one day's session with the other day's rows.
        //
        // Anything else — Anterior/Posterior since the Sep 2026 Full Body
        // switch, Upper/Lower, the Jun–Aug 2026 'fullbody' era, Cardio, the
        // numeric-day splits — renders the exercises stored on the workout
        // itself, which preserves the rows it was actually performed with. No
        // split literal appears here, so a split change needs no edit to this
        // function. Display names still resolve through the current config by
        // id, so a rename the user makes today reaches every past workout that
        // movement appears in.
        //
        // An exercise switched off in Settings is left out of a session where
        // it was not logged, so History does not list it as NA; where it was
        // logged it still shows, so nothing logged is ever hidden.
        function getWorkoutExerciseList(workout, exercises) {
            const byId = new Map(exercises.map(e => [e.id, e]));
            const rowById = new Map(workout.exercises.map(e => [e.id, e]));
            const shown = (e) => byId.get(e.id)?.enabled !== false
                || (rowById.has(e.id) && hasLoggedData(rowById.get(e.id)));

            if (workout.exercises.every(e => isOnDay(byId.get(e.id), workout.day))) {
                return getDayMovements(exercises, workout.day).filter(shown);
            }

            return workout.exercises.filter(shown).map(e =>
                byId.has(e.id) ? { ...e, name: byId.get(e.id).name } : e);
        }

        // Get week number for a specific date
        function getWeekNumber(date, workoutHistory) {
            return getConsecutiveWeek(date, workoutHistory);
        }

        // Parse MM:SS into total seconds. Returns 0 for anything unparseable.
        function parseTimeToSeconds(time) {
            if (!time) return 0;
            const [minutes, seconds] = String(time).split(':');
            const m = parseInt(minutes);
            const s = parseInt(seconds);
            if (isNaN(m)) return 0;
            return m * 60 + (isNaN(s) ? 0 : s);
        }

        // Format seconds to MM:SS
        function formatSecondsToTime(totalSeconds) {
            const minutes = Math.floor(totalSeconds / 60);
            const seconds = totalSeconds % 60;
            return `${minutes}:${seconds.toString().padStart(2, '0')}`;
        }

        // How long an un-anchored exercise gets docked. When a movement is
        // logged without its Weight Breakdown ever being opened there is no
        // real start, so the span back to the previous log is used instead —
        // minus this, as a flat allowance for walking to the machine and
        // setting it up. Deliberately a blunt constant: it is an estimate
        // standing in for a measurement, and the rows it produces are marked as
        // such rather than dressed up as precise.
        const UNANCHORED_TRANSITION_SECONDS = 120;

        // The longest a single movement is allowed to claim. Past this the
        // number is not wrong-but-plausible, it is nonsense, and the row reports
        // OVERLONG_PLACEHOLDER_SECONDS instead, asterisked as a stand-in.
        //
        // It catches two different things with one rule, which is why there is
        // one constant and not two. A stale foreground stamp — a tab brought
        // forward on the couch an hour before the first log — produces an
        // over-long first movement. So does the one gap the open-panel anchor
        // cannot close: open a panel, touch nothing else for hours, then log it
        // without reopening. Both arrive here as "this movement claims to have
        // taken longer than any movement takes", and both get the same answer.
        //
        // 30 minutes is deliberately generous. These are single working sets in
        // the 4-6 rep range; nothing legitimate comes close.
        //
        // The same 30 minutes also bounds the gap between two LOG presses: a
        // longer one is a break, and is left out of the session total.
        const MAX_EXERCISE_SECONDS = 30 * 60;

        // What an over-long movement counts as. A set did happen, so a typical
        // movement's worth is closer to the truth than NA's zero.
        const OVERLONG_PLACEHOLDER_SECONDS = 5 * 60;

        // Reconstruct how long a session took, and how long each movement in it
        // took, from the timestamps logExercise stamps on each exercise.
        //
        // The clock for one movement runs from the moment its Weight Breakdown
        // panel was opened (`startedAt` — you open it at the machine, to see how
        // to load it) to the moment it was logged (`loggedAt`). That pairing is
        // the whole design: it needs no stopwatch discipline, and because both
        // ends are real gestures, the number measures the work rather than the
        // work plus the walk over.
        //
        // Rows are ordered by `loggedAt`, NOT by program order. Skipping a busy
        // machine and coming back to it later is normal, and sorting by the
        // roster would then attribute a wildly wrong span to whatever sat
        // between them.
        //
        // A row's `seconds` is null when the movement has no usable start at
        // all; the caller renders those NA. A span over MAX_EXERCISE_SECONDS is
        // replaced by OVERLONG_PLACEHOLDER_SECONDS and flagged `placeholder`.
        //
        // The total is the first movement's own time plus, for each later one,
        // the span back to the previous log — the set plus the walk over. A span
        // over MAX_EXERCISE_SECONDS is a break, so only that movement's own time
        // is counted for it.
        //
        // Returns null for any workout with no timestamps at all, which is every
        // workout logged before August 2026 — history is never migrated here, so
        // the caller renders nothing rather than a zero.
        //
        // `liveAt` moves the end of the session total from the last log to that
        // moment — SwipeDeck's SessionClock and HistoryDeck's in-progress card pass the current time while today's day is
        // still unsubmitted, so a glance mid-workout reads "how long have I been
        // here" rather than "how long until my last set". It never touches the
        // per-movement rows, and a moment before the last log is ignored. So is
        // one more than MAX_EXERCISE_SECONDS past the last log: no movement
        // takes that long, so the workout is over and was never submitted, and
        // the total falls back to the last log rather than running on into the
        // evening. `live` in the result says whether it took effect.
        function getSessionTiming(workout, foregroundAt, liveAt) {
            if (!workout || !workout.exercises) return null;

            const logged = workout.exercises
                .map(e => ({ entry: e, loggedMs: new Date(e.loggedAt).getTime() }))
                .filter(x => x.entry.loggedAt && !isNaN(x.loggedMs))
                .sort((a, b) => a.loggedMs - b.loggedMs);

            if (logged.length === 0) return null;

            const foregroundMs = foregroundAt ? new Date(foregroundAt).getTime() : NaN;

            const rows = [];
            let totalMs = 0;

            for (let i = 0; i < logged.length; i++) {
                const { entry, loggedMs } = logged[i];
                const startedMs = entry.startedAt ? new Date(entry.startedAt).getTime() : NaN;

                // Three anchors, in descending order of trust.
                let startMs = null;
                let estimated = false;

                if (!isNaN(startedMs) && startedMs <= loggedMs) {
                    // Measured: the panel was opened on this card.
                    startMs = startedMs;
                } else if (i > 0) {
                    // Estimated: span back to the previous log, less the
                    // transition allowance. Clamped so a gap shorter than the
                    // allowance reads 0 rather than negative.
                    startMs = Math.min(
                        logged[i - 1].loggedMs + UNANCHORED_TRANSITION_SECONDS * 1000,
                        loggedMs);
                    estimated = true;
                } else if (!isNaN(foregroundMs) && foregroundMs <= loggedMs) {
                    // Estimated: the first movement of the day has no previous
                    // log to lean on, so the last time the app came to the
                    // foreground stands in. A stale one is rejected below, by
                    // the same rule that rejects any over-long movement.
                    startMs = foregroundMs;
                    estimated = true;
                }

                // A span no single movement plausibly takes counts as the
                // placeholder instead, so it neither reads as a real figure nor
                // wrecks the session total.
                let ownMs = startMs === null ? null : loggedMs - startMs;
                const placeholder = ownMs !== null && ownMs > MAX_EXERCISE_SECONDS * 1000;
                if (placeholder) {
                    ownMs = OVERLONG_PLACEHOLDER_SECONDS * 1000;
                    estimated = false;
                }

                const gapMs = i > 0 ? loggedMs - logged[i - 1].loggedMs : null;
                totalMs += gapMs !== null && gapMs <= MAX_EXERCISE_SECONDS * 1000
                    ? gapMs
                    : (ownMs || 0);

                rows.push({
                    id: entry.id,
                    name: entry.name,
                    seconds: ownMs === null ? null : Math.round(ownMs / 1000),
                    estimated,
                    placeholder
                });
            }

            const lastLoggedMs = logged[logged.length - 1].loggedMs;
            const liveMs = liveAt ? new Date(liveAt).getTime() : NaN;
            const live = !isNaN(liveMs) && liveMs > lastLoggedMs
                && liveMs - lastLoggedMs <= MAX_EXERCISE_SECONDS * 1000;

            return {
                totalSeconds: Math.round(
                    (totalMs + (live ? liveMs - lastLoggedMs : 0)) / 1000),
                rows,
                live
            };
        }

        // Session-scale duration: "1h 13m", or "58m" under the hour. Distinct
        // from formatSecondsToTime above, which renders M:SS and is what the
        // per-exercise rows use — an hour-long total reads badly as "73:24",
        // and a four-minute movement reads badly as "0h 4m".
        function formatDuration(totalSeconds) {
            const hours = Math.floor(totalSeconds / 3600);
            const minutes = Math.floor((totalSeconds % 3600) / 60);
            return hours > 0 ? `${hours}h ${minutes}m` : `${minutes}m`;
        }
