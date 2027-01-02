// Writes firestore.live.rules: firestore.rules with each placeholder email
// replaced by the real one from allowlist.private.json. Both of those files
// are ignored by Git. It only writes the file; it never deploys.
// Usage and the private file's format: README.md in this folder.
const fs = require('fs');
const path = require('path');

const file = (name) => path.join(__dirname, name);
const fail = (why) => { console.error('fill-rules: ' + why); process.exit(1); };

// Removed first, so a failed run leaves no older rules to deploy.
fs.rmSync(file('firestore.live.rules'), { force: true });

if (!fs.existsSync(file('allowlist.private.json'))) fail('allowlist.private.json is missing (see README.md)');
const allowlist = JSON.parse(fs.readFileSync(file('allowlist.private.json'), 'utf8'));

const rules = fs.readFileSync(file('firestore.rules'), 'utf8').replace(/[^\s'"]+@example\.com/g, (placeholder) => {
    const email = allowlist[placeholder];
    // Checked because it lands inside a quoted string in the rules.
    if (!/^[^\s'"\\@]+@[^\s'"\\@]+$/.test(email || '')) fail('no usable email for ' + placeholder);
    if (email.endsWith('@example.com')) fail(placeholder + ' still has a placeholder email');
    return email;
});
fs.writeFileSync(file('firestore.live.rules'), rules);
console.log('Wrote firestore.live.rules. Nothing was deployed.');
