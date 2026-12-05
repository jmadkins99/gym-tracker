// Compiles the app's JSX once per run, so a page load in a case does not.
//
// index.html loads its own scripts as <script type="text/babel" src=...>, and
// @babel/standalone (3 MB to parse, then every file fetched, compiled and run)
// does that work again on every page load of every case. run.sh calls
// `node lib/precompile.js` once before the cases start; the cases' servers
// (lib/server.js, told where by TEST_COMPILED_DIR) then serve the compiled
// files and an index.html that loads them as plain scripts. Only what the tests
// load changes: the app on disk, and so as deployed, is untouched.
//
// The compile uses what @babel/standalone itself applies to a text/babel tag
// (presets react + env, the three plugins, no browser targets), so the code the
// page runs is the code the in-browser compile would have produced.

const fs = require('fs');
const path = require('path');

const BABEL_TAG = /<script type="text\/babel" src="([^"?]+)(\?[^"]*)?"><\/script>/g;
const BABEL_LIB_TAG = /[ \t]*<script src="https:\/\/unpkg\.com\/@babel\/standalone@7\/babel\.min\.js"><\/script>\r?\n?/;

function babelScripts(html) {
    return [...html.matchAll(BABEL_TAG)].map((m) => m[1]);
}

// The page as the server hands it out when compiled: the same scripts in the
// same order, as plain scripts, with the Babel library no longer loaded.
function compiledHtml(html) {
    return html.replace(BABEL_TAG, (_, src, query) => `<script src="${src}${query || ''}"></script>`)
        .replace(BABEL_LIB_TAG, '');
}

function precompileApp(root, outDir) {
    const Babel = require(path.join(__dirname, '..', 'node_modules', '@babel/standalone'));
    const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
    const srcs = babelScripts(html);
    if (srcs.length === 0) throw new Error('precompile: no text/babel scripts in ' + path.join(root, 'index.html'));
    for (const src of srcs) {
        const code = Babel.transform(fs.readFileSync(path.join(root, src), 'utf8'), {
            filename: src,
            presets: ['react', 'env'],
            plugins: ['transform-class-properties', 'transform-object-rest-spread', 'transform-flow-strip-types'],
            sourceMaps: false,
        }).code;
        const dest = path.join(outDir, 'files', src);
        fs.mkdirSync(path.dirname(dest), { recursive: true });
        fs.writeFileSync(dest, code);
    }
    // Written last: the server treats the folder as usable only once it is there.
    fs.writeFileSync(path.join(outDir, 'manifest.json'), JSON.stringify({ root: path.resolve(root), scripts: srcs }));
}

// What the server needs from a compiled folder for this root, or null when the
// folder is missing, unfinished or was built for another root.
function loadCompiled(dir, root) {
    if (!dir) return null;
    try {
        const manifest = JSON.parse(fs.readFileSync(path.join(dir, 'manifest.json'), 'utf8'));
        if (manifest.root !== path.resolve(root)) return null;
        return { dir: path.join(dir, 'files'), scripts: new Set(manifest.scripts) };
    } catch (_) {
        return null;
    }
}

module.exports = { precompileApp, loadCompiled, compiledHtml };

if (require.main === module) {
    const { PERSONAL_APP_ROOT } = require('./paths');
    const out = process.argv[2];
    if (!out) { console.error('usage: node lib/precompile.js <out dir>'); process.exit(2); }
    const t = Date.now();
    precompileApp(PERSONAL_APP_ROOT, out);
    console.log(`Compiled the app's JSX once in ${Date.now() - t} ms.`);
}
