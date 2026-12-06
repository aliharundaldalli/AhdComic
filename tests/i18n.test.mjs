// Interface language consistency: every string passed to t() has a Turkish entry, placeholders match,
// and the static markup contains no text that the Turkish dictionary misses.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import { shadowedCalls } from './shadow-check.mjs';

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const read = (f) => fs.readFileSync(path.join(ROOT, f), 'utf8');

function dictionary() {
  const sandbox = { window: {} };
  for (const f of fs.readdirSync(path.join(ROOT, 'public/lang')).filter((n) => n.startsWith('tr.'))) vm.runInNewContext(read('public/lang/' + f), sandbox);
  return sandbox.window.AHD_TR;
}
// String literals given as the first argument of t( ... ). Only plain literals are allowed there.
function calls(src) {
  const out = []; const re = /(?<![\w$.])t\(\s*(['"])((?:\\.|(?!\1)[^\\\n])*)\1/g; let m;
  while ((m = re.exec(src))) out.push(vm.runInNewContext(m[1] + m[2] + m[1]));
  return out;
}
const holes = (s) => [...new Set(s.match(/\{\d+\}/g) || [])].sort().join();

test('every t() string in the client code has a Turkish translation', () => {
  const dict = dictionary(); const missing = [];
  for (const f of ['public/app.js', 'public/local.js', 'public/auth.js']) for (const k of calls(read(f))) if (!Object.hasOwn(dict, k)) missing.push(`${f}: ${k}`);
  assert.deepEqual(missing, []);
});

test('t() is never called with a template literal or a concatenation', () => {
  for (const f of ['public/app.js', 'public/local.js', 'public/auth.js']) {
    const bad = read(f).match(/(?<![\w$.])t\(\s*`/g) || [];
    assert.equal(bad.length, 0, f);
  }
});

test('placeholders are the same in the English key and the Turkish value', () => {
  const dict = dictionary(); const bad = [];
  for (const [k, v] of Object.entries(dict)) if (holes(k) !== holes(v)) bad.push(k);
  assert.deepEqual(bad, []);
});

test('server error messages have a Turkish translation', () => {
  const dict = dictionary(); const src = read('server.js'); const missing = [];
  const re = /error:\s*'((?:\\.|[^'\\])*)'/g; let m;
  while ((m = re.exec(src))) if (!Object.hasOwn(dict, m[1])) missing.push(m[1]);
  assert.deepEqual(missing, []);
});

test('static markup: visible text and title/placeholder attributes have a Turkish translation', () => {
  const dict = dictionary();
  let html = read('public/index.html').replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>|<!--[\s\S]*?-->/g, '');
  const norm = (s) => s.replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/\s+/g, ' ').trim();
  const missing = [];
  for (const m of html.matchAll(/\s(?:title|placeholder|aria-label)="([^"]*)"/g)) { const k = norm(m[1]); if (k && /[A-Za-z]{3}/.test(k) && !Object.hasOwn(dict, k)) missing.push('attr: ' + k); }
  for (const m of html.replace(/<textarea[\s\S]*?<\/textarea>/g, '').matchAll(/>([^<]+)</g)) { const k = norm(m[1]); if (k && /[A-Za-z]{3}/.test(k) && !Object.hasOwn(dict, k)) missing.push('text: ' + k); }
  // Names that are the same in both languages (brands, technical names, units).
  const same = new Set(JSON.parse(read('tests/i18n-untranslated.json')));
  assert.deepEqual(missing.filter((x) => !same.has(x.replace(/^(attr|text): /, ''))), []);
});

test('no local variable named t hides the translator where t() is called', () => {
  for (const f of ['public/app.js', 'public/local.js', 'public/auth.js']) assert.deepEqual(shadowedCalls(path.join(ROOT, f)), [], f);
});
