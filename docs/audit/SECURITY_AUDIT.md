# Pre-release security audit

Date: 2026-12-07. Scope: the open edition of AhdComic (this repository), commit recorded in `AUDIT_MANIFEST.md` of
the audit package.

**This is the author's own review, carried out with an AI coding assistant. It is not an independent audit.** The
same party wrote the code, the tests and this report; blind spots are shared. Treat "passed" as "the test described
passed", not as "secure".

How each item was checked:

- **A — automated test** in `tests/` (run with `npm test`; output in `TEST_RESULTS.md`)
- **M — manual test** in a browser against the running app, with synthetic pages and a local mock provider
  (procedure and observed results in `TEST_RESULTS.md`)
- **S — source review only** (read, not executed against an attack)
- **N — not tested**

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

No Critical or High finding was identified. That statement is limited by the method (self-review).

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
