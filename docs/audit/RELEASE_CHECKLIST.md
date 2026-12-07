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
- [ ] Decision: remove the two optional models from the first release, or keep them optional (`LICENSE_AUDIT.md` section 7)
- [ ] Second look by the independent reviewer

## Round 3 — Final independent audit (2026-12-07)

- [x] AHD-04 launcher HMAC-SHA256 port verification (`/identify` + `tools/verify-instance.mjs` + `SERVER_PID` startup race check); regression test
- [x] AHD-05 root `projects/` and `output/` symlink checks (`safeRoot`), intentional `AHD_DATA` symlink preservation (`REAL_DATA`), `.session-token` & `ahdcomic.db` link/hardlink rejection; regression test
- [x] AHD-06 derived PaddleOCR character dictionaries (`paddle/{latin,korean,cjk}.json`) pinned in `public/models.json`, verified in `download-models.mjs --verify` and `public/local.js`; regression + browser test
- [x] NEW-01 `/api/llm/*` subpath allowlist (`/chat/completions`, `/models`, `/translate`), strict `VALID_HOSTS` and canonical `Origin` check; regression test
- [x] NEW-02 single-fd `/api/file`, HTTP `413` on oversized `readBody`, bounded `bodyJson` on cache/key endpoints, `openProject` `st.pages` validation
- [x] Documentation synchronized (`SECURITY.md` auth wording fixed, `README.md`, `README.tr.md`, `docs/ARCHITECTURE.md`, `docs/audit/*`)
- [x] Full `npm test` (33/33), `npm audit` (0 vulns), `download-models.mjs --verify`, and synthetic headless Chrome browser suite verified
- [x] Final clean local commit on `main` and final audit archive (`AhdComic-Final-Release-Audit.zip`) prepared outside repository (no GitHub push)

## Waiting for the author before publishing

- [ ] Independent reviewer has gone through `SECURITY_AUDIT.md` and `LICENSE_AUDIT.md`
- [ ] Findings from the review addressed or explicitly accepted
- [ ] Decision on the license confirmed (GPL-3.0-or-later is the current choice; see `LICENSE_AUDIT.md` section 5)
- [ ] Decision on the two optional models (keep optional / remove / replace)

## Not yet tested (decide whether to test before release)

- [ ] A real translation provider (DeepL and one OpenAI-compatible API) with a real key
- [ ] Vision model reader and the per-box AI button with a real provider
- [ ] Safari and Firefox
- [ ] Windows and Linux (install, model download, run; on Windows also the link protections and the launcher, which is macOS-only)
- [ ] Run with the network disconnected

## Publishing (only after the author's explicit approval)

- [ ] Confirm that the no-reply address in the commit is the one shown in GitHub → Settings → Emails
- [ ] Create the GitHub repository; description: "A lightweight, local-first comic translation workspace with OCR,
      AI-assisted translation, inpainting, and automatic typesetting."
- [ ] Enable private vulnerability reporting (Settings → Code security), as `SECURITY.md` refers to it
- [ ] Replace `<repository address>` in both README files
- [ ] New promotional material with the English interface and original sample pages only
      (screenshots in `docs/screenshots/` are a start; a narrated video needs the script approved first)
- [ ] Push, then tag a release
