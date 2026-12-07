// Security regression tests for the local server. Run: npm test   (Node >= 22.5, no dependencies)
// Each test talks to a real server process started on a random port with a temporary data folder.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import { fileURLToPath } from 'node:url';

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const DATA = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'ahdcomic-test-'))); // real path: the server reports resolved locations
const SIBLING = path.join(ROOT, 'models-sibling-test');
let proc, PORT, TOKEN = '';
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64'); // a 1×1 image

const freePort = () => new Promise((ok) => { const s = net.createServer(); s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => ok(p)); }); });
// Raw request: the path is sent exactly as given (no client-side normalisation), headers are fully controlled.
const raw = (pathname, { method = 'GET', headers = {}, body, host = '127.0.0.1', port } = {}) => new Promise((ok, bad) => {
  const req = http.request({ host, port: port || PORT, path: pathname, method, headers: clean({ host: `localhost:${PORT}`, 'x-ahd-token': TOKEN, ...headers }) }, (res) => {
    const chunks = []; res.on('data', (c) => chunks.push(c)); res.on('end', () => ok({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks) }));
  });
  req.on('error', bad); if (body !== undefined) req.write(body); req.end();
});
// A header set to null is left out (used to send a request without the session token).
const clean = (h) => Object.fromEntries(Object.entries(h).filter(([, v]) => v !== null && v !== ''));
const json = (r) => JSON.parse(r.body.toString('utf8'));
const post = (pathname, obj, headers = {}) => raw(pathname, { method: 'POST', body: typeof obj === 'string' || Buffer.isBuffer(obj) ? obj : JSON.stringify(obj), headers });

before(async () => {
  PORT = await freePort();
  // Hostile environment on purpose: these variables must NOT be able to open the server to the network or enable a login mode.
  proc = spawn(process.execPath, ['server.js'], { cwd: ROOT, env: { ...process.env, PORT: String(PORT), AHD_DATA: DATA, AHD_BIND: '0.0.0.0', HOST: '0.0.0.0', AHD_HOST: 'evil.example', AHD_PASSWORD: 'x' }, stdio: ['ignore', 'pipe', 'pipe'] });
  await new Promise((ok, bad) => { proc.stdout.on('data', (d) => { if (String(d).includes('http://')) ok(); }); proc.on('exit', (c) => bad(new Error('server exited ' + c))); setTimeout(() => bad(new Error('server did not start')), 15000); });
  try { TOKEN = fs.readFileSync(path.join(DATA, '.session-token'), 'utf8').trim(); } catch { TOKEN = ''; } // the secret only the user who started the server can read
  fs.mkdirSync(SIBLING, { recursive: true }); fs.writeFileSync(path.join(SIBLING, 'secret.txt'), 'SIBLING-SECRET');
});
after(() => { if (proc) proc.kill(); fs.rmSync(DATA, { recursive: true, force: true }); fs.rmSync(SIBLING, { recursive: true, force: true }); });

test('listens on 127.0.0.1 only, regardless of environment variables', async () => {
  assert.equal((await raw('/api/info')).status, 200);
  const addrs = Object.values(os.networkInterfaces()).flat().filter((a) => a && !a.internal && a.family === 'IPv4').map((a) => a.address);
  for (const a of addrs) {
    const reached = await new Promise((ok) => { const s = net.connect({ host: a, port: PORT, timeout: 1500 }); s.on('connect', () => { s.destroy(); ok(true); }); s.on('error', () => ok(false)); s.on('timeout', () => { s.destroy(); ok(false); }); });
    assert.equal(reached, false, `must not accept connections on ${a}`);
  }
  assert.deepEqual(json(await raw('/api/info')), { mac: process.platform === 'darwin' });
});

test('rejects foreign Host headers (DNS rebinding)', async () => {
  for (const h of ['evil.example', 'evil.example:' + PORT, 'localhost.evil.example:' + PORT, '0.0.0.0:' + PORT, 'localhost', 'localhost:1', '127.0.0.1:' + (PORT + 1), '[::1]:' + PORT]) {
    assert.equal((await raw('/api/info', { headers: { host: h } })).status, 403, `Host: ${h}`);
  }
  for (const h of ['localhost:' + PORT, '127.0.0.1:' + PORT]) assert.equal((await raw('/api/info', { headers: { host: h } })).status, 200, `Host: ${h}`);
  // No Host header at all (raw socket, HTTP/1.0 and HTTP/1.1) and an empty one.
  const bare = (text) => new Promise((ok) => { const s = net.connect(PORT, '127.0.0.1', () => s.write(text)); let buf = ''; s.on('data', (d) => { buf += d; }); s.on('close', () => ok(buf)); s.on('error', () => ok(buf)); setTimeout(() => { s.destroy(); ok(buf); }, 3000); });
  for (const reqText of ['GET /api/info HTTP/1.0\r\n\r\n', 'GET /api/info HTTP/1.1\r\nConnection: close\r\n\r\n', 'GET /api/info HTTP/1.1\r\nHost: \r\nConnection: close\r\n\r\n']) {
    const status = Number(((await bare(reqText)).match(/^HTTP\/1\.[01] (\d+)/) || [])[1]);
    assert.ok(status === 403 || status === 400, `no/empty Host must be refused, got ${status}`);
  }
});

test('rejects cross-site requests (Origin and Sec-Fetch-Site)', async () => {
  const good = `http://localhost:${PORT}`;
  assert.equal((await raw('/api/keys', { headers: { origin: good } })).status, 200);
  for (const o of ['https://evil.example', 'null', 'not a url', `http://localhost:${PORT + 1}`, `https://localhost:${PORT}`, `http://localhost.evil.example:${PORT}`]) {
    assert.equal((await raw('/api/keys', { headers: { origin: o } })).status, 403, 'GET ' + o);
    assert.equal((await post('/api/key', { id: 'deepl', key: 'k' }, { origin: o })).status, 403, 'POST ' + o);
  }
  for (const s of ['cross-site', 'same-site']) assert.equal((await raw('/api/keys', { headers: { 'sec-fetch-site': s } })).status, 403, s);
  for (const s of ['same-origin', 'none']) assert.equal((await raw('/api/keys', { headers: { 'sec-fetch-site': s } })).status, 200, s);
  assert.equal(json(await raw('/api/keys')).ids.length, 0, 'no rejected request may have stored a key');
});

