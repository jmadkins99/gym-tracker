// Josh's program, hard-coded: the movement names of each day in order. Cases
// check the app against these lists rather than against the app's own
// getDayMovements, so a roster bug can't make a case agree with itself.
// Change them by hand when the program changes.

const ANTERIOR = [
    'Chest Flies', 'Low to High Flies', 'High to Low Flies', 'Chest Press',
    'Tricep Extensions', 'Lateral Raises', 'Overhead Tricep Extensions',
    'Lu Raises', 'JM Press', 'Leg Extensions', 'Squats',
];
const POSTERIOR = [
    'Recline Curls', 'Preacher Curls', 'Supinations', 'Sagittal Pulldowns',
    'Frontal Pulldowns', 'Ab Crunches', 'Kelso Shrugs', 'Reverse Wrist Curls',
    'Wrist Curls', 'Calf Raises', 'Stiff Legged Deadlift',
];
const UPPER = [
    'Recline Curls', 'Preacher Curls', 'Tricep Extensions', 'Lateral Raises',
    'Overhead Tricep Extensions', 'Chest Flies', 'Low to High Flies', 'High to Low Flies',
    'Chest Press', 'Supinations', 'Wrist Curls', 'Sagittal Pulldowns', 'Frontal Pulldowns',
    'Ab Crunches', 'Kelso Shrugs', 'Reverse Wrist Curls', 'Lu Raises', 'JM Press',
];
const LEGS = ['Leg Extensions', 'Squats', 'Stiff Legged Deadlift', 'Calf Raises'];
const BY_DAY = { 'anterior-2': ANTERIOR, 'posterior-2': POSTERIOR, 'upper-2': UPPER };

module.exports = { ANTERIOR, POSTERIOR, UPPER, LEGS, BY_DAY };
