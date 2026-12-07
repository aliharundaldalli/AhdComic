# Test results

Recorded on 2026-12-07 on macOS (Darwin 27.2, arm64), Node.js v25.9.0, npm 11.12.1. Browser tests: the Chromium-based
browser pane of the development environment. Outputs below are the real outputs of the commands shown; timings were
removed from the test list.

Legend: **A** automated, **M** manual (scripted in the browser console, result read back), **S** source review only,
**N** not tested.

## 1. Automated tests (A)

```bash
npm test
```

```text
> ahdcomic@1.0.0 test
> node --test "tests/*.test.mjs"
✔ every t() string in the client code has a Turkish translation
✔ t() is never called with a template literal or a concatenation
✔ placeholders are the same in the English key and the Turkish value
✔ server error messages have a Turkish translation
✔ static markup: visible text and title/placeholder attributes have a Turkish translation
✔ no local variable named t hides the translator where t() is called
✔ listens on 127.0.0.1 only, regardless of environment variables
✔ rejects foreign Host headers (DNS rebinding)
✔ rejects cross-site requests (Origin and Sec-Fetch-Site)
✔ only GET, HEAD and POST are accepted
✔ security headers and CSP
✔ path traversal is blocked for static files and mounts
✔ removed features are gone from the server
✔ API keys: stored with owner-only permissions, never returned, never echoed
✔ SQL injection strings are stored and compared as data
✔ malformed and oversized bodies are rejected without crashing
✔ saved files stay inside the data folder
✔ image endpoint refuses non-image files; listing needs an existing folder
✔ image endpoint checks the content, not only the name (links and renamed files)
✔ translation proxy: no key, no call; only http(s) targets
✔ translation proxy: the key goes only to the saved address, redirects are refused, answers are never served as HTML
✔ client code: no dynamic code execution, no third-party hosts
✔ starts with a data folder that does not exist yet (AHD_DATA)
ℹ tests 23
ℹ suites 0
ℹ pass 23
ℹ fail 0
ℹ cancelled 0
ℹ skipped 0
ℹ todo 0
ℹ duration_ms 15350.674166
```

`tests/security.test.mjs` starts the real server on a random port with a temporary data folder and a deliberately
hostile environment (`AHD_BIND=0.0.0.0 HOST=0.0.0.0 AHD_HOST=evil.example AHD_PASSWORD=x`).

## 2. Dependency scan (A)

```bash
npm audit --package-lock-only
```

```text
found 0 vulnerabilities
```

`package-lock.json`: lockfile version 3, 18 packages, every package has an `integrity` (sha512) value and resolves
to `registry.npmjs.org`. The clean-install check is in section 7.

## 3. Model download with pinned revisions and SHA-256 (A)

```bash
node tools/download-models.mjs paddle lama manga-ocr detector
```

```text
[paddle] PP-OCRv5 mobile text detection and recognition (Latin, Korean, Chinese/Japanese). Apache-2.0.
download   paddle/det.onnx  <- PaddlePaddle/PP-OCRv5_mobile_det_onnx@e6f4fa85 4.6 MB verified
download   paddle/latin.onnx  <- PaddlePaddle/latin_PP-OCRv5_mobile_rec_onnx@89d3a50e 7.7 MB verified
download   paddle/latin.yml  <- PaddlePaddle/latin_PP-OCRv5_mobile_rec_onnx@89d3a50e 0.0 MB verified
download   paddle/korean.onnx  <- PaddlePaddle/korean_PP-OCRv5_mobile_rec_onnx@5c6f574b 12.8 MB verified
download   paddle/korean.yml  <- PaddlePaddle/korean_PP-OCRv5_mobile_rec_onnx@5c6f574b 0.1 MB verified
download   paddle/cjk.onnx  <- PaddlePaddle/PP-OCRv5_mobile_rec_onnx@ed152b8b 15.8 MB verified
download   paddle/cjk.yml  <- PaddlePaddle/PP-OCRv5_mobile_rec_onnx@ed152b8b 0.1 MB verified

[lama] LaMa inpainting fine-tuned for manga. Repository label: Apache-2.0 (LaMa: Apache-2.0; lama-manga: MIT).
download   lama/lama-manga.onnx  <- mayocream/lama-manga-onnx@b55497aa 197.9 MB verified

[manga-ocr] Japanese OCR. LICENSE STATUS UNCLEAR: this ONNX conversion repository states no license (the models it is derived from are Apache-2.0).
download   manga-ocr/encoder_model.onnx  <- l0wgear/manga-ocr-2025-onnx@e8b27bbd 21.3 MB verified
download   manga-ocr/decoder_model.onnx  <- l0wgear/manga-ocr-2025-onnx@e8b27bbd 112.6 MB verified
download   manga-ocr/vocab.txt  <- l0wgear/manga-ocr-2025-onnx@e8b27bbd 0.0 MB verified

[detector] Comic text detector. LICENSE STATUS UNCLEAR: the ONNX repository is labelled Apache-2.0, the project it was converted from is GPL-3.0.
download   detector/comic-text-detector.onnx  <- mayocream/comic-text-detector-onnx@a5d67ec7 90.3 MB verified
dictionary paddle/latin.json (836 characters)
dictionary paddle/korean.json (11945 characters)
dictionary paddle/cjk.json (18383 characters)
Done. Models: <repository>/models
exit=0
```

