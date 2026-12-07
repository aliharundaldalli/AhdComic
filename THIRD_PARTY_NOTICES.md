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

### Optional set — not downloaded by default (user choice from upstream sources)

| Model | Repository @ revision | License stated by the repository | Original work, training data & known provenance | Notes & unresolved points |
|---|---|---|---|---|
| Manga OCR (Japanese recognition) | `mayocream/manga-ocr-onnx` @ `24b12778` | Apache-2.0 | `kha-white/manga-ocr` / `kha-white/manga-ocr-base` — **Apache-2.0**; repository card lists dataset `hal-utokyo/Manga109-s` (and synthetic text crops described upstream). | ONNX conversion via `optimum-cli` matches the upstream Apache-2.0 license. Kept optional due to size (~440 MB) and dataset provenance visibility. Downstream distribution must still respect any applicable third-party rights or dataset terms if weights are redistributed. |
| Comic Text Detector (text regions and letter mask) | `mayocream/comic-text-detector-onnx` @ `a5d67ec7` | Apache-2.0 | `dmMaze/comic-text-detector` — source code **GPL-3.0** (using YOLOv5 GPL-3.0 training scripts). Upstream README states training data of ~13k images: 1/3 **Manga109-s** (restricted 87-volume dataset permitting research/commercial ML outputs under its terms), 1/3 **DCM** (Digital Comic Museum), and 1/3 synthetic images (~4k from `t.me/SugarPic` with undocumented image license, annotated via `manga-image-translator` and `Manga-Text-Segmentation`). | **Weight license chain cannot be conclusively verified.** Source-code license (GPL-3.0 for training/inference code) and trained-weight licensing can differ legally: the ONNX publisher labels the weights Apache-2.0, while the upstream code is GPL-3.0 and training inputs mix Manga109-s, DCM, and synthetic images without public dataset redistribution rights. Kept optional and undistributed. |

What this means in practice:

- AhdComic does not distribute these files. If you download them, you fetch them directly from their Hugging Face
  repositories under whatever terms apply.
- For **Manga OCR**, both the original project and the ONNX conversion state Apache-2.0; keeping it optional avoids
  forcing a ~440 MB download on users who do not read vertical Japanese manga and documents its `Manga109-s` training
  provenance.
- For **Comic Text Detector**, the Apache-2.0 tag on the ONNX mirror does not resolve the relationship between the
  upstream GPL-3.0 codebase, the training datasets (`Manga109-s`, `DCM`, synthetic images), and the converted weights. If
  you **redistribute** the detector weights (for example in a bundle or installer), do not rely on a blanket assumption
  that no third-party obligations exist — review the upstream GPL-3.0 code and training-data terms independently, or
  omit the optional weights.
- AhdComic's code being GPL-3.0-or-later does not settle the weight license chain for users who redistribute weights;
  it only ensures compatibility with GPL-3.0 on AhdComic's own source side.

Without the optional set: Latin-script languages, Korean, Chinese and Japanese are still read (by PP-OCRv5),
bubbles are cleaned, the erase brush works and marked sound effects are inpainted. What is lost is the dedicated
Japanese recognizer and letter-shaped erasing of text on artwork (a box is inpainted instead).

## Services you may choose to use

DeepL and OpenAI-compatible APIs (OpenAI, Gemini, Claude, DeepSeek, GLM, or an address you enter) are contacted only
when you select them and enter your own key. Their terms of service apply to what you send them.

## Inspiration

AhdComic was inspired by [Koharu](https://github.com/koharu-rs/koharu) (MIT OR Apache-2.0) and uses some of the same
open models. It contains no Koharu source code.
