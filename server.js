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
const crypto = require('node:crypto');

const PORT = Number(process.env.PORT) || 4747;
const ROOT = path.join(__dirname, 'public');
// Data folder (database, projects, output): the application folder unless AHD_DATA is set.
// Resolved once at startup so intentional AHD_DATA paths (including macOS /var -> /private/var or a user symlink)
// work, while any symlink placed on projects/, output/, .session-token, or ahdcomic.db inside it is refused.
const DATA = process.env.AHD_DATA || __dirname;
fs.mkdirSync(DATA, { recursive: true, mode: 0o700 }); // AHD_DATA may name a folder that does not exist yet
const REAL_DATA = fs.realpathSync(DATA);
const OUT = path.join(REAL_DATA, 'output');
const PROJ = path.join(REAL_DATA, 'projects'); // unfinished work: pages + texts + edits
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

// Answers of the API are data for the page's own code. They are never documents: no scripts, no frames, no navigation.
const API_CSP = "default-src 'none'; frame-ancestors 'none'; sandbox";
class Refused extends Error { constructor(status, message) { super(message); this.status = status; } }

/* ---------- Session token ----------
   Listening on 127.0.0.1 keeps other machines out, but not other user accounts on the same computer: any local process
   can connect to the port. So every /api/ request must carry a secret that only the user who started the server can
   read: a random token stored in the data folder with owner-only permissions. The launcher (or the address printed at
   start) hands it to the browser in the URL fragment, which is never sent over the network; the page keeps it in its
   own storage and sends it in the x-ahd-token header. It is not a cookie: cookies are shared between all ports of
   localhost and are attached automatically by the browser, a header is neither. */
const TOKEN_FILE = path.join(REAL_DATA, '.session-token');
const NOFOLLOW = fs.constants.O_NOFOLLOW || 0; // not available on Windows; the lstat checks below still apply there
let TOKEN = '';
try {
  const ls = fs.lstatSync(TOKEN_FILE);
  if (!ls.isSymbolicLink() && ls.isFile() && ls.nlink === 1) {
    const fd = fs.openSync(TOKEN_FILE, fs.constants.O_RDONLY | NOFOLLOW);
    try {
      const st = fs.fstatSync(fd);
      if (st.isFile() && st.nlink === 1 && st.size <= 512) TOKEN = fs.readFileSync(fd, 'utf8').trim();
    } finally { fs.closeSync(fd); }
  }
} catch { /* first start */ }
if (!/^[A-Za-z0-9_-]{43}$/.test(TOKEN)) {
  TOKEN = crypto.randomBytes(32).toString('base64url');
  fs.rmSync(TOKEN_FILE, { force: true });
  const fd = fs.openSync(TOKEN_FILE, fs.constants.O_WRONLY | fs.constants.O_CREAT | fs.constants.O_EXCL | NOFOLLOW, 0o600);
  try { fs.writeSync(fd, TOKEN + '\n'); } finally { fs.closeSync(fd); }
}
fs.chmodSync(TOKEN_FILE, 0o600);
const tokenOk = (req) => {
  const got = Buffer.from(String(req.headers['x-ahd-token'] || '')), want = Buffer.from(TOKEN);
  return got.length === want.length && crypto.timingSafeEqual(got, want);
};

/* ---------- Files under the data folder ----------
   Both the main sub-roots (projects/, output/) and individual entries inside them are verified with lstat/realpath
   so symbolic links and hard-linked files cannot escape the resolved data folder. (Between the check and the open
   a parent folder could be swapped by another process of the same user; the final file is protected by O_NOFOLLOW
   where the platform has it.) */