```bash
node tools/download-models.mjs --verify
```

```text
[paddle] PP-OCRv5 mobile text detection and recognition (Latin, Korean, Chinese/Japanese). Apache-2.0.
ok         paddle/det.onnx
ok         paddle/latin.onnx
ok         paddle/latin.yml
ok         paddle/korean.onnx
ok         paddle/korean.yml
ok         paddle/cjk.onnx
ok         paddle/cjk.yml

[lama] LaMa inpainting fine-tuned for manga. Repository label: Apache-2.0 (LaMa: Apache-2.0; lama-manga: MIT).
ok         lama/lama-manga.onnx

[manga-ocr] Japanese OCR. LICENSE STATUS UNCLEAR: this ONNX conversion repository states no license (the models it is derived from are Apache-2.0).
ok         manga-ocr/encoder_model.onnx
ok         manga-ocr/decoder_model.onnx
ok         manga-ocr/vocab.txt

[detector] Comic text detector. LICENSE STATUS UNCLEAR: the ONNX repository is labelled Apache-2.0, the project it was converted from is GPL-3.0.
ok         detector/comic-text-detector.onnx

All present files match the pinned digests.
```

The models were downloaded into a temporary folder outside the repository; they are not part of the repository or
of the audit package.

## 4. Source scans (A)

Secrets and personal data in the tracked files (API-key patterns, private-key headers, bearer tokens, e-mail
addresses, home-directory paths, host names of the personal installation):

```text
tests/security.test.mjs:  for (const base of ['file:///etc/passwd', 'ftp://example.test', 'javascript:alert(1)', 'https://user:pass@example.test']) {
```

One hit, a test value. No real key, address or path.

Removed features (`mangadex`, `bookmarklet`, `al.html`, `/api/grab`, `/api/dex`, `/login`, `/admin`, `scrypt`,
`AHD_BIND`, `AHD_HOST`, `AHD_PASSWORD`, `0.0.0.0`) in `server.js`, `public/`, `tools/`, `AhdComic.command`: **no
hits**. The corresponding endpoints return 404 (test "removed features are gone from the server").

External addresses in the code: `huggingface.co` (model download script only) and the provider presets
`api.deepl.com`, `api-free.deepl.com`, `api.openai.com`, `api.anthropic.com`, `api.deepseek.com`,
`generativelanguage.googleapis.com`, `open.bigmodel.cn` (contacted only after the user selects one and saves a key).

## 5. Functional tests in the browser (M)

Test pages: the six synthetic pages in `tests/fixtures/` (drawn by `make-fixtures.js`; original stick figures and
sentences written for the tests). Translation provider: `tests/mock-llm.mjs` on 127.0.0.1 (no real provider, no real
key). Each row was run through the application's own functions and the result read back from the page state.

### Reading (local OCR, all models present)

| Page | Result | Text read |
|---|---|---|
| `01-latin-page.png` (English, 6 bubbles) | 7/7 expected phrases, 6 boxes | "GOOD MORNING! DID YOU SLEEP WELL?", "NOT REALLY..", "THE TEST STARTS AT NINE.", "I FORGOT MY PENCIL!", "TAKE MINE.", "THANK YOU!" |
| `02-korean-page.png` | 4/4, 4 boxes | "오늘 날씨가 정말 좋네요.", "산책하러 갈까요?", "좋아요,지금 바로 나가요!", "우산은 필요 없어요." |
| `03-japanese-vertical.png` (vertical columns) | 5/5, 4 boxes | "今日はいい天気ですね", "そうですね", "一緒に公園へ行きましょう", "はい!" |
| `04-chinese-page.png` | 5/5, 3 boxes | "今天我们去 图书馆吧。", "好的，几点见？", "下午三点， 不要迟到。" |
| `05-tilted-and-sfx.png` (two sound effects on artwork, two tilted bubbles) | 5/5, 3 boxes | "CRASH!", "WHOOSH", "WATCH OUT FOR THE LADDER! TOO LATE..." |
| `06-long-strip.png` (800×5200) | 7/7; detected as a strip and cut into 3 pages; 8 boxes | six correct lines plus **two false readings** ("옷", "早") where a stick figure was taken for a character |

