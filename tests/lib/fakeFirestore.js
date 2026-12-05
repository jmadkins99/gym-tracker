// A fake `firebase` for cases that drive the Firestore repo (createFirestoreRepo,
// migrateLocalToFirestore in js/storageRepo.js) without a network. Ported from
// public-gym-app's tests/lib/fakeFirestore.js (its PR #43, ticket #40).
//
//   await installFakeFirestore(page);   // before page.goto
//   // then, inside a page.evaluate probe:
//   const fake = useFreshFakeFirestore();   // also window.__fake and window.firebase
//   fake.stored.set('users/u/settings/exerciseConfig', config);
//
// installFakeFirestore defines `window.makeFakeFirestore` with
// evaluateOnNewDocument, so it survives reloads. It does not touch
// `window.firebase`; a probe calls `useFreshFakeFirestore()` for each run.
//
// The fake holds an in-memory cloud, `fake.stored`: a Map from a document's
// path ('users/u/workouts/w-a') to its data. It supports what the repo
// uses: `collection(name).doc(id)` (and nested `collection`), a document's
// `get`, `set` and `delete`, a collection's `get` (direct children only),
// and `batch()` with `set`, `delete` and `commit`.
//
// Merge sets: `doc.set(data, { merge: true })` (and `batch.set(ref, data,
// { merge: true })`) keeps the fields of the stored document that `data` does
// not name, replacing only the ones it does; with no stored document it
// writes `data` whole. A set without `merge` replaces the document. The
// recorded call carries `merge: true` and the `data` as passed, not as merged.
//
// Queries: `orderBy(field, 'asc' | 'desc')` really sorts a collection's
// documents by that field (ascending by default; documents lacking the field
// sort first ascending) and `limit(n)` keeps the first n after sorting. Both
// chain in either order, each returning a new query with `get`; a collection
// read through one is recorded as a 'list' like a plain `get`. Without
// `orderBy` the documents come back in the order they were stored.
//
// Every call is recorded in `fake.calls`, oldest first, as
// `{ op, path, data }` (plus `merge: true` on a merge set). `op` is 'get' (a document read), 'list' (a collection
// read), 'set', 'delete' or 'commit'. A batch's writes are recorded as 'set'
// and 'delete' with `batch: true` when its commit is called, followed by the
// 'commit' itself. A write's `data` is the object the caller passed, not a
// copy, so an `undefined` field (which Firestore rejects) stays visible to a
// case; only the stored cloud holds a JSON copy.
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
                if (w.op === 'set') {
                    const merged = w.merge && stored.has(w.path)
                        ? Object.assign({}, stored.get(w.path), copy(w.data))
                        : copy(w.data);
                    stored.set(w.path, merged);
                }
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
            set: (data, opts) => {
                const merge = !!(opts && opts.merge);
                calls.push(merge ? { op: 'set', path, data, merge } : { op: 'set', path, data });
                return reply('set', path, undefined, [{ op: 'set', path, data, merge }]);
            },
            delete: () => {
                calls.push({ op: 'delete', path });
                return reply('delete', path, undefined, [{ op: 'delete', path }]);
            },
            collection: (name) => makeCol(path + '/' + name),
        });
        // A readable query over a collection: `get` lists it, sorted by
        // `field` (`dir` 'asc' or 'desc') and cut to the first `n` if set.
        const makeQuery = (path, field, dir, n) => ({
            path,
            orderBy: (f, d) => makeQuery(path, f, d === 'desc' ? 'desc' : 'asc', n),
            limit: (count) => makeQuery(path, field, dir, count),
            get: () => {
                calls.push({ op: 'list', path });
                let docs = Array.from(stored.keys())
                    .filter((k) => k.indexOf(path + '/') === 0 && k.slice(path.length + 1).indexOf('/') === -1);
                if (field) {
                    const key = (k) => stored.get(k)[field];
                    const cmp = (a, b) => (a === b ? 0 : a === undefined ? -1 : b === undefined ? 1 : a < b ? -1 : a > b ? 1 : 0);
                    docs = docs.map((k, i) => [k, i]).sort((a, b) => (dir === 'desc' ? -1 : 1) * cmp(key(a[0]), key(b[0])) || a[1] - b[1]).map((x) => x[0]);
                }
                if (n !== undefined) docs = docs.slice(0, n);
                const snaps = docs.map(snapshot);
                return reply('list', path, { docs: snaps, empty: snaps.length === 0, size: snaps.length });
            },
        });
        const makeCol = (path) => Object.assign(makeQuery(path), { doc: (id) => makeDoc(path + '/' + id) });
        const batch = () => {
            const ops = [];
            return {
                set: (ref, data, opts) => { ops.push({ op: 'set', path: ref.path, data, merge: !!(opts && opts.merge) }); },
                delete: (ref) => { ops.push({ op: 'delete', path: ref.path }); },
                commit: () => {
                    ops.forEach((o) => {
                        const { merge, ...rest } = o;
                        calls.push(merge ? { ...rest, merge, batch: true } : { ...rest, batch: true });
                    });
                    calls.push({ op: 'commit' });
                    return reply('commit', undefined, undefined, ops);
                },
            };
        };

        const db = { collection: (name) => makeCol(name), batch };
        return { firebase: { firestore: () => db }, stored, calls, held, modes };
    };
    // Installs a fresh fake as `window.firebase` and as `window.__fake`, and
    // returns it. Every cloud case starts a run with this.
    window.useFreshFakeFirestore = () => {
        window.__fake = window.makeFakeFirestore();
        window.firebase = window.__fake.firebase;
        return window.__fake;
    };
}

async function installFakeFirestore(page) {
    await page.evaluateOnNewDocument(FAKE_FIRESTORE_JS);
}

module.exports = { installFakeFirestore };
