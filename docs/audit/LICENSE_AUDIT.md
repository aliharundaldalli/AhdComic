# License and provenance audit

Date: 2026-12-07. Scope: the open edition of AhdComic (this repository).
Carried out by the author with an AI coding assistant. **Not an independent audit and not legal advice.**
Every statement below is tagged with how it was established:

- **[verified]** — checked against a primary source during this audit (repository metadata, license file, file hash,
  dependency manifest, or a search of the development record).
- **[source review]** — concluded from reading this repository's code.
- **[not verifiable]** — could not be established with the evidence available.

## 1. What is in the repository

| Content | Origin | License | Basis |
|---|---|---|---|
| `server.js`, `public/*.js`, `public/index.html`, `public/style.css`, `public/lang/*`, `tools/*`, `tests/*`, docs | written for this project | GPL-3.0-or-later (author's choice) | [source review] + development record, section 3 |
| `public/fonts/*.ttf` + `OFL-*.txt` | Google Fonts | SIL OFL 1.1; license texts are shipped next to the fonts | [verified] |
| `tests/fixtures/*.png` | drawn by `tests/fixtures/make-fixtures.js` (stick figures and sentences written for the tests) | same as the project | [verified] — generated during this audit |
| `LICENSE` | GPL-3.0 text | — | [verified] |

Not in the repository: model weights, `node_modules`, any page of a published comic, any database or project data.
[verified] by listing the tracked files and by the SHA-256 list in the audit package.

## 2. Dependencies

One direct dependency, `onnxruntime-web` 1.31.1 (MIT), and 17 transitive packages: MIT, BSD-3-Clause, Apache-2.0 and
ISC only. [verified] from `package-lock.json` (lockfile version 3, every entry has an `integrity` hash) and the
packages' own manifests. `npm audit` reported 0 known vulnerabilities on 2026-12-07 [verified]. All of these licenses
are compatible with distribution under GPL-3.0-or-later and equally with a permissive license. The packages are
installed by the user; they are not redistributed in this repository.

## 3. Was code taken or ported from another project?

### Koharu

Koharu (`koharu-rs/koharu`, Rust, `MIT OR Apache-2.0` per its `Cargo.toml` [verified]) was the inspiration for the
idea and for the choice of models.

- The development record (the complete assistant transcript of the session in which AhdComic was written, one file,
  about 57 MB) was searched for every access to the Koharu checkout. Koharu was cloned once to a scratch folder. The
  accesses were: its `Cargo.toml`, the first lines of its license files, its README, the first lines of `AGENTS.md`,
  a file listing with sizes, a directory listing of `crates/koharu-ml/src/lama`, and keyword searches (webtoon /
  manhwa / long strip; colour types). **No Koharu source file was opened for reading.** [verified] by transcript
  search.
- The current Koharu checkout contains no PaddleOCR pipeline: the string "paddle" occurs only in `CHANGELOG.md` and
  `crates/koharu-config/src/lib.rs`; there is no DB post-processing, unclip or CTC decoding code to port. [verified]
- Koharu is Rust; AhdComic is JavaScript. No file, function or comment in this repository matches Koharu's.
  [source review]

Conclusion: no Koharu code is contained or ported. Even if a reviewer disagreed, Koharu's license (MIT OR
Apache-2.0) would permit it with attribution. The mapping requested for the audit package is therefore:

| AhdComic file | Koharu source it derives from |
|---|---|
| all files | none |

### PaddleOCR pipeline in `public/local.js`

The JavaScript pipeline (lines ~203–415) was written for this project. It re-implements the published PaddleOCR
inference procedure so that the official ONNX models can be run in the browser:

