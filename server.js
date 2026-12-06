// AhdComic local server. No runtime dependencies besides Node itself: `node server.js`
// Listens on 127.0.0.1 only. The only outbound requests are the ones the user triggers towards the
// translation / vision API they configured (see /api/llm below); nothing else leaves this machine.
const http = require('node:http');
const fs = require('node:fs');
const fsp = require('node:fs/promises');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const { spawn } = require('node:child_process');
const os = require('node:os');

const PORT = Number(process.env.PORT) || 4747;
const ROOT = path.join(__dirname, 'public');
// Data folder (database, projects, output): the application folder unless AHD_DATA is set.
const DATA = process.env.AHD_DATA || __dirname;
const OUT = path.join(DATA, 'output');
const PROJ = path.join(DATA, 'projects'); // unfinished work: pages + texts + edits
const zlib = require('node:zlib');
const IMG = new Set(['.jpg', '.jpeg', '.png', '.webp', '.avif', '.gif', '.bmp']);
const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg',
  '.png': 'image/png', '.webp': 'image/webp', '.avif': 'image/avif',
  '.gif': 'image/gif', '.bmp': 'image/bmp', '.mjs': 'text/javascript; charset=utf-8',
  '.wasm': 'application/wasm', '.ttf': 'font/ttf', '.onnx': 'application/octet-stream', '.txt': 'text/plain; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
};
// Local models and the onnxruntime-web files
const MOUNTS = { '/models/': path.join(__dirname, 'models'), '/ort/': path.join(__dirname, 'node_modules', 'onnxruntime-web', 'dist') };
// Isolation headers the browser requires for multi-threaded WASM
const ISOLATE = {
  'cross-origin-opener-policy': 'same-origin', 'cross-origin-embedder-policy': 'require-corp',
  // Other origins may not embed or read anything served here, and the page may not be framed.
  'cross-origin-resource-policy': 'same-origin', 'x-frame-options': 'DENY',
  'x-content-type-options': 'nosniff', 'referrer-policy': 'no-referrer',
};
// Content Security Policy for the page: scripts and connections only to this server (every external API call goes
// through /api/llm), no inline scripts, no plugins. 'wasm-unsafe-eval' is required by onnxruntime-web; blob: is
// needed for its workers and for page images held in memory; inline style attributes are used by the editor.
const CSP = [
  "default-src 'self'", "script-src 'self' 'wasm-unsafe-eval' blob:", "worker-src 'self' blob:", "connect-src 'self' blob: data:",
  "img-src 'self' blob: data:", "style-src 'self' 'unsafe-inline'", "font-src 'self'", "object-src 'none'", "base-uri 'none'",
  "form-action 'none'", "frame-ancestors 'none'",
].join('; ');
// True when `file` is `base` itself or lies inside it (plain startsWith would also accept sibling folders such as "models-old").
const inside = (base, file) => { const rel = path.relative(base, file); return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel)); };

// API keys live only in this file; they are never sent back to the browser.
fs.mkdirSync(DATA, { recursive: true, mode: 0o700 }); // AHD_DATA may name a folder that does not exist yet
const DB_FILE = path.join(DATA, 'ahdcomic.db');
const db = new DatabaseSync(DB_FILE);
// Translation cache: if the same text is requested again with the same provider, the API is not called.
db.exec('CREATE TABLE IF NOT EXISTS tr_cache (provider TEXT, lang TEXT, src TEXT, tr TEXT, PRIMARY KEY (provider, lang, src))');
fs.chmodSync(DB_FILE, 0o600);
// API keys are stored in plain text in this SQLite file (owner-only file permissions, see chmod above).
// The `owner` column is always '' in this edition (single local user).
db.exec('CREATE TABLE IF NOT EXISTS ukeys (owner TEXT NOT NULL, id TEXT NOT NULL, key TEXT NOT NULL, PRIMARY KEY (owner, id))');
const getKey = (id, owner = '') => db.prepare('SELECT key FROM ukeys WHERE owner = ? AND id = ?').get(String(owner), String(id))?.key;

