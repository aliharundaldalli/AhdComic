# AhdComic

**A lightweight, local-first comic translation workspace with OCR, AI-assisted translation, inpainting, and automatic typesetting.**

*Your comics. Your device. Your choice of AI.*

[Türkçe](README.tr.md)

AhdComic reads the text on comic pages, erases the old lettering and sets the translation into the bubbles. It works
with manga (single pages) and manhwa / webtoon (long strips). It runs on your own computer: a small local server plus a
page in your browser.

> **Intended use.** AhdComic is for pages you drew yourself or have the right to translate and edit (for example,
> translating your own comic into another language). It does not download content from any website; it only works
> with files you load. You are responsible for the rights to the material you use.

## What stays on your computer, and what does not

Reading with the built-in OCR, erasing, inpainting and typesetting run in your browser, on your computer. In that
mode no page and no text leaves your machine.

Data leaves your computer **only** when you choose a remote service, and only to the service you chose:

| You choose… | What is sent, and where |
|---|---|
| A translation provider (DeepL or an OpenAI-compatible API) and press *Translate* | The **text** that was read (plus your notes and glossary) is sent to that provider. Page images are not sent. |
| *Vision model (API)* as the reader, or the **AI** button on a box | The **image** of that page or box is sent to the vision provider you configured. |
| *By hand / elsewhere* (JSON export and import) | Nothing is sent by AhdComic. You copy the text yourself and decide where to paste it. |

There is no telemetry, no analytics, no update check and no CDN: the app makes no network request other than the ones
above, and `npm run models`, which downloads the models from Hugging Face when you run it. What a provider does with
the data it receives is governed by that provider's terms, not by this project.

## Features

- **Reading (OCR):** Latin-script languages, Korean, Chinese and Japanese (including vertical text); a separate
  reader for tilted text; optional macOS built-in OCR.
- **Erasing:** flat fill for plain bubbles, inpainting (LaMa) for text drawn over artwork.
- **Typesetting:** fits the translation to the shape of the bubble, hyphenates in narrow boxes, splits stepped boxes.
- **Translation:** DeepL or any OpenAI-compatible API with your own key; or export the lines as JSON, have them
  translated anywhere, and import the result (no API key needed).
- **Editing:** move and resize text, font, color, outline, angle; erase brush, lasso, flat color, restore;
  add bubbles; mark sound effects and titles; split and merge boxes; undo.
- **Clean only:** reads the pages and erases the old text; you write the new text yourself.
- **Output:** CBZ, ZIP (JPEG / PNG), PDF; also clean pages without text.
- **Projects:** save unfinished work and continue later.
- **Interface:** English (default) and Turkish. The interface language is independent of the translation target
  language.

## Requirements