| Step in `local.js` | What it follows | Source of the numbers |
|---|---|---|
| Detection pre-processing: BGR order, ImageNet mean/std, long side scaled to 960, sides rounded to multiples of 32 | PP-OCR detection inference configuration | the models' published configuration (`inference.yml` in the model repositories) and PaddleOCR documentation |
| Detection post-processing: probability map → threshold 0.3 → connected components → box score ≥ 0.6 → expansion ("unclip") ratio 1.5 | DB (Differentiable Binarization) post-processing as described in the DB paper and PaddleOCR documentation | same |
| Recognition pre-processing: height 48, width by aspect ratio, normalisation to [-1, 1] | PP-OCR recognition configuration | same |
| Recognition decoding: greedy CTC (collapse repeats, drop blank), character list from `character_dict` in `inference.yml` | standard CTC decoding | the model's own `inference.yml` |

- The development record contains no fetch of any PaddleOCR source file (searched for `PaddleOCR/blob`,
  `PaddleOCR/tree`, `github.com/PaddlePaddle`, `db_postprocess`, `raw.githubusercontent.com` + Paddle: no hits before
  this audit). [verified] by transcript search. The parameters came from the model repositories' configuration files
  and from general knowledge of the algorithm.
- The implementation differs structurally from PaddleOCR's Python code: connected components on the thresholded map
  instead of OpenCV contours and polygon offsetting, axis-aligned or rotated rectangles instead of polygons.
  [source review]
- An algorithm and its numeric parameters are not copyrightable expression in the way source code is; this is the
  general position, not a legal opinion for a specific jurisdiction. [not verifiable as a legal conclusion]
- Even if the pipeline were regarded as a port of PaddleOCR code, PaddleOCR is Apache-2.0 [verified], which permits
  derivative works under other licenses, GPL-3.0 included, with attribution. Attribution is given in
  `THIRD_PARTY_NOTICES.md`.

What could not be established: that the author of the code (an AI assistant) reproduced no fragment of PaddleOCR
source from its training data. No such fragment was found by reading the code, but absence cannot be proven.
[not verifiable]

### comic-text-detector and manga-ocr handling in `public/local.js`

The code that feeds the optional detector and Japanese OCR models (lines ~54–190, 487–560) was written against the
models' input and output tensors (image in, mask and boxes out; encoder/decoder with a vocabulary file). The
development record contains no fetch of source files from `dmMaze/comic-text-detector`, `kha-white/manga-ocr`,
`zyddnys/manga-image-translator` or `BallonsTranslator`; those names occur only in license look-ups through the
GitHub API. [verified] by transcript search. The same caveat about training-data reproduction applies.
[not verifiable]

## 4. Models: three separate questions

| Question | PP-OCRv5 (4 files) | LaMa manga | Manga OCR ONNX | Comic Text Detector ONNX |
|---|---|---|---|---|
| Publisher of the files | PaddlePaddle (the authors) | third party (`mayocream`) | third party (`l0wgear`) | third party (`mayocream`) |
| License stated on the repository | Apache-2.0 [verified] | Apache-2.0 [verified] | **none** [verified] | Apache-2.0 [verified] |
| License of the original work | Apache-2.0 [verified] | LaMa Apache-2.0; lama-manga MIT [verified] | manga-ocr Apache-2.0; manga-ocr-base-2025 Apache-2.0 [verified] | **GPL-3.0** [verified] |
| **Using** the model locally | permitted | permitted | no license grants use explicitly; the underlying work is Apache-2.0 | permitted under either reading (GPL-3.0 does not restrict running) |
| **Distributing the weights** | permitted with notice | permitted with notice | **unclear** — no license from the converter | **unclear** — Apache-2.0 label vs GPL-3.0 origin; if GPL-3.0 applies, redistribution must follow it |
| Effect on **this application's source license** | none | none | none | see section 5 |
| Decision | default download | default download | optional, not downloaded by default | optional, not downloaded by default |

AhdComic distributes none of these files. The download script fetches them from the publishers at pinned revisions
and verifies SHA-256 digests, which were confirmed by an actual download on 2026-12-07 (log in the audit package).
[verified]

## 5. Is GPL-3.0-or-later necessary?

Evidence for an obligation was looked for in four places:

1. **Code in the repository.** No third-party code under a copyleft license is included (sections 1–3). No obligation
   found.