async function safeRoot(base, create) {
  let st = await fsp.lstat(base).catch(() => null);
  if (!st) {
    if (!create) return null;
    await fsp.mkdir(base, { mode: 0o700 }).catch((e) => { if (e.code !== 'EEXIST') throw e; });
    st = await fsp.lstat(base).catch(() => null);
  }
  if (!st || st.isSymbolicLink() || !st.isDirectory()) throw new Refused(400, 'links are not allowed here');
  const realBase = await fsp.realpath(base);
  if (realBase !== base || !inside(REAL_DATA, realBase)) throw new Refused(400, 'links are not allowed here');
  return realBase;
}
async function safeDir(base, name, create) {
  const root = await safeRoot(base, create);
  if (!root) return null;
  const dir = path.join(root, name);
  if (create) await fsp.mkdir(dir).catch((e) => { if (e.code !== 'EEXIST') throw e; });
  const st = await fsp.lstat(dir).catch(() => null);
  if (!st) return null;
  if (st.isSymbolicLink() || !st.isDirectory() || (await fsp.realpath(dir)) !== dir) throw new Refused(400, 'links are not allowed here');
  return dir;
}
async function safeRead(dir, name, limit = 200 * 1024 * 1024) {
  const file = path.join(dir, name);
  const ls = await fsp.lstat(file).catch(() => null);
  if (!ls) return null;
  if (ls.isSymbolicLink() || !ls.isFile() || ls.nlink > 1) throw new Refused(400, 'links are not allowed here');
  const fh = await fsp.open(file, fs.constants.O_RDONLY | NOFOLLOW);
  try {
    const st = await fh.stat();
    if (!st.isFile() || st.nlink > 1 || st.size > limit) throw new Refused(400, 'invalid file');
    return await fh.readFile();
  } finally { await fh.close(); }
}
async function safeWrite(dir, name, data) {
  const file = path.join(dir, name);
  const ls = await fsp.lstat(file).catch(() => null);
  if (ls && (ls.isSymbolicLink() || !ls.isFile() || ls.nlink > 1)) throw new Refused(400, 'links are not allowed here');
  const fh = await fsp.open(file, fs.constants.O_WRONLY | fs.constants.O_CREAT | NOFOLLOW, 0o600);
  try {
    const st = await fh.stat();
    if (!st.isFile() || st.nlink > 1) throw new Refused(400, 'links are not allowed here');
    await fh.truncate(0); await fh.writeFile(data);
  } finally { await fh.close(); }
  return file;
}
// The only files a project consists of, and the only page files that are written to the output folder.
const PROJECT_FILE = /^(state\.json|(orig|out)-\d{3,5}\.(png|jpg))$/;
const PAGE_FILE = /\.(jpg|jpeg|png|webp)$/i;
const isJson = (b) => { try { const j = JSON.parse(b.toString('utf8')); return j !== null && typeof j === 'object'; } catch { return false; } };
const LLM_MAX = 32 * 1024 * 1024; // largest provider answer that is passed on
const loopback = (h) => h === 'localhost' || h === '[::1]' || /^127(\.\d{1,3}){3}$/.test(h);

// API keys live only in this file; they are never sent back to the browser.
const DB_FILE = path.join(REAL_DATA, 'ahdcomic.db');
{
  const ls = fs.lstatSync(DB_FILE, { throwIfNoEntry: false });
  if (ls && (ls.isSymbolicLink() || !ls.isFile() || ls.nlink > 1)) {
    throw new Error('ahdcomic.db must be a regular file (links are not allowed)');
  }
}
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
  proc.on('exit', die); proc.on('error', die); proc.stdin.on('error', () => { });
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
  ocrQueue = job.catch(() => { });
  return job;
}

