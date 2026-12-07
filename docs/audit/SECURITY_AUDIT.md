# Pre-release security audit

Date: 2026-12-07. Scope: the open edition of AhdComic (this repository), commit recorded in `COMMIT_ID.txt` /
`AUDIT_MANIFEST` of the audit package.

Rounds 1–2 were carried out by the author with an AI coding assistant. **Round 3 (2026-12-07) is an independent
final security audit and verification pass** on commit `df50737`, including pre-fix reproductions, code hardening fixes,
automated regression tests (`npm test`: 33 tests), and full synthetic headless-Chromium browser tests. Treat "passed" as
"the test described passed under its stated scope and conditions", not as absolute security.

How each item was checked:

- **A — automated test** in `tests/` (run with `npm test`; output in `TEST_RESULTS.md`)
- **M — manual test** in a browser against the running app, with synthetic pages and a local mock provider
  (procedure and observed results in `TEST_RESULTS.md`)
- **S — source review only** (read, not executed against an attack)
- **N — not tested**

## 0a. Round 3 — final independent security audit (2026-12-07)

Starting from commit `df50737`, the independent final audit first reproduced open findings **AHD-04**, **AHD-05**,
**AHD-06**, and newly identified **NEW-01** before writing fixes, then verified every fix with regression tests (`33/33`
in `npm test`) and synthetic headless Chromium end-to-end runs (`TEST_RESULTS.md`, section 9).

### Fixed in round 3

| # | Severity | Where | Description | Reproduced before the fix | Fix | Regression test |
|---|---|---|---|---|---|---|
| AHD-04 | Medium | `AhdComic.command`, `server.js` (`/identify`), `tools/verify-instance.mjs` | `AhdComic.command` trusted any HTTP listener responding on `PORT` as AhdComic and opened `http://localhost:$PORT/#token=...` in the browser; startup polling did not check if the launched server PID exited early (`EADDRINUSE` race). | Yes — foreign HTTP server on `PORT` tricked the unmodified launcher into exiting 0 and opening `#token=...`. | Added non-secret-exposing `GET /identify?nonce=<hex>` HMAC-SHA256 endpoint on `server.js` keyed by `.session-token`, standalone `tools/verify-instance.mjs` verifier using `O_NOFOLLOW` + `crypto.timingSafeEqual`, and hardened `AhdComic.command` (`SERVER_PID` liveness check + fail-closed exit on port conflict). | `AHD-04` test in `tests/security.test.mjs` |
| AHD-05 | Low | `server.js` (`REAL_DATA`, `safeRoot`, `TOKEN_FILE`, `DB_FILE`) | Inner subdirectories were protected against symlinks, but symlinked `projects/` or `output/` root directories bypassed `safeDir`; `.session-token` and `ahdcomic.db` lacked hardlink/symlink checks on load. | Yes — symlinked `projects/` and `output/` allowed `POST /api/project/put` and `POST /api/save` to write outside `AHD_DATA` (`200`). | Normalized `REAL_DATA = fs.realpathSync(DATA)` (preserving intentional symlinked `AHD_DATA`), added `safeRoot(base, create)` verifying non-symlink real directories inside `REAL_DATA` for `projects/` and `output/`, enforced `lstat`/`O_NOFOLLOW`/`fstat` (`nlink === 1`) on `.session-token` reads, and rejected symlink/hardlink/non-regular `ahdcomic.db` on startup. Windows vs POSIX `O_NOFOLLOW` semantics documented in `SECURITY.md`. | `AHD-05` test in `tests/security.test.mjs` |
| AHD-06 | Low | `public/models.json`, `tools/download-models.mjs`, `public/local.js` | Derived PaddleOCR JSON dictionaries (`models/paddle/{latin,korean,cjk}.json`) were generated from pinned `.yml` files without their own SHA-256 verification at `--verify` or runtime. | Yes — altering `models/paddle/latin.json` still exited `0` under `node tools/download-models.mjs --verify`. | Added deterministic `derived` SHA-256 and size pins for `paddle/latin.json`, `paddle/korean.json`, and `paddle/cjk.json` in `public/models.json`; included `DERIVED` checks in `--verify` and atomic dictionary writes in `tools/download-models.mjs`; verified derived dictionaries via `pinnedText` on runtime load in `public/local.js`. | `AHD-06` test in `tests/security.test.mjs` + headless Chrome `[16]` |
| NEW-01 | Medium | `server.js` (`/api/llm/*`, `VALID_HOSTS`, `Origin`) | `/api/llm/*` forwarded arbitrary upstream path suffixes (e.g., `/api/llm/files`) with the saved `Authorization` key header; `Host` check split on `:` allowing malformed values like `localhost:<port>:extra`; `Origin` parser did not reject credentials or canonical mismatches. | Yes — `POST /api/llm/files` reached mock upstream `/v1/files` (`200`) with `Authorization`, and `Host: localhost:<port>:extra` returned `200`. | Enforced `LLM_PATHS = new Set(['/chat/completions', '/models', '/translate'])` allowlist, exact `VALID_HOSTS` (`localhost:<port>`, `127.0.0.1:<port>`), and canonical `o.origin === origin && !o.username && !o.password` check. | `NEW-01` test in `tests/security.test.mjs` |
| NEW-02 | Low | `server.js` (`/api/file`, `readBody`, `bodyJson`), `public/app.js` (`openProject`) | `/api/file` performed `stat` then `readFile` separately; oversized `readBody` returned HTTP `500`; `/api/cache/{get,put}` and `/api/key` lacked bounded `bodyJson` helper; `openProject` did not validate `Array.isArray(st.pages)`. | Reviewed & hardened in source. | Switched `/api/file` to single-fd `fsp.open` (`fh.stat()` + `fh.readFile()`), threw `Refused(413, 'too large')` in `readBody`, added bounded `bodyJson(req, limit)` and input checks on `/api/cache/{get,put}`, and validated `st.pages` in `openProject`. | `npm test` (`33/33`) + source review |