test('only GET, HEAD and POST are accepted', async () => {
  for (const m of ['PUT', 'DELETE', 'PATCH', 'OPTIONS']) assert.equal((await raw('/api/keys', { method: m })).status, 405, m);
});

test('security headers and CSP', async () => {
  const r = await raw('/');
  assert.equal(r.status, 200);
  assert.equal(r.headers['x-content-type-options'], 'nosniff');
  assert.equal(r.headers['x-frame-options'], 'DENY');
  assert.equal(r.headers['cross-origin-resource-policy'], 'same-origin');
  assert.equal(r.headers['referrer-policy'], 'no-referrer');
  const csp = r.headers['content-security-policy'] || '';
  for (const part of ["default-src 'self'", "connect-src 'self'", "object-src 'none'", "frame-ancestors 'none'", "base-uri 'none'"]) assert.ok(csp.includes(part), part);
  assert.ok(!/script-src[^;]*'unsafe-inline'/.test(csp), 'no inline scripts');
  assert.ok(!/script-src[^;]*'unsafe-eval'/.test(csp), "no 'unsafe-eval'");
  assert.equal(r.headers['access-control-allow-origin'], undefined, 'no CORS grant');
  assert.equal((await raw('/api/info')).headers['access-control-allow-origin'], undefined);
});

test('path traversal is blocked for static files and mounts', async () => {
  const leaks = (r) => r.status === 200 && (r.body.includes('SIBLING-SECRET') || r.body.includes('"onnxruntime-web"') || r.body.includes('createServer'));
  const paths = ['/../server.js', '/..%2fserver.js', '/%2e%2e/server.js', '/%2e%2e%2fpackage.json', '/..%5cserver.js', '/models/../server.js', '/models/..%2fserver.js',
    '/models/%2e%2e%2fserver.js', '/models/..%2fmodels-sibling-test/secret.txt', '/models/%2e%2e/models-sibling-test/secret.txt', '/ort/..%2f..%2f..%2fpackage.json',
    '/models/%00', '/index.html%00.js', '/models/..%2f..%2f..%2f..%2f..%2f..%2fetc/passwd', '//etc/passwd', '/%2fetc%2fpasswd'];
  for (const p of paths) { const r = await raw(p); assert.ok(!leaks(r), p + ' leaked a file outside its root'); assert.ok(!r.body.includes('root:'), p); }
  assert.notEqual((await raw('/%E0%A4%A')).status, 500, 'malformed escape must not crash the handler');
  assert.equal((await raw('/models/')).status, 404, 'directories are not served');
});

test('removed features are gone from the server', async () => {
  for (const p of ['/login', '/admin', '/al.html', '/api/login', '/api/logout', '/api/password', '/api/admin/users', '/api/dex/chapter?id=x', '/api/dex/title?id=x', '/api/dex/page?id=x&i=0',
    '/api/grab?u=https%3A%2F%2Fexample.com%2Fa.jpg', '/api/grabpage?u=https%3A%2F%2Fexample.com%2F']) {
    assert.equal((await raw(p)).status, 404, p); assert.equal((await post(p, {})).status, 404, 'POST ' + p);
  }
  const src = fs.readFileSync(path.join(ROOT, 'server.js'), 'utf8') + fs.readFileSync(path.join(ROOT, 'public/app.js'), 'utf8') + fs.readFileSync(path.join(ROOT, 'public/index.html'), 'utf8');
  for (const w of ['mangadex', '/api/grab', '/api/dex', 'bookmarklet', 'AHD_PASSWORD', 'AHD_BIND', 'AHD_HOST', 'scrypt', 'set-cookie']) assert.ok(!src.toLowerCase().includes(w.toLowerCase()), 'source still mentions ' + w);
});

test('API keys: stored with owner-only permissions, never returned, never echoed', async () => {
  const SECRET = 'sk-test-' + 'A1b2C3d4E5f6G7h8';
  assert.equal((await post('/api/key', { id: 'https://api.example.test/v1', key: SECRET })).status, 200);
  const ids = json(await raw('/api/keys')).ids;
  assert.deepEqual(ids, ['https://api.example.test/v1']);
  for (const p of ['/api/keys', '/api/info', '/api/projects', '/', '/app.js']) assert.ok(!(await raw(p)).body.includes(SECRET), p + ' must not contain the key');
  if (process.platform !== 'win32') assert.equal(fs.statSync(path.join(DATA, 'ahdcomic.db')).mode & 0o777, 0o600);
  assert.equal((await post('/api/key', { id: 'x', key: { a: 1 } })).status, 400);
  assert.equal((await post('/api/key', { id: ['x'], key: 'k' })).status, 400);
  assert.equal((await post('/api/key', { id: 'https://api.example.test/v1', key: '' })).status, 200);
  assert.deepEqual(json(await raw('/api/keys')).ids, []);
});

test('SQL injection strings are stored and compared as data', async () => {
  const evil = "x'); DROP TABLE tr_cache; --", evil2 = '" OR 1=1 --';
  assert.equal((await post('/api/cache/put', { provider: evil, lang: evil2, pairs: [[evil, evil2], ['plain', 'düz']] })).status, 200);
  assert.deepEqual(json(await post('/api/cache/get', { provider: evil, lang: evil2, texts: [evil, 'plain', 'missing'] })).hits, [evil2, 'düz', null]);
  assert.deepEqual(json(await post('/api/cache/get', { provider: 'other', lang: evil2, texts: [evil] })).hits, [null]);
  assert.equal((await post('/api/key', { id: "a' OR '1'='1", key: 'k' })).status, 200);
  assert.deepEqual(json(await raw('/api/keys')).ids, ["a' OR '1'='1"]);
  await post('/api/key', { id: "a' OR '1'='1", key: '' });
});

test('malformed and oversized bodies are rejected without crashing', async () => {
  for (const b of ['{', 'null', '[]', '"x"', '{"texts":"notarray"}', '{"pairs":[1,2]}']) {
    for (const p of ['/api/cache/get', '/api/cache/put', '/api/key']) { const r = await post(p, b); assert.ok(r.status === 400 || r.status === 500, `${p} ${b} -> ${r.status}`); }
  }
  const big = await post('/api/cache/get', Buffer.alloc(6 * 1024 * 1024, 0x61)).catch((e) => ({ status: 'closed:' + e.code }));
  assert.ok(big.status === 413 || big.status === 500 || String(big.status).startsWith('closed'), 'oversized JSON body must be refused, got ' + big.status);
  assert.equal((await raw('/api/info')).status, 200, 'server still alive');
});

