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

## Waiting for the independent review

- [ ] Independent reviewer has gone through `SECURITY_AUDIT.md` and `LICENSE_AUDIT.md`
- [ ] Findings from the review addressed or explicitly accepted
- [ ] Decision on the license confirmed (GPL-3.0-or-later is the current choice; see `LICENSE_AUDIT.md` section 5)
- [ ] Decision on the two optional models (keep optional / remove / replace)

## Not yet tested (decide whether to test before release)

- [ ] A real translation provider (DeepL and one OpenAI-compatible API) with a real key
- [ ] Vision model reader and the per-box AI button with a real provider
- [ ] Safari and Firefox
- [ ] Windows and Linux (install, model download, run)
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