### Residual risks after round 3

- **R6 (derived PaddleOCR dictionaries)** from Round 2 is **closed** by AHD-06.
- **R1–R5 and R7** remain as documented below (scoped single-user OS permissions on `.session-token` and `ahdcomic.db`, parent directory TOCTOU above POSIX `O_NOFOLLOW`, Windows junctions/reparse points untested, intentional user-selected `/api/list`/`/api/file` scope, and user-chosen `https`/`AHD_ALLOW_HTTP=1` endpoints).

## 0. Round 2 — findings of the independent pre-review (added 2026-12-07)

An independent pre-review of the first package (commit `9740c7b`) confirmed the file digests and the 23 tests and
reported three new findings (AHD-01 to AHD-03) and a list of hardening items. Each of the three was first reproduced
as a failing test on `9740c7b`, then fixed; the same tests pass now (`TEST_RESULTS.md`, section 8). The review also
judged that the first report had under-rated local risks; that criticism is accepted: "it only listens on localhost"
was treated as if it meant "only the user can reach it".

Line numbers in this section refer to the commit of the v2 package. Line numbers in sections 1–2 are those of
`9740c7b` and have shifted since.

### Fixed in round 2

| # | Severity | Where (v2) | Description | Reproduced before the fix | Fix | Regression test |
|---|---|---|---|---|---|---|
| AHD-01 | Medium | `server.js:52-76`, `218-223`; `public/auth.js` | No access control between users of the same computer: any local process could call the API, list providers and have a saved key used through the proxy. File mode 0600 on the database did not help. | Yes — every `/api/` path answered a request that carried no secret. (Reproduced as "a local process without any secret"; a second operating-system account was not available here, the reviewer used one.) | Random 256-bit session token in `.session-token` (mode 0600, created with `O_EXCL`), required in the `x-ahd-token` header on every `/api/` request, compared in constant time. Handed to the browser in the URL fragment by the launcher / the printed address, kept in the page's own storage. Not accepted from the query string or a cookie; never returned by any endpoint. | "AHD-01: the API needs the session token…" |
| AHD-02 | Medium | `server.js:78-114`, `254-340`, `392-410` | Symbolic links were followed: a link inside a project or output folder (or a linked folder) let `/api/project/get`, `/api/project/put`, `/api/save` and `/api/cbz` read and overwrite files outside the data folder. | Yes — `read through a link: 200`. | `safeDir` / `safeRead` / `safeWrite`: the sub-folder must be a real directory whose resolved path equals the expected one; the file is checked with `lstat`, opened with `O_NOFOLLOW`, re-checked with `fstat`; links, non-files and hard-linked files are refused; deleting a linked project removes the link only; CBZ leaves linked pages out; static files must resolve inside their folder; the OCR temp file is created exclusively with mode 0600. | "AHD-02: symbolic links cannot take project, output or static files outside their folders" (read, write, linked folder, listing, delete, save, CBZ in and out, static) |
| AHD-03 | Medium | `server.js:50`, `116-118`, `218-221`, `254-298` | `/api/project/put` stored any file name; `/api/project/get` served `.html` as `text/html` from the app's origin with no CSP. | Yes — `put evil.html` accepted. | Project files are limited to `state.json`, `orig-NNN.png`, `out-NNN.jpg`; `state.json` must parse as a JSON object, pages must start with an image signature; output files must be images with an image extension; the response type comes from the fixed name list; every `/api/` response carries `Content-Security-Policy: default-src 'none'; frame-ancestors 'none'; sandbox` plus `nosniff`. | "AHD-03: project and output files are limited…" |

