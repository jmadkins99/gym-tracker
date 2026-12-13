// Self-test of lib/precompile.js and the server's use of it (run by
// check-runner.sh, which CI's guardrails job runs, and by the guardrails job itself). Plain node, no Chrome:
// the compiled app is judged by what the server hands out.

const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const { PERSONAL_APP_ROOT } = require('./lib/paths');

let failed = 0;
const ok = (m) => console.log('  ok   - ' + m);
const bad = (m) => { console.log('  FAIL - ' + m); failed = 1; };
const check = (cond, m) => (cond ? ok(m) : bad(m));

function get(url) {
    return new Promise((resolve, reject) => {
        http.get(url, (res) => {
            const chunks = [];
            res.on('data', (c) => chunks.push(c));
            res.on('end', () => resolve({ status: res.statusCode, body: Buffer.concat(chunks).toString('utf8') }));
        }).on('error', reject);
    });
}

(async () => {
    const out = fs.mkdtempSync(path.join(os.tmpdir(), 'precompile-check-'));
    try {
        const { precompileApp } = require('./lib/precompile');
        const { start } = require('./lib/server');
        const html = fs.readFileSync(path.join(PERSONAL_APP_ROOT, 'index.html'), 'utf8');
        const srcs = [...html.matchAll(/<script type="text\/babel" src="([^"?]+)/g)].map((m) => m[1]);
        check(srcs.length > 10, `index.html lists its text/babel scripts (${srcs.length})`);

        precompileApp(PERSONAL_APP_ROOT, out);
        check(srcs.every((s) => fs.existsSync(path.join(out, 'files', s))), 'every text/babel script was compiled to a file');

        // With no compiled folder named, the server serves the app untouched.
        delete process.env.TEST_COMPILED_DIR;
        let srv = await start({ root: PERSONAL_APP_ROOT });
        let page = (await get(srv.url + '/index.html')).body;
        check(page === html, 'without TEST_COMPILED_DIR index.html is served byte for byte');
        await srv.stop();

        process.env.TEST_COMPILED_DIR = out;
        srv = await start({ root: PERSONAL_APP_ROOT });
        page = (await get(srv.url + '/index.html')).body;
        check(!/text\/babel/.test(page.replace(/<!--[\s\S]*?-->/g, '')), 'compiled index.html has no text/babel script left');
        check(!/@babel\/standalone/.test(page.replace(/<!--[\s\S]*?-->/g, '')), 'compiled index.html no longer loads Babel');
        check(/unpkg\.com\/react@18/.test(page), 'compiled index.html still loads React from the CDN');
        for (const s of srcs.slice(0, 3)) {
            check(page.includes(`<script src="${s}`), `compiled index.html still loads ${s}, as a plain script`);
        }
        const app = await get(srv.url + '/js/components/App.jsx?v=1');
        check(app.status === 200 && !/<[A-Z][A-Za-z]+[ />]/.test(app.body.split('\n').slice(0, 5).join('\n')) && !/\bconst\b/.test(app.body),
            'App.jsx is served compiled (no JSX, no const: ES5 as Babel\'s defaults give)');
        const raw = fs.readFileSync(path.join(PERSONAL_APP_ROOT, 'js/components/App.jsx'), 'utf8');
        check(app.body !== raw, 'the served App.jsx differs from the source');
        await srv.stop();

        // Another root is never served from this app's compiled folder.
        const other = fs.mkdtempSync(path.join(os.tmpdir(), 'precompile-other-'));
        fs.writeFileSync(path.join(other, 'index.html'), html);
        fs.mkdirSync(path.join(other, 'js'));
        fs.writeFileSync(path.join(other, 'js/utils.js'), 'const X = 1;');
        srv = await start({ root: other });
        check((await get(srv.url + '/index.html')).body === html, 'a different root is served untouched');
        await srv.stop();
        fs.rmSync(other, { recursive: true, force: true });

        // A case that overrides flags needs the source (config.js is edited as
        // text), so it gets the page as it ships, Babel and all.
        srv = await start({ root: PERSONAL_APP_ROOT, flags: { GYMPIN_ENABLED: true } });
        check((await get(srv.url + '/index.html')).body === html, 'a case with flags is served the uncompiled app');
        await srv.stop();
    } catch (err) {
        bad('threw: ' + (err && err.stack || err));
    } finally {
        fs.rmSync(out, { recursive: true, force: true });
    }
    process.exit(failed);
})();