Weaknesses observed (not failures of the test criteria, but real):

- Page 5: the two tilted bubbles were merged into **one** box; both sound effects were classified as "bubble"
  instead of "on art", so the white-outlined "WHOOSH" was not erased automatically.
- Page 6: two false positives on drawings.

### Reading without the optional models (only PaddleOCR + LaMa installed)

| Page | Result |
|---|---|
| `01-latin-page.png` | 7/7 |
| `03-japanese-vertical.png` | 5/5 (read by the PP-OCRv5 CJK model through the vertical-text path) |
| `05-tilted-and-sfx.png` | 5/5 |
| Erasing text on artwork | works (box inpainting; no letter mask) |

No error was raised by the missing models.

### Translation through the API path (mock provider)

| Behaviour of the provider | Result |
|---|---|
| Clean JSON array | page done, 6 translations placed |
| JSON inside a Markdown code fence with chatter around it | page done, same result |
| Answer with no JSON | page marked as failed with the message "No JSON found" (after fix F4; before the fix: "t is not a function") |
| One line too few | page marked as failed: "The number of translated lines did not match" |
| Translations containing `<img onerror>`, `<script>`, `"><svg onload>`, `</textarea>` | stored and shown as plain text in the fields and drawn as text on the page; no element was injected (0 matching nodes), the marker variable stayed unset |

Real providers (DeepL, OpenAI-compatible services) and the vision reader: **N — not tested**.

### JSON export and import

| Case | Result |
|---|---|
| Export | rows of the form `{"id":"1.1","text":"Good morning! Did you sleep well?","tr":""}` |
| Import of the filled-in rows, wrapped in text and a code fence, with Turkish letters | "9 translations applied." |
| Import with the earlier Turkish field names (`satirlar`, `ceviri`) | "9 translations applied." |
| Not JSON / truncated JSON | dialog shows "Could not read the JSON: No JSON found" |
| Array with `null`, numbers, strings, arrays and wrong value types | valid rows applied, the rest ignored (after fix F5; before: exception) |
| Object with `__proto__` and `constructor` keys | no prototype pollution (`({}).polluted` undefined) |
| Row id far out of range | "0 translations applied; 1 rows did not match." |
| HTML in a translation | shown as text, nothing executed |

### Editing, erasing, output, projects

| Feature | Result |
|---|---|
| Split a box / merge with previous | 6 → 7 → 6 boxes; text and translation divided and rejoined |
| Erase mode *flat color* on the hatched panel | text removed, area flat (0 % hatch pixels) |
| Erase mode *regenerate the box* (LaMa) on the hatched panel | text removed, hatching restored (17 % hatch pixels in the box; untouched background 21 %); about 11 s including model load |
| Erase mode *do not erase* | original pixels unchanged |
| Clean only | page read and cleaned, all translation fields empty |
| Download CBZ | valid ZIP, `001.jpg`, `002.jpg` (JPEG signatures) |
| Download ZIP (JPEG) / ZIP (PNG) | valid ZIP with JPEG / PNG files |
| Download clean pages | `…-clean.zip` with PNG files |
| Download PDF | file starts with `%PDF-` |
| Save project, clear, reopen | 2 pages restored; texts and translations identical to before; project deleted afterwards |
| macOS built-in OCR (`tools/ocr.swift`, compiled for the test) | lines of `01-latin-page.png` returned correctly through `/api/ocr` |

PDF and ZIP files were checked by signature and entry list, not opened in a reader application.

### Interface language

| Case | Result |
|---|---|
| English (default) | all labels, hints and status messages in English |
| Turkish (`Interface language` → Türkçe) | page language attribute `tr`; headings, buttons, hints, tooltips and status messages in Turkish; a scan of the visible text and tooltips found no English sentence left |
| Independence from the target language | interface Turkish with target English, and interface English with target Turkish, both used in the runs above |

### Network

The network log of the whole browser session (several hundred requests) contained only `http://localhost:<port>/…`
and `blob:` URLs. No request to any other host.

## 6. Not tested (N)

Real translation providers; the vision-model reader and the per-box AI button; Safari, Firefox, Edge; Windows and
Linux; operation with the network disconnected; very large images; several tabs at once; fuzzing.

## 7. Clean install from the repository (A)

