// The runner's KIT_PRECOMPILE_SCRIPT (see test-kit.config.sh): compiles this
// app's JSX once per run into the folder the runner names, for the kit's
// server to serve. The compile itself is web-test-kit's.
const { precompileApp } = require('web-test-kit/lib/precompile');
const { PERSONAL_APP_ROOT } = require('./paths');

const out = process.argv[2];
if (!out) { console.error('usage: node lib/precompile.js <out dir>'); process.exit(2); }
const t = Date.now();
precompileApp(PERSONAL_APP_ROOT, out);
console.log(`Compiled the app's JSX once in ${Date.now() - t} ms.`);
