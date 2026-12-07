# Architecture

AhdComic is a single-user local application: a small Node.js server and a browser page. There is no build step and
no framework.

```
browser (public/)                                   local server (server.js, 127.0.0.1 only)
┌────────────────────────────────────────┐          ┌──────────────────────────────────────────┐
│ index.html, style.css                  │  HTTP    │ static files: public/, /models/, /ort/    │
│ i18n.js + lang/tr.*.js  (interface)    │ ───────► │ /api/list, /api/file   read a local folder│
│ app.js    pages, editor, typesetting,  │          │ /api/save, /api/cbz    write to output/   │
│           export/import, downloads     │          │ /api/project/*         projects/          │
│ local.js  OCR + inpainting through     │          │ /api/key, /api/keys    API keys (SQLite)  │
│           onnxruntime-web (WebAssembly)│          │ /api/cache/*           translation cache  │
└────────────────────────────────────────┘          │ /api/llm/*             proxy to provider  │
        models run here, in the browser             │ /api/ocr               macOS helper (opt.)│
                                                    └──────────────────────────────────────────┘
                                                              │ only when the user chose a provider
                                                              ▼
                                                    DeepL / OpenAI-compatible API (user's key)
```

## Files

| File | Lines | Role |
|---|---|---|
| `server.js` | ~510 | HTTP server on Node.js built-ins only (`node:http`, `node:sqlite`, `node:fs`). Request gate (Host / Origin / Sec-Fetch-Site / method / session token), `/identify` HMAC challenge endpoint, root & file link-safe helpers (`safeRoot`, `safeDir`, `safeRead`, `safeWrite`), static files, local folder access, projects, key store, translation cache, allowlisted provider proxy (`/api/llm/*`). |
| `public/app.js` | ~1830 | Application state, page list, editor, typesetting (fitting text to bubble shapes), erase tools, JSON export/import, ZIP/CBZ/PDF writers, project save/restore. |
| `public/local.js` | ~650 | `LocalReader`: PaddleOCR pipeline (detection, recognition, reading order, bubble grouping, vertical and tilted text), optional comic-text-detector + manga-ocr path, LaMa inpainting. |
| `public/auth.js` | ~45 | Takes the session token from the address the launcher opens, keeps it in the page's own storage and adds it to every request to the app's API. |
| `public/models.json` | — | Pinned revision, size and SHA-256 of every model file and derived PaddleOCR character dictionary (`derived`); read by the download script and verified on every load by `local.js`. |
| `public/i18n.js`, `public/lang/tr.*.js` | ~420 | Interface language. English strings are the source; other languages are dictionaries keyed by the English string. |
| `tools/download-models.mjs` | ~180 | Downloads models from Hugging Face at pinned revisions, builds derived JSON dictionaries atomically, and verifies SHA-256. |
| `tools/verify-instance.mjs` | ~70 | Launcher helper used by `AhdComic.command` to verify via HMAC-SHA256 on `/identify` that the running server owns `.session-token`. |
| `tools/ocr.swift` | ~30 | Optional macOS helper that calls Apple's Vision text recognition. |
| `tests/` | — | `security.test.mjs` (server), `i18n.test.mjs` (interface language), fixtures and a mock provider for browser tests. |

## Data flow for one page

1. The image is loaded in the browser (file picker, drag and drop, or a local folder read through `/api/list` and
   `/api/file`). Long strips are cut into pages at empty rows.
2. **Reading.** `LocalReader` runs PP-OCRv5 detection, then recognition with the Latin, Korean or CJK model
   (chosen per page from what the detector finds). Lines are ordered and merged into boxes. Alternatively the macOS
   helper or a vision model (remote) reads the page.
3. **Translation.** The box texts go to the chosen provider through `/api/llm/*` (the server adds the stored key),
   or are exported as JSON and imported back. Results are cached in SQLite by (provider, language, source text).
4. **Erasing.** Plain bubbles are filled with their background color. Text on artwork is inpainted with LaMa on a
   512×512 crop; only masked pixels are written back.
5. **Typesetting.** The free shape of the bubble is measured from the cleaned image and the translation is laid out
   inside it (font size search, hyphenation in narrow shapes, stepped boxes).
6. **Output.** Pages are encoded in the browser and packed into ZIP/CBZ/PDF by small writers in `app.js`, or written
   to `output/` through `/api/save`.

## Storage

| Location | Content |
|---|---|
| `.session-token` (mode 0600) | Random secret required on every `/api/` request (header `x-ahd-token`). Created at first start; delete it to rotate. |
| `ahdcomic.db` (SQLite, mode 0600) | `ukeys(owner, id, key)`: API keys by provider address. `tr_cache(provider, lang, src, tr)`: translation cache. |
| `projects/<name>/` | Only `state.json`, `orig-NNN.png`, `out-NNN.jpg`; other names are refused. |
| `output/<name>/` | saved pages and CBZ files. |
| Browser `localStorage` | settings (`ahdcomic`), interface language (`ahdcomic.ui`), session token (`ahdcomic.token`). No API keys. |
| Browser Cache Storage | model files, stored under a key that includes their SHA-256 and re-verified on every load. |

`AHD_DATA` moves the database, the token, `projects/` and `output/` to another folder. `PORT` changes the port.
`AHD_ALLOW_HTTP=1` allows plain-http provider addresses on other machines. No other environment variable is read
(`HOME` is used to expand `~` in a folder path).

## Compatibility with earlier data

The JSON exchange format (`[{ "id": "page.box", "text": "...", "tr": "..." }]`) and `state.json` are unchanged.
Import still accepts the earlier Turkish field names (`satirlar`, `ceviri`), projects with the earlier Turkish
placeholder texts are recognised, and the stored target-language value `Türkçe` is kept as is.

## Deliberately absent

No account system, no remote access mode, no fetching of pages from websites, no URL import, no browser bookmarklet,
no telemetry, no automatic update, no CDN resources.

## Request gate, in order

1. `Host` must be exactly `localhost:<port>` or `127.0.0.1:<port>`.
2. `Origin`, when present, must be the app's own origin (same canonical `origin`, no credentials); `Sec-Fetch-Site`, when present, must be `same-origin` or `none`.
3. Only GET, HEAD and POST.
4. `GET /identify?nonce=<hex>` answers with an HMAC-SHA256 proof keyed by the server's loaded session token without exposing the token itself; used by the macOS launcher to verify port ownership.
5. Every path under `/api/` needs the session token in the `x-ahd-token` header (compared in constant time) and gets the response header `Content-Security-Policy: default-src 'none'; frame-ancestors 'none'; sandbox`. `/api/llm/*` additionally restricts paths to `/chat/completions`, `/models`, and `/translate`.
6. Static files (`public/`, `/models/`, `/ort/`) need no token: they contain no user data and no secret, and must resolve inside their directory root.
