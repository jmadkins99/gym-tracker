// Example screens module for screens.js: a seeded history's deck and History.
// Run: node tests/tools/screens.js <out-dir> tests/tools/screens.example.js
// Exports a function so a copy outside the repo needs no require: screens.js
// passes in the lib helpers.

const daysAgo = (n) => { const d = new Date(); d.setDate(d.getDate() - n); d.setHours(9, 0, 0, 0); return d.toISOString(); };

module.exports = ({ workoutEntry }) => ({
    seed: {
        workoutHistory: [workoutEntry({ date: daysAgo(3), day: 'anterior-2',
            exercises: [{ id: 'chest-flies', name: 'Chest Flies', weight: '80', reps: '7' }] })],
    },
    screens: [
        { name: 'deck' },
        { name: 'card-revealed', run: (page, h) => h.deck.revealCard(page) },
        { name: 'history', run: async (page, h) => { await h.reload(); await h.deck.bottomNav(page, 'History'); } },
    ],
});