// macOS OCR helper: started once, stays open. Requests go one at a time; if the process dies
// (macOS occasionally kills it when memory is tight) it is restarted and the request is tried again.
let helper = null;
function ocrHelper() {
  if (helper && helper.proc.exitCode === null && !helper.proc.killed) return helper;
  const bin = path.join(__dirname, 'tools', 'ocr');
  if (!fs.existsSync(bin)) throw new Error('tools/ocr is not compiled (swiftc -O tools/ocr.swift -o tools/ocr)');
  const proc = spawn(bin, [], { stdio: ['pipe', 'pipe', 'ignore'] });
  const h = { proc, waiting: [], buf: '' };
  proc.stdout.setEncoding('utf8');
  proc.stdout.on('data', (chunk) => {
    h.buf += chunk;
    for (let i; (i = h.buf.indexOf('\n')) >= 0;) {
      const line = h.buf.slice(0, i); h.buf = h.buf.slice(i + 1);
      const w = h.waiting.shift();
      if (w) { try { w.ok(JSON.parse(line)); } catch (e) { w.bad(e); } }
    }
  });
  const die = () => { for (const w of h.waiting.splice(0)) w.bad(new Error('OCR helper exited')); if (helper === h) helper = null; };
  proc.on('exit', die); proc.on('error', die); proc.stdin.on('error', () => {});
  return (helper = h);
}
let ocrQueue = Promise.resolve();
function ocr(file) {
  const once = () => new Promise((ok, bad) => {
    const h = ocrHelper();
    // Vision sometimes hangs on the first call; with no answer within 45 s the process is killed and the request retried.
    const timer = setTimeout(() => h.proc.kill('SIGKILL'), 45000);
    h.waiting.push({ ok: (v) => { clearTimeout(timer); ok(v); }, bad: (e) => { clearTimeout(timer); bad(e); } });
    h.proc.stdin.write(file + '\n');
  });
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  // If the process dies or Vision returns an internal error (happens when memory is tight), restart the helper and try again.
  const attempt = async () => {
    let last = { error: 'OCR failed' };
    for (let k = 0; k < 4; k++) {
      if (k) { if (helper) helper.proc.kill('SIGKILL'); helper = null; await wait(1500 * k); }
      try { last = await once(); if (!last.error) return last; } catch (e) { last = { error: e.message }; }
    }
    return last;
  };
  const job = ocrQueue.then(attempt);
  ocrQueue = job.catch(() => {});
  return job;
}

// This edition runs only on this computer: there is no login, account or server mode.
const HOSTS = new Set(['localhost', '127.0.0.1']);
const send = (res, code, body, type = 'application/json; charset=utf-8') => {
  res.writeHead(code, { 'content-type': type, 'cache-control': 'no-store', ...ISOLATE });
  res.end(typeof body === 'string' || Buffer.isBuffer(body) ? body : JSON.stringify(body));
};
const readBody = (req, limit = 80 * 1024 * 1024) => new Promise((ok, bad) => {
  const chunks = []; let n = 0;
  req.on('data', (c) => { n += c.length; if (n > limit) { bad(new Error('too large')); req.destroy(); } else chunks.push(c); });
  req.on('end', () => ok(Buffer.concat(chunks)));
  req.on('error', bad);
});
// Signatures of the accepted image formats: JPEG, PNG, GIF, BMP, WebP (RIFF....WEBP), AVIF (....ftyp).
const looksLikeImage = (b) => b.length > 12 && (
  (b[0] === 0xff && b[1] === 0xd8) || b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) ||
  b.subarray(0, 4).toString('latin1') === 'GIF8' || (b[0] === 0x42 && b[1] === 0x4d) ||
  (b.subarray(0, 4).toString('latin1') === 'RIFF' && b.subarray(8, 12).toString('latin1') === 'WEBP') || b.subarray(4, 8).toString('latin1') === 'ftyp');
const expand = (p) => (p.startsWith('~') ? path.join(process.env.HOME || '', p.slice(1)) : p);
const safeName = (s) => String(s).replace(/[^\p{L}\p{N} ._-]/gu, '_').replace(/^\.+/, '').slice(0, 80) || 'untitled';