// This edition runs only on this computer: there is no login, account or server mode.
const HOSTS = new Set(['localhost', '127.0.0.1']);
const VALID_HOSTS = new Set([`localhost:${PORT}`, `127.0.0.1:${PORT}`]);
const LLM_PATHS = new Set(['/chat/completions', '/models', '/translate']);
const send = (res, code, body, type = 'application/json; charset=utf-8') => {
  res.writeHead(code, { 'content-type': type, 'cache-control': 'no-store', ...ISOLATE });
  res.end(typeof body === 'string' || Buffer.isBuffer(body) ? body : JSON.stringify(body));
};
const readBody = (req, limit = 80 * 1024 * 1024) => new Promise((ok, bad) => {
  const chunks = []; let n = 0;
  req.on('data', (c) => { n += c.length; if (n > limit) { bad(new Refused(413, 'too large')); req.destroy(); } else chunks.push(c); });
  req.on('end', () => ok(Buffer.concat(chunks)));
  req.on('error', bad);
});
const bodyJson = async (req, limit) => {
  let j;
  try { j = JSON.parse((await readBody(req, limit)).toString('utf8')); } catch (e) { if (e instanceof Refused) throw e; throw new Refused(400, 'invalid request'); }
  if (!j || typeof j !== 'object' || Array.isArray(j)) throw new Refused(400, 'invalid request');
  return j;
};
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
    if (!VALID_HOSTS.has(String(req.headers.host || '').toLowerCase())) return send(res, 403, { error: 'forbidden' });
    // Cross-site request protection. Browsers attach Origin to cross-origin POSTs and Sec-Fetch-Site to every
    // request; a request that carries either header must come from this app's own page (or be a direct navigation).
    const origin = req.headers.origin;
    if (origin !== undefined) {
      let ok = false;
      try { const o = new URL(origin); ok = o.origin === origin && HOSTS.has(o.hostname) && (o.port || '80') === String(PORT) && o.protocol === 'http:' && !o.username && !o.password; } catch { ok = false; } // "null" and malformed origins are rejected
      if (!ok) return send(res, 403, { error: 'forbidden' });
    }
    const site = req.headers['sec-fetch-site'];
    if (site !== undefined && site !== 'same-origin' && site !== 'none') return send(res, 403, { error: 'forbidden' });
    if (req.method !== 'GET' && req.method !== 'HEAD' && req.method !== 'POST') return send(res, 405, { error: 'method not allowed' });

    const url = new URL(req.url, 'http://localhost');
    const p = url.pathname;
    // Launcher identity verification (AHD-04): proves possession of TOKEN via HMAC without revealing TOKEN.
    if (p === '/identify') {
      res.setHeader('content-security-policy', API_CSP);
      if (req.method !== 'GET') return send(res, 405, { error: 'method not allowed' });
      const nonce = String(url.searchParams.get('nonce') || '');
      if (!/^[0-9a-f]{32,64}$/.test(nonce)) return send(res, 400, { error: 'invalid request' });
      const proof = crypto.createHmac('sha256', TOKEN).update(`ahdcomic-identify:${PORT}:${nonce}`).digest('hex');
      return send(res, 200, { proof });
    }
    if (p.startsWith('/api/')) {
      res.setHeader('content-security-policy', API_CSP);
      if (!tokenOk(req)) return send(res, 401, { error: 'not signed in' });
    }

    if (p === '/api/info') return send(res, 200, { mac: process.platform === 'darwin' });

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
      const fh = await fsp.open(file, fs.constants.O_RDONLY);
      let data;
      try {
        const st = await fh.stat();
        if (!st.isFile() || st.size > 200 * 1024 * 1024) return send(res, 400, { error: 'not an image' });
        data = await fh.readFile();
      } finally { await fh.close(); }
      if (!looksLikeImage(data)) return send(res, 400, { error: 'not an image' });
      return send(res, 200, data, MIME[ext]);
    }
    if (p === '/api/save' && req.method === 'POST') {
      const name = safeName(url.searchParams.get('name') || 'page.jpg');
      if (!PAGE_FILE.test(name)) return send(res, 400, { error: 'file name not allowed' });
      const data = await readBody(req);
      if (!looksLikeImage(data)) return send(res, 400, { error: 'not an image' });
      const dir = await safeDir(OUT, safeName(url.searchParams.get('project') || 'project'), true);
      return send(res, 200, { file: await safeWrite(dir, name, data), dir });
    }
    if (p === '/api/ocr' && req.method === 'POST') {
      // macOS built-in OCR: write the image to a temporary file and have the running helper read it.
      const data = await readBody(req);
      if (!looksLikeImage(data)) return send(res, 400, { error: 'not an image' });
      const tmp = path.join(os.tmpdir(), `ahdcomic-${process.pid}-${crypto.randomBytes(12).toString('hex')}.png`);
      await fsp.writeFile(tmp, data, { flag: 'wx', mode: 0o600 }); // 'wx': fails if the name already exists (no link can be followed)
      const lines = await ocr(tmp).finally(() => fsp.unlink(tmp).catch(() => { }));
      if (lines.error) return send(res, 500, lines);
      return send(res, 200, lines);
    }
    // --- Projects: work is written to disk and later reopened where it was left ---
    if (p === '/api/projects') {
      const root = await safeRoot(PROJ, false);
      if (!root) return send(res, 200, []);
      const list = [];
      for (const e of await fsp.readdir(root, { withFileTypes: true }).catch(() => [])) {
        if (!e.isDirectory()) continue; // a linked folder is not a directory entry and is not listed
        const st = await fsp.lstat(path.join(root, e.name, 'state.json')).catch(() => null);
        if (st && st.isFile()) list.push({ name: e.name, mtime: st.mtimeMs });
      }
      return send(res, 200, list.sort((a, b) => b.mtime - a.mtime));
    }
    if (p === '/api/project/put' && req.method === 'POST') {
      const name = String(url.searchParams.get('name') || '');
      if (!PROJECT_FILE.test(name)) return send(res, 400, { error: 'file name not allowed' });
      const data = await readBody(req);
      if (name === 'state.json' ? !isJson(data) : !looksLikeImage(data)) return send(res, 400, { error: 'invalid file' });
      const dir = await safeDir(PROJ, safeName(url.searchParams.get('project') || 'project'), true);
      await safeWrite(dir, name, data);
      return send(res, 200, { ok: true });
    }
    if (p === '/api/project/get') {
      const name = String(url.searchParams.get('name') || '');
      if (!PROJECT_FILE.test(name)) return send(res, 400, { error: 'file name not allowed' });
      const dir = await safeDir(PROJ, safeName(url.searchParams.get('project') || ''), false);
      const data = dir && await safeRead(dir, name);
      if (!data) return send(res, 404, { error: 'not found' });
      // The type comes from the fixed list of names above, never from the content.
      return send(res, 200, data, name === 'state.json' ? MIME['.json'] : MIME[path.extname(name)]);
    }
    if (p === '/api/project/delete' && req.method === 'POST') {
      const name = safeName(url.searchParams.get('project') || '');
      if (!name) return send(res, 400, { error: 'name missing' });
      const root = await safeRoot(PROJ, false);
      if (!root) return send(res, 200, { ok: true });
      const target = path.join(root, name), st = await fsp.lstat(target).catch(() => null);
      if (st && st.isSymbolicLink()) await fsp.unlink(target); // remove the link itself, never what it points at
      else if (st) await fsp.rm(target, { recursive: true, force: true });
      return send(res, 200, { ok: true });
    }
    // --- CBZ: gathers the pages in output/<project>/ into a single file (uncompressed zip) ---
    if (p === '/api/cbz' && req.method === 'POST') {
      const name = safeName(url.searchParams.get('project') || 'project');
      const outRoot = await safeRoot(OUT, false);
      const dir = outRoot ? await safeDir(OUT, name, false) : null;
      const pagesIn = [];
      for (const f of dir ? (await fsp.readdir(dir)).filter((x) => PAGE_FILE.test(x)).sort() : []) {
        const data = await safeRead(dir, f).catch(() => null); // links and non-files are left out
        if (data && looksLikeImage(data)) pagesIn.push([f, data]);
      }
      if (!pagesIn.length) return send(res, 400, { error: 'write the pages with Save first' });
      const parts = [], central = [];
      let offset = 0;
      for (const [f, data] of pagesIn) {
        const nameBuf = Buffer.from(f), crc = zlib.crc32(data);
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
      end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(pagesIn.length, 8); end.writeUInt16LE(pagesIn.length, 10);
      end.writeUInt32LE(cenBuf.length, 12); end.writeUInt32LE(offset, 16);
      const file = await safeWrite(outRoot, name + '.cbz', Buffer.concat([...parts, cenBuf, end]));
      return send(res, 200, { file, pages: pagesIn.length });
    }
    const short = (v, n) => (typeof v === 'string' && v.length <= n ? v : null);
    if (p === '/api/cache/get' && req.method === 'POST') {
      const { provider, lang, texts } = await bodyJson(req, 5e6);
      if (short(provider, 300) === null || short(lang, 100) === null || !Array.isArray(texts) || texts.length > 1000) return send(res, 400, { error: 'invalid request' });
      const q = db.prepare('SELECT tr FROM tr_cache WHERE provider = ? AND lang = ? AND src = ?');
      return send(res, 200, { hits: texts.map((t) => (short(t, 8000) === null ? null : q.get(provider, lang, t)?.tr ?? null)) });
    }
    if (p === '/api/cache/put' && req.method === 'POST') {
      const { provider, lang, pairs } = await bodyJson(req, 5e6);
      if (short(provider, 300) === null || short(lang, 100) === null || !Array.isArray(pairs) || pairs.length > 1000) return send(res, 400, { error: 'invalid request' });
      const q = db.prepare('INSERT OR REPLACE INTO tr_cache (provider, lang, src, tr) VALUES (?, ?, ?, ?)');
      let n = 0;
      for (const pair of pairs) {
        if (!Array.isArray(pair)) return send(res, 400, { error: 'invalid request' });
        const src = short(pair[0], 8000), tr = short(pair[1], 8000);
        if (src && tr) { q.run(provider, lang, src, tr); n++; }
      }
      return send(res, 200, { ok: true, n });
    }
    const owner = ''; // single user
    if (p === '/api/keys') return send(res, 200, { ids: db.prepare('SELECT id FROM ukeys WHERE owner = ?').all(owner).map((r) => r.id) });
    if (p === '/api/key' && req.method === 'POST') {
      const { id, key } = await bodyJson(req, 1e5);
      if (!id || typeof id !== 'string' || id.length > 300) return send(res, 400, { error: 'provider missing' });
      if (key !== undefined && key !== null && (typeof key !== 'string' || key.length > 2000)) return send(res, 400, { error: 'invalid request' });
      if (key) db.prepare('INSERT INTO ukeys (owner, id, key) VALUES (?, ?, ?) ON CONFLICT(owner, id) DO UPDATE SET key = excluded.key').run(owner, id, key);
      else db.prepare('DELETE FROM ukeys WHERE owner = ? AND id = ?').run(owner, id);
      return send(res, 200, { ok: true });
    }
    if (p.startsWith('/api/llm/')) {
      // Forwarding only to the three endpoints used for translation/models (other provider endpoints cannot be reached with this key).
      const sub = p.slice('/api/llm'.length);
      if (!LLM_PATHS.has(sub)) return send(res, 404, { error: 'not found' });
      const id = String(req.headers['x-base-url'] || '').replace(/\/+$/, '');
      const key = getKey(id, owner);
      if (!key) return send(res, 400, { error: 'No API key is saved for this provider' });
      const deepl = id === 'deepl';
      const base = deepl ? (key.endsWith(':fx') ? 'https://api-free.deepl.com/v2' : 'https://api.deepl.com/v2') : id;
      // The address is one the user saved a key for; the key is sent only to that address.
      let target; try { target = new URL(base + sub); } catch { target = null; }
      if (!target || !/^https?:$/.test(target.protocol) || target.username || target.password) return send(res, 400, { error: 'API address missing' });
      // The key and the text travel unencrypted over plain http. That is accepted only for a model server on this
      // computer; AHD_ALLOW_HTTP=1 lifts the restriction for people who run one elsewhere on a network they trust.
      if (target.protocol === 'http:' && !loopback(target.hostname) && process.env.AHD_ALLOW_HTTP !== '1') return send(res, 400, { error: 'Unencrypted http addresses are only allowed on this computer (localhost)' });
      const headers = { 'content-type': 'application/json', authorization: (deepl ? 'DeepL-Auth-Key ' : 'Bearer ') + key };
      const r = await fetch(target, {
        method: req.method, headers, redirect: 'error', // a redirect could carry the Authorization header elsewhere
        body: req.method === 'POST' ? await readBody(req) : undefined,
        signal: AbortSignal.timeout(300000),
      });
      // The answer is data for the page's own code; it is never served as a document type the browser could render.
      const ct = String(r.headers.get('content-type') || '');
      // The answer is read with an upper bound; a provider cannot make the server buffer an endless stream.
      const chunks = []; let size = 0;
      if (r.body) for await (const c of r.body) { size += c.length; if (size > LLM_MAX) { await r.body.cancel().catch(() => { }); return send(res, 502, { error: 'The answer of the provider is too large' }); } chunks.push(c); }
      return send(res, r.status, Buffer.concat(chunks), /^(application\/json|text\/event-stream)\b/i.test(ct) ? ct : 'text/plain; charset=utf-8');
    }

    // Static files: the application's own page, the models and onnxruntime-web. The real location of the file (after
    // resolving links) must lie inside the real location of its folder; the folder itself may be a link the user made.
    const serve = async (base, rel, cache) => {
      const f = path.join(base, path.normalize(rel));
      if (rel.includes('\0') || !inside(base, f)) return false;
      const [realBase, real] = await Promise.all([fsp.realpath(base), fsp.realpath(f)]).catch(() => [null, null]);
      if (!real || !inside(realBase, real)) return false;
      const st = await fsp.stat(real); if (!st.isFile()) return false;
      const type = MIME[path.extname(real)] || 'application/octet-stream';
      const headers = { 'content-type': type, 'content-length': st.size, 'cache-control': cache, ...ISOLATE };
      if (type.startsWith('text/html')) headers['content-security-policy'] = CSP;
      res.writeHead(200, headers);
      if (req.method === 'HEAD') res.end(); else fs.createReadStream(real).pipe(res);
      return true;
    };
    for (const [prefix, dir] of Object.entries(MOUNTS)) {
      if (!p.startsWith(prefix)) continue;
      let rel; try { rel = decodeURIComponent(p.slice(prefix.length)); } catch { return send(res, 400, 'bad request', 'text/plain; charset=utf-8'); }
      if (!(await serve(dir, rel, 'max-age=86400'))) return send(res, 404, 'not found', 'text/plain; charset=utf-8');
      return;
    }
    let rel; try { rel = decodeURIComponent(p === '/' ? '/index.html' : p); } catch { return send(res, 400, 'bad request', 'text/plain; charset=utf-8'); }
    if (!(await serve(ROOT, rel, 'no-store'))) return send(res, 404, 'not found', 'text/plain; charset=utf-8');
  } catch (e) {
    if (res.headersSent) return res.destroy();
    send(res, e instanceof Refused ? e.status : 500, { error: e.message });
  }
}).listen(PORT, '127.0.0.1', () => {
  // The address carries the session token in its fragment; open this one the first time (see the comment at TOKEN_FILE).
  console.log(`AhdComic: http://localhost:${PORT}/#token=${TOKEN}`);
});