### Hardening items from the review

| Item | Status | What was done / why not |
|---|---|---|
| Keys sent over plain http | done | `http` provider addresses are refused unless the host is this computer (`localhost`, `127.x`, `[::1]`); `AHD_ALLOW_HTTP=1` lifts it deliberately. `server.js:371-375`. Test: "plain http only to this computer". |
| No size limit on provider answers | done | Answers are read as a stream and cut off at 32 MB with a 502. `server.js:382-387`. Same test. |
| AI-returned coordinates, types, lengths, counts | done | `aiItems()` in `public/app.js:440-463`: only plain row objects, at most 400 rows, four finite coordinates clamped to 0–1000, text and translation limited to 2000 characters, `kind` limited to two values. Translations from the text API and from JSON import are length-limited and type-checked the same way. Manual check with hostile values is recorded in `TEST_RESULTS.md` section 8; the vision reader itself could not be run against a real provider. |
| Model cache not tied to versions and digests | done | One pin list (`public/models.json`) for the download script and the app. `public/local.js:10-70` verifies SHA-256 on every load (network or browser store), stores under a key that contains the digest, discards a copy that does not match and deletes the old unverified store. Manual test: a tampered stored copy was detected and replaced. |
| `--verify` succeeded with files missing | done | Fails (exit 1) when a file of the default set is missing or any present file mismatches; optional files may be absent. Test: "model pins…". |
| Test hooks in production code | done | `window.AHD_MOCK`, `AHD_CHAT_MOCK`, `AHD_NO_TR`, `AHD_NO_SAVE`, `AHD_PADDLE` removed. Test: "no test hooks and no leftover server-mode code". |
| Unused server-mode code | done | `publicMode`, the IndexedDB workspace, `restoreLocal` / `clearLocal`, the *Clear work* button and the `public` / `user` fields of `/api/info` removed. Same test. |
| Unencrypted keys in SQLite | open (O1) | Unchanged; now additionally behind the token. An OS keychain would need a native dependency or per-platform helpers. |
| Removing the two models with unclear licenses | evaluated, decision left to the author | See `LICENSE_AUDIT.md`, section 7. |

### Residual risks after round 2