http.createServer(async (req, res) => {
  try {
    // Only requests from this machine, addressed to this host (protection against DNS rebinding / other sites).
    // The Host header must be exactly this server: name and port. A page on another site that resolves its own name to
    // 127.0.0.1 (DNS rebinding) sends its own name here and is refused.
    const [host, hport = '80'] = (req.headers.host || '').split(':');
    if (!HOSTS.has(host) || hport !== String(PORT)) return send(res, 403, { error: 'forbidden' });
    // Cross-site request protection. Browsers attach Origin to cross-origin POSTs and Sec-Fetch-Site to every
    // request; a request that carries either header must come from this app's own page (or be a direct navigation).
    const origin = req.headers.origin;
    if (origin !== undefined) {
      let ok = false;
      try { const o = new URL(origin); ok = HOSTS.has(o.hostname) && (o.port || '80') === String(PORT) && o.protocol === 'http:'; } catch { ok = false; } // "null" and malformed origins are rejected
      if (!ok) return send(res, 403, { error: 'forbidden' });
    }
    const site = req.headers['sec-fetch-site'];
    if (site !== undefined && site !== 'same-origin' && site !== 'none') return send(res, 403, { error: 'forbidden' });
    if (req.method !== 'GET' && req.method !== 'HEAD' && req.method !== 'POST') return send(res, 405, { error: 'method not allowed' });

    const url = new URL(req.url, 'http://localhost');
    const p = url.pathname;

    if (p === '/api/info') return send(res, 200, { public: false, mac: process.platform === 'darwin', user: null });

    if (p === '/api/list') {
      const dir = path.resolve(expand(url.searchParams.get('dir') || ''));
      const sort = new Intl.Collator(undefined, { numeric: true }).compare;
      const isImg = (f) => IMG.has(path.extname(f).toLowerCase()) && !f.startsWith('.');
      const entries = await fsp.readdir(dir, { withFileTypes: true });
      const names = entries.filter((e) => e.isFile() && isImg(e.name)).map((e) => e.name).sort(sort);
      // Subfolders: those that contain images each count as a chapter.
      const dirs = [];
      for (const e of entries) {
        if (!e.isDirectory() || e.name.startsWith('.')) continue;
        const count = (await fsp.readdir(path.join(dir, e.name)).catch(() => [])).filter(isImg).length;
        if (count) dirs.push({ name: e.name, count });
      }
      dirs.sort((p, q) => sort(p.name, q.name));
      return send(res, 200, { dir, files: names, dirs });
    }
    if (p === '/api/file') {
      const file = path.resolve(expand(url.searchParams.get('path') || ''));
      const ext = path.extname(file).toLowerCase();
      if (!IMG.has(ext)) return send(res, 400, { error: 'not an image' });
      // The name alone is not trusted (a link called x.png may point at any file): the content must start like an image.
      const st = await fsp.stat(file);
      if (!st.isFile() || st.size > 200 * 1024 * 1024) return send(res, 400, { error: 'not an image' });
      const data = await fsp.readFile(file);
      if (!looksLikeImage(data)) return send(res, 400, { error: 'not an image' });
      return send(res, 200, data, MIME[ext]);
    }
    if (p === '/api/save' && req.method === 'POST') {
      const dir = path.join(OUT, safeName(url.searchParams.get('project') || 'project'));
      await fsp.mkdir(dir, { recursive: true });
      const file = path.join(dir, safeName(url.searchParams.get('name') || 'page.jpg'));
      await fsp.writeFile(file, await readBody(req));
      return send(res, 200, { file, dir });
    }
    if (p === '/api/ocr' && req.method === 'POST') {
      // macOS built-in OCR: write the image to a temporary file and have the running helper read it.
      const tmp = path.join(os.tmpdir(), `ahdcomic-${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2)}.png`);
      await fsp.writeFile(tmp, await readBody(req));
      const lines = await ocr(tmp).finally(() => fsp.unlink(tmp).catch(() => {}));
      if (lines.error) return send(res, 500, lines);
      return send(res, 200, lines);
    }
    // --- Projects: work is written to disk and later reopened where it was left ---
    if (p === '/api/projects') {
      const list = [];
      for (const e of await fsp.readdir(PROJ, { withFileTypes: true }).catch(() => [])) {
        if (!e.isDirectory()) continue;
        const st = await fsp.stat(path.join(PROJ, e.name, 'state.json')).catch(() => null);
        if (st) list.push({ name: e.name, mtime: st.mtimeMs });
      }
      return send(res, 200, list.sort((a, b) => b.mtime - a.mtime));
    }
    if (p === '/api/project/put' && req.method === 'POST') {
      const dir = path.join(PROJ, safeName(url.searchParams.get('project') || 'project'));
      await fsp.mkdir(dir, { recursive: true });
      await fsp.writeFile(path.join(dir, safeName(url.searchParams.get('name') || 'file')), await readBody(req));
      return send(res, 200, { ok: true });
    }
    if (p === '/api/project/get') {
      const file = path.join(PROJ, safeName(url.searchParams.get('project') || ''), safeName(url.searchParams.get('name') || ''));
      if (!fs.existsSync(file)) return send(res, 404, { error: 'not found' });
      return send(res, 200, await fsp.readFile(file), MIME[path.extname(file)] || 'application/octet-stream');
    }
    if (p === '/api/project/delete' && req.method === 'POST') {
      const name = safeName(url.searchParams.get('project') || '');
      if (!name) return send(res, 400, { error: 'name missing' });
      await fsp.rm(path.join(PROJ, name), { recursive: true, force: true });
      return send(res, 200, { ok: true });
    }
    // --- CBZ: gathers the pages in output/<project>/ into a single file (uncompressed zip) ---
    if (p === '/api/cbz' && req.method === 'POST') {
      const name = safeName(url.searchParams.get('project') || 'project');
      const dir = path.join(OUT, name);
      const files = (await fsp.readdir(dir).catch(() => [])).filter((f) => IMG.has(path.extname(f).toLowerCase())).sort();
      if (!files.length) return send(res, 400, { error: 'write the pages with Save first' });
      const parts = [], central = [];
      let offset = 0;
      for (const f of files) {
        const data = await fsp.readFile(path.join(dir, f)), nameBuf = Buffer.from(f), crc = zlib.crc32(data);
        const head = Buffer.alloc(30);
        head.writeUInt32LE(0x04034b50, 0); head.writeUInt16LE(20, 4); head.writeUInt16LE(0x0800, 6); head.writeUInt16LE(0, 8);
        head.writeUInt32LE(0x00210000, 10); head.writeUInt32LE(crc, 14); head.writeUInt32LE(data.length, 18); head.writeUInt32LE(data.length, 22);
        head.writeUInt16LE(nameBuf.length, 26);
        const cen = Buffer.alloc(46);
        cen.writeUInt32LE(0x02014b50, 0); cen.writeUInt16LE(20, 4); cen.writeUInt16LE(20, 6); cen.writeUInt16LE(0x0800, 8);
        cen.writeUInt32LE(0x00210000, 12); cen.writeUInt32LE(crc, 16); cen.writeUInt32LE(data.length, 20); cen.writeUInt32LE(data.length, 24);
        cen.writeUInt16LE(nameBuf.length, 28); cen.writeUInt32LE(offset, 42);
        parts.push(head, nameBuf, data); central.push(cen, nameBuf);
        offset += 30 + nameBuf.length + data.length;
      }
      const cenBuf = Buffer.concat(central), end = Buffer.alloc(22);
      end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(files.length, 8); end.writeUInt16LE(files.length, 10);
      end.writeUInt32LE(cenBuf.length, 12); end.writeUInt32LE(offset, 16);
      const file = path.join(OUT, name + '.cbz');
      await fsp.writeFile(file, Buffer.concat([...parts, cenBuf, end]));
      return send(res, 200, { file, pages: files.length });
    }
    if (p === '/api/cache/get' && req.method === 'POST') {
      const { provider, lang, texts } = JSON.parse(await readBody(req, 5e6));
      if (!Array.isArray(texts)) return send(res, 400, { error: 'invalid request' });
      const q = db.prepare('SELECT tr FROM tr_cache WHERE provider = ? AND lang = ? AND src = ?');
      return send(res, 200, { hits: texts.map((t) => q.get(String(provider), String(lang), String(t))?.tr ?? null) });
    }
    if (p === '/api/cache/put' && req.method === 'POST') {
      const { provider, lang, pairs } = JSON.parse(await readBody(req, 5e6));
      if (!Array.isArray(pairs) || pairs.some((x) => !Array.isArray(x))) return send(res, 400, { error: 'invalid request' });
      const q = db.prepare('INSERT OR REPLACE INTO tr_cache (provider, lang, src, tr) VALUES (?, ?, ?, ?)');
      for (const [src, tr] of pairs) if (src && tr) q.run(String(provider), String(lang), String(src), String(tr));
      return send(res, 200, { ok: true, n: pairs.length });
    }
    const owner = ''; // single user
    if (p === '/api/keys') return send(res, 200, { ids: db.prepare('SELECT id FROM ukeys WHERE owner = ?').all(owner).map((r) => r.id) });
    if (p === '/api/key' && req.method === 'POST') {
      const { id, key } = JSON.parse(await readBody(req, 1e5));
      if (!id || typeof id !== 'string' || id.length > 300) return send(res, 400, { error: 'provider missing' });
      if (key !== undefined && key !== null && (typeof key !== 'string' || key.length > 2000)) return send(res, 400, { error: 'invalid request' });
      if (key) db.prepare('INSERT INTO ukeys (owner, id, key) VALUES (?, ?, ?) ON CONFLICT(owner, id) DO UPDATE SET key = excluded.key').run(owner, String(id), String(key));
      else db.prepare('DELETE FROM ukeys WHERE owner = ? AND id = ?').run(owner, String(id));
      return send(res, 200, { ok: true });
    }
    if (p.startsWith('/api/llm/')) {
      // Forwarding to an OpenAI-compatible endpoint (to avoid browser CORS restrictions).
      const id = String(req.headers['x-base-url'] || '').replace(/\/+$/, '');
      const key = getKey(id, owner);
      if (!key) return send(res, 400, { error: 'No API key is saved for this provider' });
      const deepl = id === 'deepl';
      const base = deepl ? (key.endsWith(':fx') ? 'https://api-free.deepl.com/v2' : 'https://api.deepl.com/v2') : id;
      // The address is one the user saved a key for; the key is sent only to that address.
      let target; try { target = new URL(base + p.slice('/api/llm'.length)); } catch { target = null; }
      if (!target || !/^https?:$/.test(target.protocol) || target.username || target.password) return send(res, 400, { error: 'API address missing' });
      const headers = { 'content-type': 'application/json', authorization: (deepl ? 'DeepL-Auth-Key ' : 'Bearer ') + key };
      const r = await fetch(target, {
        method: req.method, headers, redirect: 'error', // a redirect could carry the Authorization header elsewhere
        body: req.method === 'POST' ? await readBody(req) : undefined,
        signal: AbortSignal.timeout(300000),
      });
      // The answer is data for the page's own code; it is never served as a document type the browser could render.
      const ct = String(r.headers.get('content-type') || '');
      return send(res, r.status, Buffer.from(await r.arrayBuffer()), /^(application\/json|text\/event-stream)\b/i.test(ct) ? ct : 'text/plain; charset=utf-8');
    }

    for (const [prefix, dir] of Object.entries(MOUNTS)) {
      if (!p.startsWith(prefix)) continue;
      let rel; try { rel = decodeURIComponent(p.slice(prefix.length)); } catch { return send(res, 400, 'bad request', 'text/plain; charset=utf-8'); }
      const f = path.join(dir, path.normalize(rel));
      if (rel.includes('\0') || !inside(dir, f) || !fs.existsSync(f) || !fs.statSync(f).isFile()) return send(res, 404, 'not found', 'text/plain; charset=utf-8');
      res.writeHead(200, { 'content-type': MIME[path.extname(f)] || 'application/octet-stream', 'content-length': fs.statSync(f).size, 'cache-control': 'max-age=86400', ...ISOLATE });
      return fs.createReadStream(f).pipe(res);
    }
    let rel; try { rel = decodeURIComponent(p === '/' ? '/index.html' : p); } catch { return send(res, 400, 'bad request', 'text/plain; charset=utf-8'); }
    const file = path.join(ROOT, path.normalize(rel));
    if (rel.includes('\0') || !inside(ROOT, file)) return send(res, 403, 'forbidden', 'text/plain; charset=utf-8');
    fs.readFile(file, (err, data) => {
      if (err) return send(res, 404, 'not found', 'text/plain; charset=utf-8');
      const type = MIME[path.extname(file)] || 'application/octet-stream';
      if (type.startsWith('text/html')) res.setHeader('content-security-policy', CSP);
      send(res, 200, data, type);
    });
  } catch (e) {
    send(res, 500, { error: e.message });
  }
}).listen(PORT, '127.0.0.1', () => {
  console.log(`AhdComic: http://localhost:${PORT}`);
});
