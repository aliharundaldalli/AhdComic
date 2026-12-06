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
//   node tools/download-models.mjs --verify        only check the files that are already present; downloads nothing
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { fileURLToPath } from 'node:url';

const root = path.join(path.dirname(path.dirname(fileURLToPath(import.meta.url))), 'models');
const HF = 'https://huggingface.co';

// group -> { optional, note, repos: [{ repo, rev, files: [[target, file in the repository, bytes, sha256]] }] }
const GROUPS = {
  paddle: {
    note: 'PP-OCRv5 mobile text detection and recognition (Latin, Korean, Chinese/Japanese). Apache-2.0.',
    repos: [
      { repo: 'PaddlePaddle/PP-OCRv5_mobile_det_onnx', rev: 'e6f4fa85f00e168c862bc462aebca69eef9b3d3d', files: [
        ['paddle/det.onnx', 'inference.onnx', 4826518, 'a431985659dc921974177a95adcfbb90fd9e51989a5e04d70d0b75f597b6e61d']] },
      { repo: 'PaddlePaddle/latin_PP-OCRv5_mobile_rec_onnx', rev: '89d3a50e2c27e2e7cceeab0e944c25c807d5db4f', files: [
        ['paddle/latin.onnx', 'inference.onnx', 8042023, '7888113072263cb471b93f66dd5e2ad70548dc526fa1ace760d0d973dd121498'],
        ['paddle/latin.yml', 'inference.yml', 0, '0bbe984570f597af3638e50bdf2e8276f3ab26a61966096538b3b0d1849f5c84']] },
      { repo: 'PaddlePaddle/korean_PP-OCRv5_mobile_rec_onnx', rev: '5c6f574b8e2230adf4287b33e736d71b9fabd28e', files: [
        ['paddle/korean.onnx', 'inference.onnx', 13418787, '92f0b7785e64fc9090106a241cf4c1eb97472824558272751b88a2a4476d3a08'],
        ['paddle/korean.yml', 'inference.yml', 0, 'f757fa1c40e99edcf27e9cce879b93eb2a51fa46f5ef39095689b8c37dd75998']] },
      { repo: 'PaddlePaddle/PP-OCRv5_mobile_rec_onnx', rev: 'ed152b8b495f84de93cda5709d768548a9127622', files: [
        ['paddle/cjk.onnx', 'inference.onnx', 16534782, 'da72dc72ca4dc220df0dfde68c1dedc31c58d3e76a25871122e5056227d50092'],
        ['paddle/cjk.yml', 'inference.yml', 0, '5dfeb2777f6d0db8177d8128a8acfcf6e6276dc4ac73ea3bf0dc06d6a5e85d8e']] },
    ],
  },
  lama: {
    note: 'LaMa inpainting fine-tuned for manga. Repository label: Apache-2.0 (LaMa: Apache-2.0; lama-manga: MIT).',
    repos: [{ repo: 'mayocream/lama-manga-onnx', rev: 'b55497aadbfcb9740e1ed16f008268d71b4f3f79', files: [
      ['lama/lama-manga.onnx', 'lama-manga.onnx', 207482644, '4512adab295ee5a5e02ccd1bdf8d45dccbac88309d9cff1532ffd5de876f02a4']] }],
  },
  'manga-ocr': {
    optional: true,
    note: 'Japanese OCR. LICENSE STATUS UNCLEAR: this ONNX conversion repository states no license (the models it is derived from are Apache-2.0).',
    repos: [{ repo: 'l0wgear/manga-ocr-2025-onnx', rev: 'e8b27bbd3f424fe3877e0bda704d6a920e4f0a33', files: [
      ['manga-ocr/encoder_model.onnx', 'encoder_model.onnx', 22356885, 'f87668ae0f62d6f032dac6b213e8c0fea84cd15895ac8cab624cc9a2f49d4a27'],
      ['manga-ocr/decoder_model.onnx', 'decoder_model.onnx', 118053454, '6b1fb216d542c4b2a4fa5b9d7ae3522081eb85fb959d2cecd28055af956a8a5e'],
      ['manga-ocr/vocab.txt', 'vocab.txt', 0, '344fbb6b8bf18c57839e924e2c9365434697e0227fac00b88bb4899b78aa594d']] }],
  },
  detector: {
    optional: true,
    note: 'Comic text detector. LICENSE STATUS UNCLEAR: the ONNX repository is labelled Apache-2.0, the project it was converted from is GPL-3.0.',
    repos: [{ repo: 'mayocream/comic-text-detector-onnx', rev: 'a5d67ec772adef819ef5b0e7aa701fcf4c8bf74a', files: [
      ['detector/comic-text-detector.onnx', 'comic-text-detector.onnx', 94669756, '1a86ace74961413cbd650002e7bb4dcec4980ffa21b2f19b86933372071d718f']] }],
  },
};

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
    } else if (verifyOnly) { console.log('missing   ', rel); continue; }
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
if (verifyOnly) { console.log(failed ? `\n${failed} file(s) do not match the pinned digests.` : '\nAll present files match the pinned digests.'); process.exit(failed ? 1 : 0); }

// The character dictionary of the PaddleOCR recognition models is inside the .yml file; it is extracted as .json for the browser.
for (const lang of ['latin', 'korean', 'cjk']) {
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
  fs.writeFileSync(path.join(root, 'paddle', lang + '.json'), JSON.stringify(out));
  console.log(`dictionary paddle/${lang}.json (${out.length} characters)`);
}
const skipped = Object.keys(GROUPS).filter((g) => GROUPS[g].optional && !groups.includes(g));
if (skipped.length) console.log(`\nNot downloaded (optional, license status unclear; see THIRD_PARTY_NOTICES.md): ${skipped.join(', ')}`);
console.log('Done. Models:', root);
