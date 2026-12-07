#!/usr/bin/env node
// Verifies whether the process listening on 127.0.0.1:PORT is our AhdComic instance by proving possession of
// the local session token via an HMAC-SHA256 challenge. The token itself is never sent over HTTP or argv.
// Exit codes: 0 = verified AhdComic instance, 1 = port occupied by another process/instance, 2 = port is closed.
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const PORT = Number(process.env.PORT) || 4747;
const DATA_DIR = process.env.AHD_DATA || ROOT;
const TOKEN_FILE = process.env.AHD_TOKEN_FILE || path.join(DATA_DIR, '.session-token');
const NOFOLLOW = fs.constants.O_NOFOLLOW || 0;

function readTokenSafe(filePath) {
  let fd;
  try {
    const ls = fs.lstatSync(filePath);
    if (ls.isSymbolicLink() || !ls.isFile() || ls.nlink > 1) return null;
    fd = fs.openSync(filePath, fs.constants.O_RDONLY | NOFOLLOW);
    const st = fs.fstatSync(fd);
    if (!st.isFile() || st.nlink > 1 || st.size > 512) return null;
    const tok = fs.readFileSync(fd, 'utf8').trim();
    return /^[A-Za-z0-9_-]{43}$/.test(tok) ? tok : null;
  } catch {
    return null;
  } finally {
    if (fd !== undefined) try { fs.closeSync(fd); } catch { /* ignore */ }
  }
}

const portOpen = await new Promise((resolve) => {
  const sock = net.connect({ host: '127.0.0.1', port: PORT });
  const timer = setTimeout(() => { sock.destroy(); resolve(false); }, 1000);
  sock.on('connect', () => { clearTimeout(timer); sock.destroy(); resolve(true); });
  sock.on('error', () => { clearTimeout(timer); resolve(false); });
});

if (!portOpen) process.exit(2);

const token = readTokenSafe(TOKEN_FILE);
if (!token) process.exit(1);

const nonce = crypto.randomBytes(16).toString('hex');
const expected = crypto.createHmac('sha256', token).update(`ahdcomic-identify:${PORT}:${nonce}`).digest('hex');

const proof = await new Promise((resolve) => {
  const req = http.request({
    host: '127.0.0.1',
    port: PORT,
    path: `/identify?nonce=${nonce}`,
    method: 'GET',
    headers: { host: `localhost:${PORT}` },
    timeout: 1500,
  }, (res) => {
    const chunks = [];
    let n = 0;
    res.on('data', (c) => { n += c.length; if (n <= 4096) chunks.push(c); else req.destroy(); });
    res.on('end', () => {
      if (res.statusCode !== 200) return resolve(null);
      try { resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')).proof); } catch { resolve(null); }
    });
  });
  req.on('timeout', () => { req.destroy(); resolve(null); });
  req.on('error', () => resolve(null));
  req.end();
});

if (typeof proof !== 'string' || !/^[0-9a-f]{64}$/.test(proof)) process.exit(1);
const ok = crypto.timingSafeEqual(Buffer.from(proof, 'hex'), Buffer.from(expected, 'hex'));
process.exit(ok ? 0 : 1);
