# Security

## What AhdComic is

A program for one person on one computer. The server binds to `127.0.0.1` only; there is no login, no account system
and no supported way to expose it to a network. Do not put it behind a reverse proxy or port-forward it: it has no
authentication and can read image files anywhere your user account can.

## Threat model

Protected against:

- **Other machines on the network** — the listening address is fixed in the code and cannot be changed by
  environment variables.
- **Web pages you visit while AhdComic is running** — requests are refused unless the `Host` header is exactly
  `localhost:<port>` or `127.0.0.1:<port>` (DNS rebinding), the `Origin`, when present, is the app itself, and
  `Sec-Fetch-Site`, when present, is `same-origin` or `none` (cross-site requests). No CORS headers are sent.
- **Hostile content in the data it handles** — OCR output, AI answers, imported JSON, file names and project names
  are treated as text, never as markup or code. A Content-Security-Policy forbids inline scripts, `eval` and any
  connection to a host other than the app itself.
- **Leaking API keys** — keys are stored in a local SQLite file (owner-only permissions), are never returned by any
  endpoint, and are sent only to the address they were saved for. Redirects from that address are not followed.
- **Tampered model downloads** — every model file is pinned to a repository revision and checked against a SHA-256
  digest before use.

Not protected against:

- **Other programs or users with access to your account.** They can read `ahdcomic.db` (keys are not encrypted) and
  can talk to the local server like you can.
- **A malicious provider address you enter yourself.** The translation proxy sends your text, and the key you saved
  for that address, to that address. It will also contact addresses on your local network if you enter one (this is
  intended: local model servers).
- **Malicious image files exploiting a bug in your browser's image decoders.** Images are decoded by the browser.
- **A compromised dependency or model publisher at the pinned revision.** Pinning and hashing guarantee you get the
  same bytes that were reviewed, not that those bytes are benign. ONNX models are data executed by onnxruntime-web
  inside the browser sandbox.

## Reporting a vulnerability

Please do not open a public issue for a security problem. Use GitHub's private vulnerability reporting
("Report a vulnerability" on the repository's Security tab). Include steps to reproduce. This is a personal project
maintained in spare time; there is no guaranteed response time.

## Audit status

The pre-release review in `docs/audit/` was carried out by the author with an AI coding assistant. It is **not an
independent audit**. `docs/audit/SECURITY_AUDIT.md` lists what was tested automatically, what was tested by hand,
what was only reviewed in source, and what was not tested.
