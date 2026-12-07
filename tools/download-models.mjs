#!/usr/bin/env node
// Downloads the models AhdComic uses from their publishers' repositories on Hugging Face.
// No model file is stored in this repository. Sources and licenses: THIRD_PARTY_NOTICES.md (read it first).
//
// Every file is pinned to an exact repository revision (commit) and checked against a SHA-256 digest before it is
// moved into place; a file that does not match is deleted. Nothing that is downloaded is executed.
//
//   node tools/download-models.mjs                 default set: paddle + lama (about 250 MB)
//   node tools/download-models.mjs manga-ocr       optional group (see the license notes below)
//   node tools/download-models.mjs detector        optional group (see the license notes below)
//   node tools/download-models.mjs --verify        check the installed files, download nothing; fails if a file of the
//                                                  default set is missing or any present file does not match
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { fileURLToPath } from 'node:url';

const root = path.join(path.dirname(path.dirname(fileURLToPath(import.meta.url))), 'models');
const HF = 'https://huggingface.co';

// group -> { optional, note, repos: [{ repo, rev, files: [[target, file in the repository, bytes, sha256]] }] }
// The pins (revision, size, SHA-256) live in public/models.json, which the app also reads to check each model when it is loaded.
const MANIFEST = JSON.parse(fs.readFileSync(path.join(path.dirname(root), 'public', 'models.json'), 'utf8'));
const GROUPS = MANIFEST.groups;
const DERIVED = MANIFEST.derived || {};


const args = process.argv.slice(2);
const verifyOnly = args.includes('--verify');
const unknown = args.filter((a) => a.startsWith('-') && a !== '--verify');
if (unknown.length) { console.error(`Unknown option: ${unknown.join(' ')}`); process.exit(1); }
const want = args.filter((a) => !a.startsWith('-'));
for (const g of want) if (!GROUPS[g]) { console.error(`Unknown group: ${g} (choices: ${Object.keys(GROUPS).join(', ')})`); process.exit(1); }
const groups = want.length ? want : Object.keys(GROUPS).filter((g) => verifyOnly || !GROUPS[g].optional);

const mb = (n) => (n / 1048576).toFixed(1) + ' MB';
const sha256 = (file) => new Promise((ok, bad) => {
  const h = crypto.createHash('sha256');
  fs.createReadStream(file).on('data', (d) => h.update(d)).on('end', () => ok(h.digest('hex'))).on('error', bad);
});

let failed = 0;
for (const g of groups) {
  console.log(`\n[${g}] ${GROUPS[g].note}`);
  for (const { repo, rev, files } of GROUPS[g].repos) for (const [rel, file, size, digest] of files) {
    const dst = path.join(root, rel);
    if (fs.existsSync(dst)) {
      if (await sha256(dst) === digest) { console.log('ok        ', rel); continue; }
      if (verifyOnly) { console.error('MISMATCH  ', rel); failed++; continue; }
      console.log('replace   ', rel, '(digest differs from the pinned one)');
    } else if (verifyOnly) { if (GROUPS[g].optional) console.log('missing    ', rel, '(optional)'); else { console.error('MISSING   ', rel); failed++; } continue; }
    fs.mkdirSync(path.dirname(dst), { recursive: true });
    const url = `${HF}/${repo}/resolve/${rev}/${file}`;
    process.stdout.write(`download   ${rel}  <- ${repo}@${rev.slice(0, 8)} `);
    const part = dst + '.part';
    try {
      const r = await fetch(url);
      if (!r.ok || !r.body) throw new Error(`HTTP ${r.status}`);
      const h = crypto.createHash('sha256'); let n = 0;
      const limit = size || 16 * 1048576; // files without a pinned size are small text files
      const check = async function* (src) { for await (const c of src) { n += c.length; if (n > limit) throw new Error('larger than expected'); h.update(c); yield c; } };
      await pipeline(Readable.fromWeb(r.body), check, fs.createWriteStream(part));
      const got = h.digest('hex');
      if (size && n !== size) throw new Error(`size ${n} differs from the expected ${size}`);
      if (got !== digest) throw new Error(`SHA-256 ${got} differs from the pinned ${digest}`);
      fs.renameSync(part, dst);
      console.log(mb(n), 'verified');
    } catch (e) {
      fs.rmSync(part, { force: true });
      console.error(`\nFAILED: ${rel}: ${e.message}. The file was not kept.`);
      process.exit(1);
    }
  }
}
if (verifyOnly) {
  for (const [rel, [group, , size, digest]] of Object.entries(DERIVED)) {
    if (!groups.includes(group)) continue;
    const dst = path.join(root, rel);
    if (!fs.existsSync(dst)) { console.error('MISSING   ', rel); failed++; continue; }
    const st = fs.statSync(dst);
    if ((size && st.size !== size) || (await sha256(dst)) !== digest) { console.error('MISMATCH  ', rel); failed++; continue; }
    console.log('ok        ', rel);
  }
  console.log(failed ? `\n${failed} required file(s) are missing or do not match the pinned digests.` : '\nAll required files are present and every present file matches its pinned digest.');
  process.exit(failed ? 1 : 0);
}

// The character dictionary of the PaddleOCR recognition models is inside the .yml file; it is extracted as .json for the browser.
if (groups.includes('paddle')) {
  for (const lang of ['latin', 'korean', 'cjk']) {
    const rel = `paddle/${lang}.json`;
    const yml = path.join(root, 'paddle', lang + '.yml'); if (!fs.existsSync(yml)) continue;
    const out = []; let on = false;
    for (const line of fs.readFileSync(yml, 'utf8').split('\n')) {
      if (line.trim().startsWith('character_dict')) { on = true; continue; }
      if (!on) continue;
      const m = line.match(/^\s*-\s?(.*)$/);
      if (!m) { if (line.trim() === '') continue; break; }
      let v = m[1];
      if (v.length >= 2 && v[0] === v[v.length - 1] && (v[0] === "'" || v[0] === '"')) v = v[0] === "'" ? v.slice(1, -1).replace(/''/g, "'") : JSON.parse(v);
      out.push(v);
    }
    if (!out.length) { console.error(`Could not extract the dictionary from ${lang}.yml`); process.exit(1); }
    const buf = Buffer.from(JSON.stringify(out), 'utf8');
    const gotSha = crypto.createHash('sha256').update(buf).digest('hex');
    const pin = DERIVED[rel];
    if (!pin || (pin[2] && buf.length !== pin[2]) || gotSha !== pin[3]) {
      console.error(`FAILED: ${rel} digest ${gotSha} (${buf.length} bytes) differs from the pinned value in models.json.`);
      process.exit(1);
    }
    const dst = path.join(root, rel), part = dst + '.part';
    fs.writeFileSync(part, buf);
    fs.renameSync(part, dst);
    console.log(`dictionary ${rel} (${out.length} characters, verified)`);
  }
}
const skipped = Object.keys(GROUPS).filter((g) => GROUPS[g].optional && !groups.includes(g));
if (skipped.length) console.log(`\nNot downloaded (optional; see THIRD_PARTY_NOTICES.md for sizes and license notes): ${skipped.join(', ')}`);
console.log('Done. Models:', root);
