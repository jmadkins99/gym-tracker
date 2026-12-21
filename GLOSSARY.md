# Gym Tracker

Josh's personal workout tracker for one fixed program, logged one session at a time.

## Language

### The two apps

**Personal app**:
This app: Josh's own tracker, hardcoded to his program.
_Avoid_: Private app, main app

**Public app**:
public-gym-app: the tracker Josh's clients use, each on their own program.
_Avoid_: Client app

**Port**:
Bringing a change from the personal app into the public app as the same feature, not necessarily the same code.
_Avoid_: Sync (that is Firebase sync), copy

### Program

**Program**:
The set of days and the movements on each that the app currently trains. Earlier programs (Upper/Lower, the Aug 2026 Anterior/Posterior, Full Body) live on only in History.
_Avoid_: Routine (fine in conversation, but not as a name for the thing in the app)

**Split**:
How the program divides its movements across days, e.g. Full Body (one day) or Anterior/Posterior/Upper (three).

**Day**:
One named group of movements in the program, in its own order; each session trains exactly one day. A movement can be on more than one day and is still one movement: its history, Rep target, PR streak and settings are shared across every day it is on.
_Avoid_: Day type, workout type

**Anterior day / Posterior day**:
The two leg-bearing days of the Dec 2026 program (Anterior and Posterior since Nov 2026). The names are labels only, not an anatomical rule: which movements belong on each is whatever the program lists (curls, Wrist Curls and Ab Crunches are Posterior).
_Avoid_: Front/back day, push/pull day

**Upper day**:
The third day of the Dec 2026 program: every Anterior and Posterior movement except the four leg movements (Leg Extensions, Squats, Stiff Legged Deadlift, Calf Raises), interleaved in an order of its own. Not the Upper day of the old Upper/Lower program, which lives on only in History under the same label.
_Avoid_: Upper body day, arms day

**Schedule**:
Which day the app opens on for each weekday: Monday and Wednesday Anterior, Tuesday and Thursday Posterior, Friday to Sunday Upper. It follows the calendar, not the last session, so a skipped day does not shift the rest of the week.
_Avoid_: Rotation, alternation

**Week**:
A training week, Monday to Sunday, counted from the week of the first session ever logged: "Week 14" is the fourteenth such week, whether or not every week in between had a session. A jump of seven calendar days, as in History, is "7 days", not a Week.
_Avoid_: Calendar week (for the header's count)

**Calendar day**:
A date on Josh's own clock. A workout logged at 18:00 on Monday belongs to Monday, even though its saved timestamp already reads Tuesday in UTC.
_Avoid_: UTC date, day key, and "day" on its own (a Day is a program day)

**Active day**:
The day whose cards the main screen shows right now: by default the one the Schedule gives for today's weekday, or a day picked by hand in Settings. It is fixed for the rest of the date once anything has been logged.
_Avoid_: Next day, selected day

**Exercise settings**:
The sheet for one exercise that a swipe down on its card pulls down from above. Settings, on its own, means the whole app's settings.
_Avoid_: Quick edit, settings window

### History

**History card**:
One calendar date in History, showing that date's sessions, or "No workout" on a rest day. History runs one card per date, from the date of the first session ever logged through today. A date can hold more than one session (a LOG after Submit Day starts a second), and its card shows them all stacked, oldest first.
_Avoid_: Day card (a Day is a program day, not a date)

**Rest day**:
A date with no session.
_Avoid_: Off day, empty day

### Sessions

**Open session**:
A session not yet submitted. A LOG on the same calendar day and day joins it.
_Avoid_: Unsubmitted workout, in-progress day

**Submit Day**:
The tap that closes today's open session and shows its Day Breakdown.
_Avoid_: Complete Day, finish

**Auto-submit**:
The app closing an open session on its own, the next time it is opened, once the session's calendar day has passed or 8 hours have gone by since its last LOG. It counts as if Submit Day had been tapped then: the session keeps its own date, and nothing on screen says it happened.
_Avoid_: Auto-close, timeout

### Progression

**PR increment**:
How much weight an exercise's suggestion goes up by once the top of its rep range is reached. On a two-sided plate machine a step that can't be split onto real plates is doubled. At 0 the suggestion never goes up: the exercise has no rep range, and its reps are typed in.
_Avoid_: Step, bump size

**Rep range**:
The reps an exercise is trained between, from its min to its max. Reaching the max earns the PR increment next time.

**Rep target**:
The reps to aim for this session: last session's reps plus one, at the same weight. After the top of the rep range is reached, the weight goes up by the PR increment and the target drops to the range's min; with no history, it is the range's min. An exercise with no rep range has no top to reach, so its target is always last session's reps plus one.
_Avoid_: Goal reps, rep goal

**Failed set**:
A set logged one rep below its rep range's min: where the set died, not a target. It can never be a PR. An exercise with no rep range has no failed sets.

**PR**:
A session that beats the one before it on the same exercise: more weight, or the same weight for more reps.