The repository was cloned into an empty temporary folder and installed from the lockfile:

```bash
git clone <repository> clone-test && cd clone-test && npm ci && npm test
```

```text
added 18 packages, and audited 19 packages in 2s

found 0 vulnerabilities
ℹ tests 22
ℹ pass 22
ℹ fail 0
```

The server was then started from the clone with `PORT=4762 AHD_DATA=<new folder>`:

```text
/ -> 200 text/html; charset=utf-8 13207
/ort/ort.all.min.mjs -> 200 text/javascript; charset=utf-8 823307
/models/paddle/det.onnx -> 404 text/plain; charset=utf-8 9
/api/info -> 200 application/json; charset=utf-8 39
```

(`/models/…` is 404 because no model had been downloaded into the clone, as expected.)

This check found a bug: with `AHD_DATA` pointing at a folder that did not exist yet, the first start failed with
"unable to open database file" (finding F9). It was fixed and a 23rd test was added; section 1 shows the run after
the fix. The clean-install run above (22 tests) was made on the commit before that fix; the fix changed
`server.js`, one test and the audit documents only.

## 8. Round 2 — after the independent pre-review (A and M)

### The three findings reproduced on the reviewed commit (`9740c7b`), before any fix

The regression tests were written first and run against the unchanged server:

```text
✖ AHD-01: the API needs the session token; another local user or process without it gets nothing
✖ AHD-02: symbolic links cannot take project, output or static files outside their folders
✖ AHD-03: project and output files are limited to the expected names and types; nothing is served as an active document
ℹ tests 26
ℹ pass 23
ℹ fail 3
  AssertionError [ERR_ASSERTION]: the server must create a session token file
  AssertionError [ERR_ASSERTION]: read through a link: 200
  AssertionError [ERR_ASSERTION]: put evil.html
```