| # | Severity | Description |
|---|---|---|
| R1 | Low | The token protects against callers that cannot read `.session-token`. Programs running as the same user, and administrators, can read it. |
| R2 | Low | The token is long-lived (until the file is deleted) and is kept in the browser's `localStorage` for the app's origin. An XSS in the app would expose it; none was found and the CSP forbids inline script. Anyone who sees the printed start-up line (terminal scrollback, screen sharing, shell logs) learns it. |
| R3 | Low | Link checks and the file open are separate steps (time-of-check / time-of-use) for path components above the file itself. `O_NOFOLLOW` covers only the last component. Exploiting it needs write access to the data folder during the request. |
| R4 | Not tested | Windows: there is no `O_NOFOLLOW`; the `lstat` and `realpath` checks still run, but junctions and reparse points were not tested. The AHD-02 test is skipped on Windows. |
| R5 | Low | `/api/list` and `/api/file` still read any folder the user account can read (content-checked images only). By design; now behind the token. |
| R6 | Closed (AHD-06) | Derived character dictionaries (`models/paddle/*.json`) are now pinned in `public/models.json` under `derived`, verified by `tools/download-models.mjs --verify`, and verified at runtime by `public/local.js`. |
| R7 | Info | With `https`, or with `AHD_ALLOW_HTTP=1`, the proxy will contact private-network addresses the user enters. |

## 1. Findings

Severity: Critical / High / Medium / Low / Informational.

### Fixed during this audit

| # | Severity | Where | Description | Impact | How it was verified | Fix |
|---|---|---|---|---|---|---|
| F1 | Medium | `server.js:129-132` | The `Host` check compared only the host name, not the port. `Host: localhost` or `localhost:1` was accepted. | Weakens the DNS-rebinding defence: the check should match exactly the origin the app is served from. Not exploitable on its own (a rebinding page sends its own host name, which was already refused). | A — "rejects foreign Host headers"; failed before the fix for the port cases | Host must be `localhost:<port>` or `127.0.0.1:<port>`; requests with no or empty Host are refused (403/400). |
| F2 | Low | `server.js:166-175` | `/api/file` trusted the file extension. A symbolic link or renamed file called `x.png` was returned whatever its content. | A folder containing a crafted link could make the app read a non-image file of the user's account into the page (same-origin only; not sent anywhere). | A — "image endpoint checks the content" | The content must start with a known image signature; size limit 200 MB; must be a regular file after resolving links. |
| F3 | Low | `server.js:286-288` | The provider proxy passed the upstream `Content-Type` through, including `text/html`. | Defence in depth: a hostile provider answer could have been served as a document from the app's origin if navigated to directly (not reachable through normal use: the request needs a custom header). | A — "answers are never served as HTML" | Only `application/json` and `text/event-stream` are passed through; anything else is served as `text/plain` with `nosniff`. |
| F4 | Medium (functional) | `public/app.js:417` | A local variable named `t` hid the translation function inside the JSON parser. When an AI answer contained no JSON the app threw `t is not a function` instead of the intended message. Introduced by the English conversion. | Wrong error message on malformed AI answers; the page was still marked as failed and nothing was executed. No security impact. | M — mock provider `mock-broken`; A — "no local variable named t hides the translator" | Variable renamed; a test now scans for this pattern. |
| F5 | Low | `public/app.js:1653-1656` | JSON import assumed every array element was an object. `null`, numbers or strings in the array threw an exception and left the dialog open. | Denial of the import action with malformed input; nothing executed. | M — import of `[..., null, 5, "s", [1], ...]` | Non-object rows are dropped. |
| F6 | Low | `public/app.js:138, 337, 443` | Project and folder names were inserted into `<option>` elements with only `<` escaped; model ids from a provider were inserted into attributes unescaped. | Markup injection limited by the CSP (no inline script can run); attribute injection from a hostile provider's model list. | S, plus M for the CSP | Full HTML escaping for names; model ids are added with DOM methods. |
| F9 | Low (functional) | `server.js:49` | With `AHD_DATA` set to a folder that did not exist, the server stopped at start-up with "unable to open database file". | The documented option failed on first use. No security impact. | A — found by the clean-install check; test "starts with a data folder that does not exist yet" | The folder is created (mode 0700) before the database is opened. |
| F7 | Informational | git history | The only commit carried the author's university e-mail address. | Personal data in a public history. | A — `git log` | History recreated as a single commit with the author's GitHub no-reply address. |
| F8 | Informational | `tools/` | Models were downloaded from the moving `main` branch and checked by size only. | A changed upstream file would have been accepted if the size matched. | A — real download with verification, log in `TEST_RESULTS.md` | Pinned revisions, SHA-256 verification, optional models separated. |