test('saved files stay inside the data folder', async () => {
  const names = ['../../escape', '..', '/etc/passwd', 'a/../../b', '.hidden', 'C:\\x', 'ok name'];
  for (const n of names) {
    const r = await post(`/api/save?project=${encodeURIComponent(n)}&name=${encodeURIComponent(n + '.jpg')}`, PNG);
    assert.ok(r.status === 200 || r.status === 400, n + ' -> ' + r.status); // a name that is nothing but dots is refused
    if (r.status === 200) { const out = json(r); assert.ok(path.resolve(out.file).startsWith(path.join(DATA, 'output') + path.sep), n + ' -> ' + out.file); }
    const pr = await post(`/api/project/put?project=${encodeURIComponent(n)}&name=state.json`, Buffer.from('{}'));
    assert.equal(pr.status, 200, n);
    assert.equal((await post(`/api/project/put?project=ok&name=${encodeURIComponent(n)}`, Buffer.from('{}'))).status, 400, 'file name ' + n);
  }
  const walk = (d) => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(d, e.name)) : [path.join(d, e.name)]));
  for (const f of walk(DATA)) assert.ok(f.startsWith(DATA + path.sep), f);
  assert.ok(!fs.existsSync(path.join(path.dirname(DATA), 'escape')), 'nothing written outside the data folder');
  assert.equal((await post('/api/project/delete?project=' + encodeURIComponent('../../'), '')).status, 200);
  assert.ok(fs.existsSync(DATA), 'traversal in delete must not remove parent folders');
});

test('image endpoint refuses non-image files; listing needs an existing folder', async () => {
  assert.equal((await raw('/api/file?path=' + encodeURIComponent(path.join(ROOT, 'server.js')))).status, 400);
  assert.equal((await raw('/api/file?path=' + encodeURIComponent('/etc/passwd'))).status, 400);
  const r = await raw('/api/list?dir=' + encodeURIComponent(path.join(DATA, 'does-not-exist')));
  assert.equal(r.status, 500);
});

test('image endpoint checks the content, not only the name (links and renamed files)', async () => {
  const dir = path.join(DATA, 'pages'); fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'secret.txt'), 'PRIVATE-NOTES');
  fs.symlinkSync(path.join(dir, 'secret.txt'), path.join(dir, 'link.png'));       // a link named like an image
  fs.writeFileSync(path.join(dir, 'renamed.jpg'), '<script>alert(1)</script>');     // text named like an image
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64');
  fs.writeFileSync(path.join(dir, 'real.png'), png);
  for (const f of ['link.png', 'renamed.jpg']) {
    const r = await raw('/api/file?path=' + encodeURIComponent(path.join(dir, f)));
    assert.equal(r.status, 400, f); assert.ok(!r.body.includes('PRIVATE-NOTES') && !r.body.includes('<script>'), f);
  }
  const ok = await raw('/api/file?path=' + encodeURIComponent(path.join(dir, 'real.png')));
  assert.equal(ok.status, 200); assert.equal(ok.headers['content-type'], 'image/png'); assert.ok(ok.body.equals(png));
  assert.equal((await raw('/api/file?path=' + encodeURIComponent(dir + '.png'))).status, 500); // does not exist
});

test('translation proxy: no key, no call; only http(s) targets', async () => {
  assert.equal((await post('/api/llm/chat/completions', {}, { 'x-base-url': 'https://api.example.test/v1' })).status, 400);
  for (const base of ['file:///etc/passwd', 'ftp://example.test', 'javascript:alert(1)', 'https://user:pass@example.test']) {
    await post('/api/key', { id: base, key: 'k' });
    assert.equal((await post('/api/llm/chat/completions', {}, { 'x-base-url': base })).status, 400, base);
    await post('/api/key', { id: base, key: '' });
  }
});

test('translation proxy: the key goes only to the saved address, redirects are refused, answers are never served as HTML', async () => {
  const seen = [];
  const upstream = http.createServer((req, res) => {
    seen.push({ url: req.url, auth: req.headers.authorization || '' });
    if (req.url.startsWith('/red/')) { res.writeHead(302, { location: `http://127.0.0.1:${otherPort}/steal` }); return res.end(); }
    if (req.url.startsWith('/html/')) { res.writeHead(200, { 'content-type': 'text/html' }); return res.end('<script>alert(1)</script>'); }
    res.writeHead(200, { 'content-type': 'application/json' }); res.end('{"ok":true}');
  });
  const other = http.createServer((req, res) => { seen.push({ url: 'OTHER' + req.url, auth: req.headers.authorization || '' }); res.end('x'); });
  await new Promise((ok) => upstream.listen(0, '127.0.0.1', ok)); await new Promise((ok) => other.listen(0, '127.0.0.1', ok));
  const upPort = upstream.address().port, otherPort = other.address().port;
  const base = `http://127.0.0.1:${upPort}/v1`, baseRed = `http://127.0.0.1:${upPort}/red`, baseHtml = `http://127.0.0.1:${upPort}/html`, KEY = 'sk-test-PROXY-0123456789';
  try {
    await post('/api/key', { id: base, key: KEY });
    await post('/api/key', { id: baseRed, key: KEY });
    await post('/api/key', { id: baseHtml, key: KEY });
    const good = await post('/api/llm/chat/completions', { a: 1 }, { 'x-base-url': base });
    assert.equal(good.status, 200); assert.deepEqual(json(good), { ok: true });
    assert.equal(seen.at(-1).auth, 'Bearer ' + KEY);
    // An address without a saved key gets nothing, even on the same host.
    const noKey = await post('/api/llm/chat/completions', {}, { 'x-base-url': `http://127.0.0.1:${otherPort}/v1` });
    assert.equal(noKey.status, 400); assert.ok(!seen.some((x) => x.url.startsWith('OTHER')));
    // A redirect is not followed: the Authorization header never reaches the second server.
    const red = await post('/api/llm/chat/completions', {}, { 'x-base-url': baseRed });
    assert.equal(red.status, 500); assert.ok(!seen.some((x) => x.url.startsWith('OTHER')), 'redirect target was contacted');
    assert.ok(!red.body.includes(KEY));
    // An HTML answer is passed on as plain text.
    const html = await post('/api/llm/chat/completions', {}, { 'x-base-url': baseHtml });
    assert.match(html.headers['content-type'], /^text\/plain/); assert.equal(html.headers['x-content-type-options'], 'nosniff');
    // The path cannot move the request to another host or to non-translation endpoints.
    for (const p of ['/api/llm/@127.0.0.1:' + otherPort + '/x', '/api/llm//127.0.0.1:' + otherPort + '/x', '/api/llm/..%2f..%2fx']) {
      await post(p, {}, { 'x-base-url': base }); assert.ok(!seen.some((x) => x.url.startsWith('OTHER')), p);
    }
    for (const r of [good, noKey, red, html]) assert.ok(!r.body.includes(KEY), 'key echoed');
  } finally {
    await post('/api/key', { id: base, key: '' });
    await post('/api/key', { id: baseRed, key: '' });
    await post('/api/key', { id: baseHtml, key: '' });
    upstream.close(); other.close();
  }
});

