# Security

## What AhdComic is

A program for one person on one computer. The server binds to `127.0.0.1` only; there is no multi-user login, no account
system and no supported way to expose it to a network. Do not put it behind a reverse proxy or port-forward it: its
single-user session token is designed only for local browser binding, and the server can read image files anywhere your
user account can.

## Threat model

Protected against:

- **Other machines on the network** — the listening address is fixed in the code and cannot be changed by
  environment variables.
- **Other user accounts and programs on the same computer that do not know the session token** — every `/api/`
  request must carry a random 256-bit token stored in `.session-token` (owner-only permissions, `O_NOFOLLOW` +
  `nlink === 1` check). Without it nothing can be read, written, or sent to a provider with a saved key. On macOS,
  `AhdComic.command` verifies any existing listener on the port via `tools/verify-instance.mjs` (HMAC-SHA256 challenge
  against `.session-token` on `/identify`) before opening `#token=…` in a browser, refusing port conflicts with
  unrelated programs.
- **Web pages you visit while AhdComic is running** — requests are refused unless the `Host` header is exactly
  `localhost:<port>` or `127.0.0.1:<port>` (DNS rebinding), the `Origin`, when present, is the app itself, and
  `Sec-Fetch-Site`, when present, is `same-origin` or `none` (cross-site requests). No CORS headers are sent.
- **Hostile content in the data it handles** — OCR output, AI answers, imported JSON, file names and project names
  are treated as text, never as markup or code. A Content-Security-Policy forbids inline scripts, `eval` and any
  connection to a host other than the app itself. API answers carry a policy that forbids everything and are never
  served as HTML. Project and output files are limited to a fixed list of names and must contain JSON or an image.
- **Symbolic links in the data folders** — `safeRoot` and `safeDir` / `safeRead` / `safeWrite` check that `projects/`
  and `output/` root folders as well as subfolders are real non-symlink directories resolving inside the resolved
  `AHD_DATA` path; `.session-token` and `ahdcomic.db` link/hardlink checks run on start-up/load; files are opened without
  following links (`O_NOFOLLOW` on POSIX, `lstat`/`realpath` on all platforms), non-regular and hard-linked files are
  refused, and static files must resolve inside their root.
- **Unintended provider endpoints and redirects** — `/api/llm/*` only forwards `/chat/completions`, `/models`, and
  `/translate`; plain `http` provider addresses are refused unless on this computer (`localhost`, `127.x`, `[::1]`, or
  `AHD_ALLOW_HTTP=1`); keys are stored in SQLite (owner-only permissions), are never returned by any endpoint, and
  redirects are never followed.
- **Tampered model and dictionary files** — every model file and derived PaddleOCR character dictionary
  (`models/paddle/{latin,korean,cjk}.json`) is pinned in `public/models.json` and verified by SHA-256 on download, in
  `tools/download-models.mjs --verify`, and on every load in `public/local.js`, including browser Cache Storage.

Not protected against:

- **Programs running under your own user account, and administrators of the computer.** They can read
  `ahdcomic.db` (keys are not encrypted) and `.session-token`, and can then talk to the local server like you can.
- **Someone swapping folders inside the data folder while a request is being handled.** The link checks are made
  just before the file is opened; only the last path component is protected against a swap in between. Doing this
  already requires write access to your data folder.
- **A malicious provider address you enter yourself.** The translation proxy sends your text, and the key you saved
  for that address, to that address. With `https`, or with `AHD_ALLOW_HTTP=1`, it will also contact addresses on
  your local network if you enter one.
- **Malicious image files exploiting a bug in your browser's image decoders.** Images are decoded by the browser.
- **A compromised dependency or model publisher at the pinned revision.** Pinning and hashing guarantee you get the
  same bytes that were reviewed, not that those bytes are benign. ONNX models are data executed by onnxruntime-web
  inside the browser sandbox.

## Reporting a vulnerability

Please do not open a public issue for a security problem. Use GitHub's private vulnerability reporting
("Report a vulnerability" on the repository's Security tab). Include steps to reproduce. This is a personal project
maintained in spare time; there is no guaranteed response time.

## Audit status

An independent Round 3 final security and release-candidate audit was performed on 2026-12-07 on top of the author's
self-review and two earlier review rounds. `docs/audit/SECURITY_AUDIT.md`, `docs/audit/TEST_RESULTS.md`, and
`docs/audit/LICENSE_AUDIT.md` list every reproduced finding (including AHD-01 through AHD-06 and NEW-01/NEW-02), what was
tested automatically and in headless Chromium, what was only reviewed in source, and what was not tested.
