// A fake `firebase` for cases that drive the Firestore repo (createFirestoreRepo,
// migrateLocalToFirestore in js/storageRepo.js) without a network. Ported from
// public-gym-app's tests/lib/fakeFirestore.js (its PR #43, ticket #40).
//
//   await installFakeFirestore(page);   // before page.goto
//   // then, inside a page.evaluate probe:
//   const fake = makeFakeFirestore();
//   window.firebase = fake.firebase;
//   fake.stored.set('users/u/settings/exerciseConfig', config);
//
// installFakeFirestore defines `window.makeFakeFirestore` with
// evaluateOnNewDocument, so it survives reloads. It does not touch
// `window.firebase`; a probe swaps a fresh fake in for each run.
//
// The fake holds an in-memory cloud, `fake.stored`: a Map from a document's
// path ('users/u/workouts/w-a') to its data. It supports what the repo
// uses: `collection(name).doc(id)` (and nested `collection`), a document's
// `get`, `set` and `delete`, a collection's `get` and `orderBy` (direct
// children only, unordered), and `batch()` with `set`, `delete` and `commit`.
//
// Every call is recorded in `fake.calls`, oldest first, as
// `{ op, path, data }`. `op` is 'get' (a document read), 'list' (a collection
// read), 'set', 'delete' or 'commit'. A batch's writes are recorded as 'set'
// and 'delete' with `batch: true` when its commit is called, followed by the
// 'commit' itself.
//
// The fake accepts every write, so a case asserts what the cloud must keep
// as well as what it gains: no stray delete, no write over a doc it shares.
//
// A call takes effect when it is called, as Firestore applies a write to its
// local cache at once and a read sees the cloud as it was then. Only the
// returned promise is controlled, per op, by `fake.modes[op]`:
//   'resolve'  settles at once (the default)
//   'reject'   rejects at once with Error('offline'); a rejected write
//              (set, delete or a batch's commit) changes nothing
//   'hold'     stays pending; the call is pushed onto `fake.held` as
//              `{ op, path, release(), fail(err) }`. Releasing or failing a
//              call takes it off `fake.held`, so release them in any order
//              to make replies arrive late or out of order, or never release
//              one to fake an offline write that is never acknowledged.
//              Failing a held write puts back what its paths held before it,
//              except a path a later write has changed since.

function FAKE_FIRESTORE_JS() {
    window.makeFakeFirestore = () => {
        const stored = new Map();
        const calls = [];
        const held = [];
        const modes = { get: 'resolve', list: 'resolve', set: 'resolve', delete: 'resolve', commit: 'resolve' };
        const copy = (data) => (data === undefined ? undefined : JSON.parse(JSON.stringify(data)));

        // Applies `writes` and returns a function that undoes them. Each write
        // stamps its path with a new version, so an undo puts back only the
        // paths no later write has changed since: that later write stands.
        let version = 0;
        const versions = new Map();
        const apply = (writes) => {
            const before = new Map();
            writes.forEach((w) => {
                if (!before.has(w.path)) before.set(w.path, [stored.has(w.path), stored.get(w.path)]);
                if (w.op === 'set') stored.set(w.path, copy(w.data));
                else stored.delete(w.path);
                versions.set(w.path, ++version);
            });
            const after = new Map(Array.from(before.keys(), (path) => [path, versions.get(path)]));
            return () => before.forEach(([had, data], path) => {
                if (versions.get(path) !== after.get(path)) return;
                if (had) stored.set(path, data); else stored.delete(path);
                versions.set(path, ++version);
            });
        };

        // The promise for one call, settled as modes[op] says. `writes` (for
        // set, delete and commit) are applied unless the call is rejected.
        const reply = (op, path, value, writes = []) => {
            const mode = modes[op];
            if (mode === 'reject') return Promise.reject(new Error('offline'));
            if (mode !== 'hold' && mode !== 'resolve') {
                throw new Error('makeFakeFirestore: unknown mode for ' + op + ': ' + mode);
            }
            const undo = apply(writes);
            if (mode === 'resolve') return Promise.resolve(value);
            return new Promise((resolve, reject) => {
                const call = { op, path };
                const settle = () => { const i = held.indexOf(call); if (i !== -1) held.splice(i, 1); };
                call.release = () => { settle(); resolve(value); };
                call.fail = (err) => { settle(); undo(); reject(err || new Error('offline')); };
                held.push(call);
            });
        };
        const snapshot = (path) => {
            const data = copy(stored.get(path));
            return { exists: stored.has(path), id: path.split('/').pop(), data: () => copy(data) };
        };

        const makeDoc = (path) => ({
            path,
            get: () => { calls.push({ op: 'get', path }); return reply('get', path, snapshot(path)); },
            set: (data) => {
                calls.push({ op: 'set', path, data });
                return reply('set', path, undefined, [{ op: 'set', path, data }]);
            },
            delete: () => {
                calls.push({ op: 'delete', path });
                return reply('delete', path, undefined, [{ op: 'delete', path }]);
            },
            collection: (name) => makeCol(path + '/' + name),
        });
        const makeCol = (path) => {
            const col = {
                path,
                doc: (id) => makeDoc(path + '/' + id),
                get: () => {
                    calls.push({ op: 'list', path });
                    const docs = Array.from(stored.keys())
                        .filter((k) => k.indexOf(path + '/') === 0 && k.slice(path.length + 1).indexOf('/') === -1)
                        .map(snapshot);
                    return reply('list', path, { docs, empty: docs.length === 0, size: docs.length });
                },
            };
            col.orderBy = () => col;
            return col;
        };
        const batch = () => {
            const ops = [];
            return {
                set: (ref, data) => { ops.push({ op: 'set', path: ref.path, data: copy(data) }); },
                delete: (ref) => { ops.push({ op: 'delete', path: ref.path }); },
                commit: () => {
                    ops.forEach((o) => { calls.push({ ...o, batch: true }); });
                    calls.push({ op: 'commit' });
                    return reply('commit', undefined, undefined, ops);
                },
            };
        };

        const db = { collection: (name) => makeCol(name), batch };
        return { firebase: { firestore: () => db }, stored, calls, held, modes };
    };
}

async function installFakeFirestore(page) {
    await page.evaluateOnNewDocument(FAKE_FIRESTORE_JS);
}

module.exports = { installFakeFirestore };