- [Node.js](https://nodejs.org) 22.5 or newer
- **macOS** and a current **Google Chrome** (officially tested environment; Windows, Linux, Safari, Firefox, and Edge are not tested and carry no compatibility or support guarantee)
- About 250 MB of disk space for the default models (about 800 MB with both optional models)

## Install

```bash
git clone https://github.com/aliharundaldalli/AhdComic.git ahdcomic
```

```bash
cd ahdcomic
```

```bash
npm install
```

```bash
npm run models
```

The last command downloads the default models (PaddleOCR PP-OCRv5 and LaMa) from their publishers' repositories into
`models/`. Every file is pinned to an exact revision and verified against a SHA-256 digest; a file that does not match
is not kept. The app checks the same digests again each time it loads a model. This repository contains no model files.

Two more models are **optional** and are not downloaded by default due to download size (`manga-ocr`, ~440 MB) and
license/dataset provenance notes (`detector` has an unresolved weight-license chain — see
[THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)):

```bash
node tools/download-models.mjs manga-ocr detector
```

Without them everything still works; with them, Japanese pages get a dedicated recognizer (`mayocream/manga-ocr-onnx`,
Apache-2.0 conversion of `kha-white/manga-ocr-base`, trained on Manga109-s + synthetic data) and text on artwork is
erased along the letter shapes instead of as a box.

## Run

```bash
npm start
```

The terminal prints an address of the form `http://localhost:4747/#token=…`. Open **that** address the first time;
afterwards `http://localhost:4747` works in the same browser. On macOS, double-clicking `AhdComic.command` verifies
whether AhdComic owns the port (via `tools/verify-instance.mjs` and the session token), starts the server if needed,
and opens the right address for you. If another program is already using the port, the launcher stops cleanly instead of
handing your token to it.

The part after `#token=` is a secret that links your browser to your running copy. The server listens on
`127.0.0.1` only, so other computers cannot reach it, and the token keeps out other user accounts and programs on the
same computer that do not know it. It is stored in `.session-token` (readable only by you); delete that file to get
a new one. This edition has no login, no accounts and no internet-facing mode.

## Use

1. **Load pages:** *Choose files*, *Choose folder*, or drag and drop onto the window.
2. **Pick a translator:** a translation service (enter your API key in the left panel) or *By hand / elsewhere*.
3. Press **Translate all**.
4. With *By hand / elsewhere*: **Export texts** → give the text to an AI or a translator → load the filled-in JSON
   back with **Import translations**.
5. Click a page to fix the text, then save with **Download**.

## Where your data is kept

| What | Where |
|---|---|
| API keys, translation cache | `ahdcomic.db` in the application folder (SQLite, readable only by your user account; keys are never sent back to the browser) |
| Session token | `.session-token` in the application folder (readable only by your user account) |
| Saved projects | `projects/` |
| *Save to folder* output | `output/` |

API keys are stored unencrypted in that file, protected by file permissions only. Anyone who can read your user
account's files can read them. Delete a key from the left panel (clear the field and save) or delete the file.

These files and folders are in `.gitignore`. To keep the data elsewhere: `AHD_DATA=/some/path npm start`; to change
the port: `PORT=5000 npm start`.

Provider addresses must use `https`. Plain `http` is accepted only for a model server on this computer
(`localhost`, `127.0.0.1`), because the key and the text would otherwise travel unencrypted. If you run a model server
elsewhere on a network you trust, start with `AHD_ALLOW_HTTP=1 npm start`.

## macOS built-in OCR (optional)

```bash
swiftc -O tools/ocr.swift -o tools/ocr
```

After compiling, the *Local OCR — macOS* reader works.

## Tests

```bash
npm test
```

Runs the security and interface-language tests (no extra dependencies). Model and derived PaddleOCR dictionary checksums
can be checked with `node tools/download-models.mjs --verify`. See [SECURITY.md](SECURITY.md) and
[docs/audit/](docs/audit/) for what is and is not covered.

## Known limits

- Heavily stylised sound effects are often misread or classified as a bubble; mark them by hand
  (*Mark text* / *Mark title*) and set the box to *on art*.
- Bubbles that touch or sit very close to each other may be read as one box; use *Split*.
- Inpainting can look blurry on large areas; fix with the *Erase brush* and *Restore*.
- Small drawings are occasionally mistaken for a character; delete the box or tick *skip*.
- The first run loads the models into the browser, which takes a while; later runs use the cache.
- Target languages other than Turkish and English are offered but have had little testing. The bundled fonts cover
  Latin script only.
- **Tested platform scope:** The officially tested environment for v1.0.0 is **macOS and Google Chrome** only. Windows,
  Linux, Safari, Firefox, and Edge were not tested and carry no compatibility or support guarantee.
- **API providers:** Remote translation providers (`DeepL`, OpenAI-compatible services) and the vision-model reader were
  tested only against a local mock server (`tests/mock-llm.mjs`), not against live remote provider APIs.

## License

AhdComic's own code is licensed under the [GNU GPL, version 3 or later](LICENSE). Models, fonts and libraries have
their own licenses, listed in [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md). The GPL covers this project's code;
it does not settle the license status of third-party models, which is described there.

AhdComic was inspired by [Koharu](https://github.com/koharu-rs/koharu) and uses some of the same open models.
It contains no Koharu source code.
