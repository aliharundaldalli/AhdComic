# Release checklist

Status on 2026-12-07. `[x]` done and verified, `[ ]` open. Nothing has been pushed or published.

## Before the independent review

- [x] Open edition separated from the personal edition; personal edition and hosted installation untouched
- [x] Website fetching, URL import, bookmarklet, receiver page, server mode, accounts and admin removed
- [x] Interface in English by default, Turkish optional; interface language independent of the target language
- [x] Code comments, error messages, scripts and documentation in English; `README.tr.md` in Turkish
- [x] JSON exchange format and saved projects remain compatible (legacy field names still accepted)
- [x] Models with unclear license status removed from the default download and marked optional
- [x] Model downloads pinned to revisions and verified by SHA-256
- [x] `package-lock.json` present; `npm audit` clean; clean install tested
- [x] Security tests and interface-language tests pass (`npm test`)
- [x] Functional tests with synthetic pages recorded (`TEST_RESULTS.md`)
- [x] Privacy statement corrected: no unconditional "nothing is ever sent" claim
- [x] `LICENSE`, `THIRD_PARTY_NOTICES.md`, `SECURITY.md`, `docs/ARCHITECTURE.md`, audit documents written
- [x] Git history recreated without the university e-mail address; tree and history scanned for secrets
- [x] Audit package built (`AhdComic-PreRelease-Audit.zip`)

## Round 2 (after the independent pre-review of the first package)

- [x] AHD-01 session token for every `/api/` request; regression test
- [x] AHD-02 symbolic links, linked folders and hard links refused in project, output and static paths; regression test
- [x] AHD-03 project and output files limited to fixed names and types; restrictive policy on API answers; regression test
- [x] Plain-http provider addresses limited to this computer; provider answers size-limited
- [x] AI output validated (types, counts, lengths, coordinates)
- [x] Models verified by SHA-256 on every load; one pin list; `--verify` fails on missing required files
- [x] Test hooks and leftover server-mode code removed
- [x] Audit documents updated; second package built (`AhdComic-PreRelease-Audit-v2.zip`)
- [x] Decision: keep both `manga-ocr` and `comic-text-detector` optional (`LICENSE_AUDIT.md` section 8) — switched `manga-ocr` to Apache-2.0 `mayocream/manga-ocr-onnx` and retained `mayocream/comic-text-detector-onnx` with explicit GPL-3.0 / Apache-2.0 / Manga109-s dataset provenance notes
- [x] Final independent review (`Round 3`, `1da94a7`)

## Round 3 — Final independent audit (2026-12-07)

- [x] AHD-04 launcher HMAC-SHA256 port verification (`/identify` + `tools/verify-instance.mjs` + `SERVER_PID` startup race check); regression test
- [x] AHD-05 root `projects/` and `output/` symlink checks (`safeRoot`), intentional `AHD_DATA` symlink preservation (`REAL_DATA`), `.session-token` & `ahdcomic.db` link/hardlink rejection; regression test
- [x] AHD-06 derived PaddleOCR character dictionaries (`paddle/{latin,korean,cjk}.json`) pinned in `public/models.json`, verified in `download-models.mjs --verify` and `public/local.js`; regression + browser test
- [x] NEW-01 `/api/llm/*` subpath allowlist (`/chat/completions`, `/models`, `/translate`), strict `VALID_HOSTS` and canonical `Origin` check; regression test
- [x] NEW-02 single-fd `/api/file`, HTTP `413` on oversized `readBody`, bounded `bodyJson` on cache/key endpoints, `openProject` `st.pages` validation
- [x] Documentation synchronized (`SECURITY.md` auth wording fixed, `README.md`, `README.tr.md`, `docs/ARCHITECTURE.md`, `docs/audit/*`)
- [x] Full `npm test` (33/33), `npm audit` (0 vulns), `download-models.mjs --verify`, and synthetic headless Chrome browser suite verified
- [x] Final clean local commit on `main` and final audit archive (`AhdComic-Final-Release-Audit.zip`) prepared outside repository (no GitHub push)

## Release Candidate 1.0.0 — model & license finalization (2026-12-07)

- [x] Migrated optional `manga-ocr` to `mayocream/manga-ocr-onnx@24b12778` (Apache-2.0, `public/models.json` pins + CRLF vocab handling in `public/local.js`) after side-by-side WASM benchmark
- [x] Retained `mayocream/comic-text-detector-onnx@a5d67ec7` as optional and documented HF `Apache-2.0`, upstream `GPL-3.0`, and `Manga109-s` / `DCM` / synthetic training provenance without overstating license certainty
- [x] Verified default install leaves optional groups un-downloaded, `manga-ocr` downloads & verifies from HF, `--verify` passes on all files, `npm test` (33/33) passes, and browser regression passes for vertical/horizontal Japanese, Comic Text Detector + LaMa, and PaddleOCR + LaMa
- [x] Local RC commit created and `AhdComic-Release-Candidate-1.0.0.zip` packaged outside repository (no GitHub push)

## Confirmed decisions and pre-publish items

- [x] Code license confirmed as `GPL-3.0-or-later`
- [x] Optional models policy confirmed (keep both optional; `manga-ocr` switched to `mayocream/manga-ocr-onnx`)
- [ ] Optional: review unresolved detector weight license chain before any future third-party weight bundling (no action needed while weights stay undistributed and optional)

## Out of test scope for v1.0.0 (explicitly accepted — no compatibility guarantee outside macOS + Chrome)

- [ ] A real translation provider (DeepL and one OpenAI-compatible API) with a real key (tested via local `tests/mock-llm.mjs` only)
- [ ] Vision model reader and the per-box AI button with a real provider
- [ ] Safari, Firefox, and Edge (no compatibility or support guarantee)
- [ ] Windows and Linux (not tested; `AhdComic.command` is macOS-only; no compatibility or support guarantee)
- [ ] Run with the network physically disconnected

## Publishing

- [x] Confirm that the no-reply address in the commit (`133825078+aliharundaldalli@users.noreply.github.com`) matches GitHub user ID `133825078`
- [x] Create the public GitHub repository (`aliharundaldalli/AhdComic`); description: "A lightweight, local-first comic translation workspace with OCR, AI-assisted translation, inpainting, and automatic typesetting."
- [x] Enable private vulnerability reporting (Settings → Code security), as `SECURITY.md` refers to it
- [x] Replace `<repository address>` in both README files with `https://github.com/aliharundaldalli/AhdComic.git`
- [ ] Optional future promotional material with the English interface and original sample pages only
      (screenshots in `docs/screenshots/` are included)
- [x] Push `main`, tag `v1.0.0`, and publish GitHub release `AhdComic v1.0.0`
