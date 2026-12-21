        // Helper function to check if an exercise has valid data (not NA)
        function isValidExercise(exercise) {
            if (!exercise) return false;
            if (exercise.reps === 'NA' || exercise.weight === 'NA') return false;
            if (!exercise.reps || !exercise.weight) return false;
            return true;
        }

        // Helper function to check if exercise is marked for plateau busting
        function isPlateauBuster(exerciseId, workoutHistory) {
            if (!workoutHistory || workoutHistory.length === 0) return false;

            const today = new Date();
            today.setHours(0, 0, 0, 0);

            // Find most recent previous workout of the same day type with valid data for this exercise
            const previousWorkout = workoutHistory
                .filter(w => {
                    const workoutDate = new Date(w.date);
                    workoutDate.setHours(0, 0, 0, 0);
                    if (workoutDate > today) return false;

                    // Exclude today's unsubmitted workout
                    if (workoutDate.getTime() === today.getTime() && !w.submitted) return false;

                    // Check if this workout has valid data for this exercise
                    const exercise = w.exercises.find(e => e.id === exerciseId);
                    return isValidExercise(exercise);
                })
                .sort((a, b) => new Date(b.date) - new Date(a.date))[0];

            if (!previousWorkout || !previousWorkout.plateauBusters) return false;

            return previousWorkout.plateauBusters.includes(exerciseId);
        }

        // The one choice of "last session" for an exercise: the newest-by-date
        // submitted-or-earlier session whose entry has reps AND weight. The
        // "Last:" line, the Rep target and the weight suggestion (getSimplePR)
        // all read it, so no history order (an oldest-first import) can make
        // them read different sessions.
        function getPreviousCompleteExercise(exerciseId, workoutHistory) {
            if (!workoutHistory || workoutHistory.length === 0) return null;

            const today = new Date();
            today.setHours(0, 0, 0, 0);

            const previousWorkout = workoutHistory
                .filter(w => {
                    const workoutDate = new Date(w.date);
                    workoutDate.setHours(0, 0, 0, 0);
                    if (workoutDate > today) return false;
                    if (workoutDate.getTime() === today.getTime() && !w.submitted) return false;
                    const exercise = w.exercises.find(e => e.id === exerciseId);
                    return isValidExercise(exercise);
                })
                .sort((a, b) => new Date(b.date) - new Date(a.date))[0];

            return previousWorkout ? previousWorkout.exercises.find(e => e.id === exerciseId) : null;
        }

        // Simple PR tracking: if last session hit the top of this exercise's
        // rep range, suggest weight + increment highlighted green.
        function getSimplePR(exerciseConfig, workoutHistory, loadType) {
            const exerciseId = exerciseConfig.id;
            if (!workoutHistory || workoutHistory.length === 0) return null;
            if (!getWeightIncrement(exerciseConfig, loadType)) return null;

            const previousExercise = getPreviousCompleteExercise(exerciseId, workoutHistory);
            if (!previousExercise) return null;

            const range = getStandardRepRange(exerciseId);
            if (parseInt(previousExercise.reps, 10) >= range.max) {
                const lastWeight = parseFloat(previousExercise.weight);
                let increment = getWeightIncrement(exerciseConfig, loadType);
                let weight = lastWeight + increment;
                if (resolveCableStack(exerciseConfig)) {
                    weight = snapToCableStack(weight);
                    // Topped out: nothing heavier to make, so carry forward like a 0 increment.
                    if (weight <= lastWeight) return null;
                    increment = weight - lastWeight;   // the real jump, which the snap can widen
                }
                return {
                    weight: weight.toString(),
                    lastWeight: previousExercise.weight,
                    lastReps: previousExercise.reps,
                    increment
                };
            }

            return null;
        }

        // The Rep target (GLOSSARY.md): the reps Josh is chasing this session.
        // The one place the rule lives; the card's reps control starts on it.
        // `previous` is last session's entry (the one the "Last:" line shows),
        // `simplePR` is getSimplePR's answer for the same session.
        //   - no rep range (PR increment 0): last reps + 1, '' with no history;
        //   - weight going up (simplePR): the range's start (its min);
        //   - ranged, no history: the start;
        //   - top reached but nothing heavier (Dutch stack at its top): the max;
        //   - otherwise last reps + 1, clamped into the range's start..max (the
        //     dropdown's failed-set option is never a target).
        // `plusOne` is true only when the target is exactly last reps + 1 at last
        // session's weight, which is what the "+1 rep" chip says.
        function getRepTarget(exerciseConfig, previous, simplePR) {
            const id = exerciseConfig.id;
            const last = parseInt(previous?.reps, 10);
            const hasLast = !isNaN(last);
            if (usesTypedReps(id)) {
                return hasLast ? { reps: String(last + 1), plusOne: true } : { reps: '', plusOne: false };
            }
            const start = getStandardRepStart(id);
            if (simplePR || !hasLast) return { reps: start, plusOne: false };
            const range = getStandardRepRange(id);
            if (last >= range.max) return { reps: String(range.max), plusOne: false };
            // The dropdown's bottom option is the failed set, never a target, so
            // the floor is the range's start, not the dropdown's first option.
            const reps = Math.min(range.max, Math.max(parseInt(start, 10), last + 1));
            return { reps: String(reps), plusOne: reps === last + 1 };
        }

        // Did `newer` move this lift forward on `older`? The single definition of
        // "an improvement" in this app, and deliberately the only one: it backs
        // both the PR streak badge and the "PRs Smashed" count in the Day
        // Breakdown modal. Those disagreed until August 2026 — the modal carried
        // its own looser rule, `weight up OR reps up`, which scored a weight DROP
        // as a PR whenever the reps rose. That is not an edge case: a plateau
        // buster drops the weight on purpose (see getPlateauBusterDecrement), so
        // the recovery session came back lighter, at more reps, and the modal
        // congratulated the user for the session the app had told them to back off
        // on. Keep this the one arbiter; a second copy will drift the same way.
        //
        // The weight-up case ignores reps entirely, and that is deliberate: hitting
        // the top of a rep range makes getSimplePR bump the weight and repsDefault
        // reset the dropdown to its start, so the app's own progression always
        // looks like a rep regression on the session after a bump. Counting that
        // as backsliding would cap every streak at 2 and the badge would never
        // mean anything.
        //
        // Non-numeric weights (bodyweight rows carry 'Body Weight', NA rows carry
        // 'NA') can't be compared, so they read as "no improvement" rather than
        // being mistaken for a change.
        //
        // The bottom of the dropdown is the other thing that is not a gain. Three
        // reps is where the set died, not a rep count you chose, so a session that
        // ends there is a failed set however much weight was on the machine — see
        // isFailedSet below.
        function isImprovement(newer, older) {
            if (!newer || !older) return false;
            const newWeight = parseFloat(newer.weight);
            const oldWeight = parseFloat(older.weight);
            const newReps = parseInt(newer.reps);
            const oldReps = parseInt(older.reps);
            if ([newWeight, oldWeight, newReps, oldReps].some(isNaN)) return false;
            if (isFailedSet(newer)) return false;
            if (newWeight > oldWeight) return true;
            if (newWeight < oldWeight) return false;
            return newReps > oldReps;
        }

        // A set that bottomed out the rep range. The dropdown runs from one below
        // the exercise's min reps to its max (3 to 6 by default — see
        // getStandardRepRange), and the bottom value is not a target anyone
        // trains for: it is the number you log when the set failed.
        //
        // Each set is judged by the range it was LOGGED under, which logExercise
        // stamps on it as repMin, so changing an exercise's range never rewrites
        // old PR badges or streaks. A set from before the stamp existed was done
        // under the default range, so that is its bottom, not today's setting.
        // Loading more weight and then failing on it is a failed attempt at a PR,
        // not a PR, so isImprovement refuses it before the weight comparison — the
        // one place that decision has to live, or the PR pill and the "PRs
        // Smashed" count will disagree about the same set.
        //
        // Only the NEW session is judged. A failed set still stands as a baseline
        // for the next one: come back and get four reps at the same weight and
        // that is a real improvement on what the machine gave you last time.
        //
        // Cardio and bodyweight rows are left alone — they carry their own rep
        // options (BODYWEIGHT_REP_DEFAULTS) or none at all, so the standard range
        // says nothing about them. An entry with no type is treated as standard,
        // the same reading isExercisePRInWorkout takes.
        function isFailedSet(entry) {
            if (!entry) return false;
            if (entry.type === 'assault-bike' || entry.type === 'stairmaster' || entry.type === 'bodyweight') {
                return false;
            }
            // Logged with no rep range (increment 0): nothing to fail.
            if (entry.noRange === true) return false;
            const reps = parseInt(entry.reps);
            if (isNaN(reps)) return false;
            const bottom = isValidRepRange(entry.repMin, entry.repMax)
                ? entry.repMin - 1 : DEFAULT_STANDARD_REP_RANGE.min;
            return reps <= bottom;
        }

        // The most recent session before `beforeDate` that actually logged this
        // movement — the thing every PR verdict is measured against.
        //
        // Submit Day is deliberately NOT a condition here. It is a ceremony the
        // user performs, not a property of the training: a day whose sets were
        // logged and then left unsubmitted still happened, and the weight on the
        // bar does not care. Gating on it lost Thursday 3 September 2026 — logged
        // in full, never submitted — so Saturday's Sagittal Plane Pulldowns
        // 152.5 x 5 was scored against the MONDAY before it, 152.5 x 4, and
        // earned a PR badge for repeating Thursday's exact set.
        //
        // getSimplePR (above) has always read those days, so the app was already
        // seeding Saturday's target off Thursday while refusing to compare
        // against it. One history, one set of sessions, for suggestion and
        // verdict alike.
        //
        // Today's own in-progress record cannot slip in as its own baseline:
        // `beforeDate` is the caller's workout date, and a day only ever holds a
        // second record once the first has been submitted.
        function getPreviousExerciseForPR(exerciseId, workoutHistory, beforeDate) {
            const cutoff = new Date(beforeDate);
            const sortedWorkouts = workoutHistory
                .filter(w => new Date(w.date) < cutoff)
                .sort((a, b) => new Date(b.date) - new Date(a.date));

            for (const workout of sortedWorkouts) {
                const exercise = workout.exercises.find(e => e.id === exerciseId);
                if (!exercise) continue;

                if (exercise.type === 'assault-bike') {
                    if (exercise.intensity && exercise.intensity !== 'NA') return exercise;
                } else if (exercise.type === 'stairmaster') {
                    if (exercise.time && exercise.time !== 'NA') return exercise;
                } else {
                    if (exercise.reps && exercise.reps !== 'NA') return exercise;
                }
            }

            return null;
        }

        function isExercisePRInWorkout(exercise, workout, workoutHistory) {
            if (!exercise || !workout || !workoutHistory) return false;
            if (exercise.type === 'assault-bike' || exercise.type === 'stairmaster' || exercise.type === 'bodyweight') {
                return false;
            }
            if (!exercise.weight || exercise.weight === 'NA' || !exercise.reps || exercise.reps === 'NA') {
                return false;
            }

            const previous = getPreviousExerciseForPR(exercise.id, workoutHistory, workout.date);
            return !!previous && isImprovement(exercise, previous);
        }

        // How many consecutive times
        // this lift has moved *forward*. Same history walk, no slice — a streak
        // has no ceiling. Surfaces as the gold-outline PR pill in the exercise header.
        //
        // It counts improvements, not sessions: the oldest session in the run is
        // the baseline you improved *from*, so a flat stretch capped by one better
        // session reads 1, not 2.
        //
        // A session extends the streak exactly when isImprovement says so above:
        // the weight went up, or the weight held and the reps went up. It breaks
        // on an identical session, on a weight drop, and on fewer reps at the
        // same weight.
        //
        // Every past session counts, submitted or not — see
        // getPreviousExerciseForPR for why. Only today's own in-progress record
        // is held back, so the badge on a card cannot be moved by the set you
        // are about to log.
        function getPRStreak(exerciseId, workoutHistory) {
            if (!workoutHistory || workoutHistory.length === 0) return null;

            const today = new Date();
            today.setHours(0, 0, 0, 0);

            const sessions = workoutHistory
                .filter(w => {
                    const workoutDate = new Date(w.date);
                    workoutDate.setHours(0, 0, 0, 0);
                    if (workoutDate > today) return false;
                    if (workoutDate.getTime() === today.getTime() && !w.submitted) return false;
                    const exercise = w.exercises.find(e => e.id === exerciseId);
                    return isValidExercise(exercise);
                })
                .sort((a, b) => new Date(b.date) - new Date(a.date));

            if (sessions.length === 0) return null;

            const entries = sessions.map(w => w.exercises.find(e => e.id === exerciseId));

            // Starts at 0: one session on its own is a baseline, not a gain.
            let streak = 0;
            for (let i = 0; i + 1 < entries.length; i++) {
                if (!isImprovement(entries[i], entries[i + 1])) break;
                streak++;
            }

            return streak >= PR_STREAK_MIN ? streak : null;
        }

        // The same run, counted as it stood at the end of `workout` rather than
        // as it stands today. getPRStreak always walks back from the present,
        // which is what the Workout card wants — it is about the set you are
        // walking up to. History is a ledger: each row has to be read on its own
        // day, or every entry in a run would carry the run's final number.
        //
        // Same arbiter (isImprovement), same skip rules (isValidExercise), same
        // "strictly older than this entry" baseline as getPreviousExerciseForPR,
        // and Submit Day is no more a condition here than it is there. Only the
        // starting point differs: this session, not the newest one.
        //
        // Returns the number of consecutive improvements ending at this session,
        // so 1 is a lone PR and 2+ is a run. Callers pair it with
        // isExercisePRInWorkout, which is the thing that decides whether a badge
        // appears at all; this only decides what the badge says.
        function getPRStreakInWorkout(exercise, workout, workoutHistory) {
            if (!exercise || !workout || !workoutHistory) return 0;
            if (!isValidExercise(exercise)) return 0;

            const cutoff = new Date(workout.date);
            const older = workoutHistory
                .filter(w => new Date(w.date) < cutoff)
                .filter(w => isValidExercise(w.exercises.find(e => e.id === exercise.id)))
                .sort((a, b) => new Date(b.date) - new Date(a.date))
                .map(w => w.exercises.find(e => e.id === exercise.id));

            const entries = [exercise, ...older];

            let streak = 0;
            for (let i = 0; i + 1 < entries.length; i++) {
                if (!isImprovement(entries[i], entries[i + 1])) break;
                streak++;
            }

            return streak;
        }

        // Helper function to check if this is a PR Weight Recovery week (week after plateau buster)
        function getPRWeightRecovery(exerciseId, workoutHistory) {
            if (!workoutHistory || workoutHistory.length < 2) return null;

            const today = new Date();
            today.setHours(0, 0, 0, 0);

            // Get the two most recent previous workouts of the same day type with valid data
            const previousWorkouts = workoutHistory
                .filter(w => {
                    const workoutDate = new Date(w.date);
                    workoutDate.setHours(0, 0, 0, 0);
                    if (workoutDate > today) return false;

                    // Exclude today's unsubmitted workout
                    if (workoutDate.getTime() === today.getTime() && !w.submitted) return false;

                    // Check if this workout has valid data for this exercise
                    const exercise = w.exercises.find(e => e.id === exerciseId);
                    return isValidExercise(exercise);
                })
                .sort((a, b) => new Date(b.date) - new Date(a.date));

            if (previousWorkouts.length < 2) return null;

            const lastWeek = previousWorkouts[0];
            const twoWeeksAgo = previousWorkouts[1];

            // Check if two weeks ago had this exercise as a plateau buster
            // That means last week the user saw the gold plateau buster reminder
            // This week they should see green and recover to the original weight
            // BUT only if last week hit 8+ reps (plateau buster success)
            if (twoWeeksAgo.plateauBusters && twoWeeksAgo.plateauBusters.includes(exerciseId)) {
                const lastWeekExercise = lastWeek.exercises.find(e => e.id === exerciseId);
                const twoWeeksExercise = twoWeeksAgo.exercises.find(e => e.id === exerciseId);

                const range = getStandardRepRange(exerciseId);
                // Only trigger Trial of Strength if last week hit the top of
                // this exercise's rep range.
                if (lastWeekExercise && lastWeekExercise.reps &&
                    parseInt(lastWeekExercise.reps, 10) >= range.max) {
                    if (twoWeeksExercise && twoWeeksExercise.weight) {
                        return {
                            weight: twoWeeksExercise.weight,
                            reps: getStandardRepStart(exerciseId)
                        };
                    }
                }
                // If last week did not hit the top, return null so other logic can handle it.
            }

            return null;
        }

        // Helper function to handle failed plateau buster (got 6-7 reps, need to retry)
        function getFailedPlateauBusterRetry(exerciseId, workoutHistory) {
            if (!workoutHistory || workoutHistory.length < 2) return null;

            const today = new Date();
            today.setHours(0, 0, 0, 0);

            // Get the two most recent previous workouts of the same day type with valid data
            const previousWorkouts = workoutHistory
                .filter(w => {
                    const workoutDate = new Date(w.date);
                    workoutDate.setHours(0, 0, 0, 0);
                    if (workoutDate > today) return false;

                    // Exclude today's unsubmitted workout
                    if (workoutDate.getTime() === today.getTime() && !w.submitted) return false;

                    // Check if this workout has valid data for this exercise
                    const exercise = w.exercises.find(e => e.id === exerciseId);
                    return isValidExercise(exercise);
                })
                .sort((a, b) => new Date(b.date) - new Date(a.date));

            if (previousWorkouts.length < 2) return null;

            const lastWeek = previousWorkouts[0];
            const twoWeeksAgo = previousWorkouts[1];

            // Check if two weeks ago had a plateau buster and last week got 6-7 reps (failed plateau buster)
            if (twoWeeksAgo.plateauBusters && twoWeeksAgo.plateauBusters.includes(exerciseId)) {
                const lastWeekExercise = lastWeek.exercises.find(e => e.id === exerciseId);

                if (lastWeekExercise && lastWeekExercise.reps && lastWeekExercise.weight) {
                    const lastReps = parseInt(lastWeekExercise.reps, 10);

                    const range = getStandardRepRange(exerciseId);
                    const startReps = parseInt(getStandardRepStart(exerciseId), 10);
                    // If got below the top, suggest same weight but reps+1.
                    if (lastReps >= startReps && lastReps < range.max) {
                        return {
                            weight: lastWeekExercise.weight,
                            targetReps: (lastReps + 1).toString(),
                            lastReps: lastWeekExercise.reps
                        };
                    }
                }
            }

            return null;
        }

        // Helper function to check if this is a PR Auto-Regulation week.
        function getPRAutoRegulation(exerciseConfig, workoutHistory, loadType) {
            const exerciseId = exerciseConfig.id;
            console.log('[getPRAutoRegulation] Checking for:', exerciseId);
            if (!workoutHistory || workoutHistory.length === 0) {
                console.log('[getPRAutoRegulation] No workout history');
                return null;
            }

            const today = new Date();
            today.setHours(0, 0, 0, 0);

            // Find most recent previous workout with valid data
            const previousWorkout = workoutHistory
                .filter(w => {
                    const workoutDate = new Date(w.date);
                    workoutDate.setHours(0, 0, 0, 0);
                    if (workoutDate > today) return false;

                    // Exclude today's unsubmitted workout
                    if (workoutDate.getTime() === today.getTime() && !w.submitted) return false;

                    // Check if this workout has valid data for this exercise
                    const exercise = w.exercises.find(e => e.id === exerciseId);
                    return isValidExercise(exercise);
                })
                .sort((a, b) => new Date(b.date) - new Date(a.date))[0];

            console.log('[getPRAutoRegulation] Previous workout:', previousWorkout);

            if (!previousWorkout) {
                console.log('[getPRAutoRegulation] No previous workout found');
                return null;
            }

            const previousExercise = previousWorkout.exercises.find(e => e.id === exerciseId);
            console.log('[getPRAutoRegulation] Previous exercise:', previousExercise);

            const range = getStandardRepRange(exerciseId);
            // Check if last week hit the top of the rep range and has a weight increment defined.
            if (previousExercise && previousExercise.reps && parseInt(previousExercise.reps, 10) >= range.max &&
                previousExercise.weight && getWeightIncrement(exerciseConfig, loadType)) {
                const lastWeight = parseFloat(previousExercise.weight);
                const increment = getWeightIncrement(exerciseConfig, loadType);
                const newWeight = (lastWeight + increment).toString();

                console.log('[getPRAutoRegulation] PR DETECTED! Last:', lastWeight, 'lbs x', previousExercise.reps, 'New:', newWeight);

                return {
                    weight: newWeight,
                    lastWeight: previousExercise.weight,
                    lastReps: previousExercise.reps,
                    increment: increment
                };
            }

            console.log('[getPRAutoRegulation] No PR (below rep range top or missing data)');
            return null;
        }

        // Helper for the assault bike's two fields. Both are simply carried over
        // from last session (no progression / no PR suggestion):
        //   - Intensity ("work/rest" seconds): defaults to 20/40 with no history.
        //   - Watts (effort level): defaults to 25 with no history.
        // Returns { intensity, watts, isFirstSession }.
        function getAssaultBikeLast(workoutHistory) {
            const DEFAULT_INTENSITY = '20/40';
            const DEFAULT_WATTS = '25';
            const firstSession = { intensity: DEFAULT_INTENSITY, watts: DEFAULT_WATTS, isFirstSession: true };

            if (!workoutHistory || workoutHistory.length === 0) return firstSession;

            const today = new Date();
            today.setHours(0, 0, 0, 0);

            // Find the most recent workout with valid assault bike data
            const previousWorkout = workoutHistory
                .filter(w => {
                    const workoutDate = new Date(w.date);
                    workoutDate.setHours(0, 0, 0, 0);
                    // Exclude future workouts
                    if (workoutDate > today) return false;
                    // Exclude today's unsubmitted workout
                    if (workoutDate.getTime() === today.getTime() && !w.submitted) return false;

                    // Check if this workout has valid assault bike data
                    const assaultBike = w.exercises.find(e => e.id === 'assault-bike');
                    return assaultBike && assaultBike.intensity && assaultBike.intensity !== 'NA';
                })
                .sort((a, b) => new Date(b.date) - new Date(a.date))[0];

            if (!previousWorkout) return firstSession;

            const lastAssaultBike = previousWorkout.exercises.find(e => e.id === 'assault-bike');
            const watts = (lastAssaultBike && lastAssaultBike.watts) || DEFAULT_WATTS;
            const intensity = (lastAssaultBike && lastAssaultBike.intensity) || DEFAULT_INTENSITY;

            return { intensity, watts, isFirstSession: false };
        }

        // Helper for the stairmaster.
        // Time: +10 seconds from last session (the dropdown's step), capped at
        // 20:00, defaulting to 10:00 on the first session. Level: carried over
        // from last session (use whatever was last session), defaulting to
        // Level 7 when there's no prior data.
        // Returns { time, level, lastTime, isFirstSession }.
        // exerciseId parameter allows independent tracking per day
        function getStairmasterSuggestion(exerciseId = 'stairmaster', workoutHistory) {
            const DEFAULT_TIME = '10:00';
            const DEFAULT_LEVEL = 'Level 7';
            const MAX_SECONDS = 20 * 60; // matches the top of the Time dropdown

            if (!workoutHistory || workoutHistory.length === 0) {
                return { time: DEFAULT_TIME, level: DEFAULT_LEVEL, isFirstSession: true };
            }

            const today = new Date();
            today.setHours(0, 0, 0, 0);

            // Find the most recent workout with valid stairmaster data for this specific exercise
            const previousWorkout = workoutHistory
                .filter(w => {
                    const workoutDate = new Date(w.date);
                    workoutDate.setHours(0, 0, 0, 0);
                    if (workoutDate > today) return false;
                    if (workoutDate.getTime() === today.getTime() && !w.submitted) return false;

                    const stairmaster = w.exercises.find(e => e.type === 'stairmaster');
                    return stairmaster && stairmaster.time && stairmaster.time !== 'NA';
                })
                .sort((a, b) => new Date(b.date) - new Date(a.date))[0];

            if (!previousWorkout) {
                return { time: DEFAULT_TIME, level: DEFAULT_LEVEL, isFirstSession: true };
            }

            const lastStairmaster = previousWorkout.exercises.find(e => e.type === 'stairmaster');

            if (lastStairmaster && lastStairmaster.time) {
                const lastSeconds = parseTimeToSeconds(lastStairmaster.time);
                const newSeconds = Math.min(lastSeconds + 10, MAX_SECONDS); // +10s, cap at 20:00

                return {
                    time: formatSecondsToTime(newSeconds),
                    level: lastStairmaster.level || DEFAULT_LEVEL,
                    lastTime: lastStairmaster.time,
                    isFirstSession: false
                };
            }

            return { time: DEFAULT_TIME, level: DEFAULT_LEVEL, isFirstSession: true };
        }

        // The list of dropdown options ['min', ..., 'max'] for a bodyweight
        // exercise, or null if it has no range configured.
        function getBodyweightRepOptions(exerciseId) {
            const config = BODYWEIGHT_REP_DEFAULTS[exerciseId];
            if (!config || config.min === undefined) return null;
            const opts = [];
            for (let v = config.min; v <= config.max; v += config.step) opts.push(String(v));
            return opts;
        }

        // Snap a rep count to the nearest valid grid value within [min, max].
        function snapBodyweightReps(exerciseId, reps) {
            const config = BODYWEIGHT_REP_DEFAULTS[exerciseId];
            if (!config || config.min === undefined) return String(reps);
            const n = parseInt(reps);
            if (isNaN(n)) return String(config.firstSession);
            const snapped = Math.round((n - config.min) / config.step) * config.step + config.min;
            return String(Math.min(config.max, Math.max(config.min, snapped)));
        }

        // Helper for bodyweight reps (e.g. Body Weight Squats). Carries over last
        // session's reps (no progression / no PR suggestion), snapped to the rep
        // grid, or a configured first-session default when there's no history.
        // Returns { reps, isFirstSession } or null if the exercise has no
        // BODYWEIGHT_REP_DEFAULTS entry.
        function getBodyweightLast(exerciseId, workoutHistory) {
            const config = BODYWEIGHT_REP_DEFAULTS[exerciseId];
            if (!config) return null;

            const firstSession = { reps: String(config.firstSession), isFirstSession: true };

            if (!workoutHistory || workoutHistory.length === 0) return firstSession;

            const today = new Date();
            today.setHours(0, 0, 0, 0);

            const previousWorkout = workoutHistory
                .filter(w => {
                    const workoutDate = new Date(w.date);
                    workoutDate.setHours(0, 0, 0, 0);
                    if (workoutDate > today) return false;
                    if (workoutDate.getTime() === today.getTime() && !w.submitted) return false;

                    const exercise = w.exercises.find(e => e.id === exerciseId);
                    return exercise && exercise.reps && exercise.reps !== 'NA';
                })
                .sort((a, b) => new Date(b.date) - new Date(a.date))[0];

            if (!previousWorkout) return firstSession;

            const previousExercise = previousWorkout.exercises.find(e => e.id === exerciseId);
            const prevReps = parseInt(previousExercise.reps);
            if (isNaN(prevReps)) return firstSession;

            return {
                reps: snapBodyweightReps(exerciseId, prevReps),
                isFirstSession: false
            };
        }

        // Helper function for plateau buster weight decrement
        function getPlateauBusterDecrement(exerciseConfig, workoutHistory, loadType) {
            const exerciseId = exerciseConfig.id;
            console.log('[getPlateauBusterDecrement] Checking for:', exerciseId);
            if (!workoutHistory || workoutHistory.length === 0) return null;

            const today = new Date();
            today.setHours(0, 0, 0, 0);

            // Find most recent previous workout with valid data
            const previousWorkout = workoutHistory
                .filter(w => {
                    const workoutDate = new Date(w.date);
                    workoutDate.setHours(0, 0, 0, 0);
                    if (workoutDate > today) return false;

                    // Exclude today's unsubmitted workout
                    if (workoutDate.getTime() === today.getTime() && !w.submitted) return false;

                    // Check if this workout has valid data for this exercise
                    const exercise = w.exercises.find(e => e.id === exerciseId);
                    return isValidExercise(exercise);
                })
                .sort((a, b) => new Date(b.date) - new Date(a.date))[0];

            console.log('[getPlateauBusterDecrement] Previous workout:', previousWorkout);
            console.log('[getPlateauBusterDecrement] Plateau busters:', previousWorkout?.plateauBusters);

            if (!previousWorkout || !previousWorkout.plateauBusters || !previousWorkout.plateauBusters.includes(exerciseId)) {
                console.log('[getPlateauBusterDecrement] Not a plateau buster');
                return null;
            }

            const previousExercise = previousWorkout.exercises.find(e => e.id === exerciseId);

            // Only drop weight if previous reps were below the exercise's start
            // reps (true failure). For below-top stagnation, keep same weight.
            const previousReps = parseInt(previousExercise?.reps, 10) || 0;
            const startReps = parseInt(getStandardRepStart(exerciseId), 10);
            if (previousReps >= startReps) {
                console.log('[getPlateauBusterDecrement] Previous reps were', previousReps, '(>= start reps), no weight drop needed');
                return null;
            }

            // Decrease weight by the increment amount after a true failure.
            if (previousExercise && previousExercise.weight && getWeightIncrement(exerciseConfig, loadType)) {
                const lastWeight = parseFloat(previousExercise.weight);
                const increment = getWeightIncrement(exerciseConfig, loadType);
                const newWeight = (lastWeight - increment).toString();

                console.log('[getPlateauBusterDecrement] PLATEAU BUSTER! Last:', lastWeight, 'New:', newWeight);

                return {
                    weight: newWeight,
                    lastWeight: previousExercise.weight,
                    increment: increment
                };
            }

            console.log('[getPlateauBusterDecrement] Missing data');
            return null;
        }

        // Calculate plate breakdown for a given weight. `loadType` is the
        // exercise's user setting, resolved by the caller — this used to look
        // the classification up itself, back when it lived in a code-side map.
        function calculatePlateBreakdown(totalWeight, loadType) {
            if (loadType !== 'plate-one-sided' && loadType !== 'plate-two-sided') return null;

            const availablePlates = [45, 25, 10, 5, 2.5, 1.25];

            // Helper function to break down weight into plates
            const breakdownWeight = (weight) => {
                const plates = {};
                let remaining = weight;

                for (const plate of availablePlates) {
                    const count = Math.floor(remaining / plate);
                    if (count > 0) {
                        plates[plate] = count;
                        remaining = parseFloat((remaining - (count * plate)).toFixed(2));
                    }
                }

                return plates;
            };

            // Warmups round to a load you can actually BUILD, rather than to a
            // round number.
            //
            // A warmup per-side load is any number of 45s plus at most ONE each
            // of 25, 10 and 5. Stacking two of the same small plate is the
            // fiddly part of loading a warmup you do not care about, so 45+10+10
            // is not offered — 45+25 is, and it is the same trip to the rack.
            // Micro-plates (2.5, 1.25) never appear on a warmup at all; they
            // exist to hit an exact working weight, which is the top set's job.
            //
            // The top set is NEVER rounded. It always shows the exact working
            // weight, micro-plates and all.
            const WARMUP_SMALLS = [25, 10, 5];

            // Every total the small plates can make, each used at most once:
            // 0, 5, 10, 15, 25, 30, 35, 40. Note 20 is missing — it would need
            // two 10s or 10+5+5 — which is why some loads are simply not
            // offered as warmups.
            const smallSums = (() => {
                const out = new Set([0]);
                for (let mask = 1; mask < (1 << WARMUP_SMALLS.length); mask++) {
                    let sum = 0;
                    WARMUP_SMALLS.forEach((p, i) => { if (mask & (1 << i)) sum += p; });
                    out.add(sum);
                }
                return Array.from(out).sort((a, b) => a - b);
            })();

            // Every loadable warmup value up to a ceiling, with its plate count.
            const loadableUpTo = (ceiling) => {
                const out = [];
                const maxFortyFives = Math.max(0, Math.floor(ceiling / 45) + 1);
                for (let k = 0; k <= maxFortyFives; k++) {
                    for (const r of smallSums) {
                        const value = k * 45 + r;
                        // Count the smalls that build this residue.
                        let n = k, rest = r;
                        for (const plate of WARMUP_SMALLS) {
                            if (rest >= plate) { rest -= plate; n++; }
                        }
                        out.push({ value, plates: n });
                    }
                }
                return out;
            };

            // Nearest loadable value to `weight`. Ties go to the load that uses
            // FEWER plates — 65 sits equally between 45+10+5 and 45+25, and the
            // two-plate answer is the better trip to the rack.
            const roundWarmupPerSide = (weight) => {
                const candidates = loadableUpTo(weight + 45);
                let best = null;
                for (const c of candidates) {
                    if (best === null) { best = c; continue; }
                    const d = Math.abs(c.value - weight);
                    const bd = Math.abs(best.value - weight);
                    // A tie has to be judged with a tolerance, not with ===.
                    // The target is a percentage of a decimal weight, so a
                    // genuine tie arrives as 109.99999999999999 rather than 110
                    // and the tie-break never runs — which quietly picked the
                    // four-plate load over the three-plate one.
                    const tied = Math.abs(d - bd) < 1e-6;
                    if ((!tied && d < bd)
                        || (tied && c.plates < best.plates)
                        || (tied && c.plates === best.plates && c.value > best.value)) {
                        best = c;
                    }
                }
                return best ? best.value : 0;
            };

            // The largest loadable value strictly below `limit`, or 0 if there
            // is none. Used to keep the ramp honest at light weights, where the
            // old rule let warmup 2 catch — or even pass — the top set.
            const largestLoadableBelow = (limit) => {
                const under = loadableUpTo(limit + 45)
                    .filter((c) => c.value < limit && c.value > 0)
                    .sort((a, b) => (b.value - a.value) || (a.plates - b.plates));
                return under.length ? under[0].value : 0;
            };

            // Calculate warmup and top set weights
            const warmup1Weight = totalWeight * 0.7;  // 70%
            const warmup2Weight = totalWeight * 0.9;  // 90%
            const topSetWeight = totalWeight;

            // For two-sided machines, divide by 2 to get per-side weight
            const isTwoSided = loadType === 'plate-two-sided';

            const topSetPerSide = isTwoSided ? topSetWeight / 2 : topSetWeight;

            let warmup2PerSide = roundWarmupPerSide(isTwoSided ? warmup2Weight / 2 : warmup2Weight);
            let warmup1PerSide = roundWarmupPerSide(isTwoSided ? warmup1Weight / 2 : warmup1Weight);

            // A ramp has to ascend. Rounding to a coarse grid can push a warmup
            // up onto — or past — the set above it, which used to happen for
            // every plate-loaded weight under about 60 lb: at 60 lb two-sided
            // the 90% warmup WAS the top set. Step each one down to the next
            // loadable value instead. Zero means there is no honest warmup at
            // this weight, and the caller leaves the row out.
            if (warmup2PerSide >= topSetPerSide) {
                warmup2PerSide = largestLoadableBelow(topSetPerSide);
            }
            if (warmup1PerSide >= warmup2PerSide) {
                warmup1PerSide = largestLoadableBelow(warmup2PerSide);
            }

            return {
                isTwoSided,
                warmup1: {
                    totalWeight: isTwoSided ? warmup1PerSide * 2 : warmup1PerSide,
                    perSideWeight: warmup1PerSide,
                    plates: breakdownWeight(warmup1PerSide)
                },
                warmup2: {
                    totalWeight: isTwoSided ? warmup2PerSide * 2 : warmup2PerSide,
                    perSideWeight: warmup2PerSide,
                    plates: breakdownWeight(warmup2PerSide)
                },
                topSet: {
                    totalWeight: topSetWeight,
                    perSideWeight: topSetPerSide,
                    plates: breakdownWeight(topSetPerSide)
                }
            };
        }

        // Calculate the top-set breakdown for a pin-stack exercise. Pin-loaded cards
        // show no warmup rows, so there is no warmup computation here.
        //
        // `maxPin` is the stack's top weight, or null for a stack with no
        // ceiling. Callers get it from resolveGympin(exercise).max, which is
        // the user's Settings answer (on/off plus the number) seeded from
        // PIN_STACK_CAPS — this function never reads config itself, so a
        // Gympin switched off in Settings is simply a null here.
        //
        // Returns: { topSet }, where the set is one of:
        //   { overflow: false, pinWeight, totalWeight }
        //     - The set fits on the pin stack. Display just the pin weight.
        //   { overflow: true, pinWeight, plates, totalWeight }
        //     - The set exceeds maxPin. Display "pin at max + plates" — the
        //       plates being what goes on the Gympin — using the same plate
        //       breakdown shape as plate-loaded exercises, but always as a
        //       single pile, since a stack has no per-side split.
        //       Plate weight is rounded DOWN to a clean plate combination,
        //       so totalWeight may be slightly under the target.
        //
        // With a null maxPin no set is ever in overflow mode and the top-set
        // entry can be ignored by the UI (the user already sees their working
        // weight in the input field).
        function calculatePinStackBreakdown(totalWeight, maxPin = null) {
            if (!(typeof maxPin === 'number' && maxPin > 0)) maxPin = null;
            const availablePlates = [45, 25, 10, 5, 2.5, 1.25];

            // Round to nearest achievable pin weight (5 lb increments + optional
            // 1.25, 2.5, or 3.75 micro-plate on top of the pin).
            const roundPinToAchievable = (weight) => {
                const base = Math.floor(weight / 5) * 5;
                const remainder = weight - base;
                if (remainder < 0.625) return base;
                else if (remainder < 1.875) return base + 1.25;
                else if (remainder < 3.125) return base + 2.5;
                else if (remainder < 4.375) return base + 3.75;
                else return base + 5;
            };

            // Break `weight` down into the largest plate combo that doesn't
            // exceed it. Floor semantics — if there's a remainder smaller than
            // 1.25 it's dropped (no fractional plate available).
            const breakdownPlatesFloor = (weight) => {
                const plates = {};
                let remaining = weight;
                for (const plate of availablePlates) {
                    const count = Math.floor(remaining / plate);
                    if (count > 0) {
                        plates[plate] = count;
                        remaining = parseFloat((remaining - count * plate).toFixed(2));
                    }
                }
                return plates;
            };

            const buildSet = (target) => {
                if (maxPin === null || target <= maxPin) {
                    const w = roundPinToAchievable(target);
                    return { overflow: false, pinWeight: w, totalWeight: w };
                }
                const excess = target - maxPin;
                const plates = breakdownPlatesFloor(excess);
                const plateTotal = Object.entries(plates)
                    .reduce((sum, [p, c]) => sum + parseFloat(p) * c, 0);
                return {
                    overflow: true,
                    pinWeight: maxPin,
                    plates,
                    totalWeight: parseFloat((maxPin + plateTotal).toFixed(2)),
                };
            };

            const topSet = buildSet(totalWeight);

            return { topSet };
        }

        // Which of a session's exercises start a plateau-buster cycle, judged
        // the moment the session is closed: by Submit Day, or by an
        // auto-submit that may run days later. Only sessions dated before it
        // count as precedent, so a session closed late is judged as of its
        // own date and never against one logged after it. Submission is not a
        // condition: a day that was logged and never submitted is still a
        // session that happened, and plateau busting reads the same history
        // the PR badges do (see getPreviousExerciseForPR).
        function getPlateauBusters(session, workoutHistory) {
            const sessionMs = new Date(session.date).getTime();
            const earlier = workoutHistory
                .filter(w => w !== session && new Date(w.date).getTime() < sessionMs)
                .sort((a, b) => new Date(b.date) - new Date(a.date));

            const findPreviousValidExercise = (exerciseId) => {
                for (const workout of earlier.slice(0, 5)) {
                    const exercise = workout.exercises.find(e => e.id === exerciseId);
                    if (exercise && exercise.reps && exercise.reps !== 'NA' &&
                        (exercise.type === 'bodyweight' || (exercise.weight && exercise.weight !== 'NA'))) {
                        return exercise;
                    }
                }
                return null;
            };

            const plateauBusters = [];
            session.exercises.forEach(exercise => {
                if ((exercise.type !== 'standard' && exercise.type !== 'bodyweight') || !exercise.reps || exercise.reps === 'NA') return;

                const reps = parseInt(exercise.reps, 10);
                if (isNaN(reps)) return;
                // No rep range, so nothing to fall below or fall short of.
                if (exercise.type === 'standard' && exercise.noRange === true) return;

                const startReps = exercise.type === 'standard'
                    ? parseInt(getStandardRepStart(exercise.id), 10) : 4;
                const topReps = exercise.type === 'standard'
                    ? getStandardRepRange(exercise.id).max : 6;

                if (reps < startReps) {
                    plateauBusters.push(exercise.id);
                    return;
                }
                if (reps >= topReps) return;

                const previousWorkoutWithPlateau = earlier.find(w => {
                    const ex = w.exercises.find(e => e.id === exercise.id);
                    return ex && ex.reps && ex.reps !== 'NA';
                });
                // Already in plateau-buster recovery, so no new cycle.
                if (previousWorkoutWithPlateau?.plateauBusters?.includes(exercise.id)) return;

                const previousExercise = findPreviousValidExercise(exercise.id);
                if (!previousExercise) return;
                const previousReps = parseInt(previousExercise.reps, 10) || 0;

                if (exercise.type === 'bodyweight') {
                    if (reps <= previousReps) plateauBusters.push(exercise.id);
                    return;
                }

                const currentWeight = parseFloat(exercise.weight) || 0;
                const previousWeight = parseFloat(previousExercise.weight) || 0;
                if (currentWeight <= previousWeight && reps <= previousReps) {
                    plateauBusters.push(exercise.id);
                }
            });
            return plateauBusters;
        }