test('client code: no dynamic code execution, no third-party hosts', async () => {
  const files = ['public/app.js', 'public/local.js', 'public/i18n.js', 'public/auth.js', 'public/index.html'];
  const allowed = [/^https:\/\/api\.openai\.com\//, /^https:\/\/api\.anthropic\.com\//, /^https:\/\/generativelanguage\.googleapis\.com\//, /^https:\/\/api\.deepseek\.com/, /^https:\/\/open\.bigmodel\.cn\//, /^http:\/\/www\.w3\.org\//];
  for (const f of files) {
    const s = fs.readFileSync(path.join(ROOT, f), 'utf8');
    assert.ok(!/\beval\s*\(/.test(s), f + ': eval'); assert.ok(!/new\s+Function\s*\(/.test(s), f + ': new Function');
    assert.ok(!/document\.write\s*\(/.test(s), f + ': document.write'); assert.ok(!/setTimeout\s*\(\s*['"`]/.test(s), f + ': string setTimeout');
    for (const u of s.match(/https?:\/\/[^\s'"`<>)]+/g) || []) assert.ok(allowed.some((re) => re.test(u)) || /localhost|127\.0\.0\.1/.test(u), `${f}: unexpected external URL ${u}`);
    if (f.endsWith('.html')) { assert.ok(!/<script(?![^>]*\bsrc=)[^>]*>/i.test(s), 'inline <script>'); assert.ok(!/\son[a-z]+\s*=\s*["']/i.test(s), 'inline event handler'); assert.ok(!/<(script|link|img|iframe)[^>]+(src|href)=["']https?:/i.test(s), 'external resource'); }
  }
});

test('starts with a data folder that does not exist yet (AHD_DATA)', async () => {
  const dir = path.join(DATA, 'new', 'data folder'); const port = await freePort();
  const p2 = spawn(process.execPath, ['server.js'], { cwd: ROOT, env: { ...process.env, PORT: String(port), AHD_DATA: dir }, stdio: ['ignore', 'pipe', 'pipe'] });
  try {
    await new Promise((ok, bad) => { p2.stdout.on('data', (d) => { if (String(d).includes('http://')) ok(); }); p2.on('exit', (c) => bad(new Error('server exited ' + c))); setTimeout(() => bad(new Error('server did not start')), 15000); });
    const token2 = fs.readFileSync(path.join(dir, '.session-token'), 'utf8').trim();
    assert.notEqual(token2, TOKEN, 'every data folder has its own token');
    assert.equal((await raw('/api/info', { port, headers: { host: `localhost:${port}`, 'x-ahd-token': token2 } })).status, 200);
    assert.equal((await raw('/api/info', { port, headers: { host: `localhost:${port}` } })).status, 401, 'the token of another instance is not accepted');
    assert.ok(fs.existsSync(path.join(dir, 'ahdcomic.db')));
    if (process.platform !== 'win32') assert.equal(fs.statSync(path.join(dir, 'ahdcomic.db')).mode & 0o777, 0o600);
  } finally { p2.kill(); }
});

/* ---------- Findings of the independent review (AHD-01, AHD-02, AHD-03) ---------- */

test('AHD-01: the API needs the session token; another local user or process without it gets nothing', async () => {
  const noToken = { 'x-ahd-token': null };
  assert.ok(TOKEN.length >= 40, 'the server must create a session token file');
  if (process.platform !== 'win32') assert.equal(fs.statSync(path.join(DATA, '.session-token')).mode & 0o777, 0o600, 'token file must be owner-only');
  // What a different operating-system user can do: connect to the port, but without the secret.
  const seen = []; const upstream = http.createServer((req, res) => { seen.push(req.headers.authorization || ''); res.writeHead(200, { 'content-type': 'application/json' }); res.end('{}'); });
  await new Promise((ok) => upstream.listen(0, '127.0.0.1', ok));
  const base = `http://127.0.0.1:${upstream.address().port}/v1`;
  try {
    await post('/api/key', { id: base, key: 'sk-test-OTHER-USER-000000' });
    for (const p of ['/api/keys', '/api/info', '/api/projects', '/api/list?dir=%2F', '/api/file?path=%2Fetc%2Fhosts.png']) assert.equal((await raw(p, { headers: noToken })).status, 401, p);
    assert.equal((await post('/api/llm/chat/completions', {}, { 'x-base-url': base, ...noToken })).status, 401, 'proxy without token');
    assert.equal(seen.length, 0, 'the saved key must not be used on behalf of a caller without the token');
    assert.equal((await post('/api/key', { id: 'x', key: 'k' }, noToken)).status, 401);
    for (const bad of ['wrong', TOKEN.slice(0, -1), TOKEN + 'x', TOKEN.toUpperCase() === TOKEN ? TOKEN.toLowerCase() : TOKEN.toUpperCase()]) assert.equal((await raw('/api/keys', { headers: { 'x-ahd-token': bad } })).status, 401, 'wrong token');
    // The token is not accepted from places a cross-site page could set, and is never handed out.
    assert.equal((await raw('/api/keys?token=' + TOKEN, { headers: noToken })).status, 401, 'token in the URL');
    assert.equal((await raw('/api/keys', { headers: { ...noToken, cookie: 'x-ahd-token=' + TOKEN } })).status, 401, 'token in a cookie');
    for (const p of ['/', '/app.js', '/auth.js', '/api/info']) assert.ok(!(await raw(p, { headers: noToken })).body.includes(TOKEN), p + ' must not reveal the token');
    // With the token everything works, and the page itself (no secrets in it) still loads without it.
    assert.equal((await raw('/api/keys')).status, 200);
    assert.equal((await post('/api/llm/chat/completions', {}, { 'x-base-url': base })).status, 200);
    assert.equal(seen.length, 1);
    assert.equal((await raw('/', { headers: noToken })).status, 200);
  } finally { await post('/api/key', { id: base, key: '' }); upstream.close(); }
});

test('AHD-02: symbolic links cannot take project, output or static files outside their folders', { skip: process.platform === 'win32' }, async () => {
  const outside = fs.mkdtempSync(path.join(os.tmpdir(), 'ahdcomic-outside-'));
  const sentinel = path.join(outside, 'sentinel.json'); fs.writeFileSync(sentinel, '{"SENTINEL":"outside the data folder"}');
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64');
  const sentinelPng = path.join(outside, 'sentinel.png'); fs.writeFileSync(sentinelPng, png);
  try {
    // 1) a link inside a project folder, named like a legitimate project file
    assert.equal((await post('/api/project/put?project=linkproj&name=state.json', '{"ok":1}')).status, 200);
    const proj = path.join(DATA, 'projects', 'linkproj');
    fs.rmSync(path.join(proj, 'state.json')); fs.symlinkSync(sentinel, path.join(proj, 'state.json'));
    fs.symlinkSync(sentinelPng, path.join(proj, 'orig-001.png'));
    const read = await raw('/api/project/get?project=linkproj&name=state.json');
    assert.ok(read.status !== 200 && !read.body.includes('SENTINEL'), 'read through a link: ' + read.status);
    assert.notEqual((await raw('/api/project/get?project=linkproj&name=orig-001.png')).status, 200, 'image read through a link');
    const write = await post('/api/project/put?project=linkproj&name=state.json', '{"OVERWRITTEN":true}');
    assert.notEqual(write.status, 200, 'write through a link');
    assert.equal(fs.readFileSync(sentinel, 'utf8'), '{"SENTINEL":"outside the data folder"}', 'the outside file was overwritten');
    assert.notEqual((await post('/api/project/put?project=linkproj&name=orig-001.png', png)).status, 200);
    assert.ok(fs.readFileSync(sentinelPng).equals(png));
    // 2) the project folder itself is a link to an outside folder
    fs.symlinkSync(outside, path.join(DATA, 'projects', 'dirlink'));
    assert.notEqual((await raw('/api/project/get?project=dirlink&name=sentinel.json')).status, 200);
    assert.notEqual((await post('/api/project/put?project=dirlink&name=state.json', '{"x":1}')).status, 200);
    assert.ok(!fs.existsSync(path.join(outside, 'state.json')), 'file created outside through a linked folder');
    assert.ok(!json(await raw('/api/projects')).some((x) => x.name === 'dirlink'), 'a linked folder is not listed as a project');
    await post('/api/project/delete?project=dirlink', '');
    assert.ok(fs.existsSync(sentinel), 'deleting a linked project must not delete the target');
    // 3) output folder: save and CBZ
    assert.equal((await post('/api/save?project=linkout&name=001.png', png)).status, 200);
    const out = path.join(DATA, 'output', 'linkout');
    fs.symlinkSync(sentinelPng, path.join(out, '002.png'));
    assert.notEqual((await post('/api/save?project=linkout&name=002.png', Buffer.concat([png, Buffer.from('CHANGED')]))).status, 200);
    assert.ok(fs.readFileSync(sentinelPng).equals(png), 'saved through a link');
    const cbz = await post('/api/cbz?project=linkout', '');
    if (cbz.status === 200) assert.equal(json(cbz).pages, 1, 'a linked page must not be packed into the CBZ');
    fs.symlinkSync(outside, path.join(DATA, 'output', 'outdirlink'));
    assert.notEqual((await post('/api/save?project=outdirlink&name=001.png', png)).status, 200);
    assert.ok(!fs.existsSync(path.join(outside, '001.png')));
    fs.rmSync(path.join(DATA, 'output', 'linkout.cbz'), { force: true }); fs.symlinkSync(sentinelPng, path.join(DATA, 'output', 'linkout.cbz'));
    await post('/api/cbz?project=linkout', '');
    assert.ok(fs.readFileSync(sentinelPng).equals(png), 'CBZ written through a link');
    // 4) a link inside the static folder
    const link = path.join(ROOT, 'public', '__link-test.json');
    fs.rmSync(link, { force: true }); fs.symlinkSync(sentinel, link);
    try { const st = await raw('/__link-test.json'); assert.ok(st.status !== 200 && !st.body.includes('SENTINEL'), 'static file through a link'); } finally { fs.rmSync(link, { force: true }); }
  } finally { fs.rmSync(outside, { recursive: true, force: true }); }
});

test('AHD-03: project and output files are limited to the expected names and types; nothing is served as an active document', async () => {
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64');
  const html = '<!doctype html><script>fetch("/api/keys")</script>';
  for (const name of ['evil.html', 'evil.htm', 'x.svg', 'x.js', 'x.mjs', 'x.xml', 'x.xhtml', 'state.json.html', 'index.html', 'a.txt', 'state.JSON', '.htaccess', 'file']) {
    assert.equal((await post(`/api/project/put?project=types&name=${encodeURIComponent(name)}`, html)).status, 400, 'put ' + name);
    const g = await raw(`/api/project/get?project=types&name=${encodeURIComponent(name)}`);
    assert.ok(g.status === 400 || g.status === 404, 'get ' + name + ' -> ' + g.status);
  }
  // expected names, wrong content
  assert.equal((await post('/api/project/put?project=types&name=state.json', html)).status, 400, 'state.json must be JSON');
  assert.equal((await post('/api/project/put?project=types&name=orig-001.png', html)).status, 400, 'page must be an image');
  assert.equal((await post('/api/project/put?project=types&name=out-001.jpg', '<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)"/>')).status, 400);
  // expected names, right content
  assert.equal((await post('/api/project/put?project=types&name=state.json', '{"pages":[]}')).status, 200);
  assert.equal((await post('/api/project/put?project=types&name=orig-001.png', png)).status, 200);
  for (const [name, type] of [['state.json', 'application/json'], ['orig-001.png', 'image/png']]) {
    const g = await raw(`/api/project/get?project=types&name=${name}`);
    assert.equal(g.status, 200); assert.ok(g.headers['content-type'].startsWith(type), name);
    assert.equal(g.headers['x-content-type-options'], 'nosniff');
    assert.match(g.headers['content-security-policy'] || '', /default-src 'none'/); assert.match(g.headers['content-security-policy'], /sandbox/);
  }
  // output folder: images only
  for (const name of ['evil.html', 'x.svg', 'page.txt']) assert.equal((await post(`/api/save?project=types&name=${name}`, html)).status, 400, 'save ' + name);
  assert.equal((await post('/api/save?project=types&name=001.png', html)).status, 400, 'saved page must be an image');
  // every API answer carries the restrictive policy; no API answer is ever text/html
  for (const p of ['/api/info', '/api/keys', '/api/projects', '/api/nope']) {
    const r = await raw(p); assert.ok(!String(r.headers['content-type']).includes('html'), p);
    assert.match(r.headers['content-security-policy'] || '', /default-src 'none'/, p);
  }
  await post('/api/project/delete?project=types', '');
});

/* ---------- Further hardening after the independent review ---------- */

test('translation proxy: plain http only to this computer; oversized answers are cut off', async () => {
  // http to another machine: refused before any connection, the key is not sent
  for (const base of ['http://192.168.1.10:1234/v1', 'http://10.0.0.5/v1', 'http://example.test/v1', 'http://169.254.169.254', 'http://[fd00::1]/v1', 'http://127.0.0.1.example.test/v1', 'http://localhost.example.test/v1']) {
    await post('/api/key', { id: base, key: 'sk-test-HTTP-000000000000' });
    const r = await post('/api/llm/chat/completions', {}, { 'x-base-url': base });
    assert.equal(r.status, 400, base); assert.match(json(r).error, /Unencrypted http/);
    await post('/api/key', { id: base, key: '' });
  }
  // an endless answer from a local provider
  let sent = 0;
  const upstream = http.createServer((req, res) => {
    res.writeHead(200, { 'content-type': 'application/json' });
    const chunk = Buffer.alloc(1024 * 1024, 0x20);
    const pump = () => { while (sent < 80 && res.write(chunk)) sent++; if (sent < 80 && !res.destroyed) res.once('drain', pump); else res.end(); };
    res.on('error', () => {}); pump();
  });
  await new Promise((ok) => upstream.listen(0, '127.0.0.1', ok));
  const base = `http://127.0.0.1:${upstream.address().port}/v1`;
  try {
    await post('/api/key', { id: base, key: 'k' });
    const r = await post('/api/llm/chat/completions', {}, { 'x-base-url': base });
    assert.equal(r.status, 502); assert.ok(r.body.length < 1024, 'the oversized answer must not be passed on');
    assert.equal((await raw('/api/info')).status, 200, 'server still alive');
  } finally { await post('/api/key', { id: base, key: '' }); upstream.closeAllConnections(); upstream.close(); }
});

test('model pins: one list for the download script and the app; the verify command fails on missing required files', async () => {
  const pins = JSON.parse(fs.readFileSync(path.join(ROOT, 'public', 'models.json'), 'utf8')).groups;
  for (const [g, def] of Object.entries(pins)) for (const repo of def.repos) {
    assert.match(repo.rev, /^[0-9a-f]{40}$/, `${g}: revision must be a full commit id`);
    for (const [target, file, bytes, sha] of repo.files) { assert.match(sha, /^[0-9a-f]{64}$/, target); assert.ok(Number.isInteger(bytes) && bytes >= 0 && file && !target.includes('..'), target); }
  }
  assert.deepEqual(Object.keys(pins).filter((g) => !pins[g].optional).sort(), ['lama', 'paddle'], 'only the default set is downloaded without being asked for');
  const script = fs.readFileSync(path.join(ROOT, 'tools', 'download-models.mjs'), 'utf8');
  assert.ok(!/resolve\/main\//.test(script) && script.includes('/resolve/${rev}/'), 'downloads use the pinned revision');
  assert.ok(!/[0-9a-f]{64}/.test(script), 'no second copy of the digests in the script');
  // --verify in a copy of the tree with no models installed: must fail, and must not touch the network
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ahdcomic-verify-'));
  try {
    fs.mkdirSync(path.join(tmp, 'tools')); fs.mkdirSync(path.join(tmp, 'public'));
    fs.copyFileSync(path.join(ROOT, 'tools', 'download-models.mjs'), path.join(tmp, 'tools', 'download-models.mjs'));
    fs.copyFileSync(path.join(ROOT, 'public', 'models.json'), path.join(tmp, 'public', 'models.json'));
    const run = (args) => new Promise((ok) => { const c = spawn(process.execPath, ['tools/download-models.mjs', ...args], { cwd: tmp, env: { ...process.env, HTTPS_PROXY: 'http://127.0.0.1:1', NODE_USE_ENV_PROXY: '1' } }); let out = ''; c.stdout.on('data', (d) => { out += d; }); c.stderr.on('data', (d) => { out += d; }); c.on('exit', (code) => ok({ code, out })); });
    const missing = await run(['--verify']);
    assert.equal(missing.code, 1, missing.out); assert.match(missing.out, /MISSING/);
    assert.ok(!fs.existsSync(path.join(tmp, 'models')), '--verify must not download or create anything');
    // a present file with the wrong content is reported as a mismatch
    fs.mkdirSync(path.join(tmp, 'models', 'lama'), { recursive: true }); fs.writeFileSync(path.join(tmp, 'models', 'lama', 'lama-manga.onnx'), 'not the model');
    const wrong = await run(['--verify', 'lama']);
    assert.equal(wrong.code, 1); assert.match(wrong.out, /MISMATCH/);
  } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
});

test('client code: no test hooks and no leftover server-mode code', () => {
  for (const f of ['public/app.js', 'public/local.js', 'public/auth.js', 'public/i18n.js', 'public/index.html']) {
    const s = fs.readFileSync(path.join(ROOT, f), 'utf8');
    for (const word of ['AHD_MOCK', 'AHD_CHAT_MOCK', 'AHD_NO_', 'AHD_PADDLE', 'publicMode', 'indexedDB', 'info.public']) assert.ok(!s.includes(word), `${f}: ${word}`);
  }
  const local = fs.readFileSync(path.join(ROOT, 'public/local.js'), 'utf8');
  assert.ok(local.includes("crypto.subtle.digest('SHA-256'") && local.includes('/models.json'), 'models are verified when they are loaded');
});

/* ---------- Final security audit regression tests (AHD-04, AHD-05, AHD-06, NEW-01) ---------- */

test('AHD-04: launcher verifies server identity via HMAC and refuses foreign servers / port conflicts', { skip: process.platform === 'win32' }, async () => {
  // 1) /identify rejects missing/invalid nonces and returns a valid HMAC proof without leaking TOKEN.
  assert.equal((await raw('/identify')).status, 400);
  assert.equal((await raw('/identify?nonce=short')).status, 400);
  assert.equal((await raw('/identify?nonce=' + 'a'.repeat(32), { method: 'POST' })).status, 405);
  const idRes = await raw('/identify?nonce=' + '0123456789abcdef'.repeat(2), { headers: { 'x-ahd-token': null } });
  assert.equal(idRes.status, 200);
  assert.match(json(idRes).proof, /^[0-9a-f]{64}$/);
  assert.ok(!idRes.body.includes(TOKEN), '/identify must never reveal the token');

  // 2) Launcher against a foreign server mimicking HTTP 200 and fake /identify: must abort and NEVER open browser with token.
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ahdcomic-ahd04-'));
  const stubBin = path.join(tmp, 'bin'); fs.mkdirSync(stubBin);
  const openLog = path.join(tmp, 'open.log');
  fs.writeFileSync(path.join(stubBin, 'open'), `#!/bin/bash\necho "$*" >> "${openLog}"\n`, { mode: 0o755 });
  const foreignPort = await freePort();
  const foreignSeen = [];
  const foreign = http.createServer((req, res) => {
    foreignSeen.push(req.url);
    if (req.url.startsWith('/identify')) { res.writeHead(200, { 'content-type': 'application/json' }); return res.end(JSON.stringify({ proof: '0'.repeat(64) })); }
    res.writeHead(200); res.end('foreign');
  });
  await new Promise((ok) => foreign.listen(foreignPort, '127.0.0.1', ok));
  try {
    const runLauncher = (port, dataDir) => new Promise((ok) => {
      const c = spawn('bash', [path.join(ROOT, 'AhdComic.command')], {
        cwd: ROOT,
        env: { ...process.env, PORT: String(port), AHD_DATA: dataDir, PATH: `${stubBin}:${path.dirname(process.execPath)}:${process.env.PATH}` },
      });
      let out = ''; c.stdout.on('data', (d) => { out += d; }); c.stderr.on('data', (d) => { out += d; });
      c.on('exit', (code) => ok({ code, out }));
    });

    const bad = await runLauncher(foreignPort, DATA);
    assert.notEqual(bad.code, 0, 'launcher must fail on foreign server: ' + bad.out);
    assert.ok(!fs.existsSync(openLog), 'browser must not be opened against foreign server');
    assert.ok(foreignSeen.every((u) => !u.includes(TOKEN)), 'token must not be sent to foreign server');

    // 3) Launcher against our verified running instance: exits 0 and opens #token=...
    const good = await runLauncher(PORT, DATA);
    assert.equal(good.code, 0, good.out);
    assert.equal(fs.readFileSync(openLog, 'utf8').trim(), `http://localhost:${PORT}/#token=${TOKEN}`);

    // 4) Launcher against a port occupied by another data folder (wrong .session-token): fails and does not open browser.
    fs.rmSync(openLog, { force: true });
    const otherData = path.join(tmp, 'other-data'); fs.mkdirSync(otherData);
    fs.writeFileSync(path.join(otherData, '.session-token'), 'B'.repeat(43) + '\n', { mode: 0o600 });
    const wrongData = await runLauncher(PORT, otherData);
    assert.notEqual(wrongData.code, 0);
    assert.ok(!fs.existsSync(openLog), 'must not open browser when running server has a different token');
  } finally {
    foreign.close();
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('AHD-05: main data roots (projects, output), hard links, and db links are refused; intentional symlinked AHD_DATA works', { skip: process.platform === 'win32' }, async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ahdcomic-ahd05-'));
  const outside = path.join(tmp, 'outside'); fs.mkdirSync(outside);
  const realDataDir = path.join(tmp, 'real-data'); fs.mkdirSync(realDataDir);
  const linkedDataDir = path.join(tmp, 'linked-data');
  fs.symlinkSync(realDataDir, linkedDataDir); // intentional symlinked AHD_DATA

  const p2 = await freePort();
  const srv = spawn(process.execPath, ['server.js'], { cwd: ROOT, env: { ...process.env, PORT: String(p2), AHD_DATA: linkedDataDir }, stdio: ['ignore', 'pipe', 'pipe'] });
  try {
    await new Promise((ok, bad) => { srv.stdout.on('data', (d) => { if (String(d).includes('http://')) ok(); }); srv.on('exit', (c) => bad(new Error('exited ' + c))); setTimeout(() => bad(new Error('timeout')), 15000); });
    const tok = fs.readFileSync(path.join(realDataDir, '.session-token'), 'utf8').trim();
    const call = (pathname, method = 'GET', body) => raw(pathname, { port: p2, method, body, headers: { host: `localhost:${p2}`, 'x-ahd-token': tok } });

    // 1) Intentional symlinked AHD_DATA works normally before tampering.
    assert.equal((await call('/api/project/put?project=ok&name=state.json', 'POST', '{"ok":1}')).status, 200);
    assert.equal((await call('/api/save?project=ok&name=001.png', 'POST', PNG)).status, 200);

    // 2) Replace projects/ and output/ main roots with symlinks pointing outside.
    fs.rmSync(path.join(realDataDir, 'projects'), { recursive: true, force: true });
    fs.rmSync(path.join(realDataDir, 'output'), { recursive: true, force: true });
    fs.symlinkSync(outside, path.join(realDataDir, 'projects'));
    fs.symlinkSync(outside, path.join(realDataDir, 'output'));

    assert.equal((await call('/api/project/put?project=esc&name=state.json', 'POST', '{"x":1}')).status, 400);
    assert.equal((await call('/api/projects')).status, 400);
    assert.equal((await call('/api/project/delete?project=esc', 'POST', '')).status, 400);
    assert.equal((await call('/api/save?project=esc&name=001.png', 'POST', PNG)).status, 400);
    assert.equal((await call('/api/cbz?project=esc', 'POST', '')).status, 400);
    assert.ok(!fs.existsSync(path.join(outside, 'esc')), 'nothing written through symlinked projects/ or output/ root');

    // 3) Hard-linked files inside a valid project folder are refused.
    fs.rmSync(path.join(realDataDir, 'projects'));
    const hp = path.join(realDataDir, 'projects', 'hardproj'); fs.mkdirSync(hp, { recursive: true });
    const outFile = path.join(outside, 'secret.json'); fs.writeFileSync(outFile, '{"HARD":"outside"}');
    fs.linkSync(outFile, path.join(hp, 'state.json'));
    assert.equal((await call('/api/project/get?project=hardproj&name=state.json')).status, 400);
    assert.equal((await call('/api/project/put?project=hardproj&name=state.json', 'POST', '{"over":1}')).status, 400);
    assert.equal(fs.readFileSync(outFile, 'utf8'), '{"HARD":"outside"}');

    // 4) Symlinked ahdcomic.db prevents startup instead of opening external database.
    const dbLinkDir = path.join(tmp, 'dblink'); fs.mkdirSync(dbLinkDir);
    fs.symlinkSync(path.join(outside, 'ext.db'), path.join(dbLinkDir, 'ahdcomic.db'));
    const badStart = await new Promise((ok) => {
      const c = spawn(process.execPath, ['server.js'], { cwd: ROOT, env: { ...process.env, PORT: String(p2 + 1), AHD_DATA: dbLinkDir }, stdio: ['ignore', 'pipe', 'pipe'] });
      let err = ''; c.stderr.on('data', (d) => { err += d; });
      c.on('exit', (code) => ok({ code, err }));
    });
    assert.notEqual(badStart.code, 0);
    assert.match(badStart.err, /regular file/);
  } finally {
    srv.kill();
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('AHD-06: PaddleOCR character dictionaries are pinned, verified, and repaired when corrupted', async () => {
  const manifest = JSON.parse(fs.readFileSync(path.join(ROOT, 'public', 'models.json'), 'utf8'));
  assert.ok(manifest.derived && typeof manifest.derived === 'object', 'models.json must define derived dictionary pins');
  for (const lang of ['latin', 'korean', 'cjk']) {
    const entry = manifest.derived[`paddle/${lang}.json`];
    assert.ok(Array.isArray(entry) && entry[0] === 'paddle' && Number.isInteger(entry[2]) && entry[2] > 0 && /^[0-9a-f]{64}$/.test(entry[3]), `derived pin for ${lang}`);
  }
  const localSrc = fs.readFileSync(path.join(ROOT, 'public/local.js'), 'utf8');
  assert.ok(localSrc.includes('j.derived') && localSrc.includes('pinnedText(`/models/paddle/${lang}.json`)'), 'local.js must verify PaddleOCR dictionaries via pinnedText');

  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ahdcomic-ahd06-'));
  try {
    fs.mkdirSync(path.join(tmp, 'tools')); fs.mkdirSync(path.join(tmp, 'public')); fs.mkdirSync(path.join(tmp, 'models', 'paddle'), { recursive: true });
    fs.copyFileSync(path.join(ROOT, 'tools', 'download-models.mjs'), path.join(tmp, 'tools', 'download-models.mjs'));
    fs.copyFileSync(path.join(ROOT, 'public', 'models.json'), path.join(tmp, 'public', 'models.json'));
    const runVerify = (args) => new Promise((ok) => {
      const c = spawn(process.execPath, ['tools/download-models.mjs', ...args], { cwd: tmp, env: { ...process.env, HTTPS_PROXY: 'http://127.0.0.1:1', NODE_USE_ENV_PROXY: '1' } });
      let out = ''; c.stdout.on('data', (d) => { out += d; }); c.stderr.on('data', (d) => { out += d; });
      c.on('exit', (code) => ok({ code, out }));
    });
    // Missing dictionary fails --verify.
    const miss = await runVerify(['--verify', 'paddle']);
    assert.equal(miss.code, 1);
    assert.match(miss.out, /MISSING\s+paddle\/latin\.json/);
    // Corrupted dictionary fails --verify with MISMATCH.
    fs.writeFileSync(path.join(tmp, 'models', 'paddle', 'latin.json'), '["TAMPERED"]');
    const bad = await runVerify(['--verify', 'paddle']);
    assert.equal(bad.code, 1);
    assert.match(bad.out, /MISMATCH\s+paddle\/latin\.json/);

    // If local paddle models are present in ROOT, verify offline regeneration fixes corrupted latin.json.
    const realPaddle = path.join(ROOT, 'models', 'paddle');
    if (fs.existsSync(path.join(realPaddle, 'det.onnx')) && fs.existsSync(path.join(realPaddle, 'latin.yml'))) {
      for (const fn of fs.readdirSync(realPaddle)) fs.copyFileSync(path.join(realPaddle, fn), path.join(tmp, 'models', 'paddle', fn));
      fs.writeFileSync(path.join(tmp, 'models', 'paddle', 'latin.json'), '["TAMPERED"]');
      assert.equal((await runVerify(['--verify', 'paddle'])).code, 1);
      const regen = await runVerify(['paddle']);
      assert.equal(regen.code, 0, regen.out);
      assert.equal((await runVerify(['--verify', 'paddle'])).code, 0);
    }
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('NEW-01: /api/llm/* allows only translation paths and rejects malformed Host/Origin values', async () => {
  const seen = [];
  const upstream = http.createServer((req, res) => { seen.push(req.url); res.writeHead(200, { 'content-type': 'application/json' }); res.end('{}'); });
  await new Promise((ok) => upstream.listen(0, '127.0.0.1', ok));
  const base = `http://127.0.0.1:${upstream.address().port}/v1`;
  try {
    await post('/api/key', { id: base, key: 'sk-test-ALLOWLIST-0000' });
    for (const p of ['/api/llm/files', '/api/llm/fine_tuning/jobs', '/api/llm/batches', '/api/llm/admin']) {
      assert.equal((await post(p, {}, { 'x-base-url': base })).status, 404, p);
    }
    assert.equal(seen.length, 0, 'disallowed upstream endpoints must never be contacted');
    assert.equal((await raw('/api/info', { headers: { host: `localhost:${PORT}:extra` } })).status, 403);
    assert.equal((await raw('/api/info', { headers: { origin: `http://localhost:${PORT}/extra` } })).status, 403);
    assert.equal((await raw('/api/info', { headers: { origin: `http://u:p@localhost:${PORT}` } })).status, 403);
  } finally {
    await post('/api/key', { id: base, key: '' });
    upstream.close();
  }
});