2. **Dependencies.** All permissive (section 2). No obligation found.
3. **PaddleOCR.** Apache-2.0; no copyleft. No obligation found.
4. **comic-text-detector.** The original project is GPL-3.0. AhdComic contains none of its code, does not ship its
   weights, does not download them by default, and works without them. The application loads the weight file at
   run time as data, if the user chose to download it. Whether trained weights are a "work based on" the training
   code, and whether a program that can optionally load such weights becomes a derivative of them, are open legal
   questions on which no authoritative ruling was found. No obligation was established; none can be ruled out for
   someone who bundles the weights with the application.

**Finding: no evidence was found that GPL-3.0-or-later is required for AhdComic's own code as it is distributed
here.** A permissive license (MIT or Apache-2.0) would also be defensible for this repository in its current form,
with the detector model optional and undistributed.

GPL-3.0-or-later remains a reasonable **choice**:

- it is compatible with every dependency and model license involved;
- if the detector weights are ever treated as GPL-3.0, or bundled, no conflict arises;
- the author has stated that GPL-3.0-or-later is acceptable.

It should be described as the author's choice, not as an obligation, and it must not be presented as resolving the
license status of the two optional models. The README and `THIRD_PARTY_NOTICES.md` say this.

The decision can be revisited: as sole author of the code, the copyright holder may relicense later
(including to a permissive license). Once outside contributions are accepted, that requires the contributors'
agreement.

## 6. Open items

| Item | Status |
|---|---|
| License of `l0wgear/manga-ocr-2025-onnx` | unresolved; model optional. Could be resolved by asking the publisher or converting from the Apache-2.0 original. |
| Apache-2.0 label on `mayocream/comic-text-detector-onnx` vs GPL-3.0 origin | unresolved; model optional. |
| Training-data provenance of all models | not examined. |
| Whether AI-written code is copyrightable by the author in the relevant jurisdiction | not examined; affects enforceability of any license, not compliance with others'. |
| Independent confirmation of sections 3 and 5 | Round 3 independent audit (2026-12-07) verified `LICENSE` (GPL-3.0-or-later), `THIRD_PARTY_NOTICES.md`, `package-lock.json` (18 permissive packages), Koharu non-copying evidence, PaddleOCR Apache-2.0 provenance, optional status of `manga-ocr` and `comic-text-detector`, and absence of copyrighted comic pages in git tree and audit package. Not legal advice. |

## 7. Evaluation: removing the two optional models from the first release

The independent pre-review suggested dropping Manga OCR (ONNX) and Comic Text Detector (ONNX) completely instead of
keeping them optional. What that would change:

| | Kept optional (current state) | Removed |
|---|---|---|
| Default install | unaffected (neither is downloaded) | same |
| Japanese reading | PP-OCRv5 CJK by default; Manga OCR if the user downloads it | PP-OCRv5 CJK only |
| Text on artwork | letter-shaped erase if the detector is present, otherwise the box is inpainted | box inpainting only |
| Code | about 150 lines in `public/local.js` (detector tiles, mask, manga-ocr encoder/decoder), two groups in `models.json`, notes in the documents | removed |
| License exposure | the project names and links to two files whose terms are unresolved, and contains code written to run them | none: the repository no longer refers to them |

Evidence available for the quality impact, and its limits:

- On the synthetic vertical Japanese page, PP-OCRv5 alone read 5/5 phrases, the same as with Manga OCR. That page
  uses a clean system font; printed manga lettering and handwriting were **not** compared in this audit.
- Erasing text on artwork without the detector was checked on one synthetic panel (hatched background): the result
  was clean. Letter-shaped erasing matters most on detailed artwork, which the synthetic pages do not have.

Assessment: removal costs little for Latin-script, Korean and Chinese material and removes an unresolved question
from the first public release. For Japanese manga with stylised lettering the dedicated recognizer may read better;
that difference was not measured here. The models can be added back later, once their terms are clarified or they
are converted from the Apache-2.0 / GPL-3.0 originals under known terms.

This is a product decision for the author and has not been carried out: the instruction for this round was to
evaluate the effect and to keep existing features unchanged.
