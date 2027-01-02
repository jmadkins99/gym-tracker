// Who the Firestore rules let in, checked on the Firestore emulator with
// firebase/firestore.rules (`npm run test:rules` from tests/; needs Java 21+).
//
// For every kind of document either app saves, each account below tries to
// get, list, create, update and delete it through the emulator's REST API,
// which applies the rules as production does. An allowed request must answer
// 200 and a refused one 403, so a missing document or a broken request never
// counts as a refusal.

const assert = require('assert');
const fs = require('fs');
const path = require('path');

const HOST = process.env.FIRESTORE_EMULATOR_HOST;
if (!HOST) { console.error('FAIL: run this with `npm run test:rules` from tests/'); process.exit(1); }
const DOCS = `http://${HOST}/v1/projects/${process.env.GCLOUD_PROJECT}/databases/(default)/documents/`;

// The placeholder emails in firebase/firestore.rules.
const OWNER = 'owner@example.com';
const CLIENT = 'client@example.com';
const STRANGER = 'stranger@example.com';

// Where each app keeps an account's data (js/storageRepo.js in each repo),
// and the listed emails that may use it.
const APPS = [
    {
        name: 'gym-tracker', root: 'users', listed: [OWNER],
        docs: ['workouts/w1', 'settings/exerciseConfig', 'settings/meta',
            'weightLog/2026-01-05', 'settings/weightPlan', 'settings/weightMeta'],
    },
    {
        name: 'public-gym-app', root: 'publicUsers', listed: [OWNER, CLIENT],
        docs: ['workouts/w1', 'settings/exerciseConfig', 'settings/scheduleConfig',
            'settings/setupCompleted', 'settings/meta'],
    },
];

// own: the account's uid is the one the data is stored under.
const VISITORS = [
    { name: 'owner, own data', email: OWNER, own: true },
    { name: 'client, own data', email: CLIENT, own: true },
    { name: "owner, someone else's data", email: OWNER, own: false },
    { name: "client, someone else's data", email: CLIENT, own: false },
    { name: 'owner with an unverified email', email: OWNER, own: true, unverified: true },
    { name: 'client with an unverified email', email: CLIENT, own: true, unverified: true },
    { name: 'unlisted account, own data', email: STRANGER, own: true },
    { name: "unlisted account, someone else's data", email: STRANGER, own: false },
    { name: 'signed-out visitor', email: null },
];

const OPS = ['get', 'list', 'create', 'update', 'delete'];

// The emulator takes unsigned tokens, so a test can be any account.
const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
function tokenFor(uid, email, verified) {
    const now = Math.floor(Date.now() / 1000);
    const project = process.env.GCLOUD_PROJECT;
    return b64({ alg: 'none', typ: 'JWT' }) + '.' + b64({
        iss: 'https://securetoken.google.com/' + project, aud: project,
        iat: now, exp: now + 3600, auth_time: now, sub: uid, user_id: uid,
        email, email_verified: verified,
        firebase: { sign_in_provider: 'google.com', identities: { email: [email] } },
    }) + '.';
}

async function request(method, url, token, body) {
    const res = await fetch(DOCS + url, {
        method, body: body && JSON.stringify(body),
        headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}) },
        signal: AbortSignal.timeout(30000),
    });
    await res.text();
    return res.status;
}
const FIELDS = { fields: { savedBy: { stringValue: 'rules test' } } };
const attempt = (op, doc, token) => ({
    get: () => request('GET', doc, token),
    list: () => request('GET', doc.slice(0, doc.lastIndexOf('/')), token),
    create: () => request('PATCH', doc + '?currentDocument.exists=false', token, FIELDS),
    update: () => request('PATCH', doc + '?currentDocument.exists=true', token, FIELDS),
    delete: () => request('DELETE', doc, token),
})[op]();

const checks = [];
let nextUid = 0;

for (const app of APPS) for (const visitor of VISITORS) for (const doc of app.docs) for (const op of OPS) {
    const allowed = visitor.own === true && !visitor.unverified && app.listed.includes(visitor.email);
    // Each check has an account of its own, so none sees another's writes.
    const uid = 'uid-' + nextUid++;
    const target = `${app.root}/${uid}/${doc}`;
    const token = visitor.email && tokenFor(visitor.own ? uid : 'other-' + uid, visitor.email, !visitor.unverified);
    checks.push({
        name: `${app.name}: ${visitor.name}: ${op} ${doc}`,
        expected: allowed ? 200 : 403,
        run: async () => {
            // "owner" is the emulator's admin token, which skips the rules.
            if (op !== 'create') assert.strictEqual(await request('PATCH', target, 'owner', FIELDS), 200, 'seeding failed');
            return attempt(op, target, token);
        },
    });
}

// Nobody may list the accounts, or use a path neither app has.
for (const email of [OWNER, CLIENT]) {
    const token = tokenFor('uid-listed', email, true);
    for (const app of APPS) {
        checks.push({ name: `${app.name}: ${email} lists every account`, expected: 403, run: () => request('GET', app.root, token) });
    }
    checks.push({ name: `${email} writes outside both apps`, expected: 403, run: () => attempt('create', 'elsewhere/uid-listed', token) });
}

(async () => {
    // This repo is public: a real email must never replace a placeholder.
    const rules = fs.readFileSync(path.join(__dirname, '../../firebase/firestore.rules'), 'utf8');
    const real = (rules.match(/[^\s'"]+@[^\s'"]+/g) || []).filter((email) => !email.endsWith('@example.com'));
    assert.strictEqual(real.length, 0, 'firebase/firestore.rules holds an email that is not a placeholder');

    const failures = [];
    const queue = checks.slice();
    await Promise.all(Array.from({ length: 16 }, async () => {
        for (let c = queue.shift(); c; c = queue.shift()) {
            const status = await c.run();
            if (status !== c.expected) failures.push(`${c.name}: expected ${c.expected}, got ${status}`);
        }
    }));
    failures.forEach((f) => console.error('FAIL: ' + f));
    if (failures.length) { console.error(`${failures.length} of ${checks.length} checks failed.`); process.exit(1); }
    console.log(`PASS: all ${checks.length} Firestore rules checks.`);
})().catch((e) => { console.error('FAIL:', e.message); process.exit(1); });