Hardening already applied earlier in the open edition (before this audit round) and covered by the tests: fixed
`127.0.0.1` bind, Origin and `Sec-Fetch-Site` checks, CSP and isolation headers, containment check for static files
and mounts, request-body validation, proxy target validation, no redirect following, removal of the legacy key table.

### Open (not fixed)

| # | Severity | Where | Description | Impact | Verification | Recommendation |
|---|---|---|---|---|---|---|
| O1 | Low | `server.js:54-57` | API keys are stored unencrypted in `ahdcomic.db`, protected by file mode 0600 only. | Any process running as the user, or a backup of the folder, exposes the keys. | A — mode checked; S | Accepted for a local tool and documented. An OS keychain would be the stronger option. |
| O2 | Low | `server.js:150-176` | `/api/list` and `/api/file` read any folder the user account can read (image files only, content-checked). | By design (the user types a folder path). Depends entirely on the request gate (F1, Origin, Sec-Fetch-Site). | A for the gate; S | Keep the gate tests; never expose the port. |
| O3 | Low | `server.js:270-289` | The proxy contacts any http(s) address the user saved a key for, including local-network addresses. | By design (local model servers). A user tricked into entering an address sends the text and that key there. | A — key only goes to the saved address | Documented in `SECURITY.md`. |
| O4 | Low | `server.js:309` | Internal errors return `e.message`, which can contain local paths. | Information visible only to the local page. | S | Acceptable locally; would matter if the server were ever exposed. |
| O5 | Low | `server.js:112`, `/api/save`, `/api/project/put` | Request bodies up to 80 MB are buffered in memory; there is no quota on the number of files written. | A same-origin script (i.e. the app itself) can fill the disk. No cross-site path. | A — oversized body rejected; S for quotas | Acceptable for single-user use. |
| O6 | Informational | browser | Image files are decoded by the browser; a decoder vulnerability is outside this project's control. Very large images can exhaust memory. | Tab crash at worst from this project's side. | N | Keep the browser updated. |
| O7 | Informational | models | Pinned hashes guarantee identical bytes, not benign content. ONNX files run inside onnxruntime-web in the browser sandbox. The models themselves were not analysed. | — | N | — |
| O8 | Informational | `style-src 'unsafe-inline'` in the CSP | Inline styles are allowed (the app sets element styles). | CSS injection would need an HTML injection first; none was found. | S | Could be tightened later. |
| O9 | Informational | licensing | Two optional models have unclear license status. | See `LICENSE_AUDIT.md`. | — | Kept optional. |

No Critical or High finding was identified in Rounds 1–3. Remaining untested platforms and remote providers are listed
in section 3.

## 2. Checklist against the requested scope

