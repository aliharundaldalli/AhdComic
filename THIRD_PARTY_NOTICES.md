# Third-party components

AhdComic's own code is licensed under GPL-3.0-or-later (see [LICENSE](LICENSE)). The components below belong to others.

License information was read from the source repositories on 2026-12-07. This list is not legal advice; check the
current license of each component at its source before you use or redistribute it.

## Files in this repository

| Component | File | License | Source |
|---|---|---|---|
| Comic Relief (font) | `public/fonts/ComicRelief-Bold.ttf` | SIL OFL 1.1 (`OFL-comicrelief.txt`) | Google Fonts |
| Patrick Hand (font) | `public/fonts/PatrickHand-Regular.ttf` | SIL OFL 1.1 (`OFL-PatrickHand.txt`) | Google Fonts |
| Mali (font) | `public/fonts/Mali-Bold.ttf` | SIL OFL 1.1 (`OFL-mali.txt`) | Google Fonts |
| Bangers (font) | `public/fonts/Bangers-Regular.ttf` | SIL OFL 1.1 (`OFL-Bangers.txt`) | Google Fonts |

Nothing else in the repository is third-party code. In particular it contains no model weights and no code copied
from PaddleOCR, comic-text-detector, manga-ocr, LaMa or Koharu (see `docs/audit/LICENSE_AUDIT.md` for how this was
checked and what could not be checked).

## Installed by `npm install` (not stored in this repository)

Exact versions and integrity hashes are in `package-lock.json`.

| Package | Version | License | Used for |
|---|---|---|---|
| onnxruntime-web | 1.31.1 | MIT | runs the models in the browser (WebAssembly); the only direct dependency |
| onnxruntime-common | 1.31.1 | MIT | dependency of onnxruntime-web |
| protobufjs | 7.6.6 | BSD-3-Clause | dependency of onnxruntime-web |
| @protobufjs/aspromise, base64, codegen, eventemitter, fetch, float, path, pool, utf8 | 1.x / 2.0.5 | BSD-3-Clause | dependencies of protobufjs |
| flatbuffers | 25.9.23 | Apache-2.0 | dependency of onnxruntime-web |
| long | 5.3.2 | Apache-2.0 | dependency of onnxruntime-web / protobufjs |
| guid-typescript | 1.0.9 | ISC | dependency of onnxruntime-web |
| platform | 1.3.6 | MIT | dependency of onnxruntime-web |
| @types/node | 26.6.11 | MIT | type definitions pulled in by protobufjs (not executed) |
| undici-types | 8.9.0 | MIT | type definitions pulled in by @types/node (not executed) |

The server itself uses only Node.js built-in modules.

## Models (NOT in this repository; downloaded from their publishers by `npm run models`)

Each file is pinned to the repository revision below and verified against a SHA-256 digest
(`tools/download-models.mjs`).

### Default set

| Model | Repository (Hugging Face) @ revision | License stated by the repository | Original work and its license |
|---|---|---|---|
| PP-OCRv5 mobile text detection | `PaddlePaddle/PP-OCRv5_mobile_det_onnx` @ `e6f4fa85` | Apache-2.0 | PaddleOCR — Apache-2.0 |
| PP-OCRv5 mobile recognition, Latin | `PaddlePaddle/latin_PP-OCRv5_mobile_rec_onnx` @ `89d3a50e` | Apache-2.0 | PaddleOCR — Apache-2.0 |
| PP-OCRv5 mobile recognition, Korean | `PaddlePaddle/korean_PP-OCRv5_mobile_rec_onnx` @ `5c6f574b` | Apache-2.0 | PaddleOCR — Apache-2.0 |
| PP-OCRv5 mobile recognition, Chinese/Japanese | `PaddlePaddle/PP-OCRv5_mobile_rec_onnx` @ `ed152b8b` | Apache-2.0 | PaddleOCR — Apache-2.0 |
| LaMa inpainting, fine-tuned for manga | `mayocream/lama-manga-onnx` @ `b55497aa` | Apache-2.0 | LaMa (`advimman/lama`) — Apache-2.0; `mayocream/lama-manga` — MIT |

The PaddleOCR models are published by the PaddlePaddle organisation itself, so publisher and license are consistent.
The LaMa conversion is published by a third party; its label matches the licenses of the works it derives from.

### Optional set — license status unclear, not downloaded by default

| Model | Repository @ revision | License stated by the repository | Original work and its license | Open question |
|---|---|---|---|---|
| Manga OCR (Japanese recognition) | `l0wgear/manga-ocr-2025-onnx` @ `e8b27bbd` | **none stated** | manga-ocr (`kha-white/manga-ocr`) — Apache-2.0; `jzhang533/manga-ocr-base-2025` — Apache-2.0 | The conversion's publisher states no license. The underlying models are Apache-2.0, which permits redistribution of derivatives, but the publisher has not confirmed the terms for these files. |
| Comic Text Detector (text regions and letter mask) | `mayocream/comic-text-detector-onnx` @ `a5d67ec7` | Apache-2.0 | comic-text-detector (`dmMaze/comic-text-detector`) — **GPL-3.0** | The conversion is labelled Apache-2.0 but the project it comes from is GPL-3.0. Whether the label is valid, and whether trained weights carry the license of the code that produced them, is not settled. |

What this means in practice:

- AhdComic does not distribute these files. If you download them, you do so from their publishers under whatever
  terms actually apply.
- If you **redistribute** either model (for example in a bundle or an installer), resolve the question first:
  ask the publisher, or convert the model yourself from the original source and follow the original license
  (for the detector: GPL-3.0).
- AhdComic's code being GPL-3.0-or-later does not resolve these questions. It only means that, should the detector
  weights be considered GPL-3.0, using them together with this code creates no license conflict.

Without the optional set: Latin-script languages, Korean, Chinese and Japanese are still read (by PP-OCRv5),
bubbles are cleaned, the erase brush works and marked sound effects are inpainted. What is lost is the dedicated
Japanese recognizer and letter-shaped erasing of text on artwork (a box is inpainted instead).

## Services you may choose to use

DeepL and OpenAI-compatible APIs (OpenAI, Gemini, Claude, DeepSeek, GLM, or an address you enter) are contacted only
when you select them and enter your own key. Their terms of service apply to what you send them.

## Inspiration

AhdComic was inspired by [Koharu](https://github.com/koharu-rs/koharu) (MIT OR Apache-2.0) and uses some of the same
open models. It contains no Koharu source code.