AHD-01 was reproduced as "a local process that knows no secret" (no second operating-system account was available
on the test machine; the reviewer's own test used one). Before the fix there was no secret at all, so every request
in the earlier test suite, none of which carried one, was answered.

### After the fixes

```bash
npm test
```

```text
> ahdcomic@1.0.0 test
> node --test "tests/*.test.mjs"
✔ every t() string in the client code has a Turkish translation
✔ t() is never called with a template literal or a concatenation
✔ placeholders are the same in the English key and the Turkish value
✔ server error messages have a Turkish translation
✔ static markup: visible text and title/placeholder attributes have a Turkish translation
✔ no local variable named t hides the translator where t() is called
✔ listens on 127.0.0.1 only, regardless of environment variables
✔ rejects foreign Host headers (DNS rebinding)
✔ rejects cross-site requests (Origin and Sec-Fetch-Site)
✔ only GET, HEAD and POST are accepted
✔ security headers and CSP
✔ path traversal is blocked for static files and mounts
✔ removed features are gone from the server
✔ API keys: stored with owner-only permissions, never returned, never echoed
✔ SQL injection strings are stored and compared as data
✔ malformed and oversized bodies are rejected without crashing
✔ saved files stay inside the data folder
✔ image endpoint refuses non-image files; listing needs an existing folder
✔ image endpoint checks the content, not only the name (links and renamed files)
✔ translation proxy: no key, no call; only http(s) targets
✔ translation proxy: the key goes only to the saved address, redirects are refused, answers are never served as HTML
✔ client code: no dynamic code execution, no third-party hosts
✔ starts with a data folder that does not exist yet (AHD_DATA)
✔ AHD-01: the API needs the session token; another local user or process without it gets nothing
✔ AHD-02: symbolic links cannot take project, output or static files outside their folders
✔ AHD-03: project and output files are limited to the expected names and types; nothing is served as an active document
✔ translation proxy: plain http only to this computer; oversized answers are cut off
✔ model pins: one list for the download script and the app; the verify command fails on missing required files
✔ client code: no test hooks and no leftover server-mode code
ℹ tests 29
ℹ suites 0
ℹ pass 29
ℹ fail 0
ℹ cancelled 0
ℹ skipped 0
ℹ todo 0
ℹ duration_ms 15369.9835
```

### Browser checks (M)

| Check | Result |
|---|---|
| Page opened without the token | page loads, banner "This browser is not linked to the running AhdComic…", `/api/keys` and `/api/info` answer 401 |
| Address with `#token=…` opened | token stored, removed from the address bar, `/api/keys` answers 200, no banner |
| Reading with verified models (pages 1, 3, 6) | 7/7, 5/5, 7/7 as before |
| Model store | entries keyed `…/det.onnx?sha256=a4319856…` etc.; the old unverified store no longer exists |
| A stored model replaced by 1000 zero bytes | detected on the next load, fetched again (8 042 023 bytes), page read correctly |
| Project saved through the restricted endpoints | project listed, reopened state identical in round 1; in round 2 saved and deleted without error |

Not re-run in round 2: the export/import, output-format and editing checks of section 5 (the code paths they use
were not changed, apart from the removal of the test hooks). Not tested at all: a hostile vision-model answer against
the real vision reader (no provider); `aiItems()` was reviewed in source.

## 9. Round 3 — final independent audit (A and M)

### Pre-fix reproductions on commit `df50737`

- **AHD-04**: `AhdComic.command` against a foreign HTTP listener on `PORT` exited `0` (`"AhdComic is already running."`) and passed `http://localhost:<port>/#token=...` to `open`.
- **AHD-05**: Symlinked `projects/` and `output/` root directories bypassed `safeDir`, returning HTTP `200` on `POST /api/project/put` and `POST /api/save` outside `AHD_DATA`.
- **AHD-06**: `node tools/download-models.mjs --verify` exited `0` after `models/paddle/latin.json` was tampered.
- **NEW-01**: `POST /api/llm/files` reached mock upstream `/v1/files` (`200`) with `Authorization`, and `Host: localhost:<port>:extra` returned `200`.

### Automated tests after Round 3 fixes (`A`)

```text
> ahdcomic@1.0.0 test
> node --test "tests/*.test.mjs"
...
✔ AHD-04: launcher verifies server identity via HMAC and refuses foreign servers / port conflicts
✔ AHD-05: main data roots (projects, output), hard links, and db links are refused; intentional symlinked AHD_DATA works
✔ AHD-06: PaddleOCR character dictionaries are pinned, verified, and repaired when corrupted
✔ NEW-01: /api/llm/* allows only translation paths and rejects malformed Host/Origin values
ℹ tests 33
ℹ suites 0
ℹ pass 33
ℹ fail 0
ℹ cancelled 0
ℹ skipped 0
ℹ todo 0
```

- `node tools/download-models.mjs --verify`: exit `0`; all ONNX/YML/vocab files plus derived `paddle/latin.json`, `paddle/korean.json`, and `paddle/cjk.json` printed `ok`.
- `npm audit --package-lock-only`: `found 0 vulnerabilities` (18 packages in `package-lock.json`).

### Headless Chromium end-to-end synthetic tests (`M`, all 16 checks passed)

1. Unauthenticated access notice (`#authNotice`) displayed cleanly before token pairing.
2. Authorized `#token=` navigation stripped the token hash from `location.href`.
3. English ↔ Turkish interface switching verified (`Translation` / `"Tümünü çevir"`).
4. Long strip (`06-long-strip.png`) auto-sliced into 3 pages (`manhwa`); 5 multi-script fixtures loaded as `manga`.
5. Local PaddleOCR + LaMa pipeline completed on all 5 synthetic script pages (`01`–`05`).
6. OCR output verified across Latin, Korean, vertical Japanese, Chinese, and tilted/SFX synthetic pages.
7. Bubble split (`6 -> 7`) and merge (`7 -> 6`) verified.
8. Box kind switch (`bubble` -> `art`) and LaMa redraw verified.
9. JSON export, malformed JSON error rejection, and hostile XSS / `__proto__` import verified without code execution (`window.__xss` stayed `null`, `({}).polluted` undefined).
10. Local `tests/mock-llm.mjs` `Fetch models`: `5 models found; "mock-short" selected`.
11. `mock-broken` AI response handled safely (`Could not scan: No JSON found`).
12. `Save to folder` wrote 5 output files under `output/synthproj`.
13. Full reload and project reopen (`Opened "fixtures": 5 pages.`) verified.
14. All 5 download export formats verified by magic bytes and archive entry extensions: `fixtures.cbz` (`651357` B, 5 `.jpg`), `fixtures.zip` (`651357` B JPG / `1306161` B PNG, 5 entries each), `fixtures-clean.zip` (`519269` B, 5 `.png`), `fixtures.pdf` (`653370` B, `%PDF-`).
15. Network isolation check: `24` resource loads, `0` external URLs (all `127.0.0.1`).
16. Tampered `models/paddle/latin.json` safely rejected in browser (`Done; 1 pages have errors (click the page).`).

Not tested in Round 3 (`N`): Windows, Linux, Safari, Firefox, Edge, real remote API providers (`DeepL`, `OpenAI`, `Gemini`, `Claude`, `DeepSeek`, `GLM`), real remote vision OCR/per-box AI, physically disconnected NIC, and fuzzing.