| Requirement | Result | How |
|---|---|---|
| Server listens on 127.0.0.1 only | passed | A — connection attempts to every non-loopback IPv4 address of the machine fail |
| Cannot be opened to the network by environment variables | passed | A — server started with `AHD_BIND=0.0.0.0 HOST=0.0.0.0 AHD_HOST=evil.example AHD_PASSWORD=x`; S — the address is a literal in `server.js:311` |
| IPv6 loopback / other interfaces | not listening on `::1` | S (binding to the IPv4 literal); N for IPv6 connection attempts |
| CORS | passed | A — no `Access-Control-Allow-*` header on any response |
| CSRF (cross-site requests) | passed | A — foreign, `null` and malformed `Origin`, wrong port, `https` scheme, `Sec-Fetch-Site: cross-site` / `same-site` all refused |
| DNS rebinding / Host header | passed after F1 | A |
| XSS / HTML / JS injection through OCR text, AI output, imported JSON, file names | no injection observed | M — hostile strings from the mock provider and from imported JSON appear as text in fields and on the canvas, `window.__xss` stayed unset; A — CSP forbids inline script and `eval`; S — all `innerHTML` uses reviewed (static templates and escaped names only) |
| AI-returned JSON is never executed | passed | A — no `eval`, `new Function`, `document.write`, string `setTimeout` in client code; S — parsed with `JSON.parse` only |
| SQL injection | passed | A — injection strings stored and matched as data; S — every statement is prepared with bound parameters |
| Path traversal | passed | A — 16 encoded and plain traversal paths against static files and both mounts, including a sibling folder whose name starts with `models` and NUL bytes |
| Symbolic links | partly | A — a link named like an image is refused by `/api/file` (F2). N — links inside `public/`, `models/` or `node_modules/` (the server would follow them; those folders are under the user's control) |
| Saved files stay inside the data folder | passed | A — hostile project and file names (`../`, absolute paths, dotfiles) end up inside `output/` and `projects/` |
| Malicious / malformed JSON | passed after F5 | A — server endpoints (truncated, wrong types, non-object bodies); M — import dialog (not JSON, truncated, wrong types, `__proto__` keys, huge ids, HTML) |
| Malicious ZIP / CBZ, zip bombs | not applicable | S — the application never **reads** ZIP or CBZ files; it only writes them. CBZ/ZIP output verified in M |
| Malicious images | partly | A — non-image content refused by the server; N — decoder-level attacks (browser), decompression-bomb images |
| Very large files | partly | A — body over the limit rejected, server stays up; N — browser memory with very large images |
| Input validation | passed for what is tested | A — methods other than GET/HEAD/POST refused; body shapes validated on key and cache endpoints |
| SSRF through the provider address | by design, constrained | A — only http(s), no credentials in URL, key required for the exact address, path cannot change the host, redirects refused. Open: O3 |
| API key leakage | passed | A — key never returned or echoed by any endpoint or error; sent only to the saved address; not sent after a redirect; S — keys are not kept in `localStorage` |
| Key storage and file permissions | passed, with O1 | A — database file mode 0600 |
| No data sent without an explicit user action | passed for the tested flows | M — network log of the browser session: every request went to `localhost:<port>` or `blob:`; A — client code references no third-party host except the provider presets; CSP `connect-src 'self'` |
| No CDN, telemetry or update check | passed | A (source scan) + M (network log) |
| Removed features absent (website fetching, URL import, bookmarklet, receiver page, server mode, accounts, remote admin) | passed | A — endpoints return 404 and source contains no trace; grep in `TEST_RESULTS.md` |
| Works offline after installation | partly | M — a full session produced no external request. N — test with the network physically disabled |
| Dependencies | passed | A — `npm audit`: 0 vulnerabilities; lockfile with integrity hashes; clean `npm ci` in a fresh clone |
| Model download integrity | passed | A — real download of all four groups at pinned revisions with SHA-256 verification |
| Model download does not execute code | passed | S — the script only writes files and parses a YAML list into JSON |
| Secrets in files and git history | none found | A — pattern scan of the tree and of the commit |

## 3. What was not tested

- Any real remote provider (DeepL, OpenAI, Gemini, Claude, DeepSeek, GLM). Only a local mock was used; no real API
  key was entered.
- The *Vision model (API)* reader and the per-box **AI** button (they need a real vision provider).
- Browsers other than the Chromium-based one used for the manual tests (Safari, Firefox, Edge).
- Windows and Linux. All tests ran on macOS.
- Operation with the network physically disconnected.
- Fuzzing of the server or of the image/ONNX decoders.
- Concurrency (several tabs or several simultaneous requests).
- The personal edition and the hosted installation are out of scope and were not touched.
