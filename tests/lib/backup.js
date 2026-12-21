// Backup helpers shared by the cases that move a config or history through
// Settings' Export and Import.

const { tap, waitFor } = require('./browser');
const { eq } = require('web-test-kit/lib/assert');

// Feeds a backup object to the real file input in Settings, the way picking a
// file does, and waits for the import to land (Settings closes).
async function importBackup(page, backup) {
    await tap(page, '.settings-btn');
    await waitFor(page, 'the Settings modal to open',
        () => !!document.querySelector('.modal .modal-title'));
    const fed = await page.evaluate((json) => {
        const input = document.querySelector('input.file-input');
        if (!input) return 'no file input';
        const dt = new DataTransfer();
        dt.items.add(new File([json], 'gym-tracker-backup.json', { type: 'application/json' }));
        input.files = dt.files;
        input.dispatchEvent(new Event('change', { bubbles: true }));
        return 'ok';
    }, JSON.stringify(backup));
    eq(fed, 'ok', 'fed the backup to the Settings file input');
    await waitFor(page, 'the import to land and close Settings', () => !document.querySelector('.modal'));
}

// Presses Settings' Export and returns the backup it would download, parsed.
// The download is a Blob behind URL.createObjectURL, so it is read there.
async function exportBackup(page) {
    await page.evaluate(() => {
        window.__exported = null;
        const make = URL.createObjectURL.bind(URL);
        URL.createObjectURL = (blob) => {
            blob.text().then((t) => { window.__exported = t; });
            return make(blob);
        };
    });
    await tap(page, '.settings-btn');
    await tap(page, '.modal-btn', { text: /Export/ });
    await waitFor(page, 'the export to be captured', () => window.__exported !== null);
    const text = await page.evaluate(() => window.__exported);
    await tap(page, '.modal-btn', { text: 'Close' });
    await waitFor(page, 'Settings to close', () => !document.querySelector('.modal'));
    return JSON.parse(text);
}

module.exports = { importBackup, exportBackup };
