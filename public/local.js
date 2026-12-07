'use strict';
// Local reader: finds text blocks with comic-text-detector and reads Japanese text with manga-ocr.
// The models run in the browser (onnxruntime-web, WASM); nothing is sent anywhere.
const LocalReader = (() => {
  const SIZE = 1024;
  let ort, det, enc, dec, vocab, lastMode = null;

  // Models are loaded the first time they are needed (in chapters with horizontal text the OCR model is never loaded).
  const sessions = {};
  // '/models/<path>' -> pinned SHA-256, from models.json (the same file the download script uses).
  let pinMap = null;
  const pins = () => pinMap || (pinMap = fetch('/models.json', { cache: 'no-store' }).then((r) => r.json()).then((j) => {
    const map = {};
    for (const g of Object.values(j.groups)) for (const repo of g.repos) for (const [target, , , sha] of repo.files) map['/models/' + target] = sha;
    for (const [target, [, , , sha]] of Object.entries(j.derived || {})) map['/models/' + target] = sha;
    return map;
  }));
  // Small text/dictionary files (vocabulary and PaddleOCR character lists) are verified the same way.
  async function pinnedText(file) {
    const want = (await pins())[file];
    const res = await fetch(file, { cache: 'no-store' });
    if (!res.ok) throw new Error(t('Could not download the {0} ({1})', file.split('/').pop(), res.status));
    const buf = await res.arrayBuffer();
    const got = [...new Uint8Array(await crypto.subtle.digest('SHA-256', buf))].map((b) => b.toString(16).padStart(2, '0')).join('');
    if (!want || got !== want) throw new Error(t('The {0} file does not match its pinned checksum. Run "npm run models" again.', file.split('/').pop()));
    return new TextDecoder().decode(buf);
  }
  async function session(name, file, onStatus = () => {}, label = '') {
    if (!sessions[name]) {
      sessions[name] = (async () => {
        if (!ort) {
          ort = await import('/ort/ort.all.min.mjs');
          ort.env.wasm.wasmPaths = '/ort/';
          ort.env.wasm.numThreads = Math.min(4, navigator.hardwareConcurrency || 2);
        }
        // Every model file is checked against the SHA-256 pinned in models.json each time it is loaded, whether it
        // comes from the server or from the browser's store. Models are kept in Cache Storage (the ordinary HTTP cache
        // does not reliably keep files this large) under a key that includes the digest, so a changed pin is a miss.
        const want = (await pins())[file];
        if (!want) throw new Error(t('The {0} is not in the list of known model files (models.json)', label));
        const digest = async (buf) => [...new Uint8Array(await crypto.subtle.digest('SHA-256', buf))].map((b) => b.toString(16).padStart(2, '0')).join('');
        const store = ('caches' in self) ? await caches.open('ahdcomic-models-v2').catch(() => null) : null;
        if ('caches' in self) caches.delete('ahdcomic-models-v1').catch(() => {}); // store of earlier versions (unverified)
        const key = file + '?sha256=' + want;
        const mb = (n) => (n / 1048576).toFixed(0);
        let bytes = null;
        const hit = store && await store.match(key);
        if (hit) {
          onStatus(t('Loading the {0}…', label));
          bytes = new Uint8Array(await hit.arrayBuffer());
          if (await digest(bytes) !== want) { await store.delete(key).catch(() => {}); bytes = null; } // damaged or tampered copy: fetch it again
        }
        if (!bytes) {
          onStatus(t('Downloading the {0}…', label));
          const res = await fetch(file, { cache: 'no-store' });
          if (!res.ok) throw new Error(t('Could not download the {0} ({1})', label, res.status));
          const total = Number(res.headers.get('content-length')) || 0;
          if (res.body && total) {
            bytes = new Uint8Array(total);
            let got = 0;
            for (const reader = res.body.getReader(); ;) {
              const { done, value } = await reader.read();
              if (done) break;
              if (got + value.length > total) throw new Error(t('The {0} file does not match its pinned checksum. Run "npm run models" again.', label));
              bytes.set(value, got); got += value.length;
              onStatus(t('Downloading the {0} (first time only)… {1}/{2} MB', label, mb(got), mb(total)));
            }
          } else bytes = new Uint8Array(await res.arrayBuffer());
          if (await digest(bytes) !== want) throw new Error(t('The {0} file does not match its pinned checksum. Run "npm run models" again.', label));
          if (store) {
            if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});
            await store.put(key, new Response(bytes.slice(), { headers: { 'content-type': 'application/octet-stream' } })).catch((e) => console.warn('could not store the model', e));
          }
        }
        onStatus(t('Preparing the {0}…', label));
        return ort.InferenceSession.create(bytes, { executionProviders: ['wasm'] });
      })();
      sessions[name].catch(() => { delete sessions[name]; });
    }
    return sessions[name];
  }
  const loadDet = async (st) => { det = await session('det', '/models/detector/comic-text-detector.onnx', st, t('text detection model')); };
  const loadLama = (st) => session('lama', '/models/lama/lama-manga.onnx', st, t('erase (inpaint) model'));
  async function load(onStatus) {
    await loadDet(onStatus);
    enc = await session('enc', '/models/manga-ocr/encoder_model.onnx', onStatus, t('OCR model'));
    dec = await session('dec', '/models/manga-ocr/decoder_model.onnx', onStatus, t('OCR model'));
    if (!vocab) vocab = (await pinnedText('/models/manga-ocr/vocab.txt')).split(/\r?\n/);
  }

  const canvasOf = (w, h) => { const c = document.createElement('canvas'); c.width = w; c.height = h; return c; };
  const iou = (a, b) => {
    const x0 = Math.max(a.x0, b.x0), y0 = Math.max(a.y0, b.y0), x1 = Math.min(a.x1, b.x1), y1 = Math.min(a.y1, b.y1);
    const inter = Math.max(0, x1 - x0) * Math.max(0, y1 - y0);
    return inter / ((a.x1 - a.x0) * (a.y1 - a.y0) + (b.x1 - b.x0) * (b.y1 - b.y0) - inter);
  };
  const inside = (a, b) => { // how much of a lies inside b
    const x0 = Math.max(a.x0, b.x0), y0 = Math.max(a.y0, b.y0), x1 = Math.min(a.x1, b.x1), y1 = Math.min(a.y1, b.y1);
    return Math.max(0, x1 - x0) * Math.max(0, y1 - y0) / ((a.x1 - a.x0) * (a.y1 - a.y0));
  };

  // Fits a tile (sx,sy,sw,sh) into 1024 and runs the model; returns the boxes in page coordinates.
  async function detectTile(src, sx, sy, sw, sh) {
    const s = SIZE / Math.max(sw, sh), dw = Math.round(sw * s), dh = Math.round(sh * s);
    const c = canvasOf(SIZE, SIZE), ctx = c.getContext('2d', { willReadFrequently: true });
    ctx.fillStyle = '#000'; ctx.fillRect(0, 0, SIZE, SIZE);
    ctx.drawImage(src, sx, sy, sw, sh, 0, 0, dw, dh);
    const px = ctx.getImageData(0, 0, SIZE, SIZE).data, n = SIZE * SIZE, data = new Float32Array(3 * n);
    for (let i = 0; i < n; i++) { data[i] = px[i * 4] / 255; data[n + i] = px[i * 4 + 1] / 255; data[2 * n + i] = px[i * 4 + 2] / 255; }
    const out = await det.run({ images: new ort.Tensor('float32', data, [1, 3, SIZE, SIZE]) });
    const b = out.blk.data, rows = out.blk.dims[1], boxes = [];
    for (let r = 0; r < rows; r++) {
      const o = r * 7, conf = b[o + 4] * Math.max(b[o + 5], b[o + 6]);
      if (conf < 0.4) continue;
      const cx = b[o], cy = b[o + 1], w = b[o + 2], h = b[o + 3];
      boxes.push({ x0: sx + (cx - w / 2) / s, y0: sy + (cy - h / 2) / s, x1: sx + (cx + w / 2) / s, y1: sy + (cy + h / 2) / s, conf, vertical: b[o + 6] > b[o + 5] });
    }
    return boxes;
  }

  async function detect(src, W, H) {
    // Long strips are examined as overlapping square tiles so that the text does not get too small.
    const tiles = [];
    if (H > W * 1.4) { const step = Math.round(W * 0.75); for (let y = 0; ; y += step) { const yy = Math.min(y, H - W); tiles.push([0, yy, W, W]); if (yy >= H - W) break; } }
    else if (W > H * 1.4) { const step = Math.round(H * 0.75); for (let x = 0; ; x += step) { const xx = Math.min(x, W - H); tiles.push([xx, 0, H, H]); if (xx >= W - H) break; } }
    else tiles.push([0, 0, W, H]);
    let all = [];
    for (const t of tiles) {
      const found = await detectTile(src, ...t);
      // Drop boxes cut off at a tile edge (the neighbouring tile sees them whole).
      all.push(...found.filter((b) => tiles.length === 1 || !((b.y0 <= t[1] + 2 && t[1] > 0) || (b.y1 >= t[1] + t[3] - 2 && t[1] + t[3] < H) || (b.x0 <= t[0] + 2 && t[0] > 0) || (b.x1 >= t[0] + t[2] - 2 && t[0] + t[2] < W))));
    }
    all.sort((a, b) => b.conf - a.conf);
    const keep = [];
    for (const b of all) if (!keep.some((k) => iou(k, b) > 0.35 || inside(b, k) > 0.8)) keep.push(b);
    for (const b of keep) { b.x0 = Math.max(0, Math.floor(b.x0)); b.y0 = Math.max(0, Math.floor(b.y0)); b.x1 = Math.min(W, Math.ceil(b.x1)); b.y1 = Math.min(H, Math.ceil(b.y1)); }
    return keep.filter((b) => b.x1 - b.x0 > 6 && b.y1 - b.y0 > 6);
  }

  // Stepped narration box (a single box that looks like two overlapping rectangles): the text is spread over two steps.
  // The block stays single, but the position of the two parts (parts) is found so the translation can be placed on each step separately.
  // Conditions: flat background; a straight box line runs through the block; the text columns split into two groups whose top bounds are clearly offset.
  function splitJoined(ctx, b) {
    const w = b.x1 - b.x0, h = b.y1 - b.y0;
    if (w < 60 || h < 60 || !isFlat(ctx, b)) return [b];
    const d = ctx.getImageData(b.x0, b.y0, w, h).data, ink = new Uint8Array(w * h);
    for (let i = 0; i < w * h; i++) if (d[i * 4] + d[i * 4 + 1] + d[i * 4 + 2] < 300) ink[i] = 1;
    // Long straight lines (box edges) are separated from the text: they are put into line[] and removed from ink[].
    // A single stroke of a letter is never this long; a longer unbroken dark line is a box edge.
    const line = new Uint8Array(w * h), lineLen = Math.max(36, Math.min(w, h) * 0.15);
    for (let y = 0; y < h; y++) for (let x = 0; x < w;) {
      if (!ink[y * w + x]) { x++; continue; }
      let e = x; while (e < w && ink[y * w + e]) e++;
      if (e - x > lineLen) for (let k = x; k < e; k++) line[y * w + k] = 1;
      x = e;
    }
    for (let x = 0; x < w; x++) for (let y = 0; y < h;) {
      if (!ink[y * w + x]) { y++; continue; }
      let e = y; while (e < h && ink[e * w + x]) e++;
      if (e - y > lineLen) for (let k = y; k < e; k++) line[k * w + x] = 2;
      y = e;
    }
    let inner = false; // is there a straight line inside the block rather than on its edge (the corner of the step)
    const m = Math.max(4, Math.round(Math.min(w, h) * 0.06));
    for (let y = m; y < h - m && !inner; y++) for (let x = m; x < w - m; x++) if (line[y * w + x]) { inner = true; break; }
    if (!inner) return [b];
    // Text columns: (after the lines are removed) x ranges that contain ink, and the top / bottom bound of each.
    const runs = []; let cur = null, gap = 0;
    for (let x = 0; x < w; x++) {
      let top = -1, bot = -1;
      for (let y = 0; y < h; y++) if (ink[y * w + x] && !line[y * w + x]) { if (top < 0) top = y; bot = y; }
      if (top >= 0) { if (!cur) cur = { x0: x, x1: x, top, bot }; else { cur.x1 = x; cur.top = Math.min(cur.top, top); cur.bot = Math.max(cur.bot, bot); } gap = 0; }
      else if (cur && ++gap > 2) { runs.push(cur); cur = null; }
    }
    if (cur) runs.push(cur);
    const cols = runs.filter((r) => r.x1 - r.x0 >= Math.max(6, w * 0.04) && r.bot - r.top > h * 0.1);
    if (cols.length < 2) return [b];
    let best = null;
    for (let i = 0; i + 1 < cols.length; i++) {
      const L = cols.slice(0, i + 1), R = cols.slice(i + 1);
      const tl = Math.min(...L.map((r) => r.top)), bl = Math.max(...L.map((r) => r.bot)), tr = Math.min(...R.map((r) => r.top)), br = Math.max(...R.map((r) => r.bot));
      const dt = tr - tl, db = br - bl, cut = Math.round((L[L.length - 1].x1 + R[0].x0) / 2);
      // The top bounds must be clearly offset; the bottom bounds must not shift clearly the other way; both sides must be wide enough.
      if (Math.abs(dt) < h * 0.18 || (dt * db < 0 && Math.abs(db) > h * 0.08)) continue;
      if (Math.min(cut, w - cut) < Math.max(40, w * 0.25)) continue;
      if (!best || Math.abs(dt) > best.score) best = { score: Math.abs(dt), cut, tl, bl, tr, br };
    }
    if (!best) return [b];
    const pad = Math.round(h * 0.03) + 2, cy = (v) => Math.max(b.y0, Math.min(b.y1, b.y0 + v));
    // The block is not split (so the translation sees the whole sentence); only the two parts where the text will be placed are recorded: the right one first.
    const right = [b.x0 + best.cut, cy(best.tr - pad), w - best.cut, 0], left = [b.x0, cy(best.tl - pad), best.cut, 0];
    right[3] = cy(best.br + pad) - right[1]; left[3] = cy(best.bl + pad) - left[1];
    return [{ ...b, parts: [right, left] }];
  }

  async function ocr(src, b) {
    const c = canvasOf(224, 224), ctx = c.getContext('2d', { willReadFrequently: true });
    ctx.filter = 'grayscale(1)';
    ctx.drawImage(src, b.x0, b.y0, b.x1 - b.x0, b.y1 - b.y0, 0, 0, 224, 224);
    const px = ctx.getImageData(0, 0, 224, 224).data, n = 224 * 224, data = new Float32Array(3 * n);
    for (let i = 0; i < n; i++) { const v = px[i * 4] / 127.5 - 1; data[i] = v; data[n + i] = v; data[2 * n + i] = v; }
    const hidden = (await enc.run({ pixel_values: new ort.Tensor('float32', data, [1, 3, 224, 224]) })).last_hidden_state;
    const ids = [2n]; // [CLS]
    for (let step = 0; step < 100; step++) {
      const { logits } = await dec.run({ input_ids: new ort.Tensor('int64', BigInt64Array.from(ids), [1, ids.length]), encoder_hidden_states: hidden });
      const V = logits.dims[2], off = (ids.length - 1) * V, d = logits.data;
      let best = 0, bv = -Infinity;
      for (let k = 0; k < V; k++) if (d[off + k] > bv) { bv = d[off + k]; best = k; }
      if (best === 3) break; // [SEP]
      ids.push(BigInt(best));
    }
    return ids.slice(1).map((i) => vocab[Number(i)] || '').filter((t) => !/^\[.*\]$/.test(t)).join('').replace(/##/g, '').replace(/\s+/g, '');
  }

  // Is the box background a flat color? If not, it is most likely a sound effect on art.
  function isFlat(ctx, b) {
    const w = b.x1 - b.x0, h = b.y1 - b.y0, d = ctx.getImageData(b.x0, b.y0, w, h).data, hist = new Map();
    let top = 0;
    for (let i = 0; i < d.length; i += 4) { const k = (d[i] >> 4) << 8 | (d[i + 1] >> 4) << 4 | (d[i + 2] >> 4), v = (hist.get(k) || 0) + 1; hist.set(k, v); if (v > top) top = v; }
    return top / (w * h) >= 0.3;
  }

  // macOS built-in OCR (through the server): lines and their positions for languages written horizontally.
  async function visionLines(page) {
    const r = await fetch('/api/ocr', { method: 'POST', body: page.orig });
    if (!r.ok) throw new Error(t('macOS OCR failed: {0}', t((await r.json().catch(() => ({}))).error || r.status)));
    return (await r.json()).map((l) => ({ x0: l.x * page.w, y0: l.y * page.h, x1: (l.x + l.w) * page.w, y1: (l.y + l.h) * page.h, text: l.text, conf: l.conf ?? 1 }));
  }
  const JA = /[぀-ヿ]/; // hiragana / katakana

  /* ---------- PaddleOCR (in the browser): line detection + line reading ---------- */
  const dicts = {};
  let paddleLang = null; // script/reading model dominant in the chapter so far: latin | korean | cjk
  let langTally = {};    // script -> number of letters read (accumulates over the chapter)
  async function paddleRec(lang, onStatus) {
    if (!dicts[lang]) {
      const parsed = JSON.parse(await pinnedText(`/models/paddle/${lang}.json`));
      if (!Array.isArray(parsed) || !parsed.length || !parsed.every((c) => typeof c === 'string')) {
        throw new Error(t('The {0} file does not match its pinned checksum. Run "npm run models" again.', `${lang}.json`));
      }
      dicts[lang] = ['', ...parsed, ' ']; // 0 = blank (CTC)
    }
    return session('pp-' + lang, `/models/paddle/${lang}.onnx`, onStatus, t('reading model'));
  }

  // Line detection: probability map → threshold → connected components → boxes (page coordinates).
  async function paddleDetect(src, sx, sy, sw, sh, onStatus) {
    const det = await session('pp-det', '/models/paddle/det.onnx', onStatus, t('line detection model'));
    const k = 960 / Math.max(sw, sh), w = Math.max(32, Math.round(sw * k / 32) * 32), h = Math.max(32, Math.round(sh * k / 32) * 32);
    const c = canvasOf(w, h), ctx = c.getContext('2d', { willReadFrequently: true });
    ctx.drawImage(src, sx, sy, sw, sh, 0, 0, w, h);
    const px = ctx.getImageData(0, 0, w, h).data, n = w * h, d = new Float32Array(3 * n);
    const mean = [0.485, 0.456, 0.406], std = [0.229, 0.224, 0.225];
    for (let i = 0; i < n; i++) for (let ch = 0; ch < 3; ch++) d[ch * n + i] = (px[i * 4 + 2 - ch] / 255 - mean[ch]) / std[ch]; // BGR
    const out = await det.run({ [det.inputNames[0]]: new ort.Tensor('float32', d, [1, 3, h, w]) });
    const prob = out[det.outputNames[0]].data, seen = new Uint8Array(n), boxes = [], pending = [];
    const kx = sw / w, ky = sh / h;
    // Length, thickness and rotated frame of a component at the given angle.
    const extent = (comp, mx, my, ang) => {
      const ca = Math.cos(ang), sa = Math.sin(ang);
      let u0 = Infinity, u1 = -Infinity, v0 = Infinity, v1 = -Infinity;
      for (const p of comp) {
        const x = p % w, dx = x * kx - mx, dy = ((p - x) / w) * ky - my, u = dx * ca + dy * sa, v = -dx * sa + dy * ca;
        if (u < u0) u0 = u; if (u > u1) u1 = u; if (v < v0) v0 = v; if (v > v1) v1 = v;
      }
      const l = u1 - u0 + kx, t = v1 - v0 + ky, g = l * t * 1.5 / (2 * (l + t)), uc = (u0 + u1) / 2, vc = (v0 + v1) / 2;
      return { l, t, rot: { cx: sx + mx + uc * ca - vc * sa, cy: sy + my + uc * sa + vc * ca, w: l + 2 * g, h: t + 2 * g, a: ang } };
    };
    for (let i = 0; i < n; i++) {
      if (seen[i] || prob[i] < 0.3) continue;
      let x0 = w, y0 = h, x1 = 0, y1 = 0, sum = 0, cnt = 0;
      const stack = [i], comp = []; seen[i] = 1;
      while (stack.length) {
        const p = stack.pop(), x = p % w, y = (p - x) / w;
        sum += prob[p]; cnt++; comp.push(p);
        if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
        if (x > 0 && !seen[p - 1] && prob[p - 1] >= 0.3) { seen[p - 1] = 1; stack.push(p - 1); }
        if (x < w - 1 && !seen[p + 1] && prob[p + 1] >= 0.3) { seen[p + 1] = 1; stack.push(p + 1); }
        if (y > 0 && !seen[p - w] && prob[p - w] >= 0.3) { seen[p - w] = 1; stack.push(p - w); }
        if (y < h - 1 && !seen[p + w] && prob[p + w] >= 0.3) { seen[p + w] = 1; stack.push(p + w); }
      }
      const bw = x1 - x0 + 1, bh = y1 - y0 + 1;
      if (cnt < 12 || bw < 4 || bh < 4 || sum / cnt < 0.6) continue;
      const grow = bw * bh * 1.5 / (2 * (bw + bh)); // the model shrinks the text kernel; grow the box back
      const box = { x0: sx + (x0 - grow) * sw / w, y0: sy + (y0 - grow) * sh / h, x1: sx + (x1 + 1 + grow) * sw / w, y1: sy + (y1 + 1 + grow) * sh / h };
      // Tilted line: the main axis of the component is found (at source scale). If it is clearly tilted, the centre, length,
      // thickness and angle are stored too (rot) so the line can be straightened when cropped for reading. Straight lines have no rot.
      let mx = 0, my = 0;
      for (const p of comp) { const x = p % w; mx += x * kx; my += ((p - x) / w) * ky; }
      mx /= cnt; my /= cnt;
      let sxx = 0, syy = 0, sxy = 0;
      for (const p of comp) { const x = p % w, dx = x * kx - mx, dy = ((p - x) / w) * ky - my; sxx += dx * dx; syy += dy * dy; sxy += dx * dy; }
      const ang = 0.5 * Math.atan2(2 * sxy, sxx - syy), deg = Math.abs(ang) * 180 / Math.PI;
      const e = extent(comp, mx, my, ang);
      box.cx = sx + mx; box.cy = sy + my;
      if (deg > 3 && deg < 45 && e.l > e.t * 2) box.rot = e.rot; // only long, thin components (a real line)
      else if (e.l <= e.t * 2.5) pending.push({ box, comp, mx, my }); // short component (a single word): its angle can be taken from its neighbour
      boxes.push(box);
    }
    // Short components (a single word) cannot give a reliable angle of their own: if a tilted line is nearby they take its angle.
    const tilted = boxes.filter((b) => b.rot);
    for (const q of pending) {
      let near = null, nd = Infinity;
      for (const b of tilted) { // only a component right next to that tilted line (on the same or an adjacent line)
        const r = b.rot, ca = Math.cos(r.a), sa = Math.sin(r.a), dx = q.box.cx - r.cx, dy = q.box.cy - r.cy;
        const along = Math.abs(dx * ca + dy * sa) - r.w / 2, across = Math.abs(-dx * sa + dy * ca);
        if (across < r.h * 1.6 && along < r.h * 3 && across + Math.max(0, along) < nd) { nd = across + Math.max(0, along); near = b; } // same or adjacent line
      }
      if (!near) continue;
      const e = extent(q.comp, q.mx, q.my, near.rot.a);
      if (e.l > e.t * 0.8) q.box.rot = e.rot;
    }
    return boxes;
  }

  // Read a single line: the height is brought to 48, the CTC output is decoded.
  async function paddleRead(src, b, lang, onStatus) {
    const rec = await paddleRec(lang, onStatus), dict = dicts[lang];
    const r = b.rot, bw = r ? r.w : b.x1 - b.x0, bh = r ? r.h : b.y1 - b.y0, w = Math.max(16, Math.min(1600, Math.round(48 * bw / bh)));
    const c = canvasOf(w, 48), ctx = c.getContext('2d', { willReadFrequently: true });
    if (r) { // tilted line: cropped while rotated so that the line's own axis is horizontal
      const k = 48 / bh;
      ctx.fillStyle = '#808080'; ctx.fillRect(0, 0, w, 48);
      ctx.translate(w / 2, 24); ctx.scale(w / (bw * k) * k, k); ctx.rotate(-r.a); ctx.drawImage(src, -r.cx, -r.cy);
      ctx.setTransform(1, 0, 0, 1, 0, 0);
    } else ctx.drawImage(src, b.x0, b.y0, bw, bh, 0, 0, w, 48);
    const px = ctx.getImageData(0, 0, w, 48).data, n = w * 48, d = new Float32Array(3 * n);
    for (let i = 0; i < n; i++) for (let ch = 0; ch < 3; ch++) d[ch * n + i] = px[i * 4 + 2 - ch] / 127.5 - 1; // BGR
    const out = await rec.run({ [rec.inputNames[0]]: new ort.Tensor('float32', d, [1, 3, 48, w]) });
    const t = out[rec.outputNames[0]], T = t.dims[1], C = t.dims[2], v = t.data;
    let text = '', prev = 0, conf = 0, kept = 0;
    for (let i = 0; i < T; i++) {
      let best = 0, bv = -1;
      for (let k = 0, o = i * C; k < C; k++) if (v[o + k] > bv) { bv = v[o + k]; best = k; }
      if (best && best !== prev) { text += dict[best] ?? ''; conf += bv; kept++; }
      prev = best;
    }
    return { text: text.trim(), conf: kept ? conf / kept : 0 };
  }

  // All lines of the page (same format as macOS OCR): [{x0,y0,x1,y1,text,conf}]
  async function paddleLines(src, W, H, onStatus) {
    const tiles = [];
    if (H > W * 1.4) { const step = Math.round(W * 0.75); for (let y = 0; ; y += step) { const yy = Math.min(y, H - W); tiles.push([0, yy, W, W]); if (yy >= H - W) break; } }
    else tiles.push([0, 0, W, H]);
    let boxes = [];
    for (const t of tiles) {
      const found = await paddleDetect(src, ...t, onStatus);
      boxes.push(...found.filter((b) => tiles.length === 1 || !((b.y0 <= t[1] + 3 && t[1] > 0) || (b.y1 >= t[1] + t[3] - 3 && t[1] + t[3] < H))));
    }
    boxes.sort((a, b) => (b.x1 - b.x0) * (b.y1 - b.y0) - (a.x1 - a.x0) * (a.y1 - a.y0));
    const keep = [];
    // The upright frames of tilted lines overlap each other a lot; those are compared by how close their centres are, not by frame.
    const dup = (k, b) => (k.rot && b.rot ? Math.hypot(k.rot.cx - b.rot.cx, k.rot.cy - b.rot.cy) < 0.6 * Math.min(k.rot.h, b.rot.h) : iou(k, b) > 0.3 || inside(b, k) > 0.7);
    for (const b of boxes) if (!keep.some((k) => dup(k, b))) keep.push(b);
    for (const b of keep) { b.x0 = Math.max(0, Math.floor(b.x0)); b.y0 = Math.max(0, Math.floor(b.y0)); b.x1 = Math.min(W, Math.ceil(b.x1)); b.y1 = Math.min(H, Math.ceil(b.y1)); }
    const lines = keep.filter((b) => b.x1 - b.x0 > 6 && b.y1 - b.y0 > 6 && (b.y1 - b.y0) < (b.x1 - b.x0) * 3); // very tall boxes: vertical text / a line
    // Tall boxes of notable height are vertical text columns (Japanese manga); their count is used to decide the page type.
    const tall = keep.filter((b) => b.x1 - b.x0 > 6 && (b.y1 - b.y0) >= (b.x1 - b.x0) * 3 && b.y1 - b.y0 > Math.max(40, H * 0.03)).length;
    if (!lines.length) return Object.assign([], { tall });
    // The reading model is chosen PER LINE (it is not chosen once and locked for the chapter): a Latin watermark and Korean
    // dialogue can share a page. A line is first read with the model dominant in the chapter so far; if the reading is not confident or
    // the text is not in that model's script, the other models are tried too and the most confident one is taken.
    const scriptOf = (t) => {
      const h = (t.match(/[가-힯]/g) || []).length, c = (t.match(/[一-鿿぀-ヿ]/g) || []).length, l = (t.match(/[A-Za-zÀ-ɏ]/g) || []).length;
      return h > c && h > l ? 'korean' : c > l ? 'cjk' : l ? 'latin' : '';
    };
    // 1) Page vote: the first lines are read with all three models; on each line the model that reads most confidently in its own
    //    script gets as many votes as the letters it read. The one with the most votes becomes the page's primary model.
    const LANGS = ['latin', 'korean', 'cjk'], letters = (t) => t.replace(/[^\p{L}]/gu, '').length;
    const tried = new Map(), vote = {};
    for (const b of lines.slice(0, 10)) {
      const rs = {};
      for (const l of LANGS) rs[l] = await paddleRead(src, b, l, onStatus);
      tried.set(b, rs);
      const ok = LANGS.filter((l) => rs[l].text && scriptOf(rs[l].text) === l && rs[l].conf >= 0.5).sort((p, q) => rs[q].conf - rs[p].conf)[0];
      if (ok) vote[ok] = (vote[ok] || 0) + letters(rs[ok].text) * rs[ok].conf;
    }
    let primary = Object.keys(vote).sort((p, q) => vote[q] - vote[p])[0] || paddleLang || 'latin';
    // If the chapter's language so far is also strongly present on this page, it is preferred (stability on pages with little text).
    if (paddleLang && paddleLang !== primary && (vote[paddleLang] || 0) >= (vote[primary] || 0) * 0.6) primary = paddleLang;
    // 2) Lines are read with the primary model; another model is preferred only if the primary reading is weak and the other is clearly
    //    more confident (for text in a different script on the same page, such as watermarks and signs).
    const out = [];
    for (const b of lines) {
      const rs = tried.get(b) || {};
      let best = rs[primary] || await paddleRead(src, b, primary, onStatus);
      if (!(best.text && best.conf >= 0.8 && scriptOf(best.text) === primary)) {
        for (const l of LANGS) {
          if (l === primary) continue;
          const r = rs[l] || await paddleRead(src, b, l, onStatus);
          if (!r.text || scriptOf(r.text) !== l) continue;
          if ((!best.text && r.conf >= 0.5) || (r.conf >= 0.8 && r.conf > best.conf + 0.15)) best = r;
        }
      }
      if (!best.text) continue;
      const sc = scriptOf(best.text);
      if (sc && best.conf >= 0.5) langTally[sc] = (langTally[sc] || 0) + letters(best.text);
      out.push({ ...b, ...best });
    }
    // The script read most in the chapter so far becomes the model tried first on later lines.
    const lead = Object.keys(langTally).sort((p, q) => langTally[q] - langTally[p])[0];
    if (lead && langTally[lead] >= 12) paddleLang = lead;
    return Object.assign(out.filter((l) => l.conf >= 0.3), { tall }); // low-confidence lines are kept if they are in a bubble, dropped later if they are on art
  }

  // Reading order: boxes are first split into rows (those with close vertical centres are one row), then left to right within a row.
  function orderLines(g) {
    // A tilted line has an upright frame, so the frame comes out tall; the line's own centre and thickness are used.
    // If most lines are tilted, sorting is done on an axis rotated by that tilt (so the parts of one row line up).
    const rots = g.filter((l) => l.rot).map((l) => l.rot.a).sort((p, q) => p - q);
    const a = rots.length * 2 >= g.length && rots.length ? rots[rots.length >> 1] : 0, ca = Math.cos(a), sa = Math.sin(a);
    const cxOf = (l) => (l.rot ? l.rot.cx : (l.x0 + l.x1) / 2), cyOf = (l) => (l.rot ? l.rot.cy : (l.y0 + l.y1) / 2);
    const along = (l) => cxOf(l) * ca + cyOf(l) * sa - (l.rot ? l.rot.w : l.x1 - l.x0) / 2, across = (l) => -cxOf(l) * sa + cyOf(l) * ca;
    const thick = (l) => (l.rot ? l.rot.h : l.y1 - l.y0);
    g.sort((p, q) => across(p) - across(q));
    const rows = [];
    for (const l of g) {
      const cy = across(l), row = rows[rows.length - 1];
      if (row && Math.abs(cy - row.cy) < thick(l) * 0.6) row.items.push(l); else rows.push({ cy, items: [l] });
    }
    return rows.flatMap((r) => r.items.sort((p, q) => along(p) - along(q)));
  }

  // Merge the lines of the same bubble: lines that are close vertically and overlap horizontally form one block.
  function groupLines(lines) {
    const parent = lines.map((_, i) => i);
    const find = (i) => (parent[i] === i ? i : (parent[i] = find(parent[i])));
    for (let i = 0; i < lines.length; i++) for (let j = i + 1; j < lines.length; j++) {
      const a = lines[i], b = lines[j], h = Math.min(a.y1 - a.y0, b.y1 - b.y0);
      const gap = Math.max(a.y0, b.y0) - Math.min(a.y1, b.y1);
      const overlap = Math.min(a.x1, b.x1) - Math.max(a.x0, b.x0);
      if (gap < h * 0.9 && overlap > 0) parent[find(i)] = find(j);
    }
    const groups = new Map();
    lines.forEach((l, i) => { const r = find(i); if (!groups.has(r)) groups.set(r, []); groups.get(r).push(l); });
    return [...groups.values()].map((g) => {
      g = orderLines(g);
      return {
        x0: Math.floor(Math.min(...g.map((l) => l.x0))), y0: Math.floor(Math.min(...g.map((l) => l.y0))),
        x1: Math.ceil(Math.max(...g.map((l) => l.x1))), y1: Math.ceil(Math.max(...g.map((l) => l.y1))),
        text: g.map((l) => l.text).join(' ').replace(/\s+/g, ' ').trim(),
        conf: Math.min(...g.map((l) => l.conf)),
      };
    });
  }

  // The language is chosen automatically. macOS OCR is tried first (fast; reads horizontal text such as English, Korean,
  // Chinese, Spanish, Indonesian line by line). If it could not read a notable amount of text on the page, or
  // what it read is Japanese (vertical manga text), the text detection model + manga-ocr take over.
  async function read(page, onStatus, engine = 'paddle') {
    const bmp = await createImageBitmap(page.orig);
    const c = canvasOf(page.w, page.h), ctx = c.getContext('2d', { willReadFrequently: true });
    ctx.drawImage(bmp, 0, 0); bmp.close();
    const clamp = (b) => { b.x0 = Math.max(0, b.x0); b.y0 = Math.max(0, b.y0); b.x1 = Math.min(page.w, b.x1); b.y1 = Math.min(page.h, b.y1); return b; };
    const all = engine === 'vision' ? await visionLines(page) : await paddleLines(c, page.w, page.h, onStatus);
    const lines = all.filter((l) => l.text.trim().length > 0), tall = all.tall || 0;
    const ja = lines.filter((l) => JA.test(l.text)), other = lines.filter((l) => !JA.test(l.text));
    // If the chapter has been horizontal so far, an occasional "Japanese" reading (pattern, effect) does not change the type; strong evidence is required.
    const jaChars = ja.reduce((n, l) => n + l.text.replace(/\s/g, '').length, 0);
    const strongJa = ja.length >= 3 && jaChars >= 12;
    // If vertical columns outnumber horizontal lines the page is written vertically (Japanese manga): whatever the previous page was,
    // the manga path is taken. Otherwise the chapter locks into horizontal mode because of a single horizontally read page (cover, credits).
    const vertical = tall >= 3 && tall >= other.length;
    const horizontal = !vertical && ((other.length > ja.length && other.reduce((n, l) => n + l.text.replace(/\s/g, '').length, 0) >= 8)
      || (lastMode === 'horizontal' && !strongJa));
    // A page without text follows the type of the chapter's earlier pages (do not run the model for nothing in a horizontal chapter).
    if (horizontal) lastMode = 'horizontal'; else if (ja.length || vertical) lastMode = 'japanese';
    const band = Math.max(page.w, page.h) / 8;
    const items = [];
    if (horizontal) {
      const blocks = groupLines(lines).map(clamp).filter((b) => b.text.replace(/[^\p{L}\p{N}]/gu, '').length > 0 || /[?!…]|\.{2,}/.test(b.text));
      blocks.sort((a, b) => Math.floor(a.y0 / band) - Math.floor(b.y0 / band) || a.x0 - b.x0);
      // The page's dominant writing system (Latin / Hangul / Chinese characters): blocks read in another system
      // are mostly sound effects misread from the art.
      const script = (t) => { const h = (t.match(/[가-힯]/g) || []).length, c = (t.match(/[一-鿿぀-ヿ]/g) || []).length, l = (t.match(/[A-Za-zÀ-ɏ]/g) || []).length; return h >= c && h >= l ? (h ? 'hangul' : '') : c >= l ? 'han' : 'latin'; };
      const tally = {};
      for (const b of blocks) { const k = script(b.text); if (k) tally[k] = (tally[k] || 0) + b.text.length; }
      const main = Object.keys(tally).sort((p, q) => tally[q] - tally[p])[0];
      for (const b of blocks) {
        if (/[\w-]+\.(com|net|org|moe|io|xyz|me|to|cc|art|gg|site|online|id|tl)\b/i.test(b.text)) continue; // site watermark
        const sc = script(b.text);
        const kind = isFlat(ctx, b) ? 'bubble' : 'art';
        const letters = b.text.replace(/[^\p{L}\p{N}]/gu, ''), punct = /[?!…]|\.{2,}/.test(b.text);
        if (kind === 'bubble') {
          // Inside a bubble: very likely real dialogue, so the filtering is kept light. Only readings such as a single letter or
          // a bare number ("1", "10") are dropped; short reactions such as "NO", "OK", "AH" stay.
          // In Korean/Chinese/Japanese a single character is a full line of dialogue ("네.", "응"); it is kept if the reading is confident.
          const cjk = /[가-힯一-鿿぀-ヿ]/.test(letters);
          if (cjk) { if (letters.length < 2 && b.conf < 0.6) continue; }
          else {
            if (!punct && (letters.length < 2 || /^\p{N}+$/u.test(letters))) continue;
            // Readings of up to three letters without punctuation ("PE", "XM") count as dialogue only if the reading is very confident.
            if (!punct && letters.length <= 3 && b.conf < 0.85) continue;
          }
        } else {
          // On art: misreading is likely. Readings in another script, very short, of a single word or not confident
          // are hand-drawn sound effects / patterns; they are left untouched.
          if (sc && sc !== main) continue;
          if (letters.length < 3 && !punct) continue;
          if (b.conf < 0.7 || b.text.trim().split(/\s+/).length < 2) continue;
        }
        items.push({ px: [b.x0, b.y0, b.x1 - b.x0, b.y1 - b.y0], text: b.text, kind, conf: b.conf });
      }
      return items;
    }
    await load(onStatus);
    const boxes = await detect(c, page.w, page.h);
    boxes.sort((a, b) => Math.floor(a.y0 / band) - Math.floor(b.y0 / band) || b.x1 - a.x1); // manga: right to left
    for (const b of boxes.flatMap((b) => splitJoined(ctx, b))) {
      const text = await ocr(c, b);
      if (text) items.push({ px: [b.x0, b.y0, b.x1 - b.x0, b.y1 - b.y0], text, kind: isFlat(ctx, b) ? 'bubble' : 'art', conf: 1, parts: b.parts });
    }
    // If the page was read with the manga model the chapter is Japanese; the "Read" button also uses the manga model from now on.
    if (items.some((i) => JA.test(i.text))) lastMode = 'japanese';
    return items;
  }

  // Erases text on art: regenerates the art underneath with the text detection model's letter mask + LaMa.
  // A square region around the box is taken; only the masked pixels are written back to the page.
  async function inpaint(ctx, W, H, box, onStatus) {
    const [bx, by, bw, bh] = box, N = 512;
    const side = Math.round(Math.min(Math.max(Math.max(bw, bh) * 1.8, 256), W, H));
    const cx = Math.max(0, Math.min(W - side, Math.round(bx + bw / 2 - side / 2)));
    const cy = Math.max(0, Math.min(H - side, Math.round(by + bh / 2 - side / 2)));
    await loadDet(onStatus);
    const lama = await loadLama(onStatus);

    // 1) Letter mask (output of the 1024 model, reduced to 512)
    const big = canvasOf(SIZE, SIZE), bctx = big.getContext('2d', { willReadFrequently: true });
    bctx.drawImage(ctx.canvas, cx, cy, side, side, 0, 0, SIZE, SIZE);
    const bp = bctx.getImageData(0, 0, SIZE, SIZE).data, n1 = SIZE * SIZE, d1 = new Float32Array(3 * n1);
    for (let i = 0; i < n1; i++) { d1[i] = bp[i * 4] / 255; d1[n1 + i] = bp[i * 4 + 1] / 255; d1[2 * n1 + i] = bp[i * 4 + 2] / 255; }
    const seg = (await det.run({ images: new ort.Tensor('float32', d1, [1, 3, SIZE, SIZE]) })).seg.data;
    const k = N / side, grow = Math.max(bw, bh) * 0.12 + 6;
    const mx0 = (bx - cx - grow) * k, my0 = (by - cy - grow) * k, mx1 = (bx - cx + bw + grow) * k, my1 = (by - cy + bh + grow) * k;
    let mask = new Uint8Array(N * N), count = 0;
    for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
      if (x < mx0 || x > mx1 || y < my0 || y > my1) continue;
      const o = (y * 2) * SIZE + x * 2;
      if (Math.max(seg[o], seg[o + 1], seg[o + SIZE], seg[o + SIZE + 1]) > 0.3) { mask[y * N + x] = 1; count++; }
    }
    if (count < 20) return false;
    // Dilate for outline, halo and shadow: the shadow of large text is wide too, so it is proportional to the box size.
    const r = Math.ceil(Math.max(5, Math.min(bw, bh) * 0.08) * k) + 1;
    for (let pass = 0; pass < r; pass++) {
      const m2 = mask.slice();
      for (let y = 1; y < N - 1; y++) for (let x = 1; x < N - 1; x++) {
        const p = y * N + x;
        if (!mask[p] && (mask[p - 1] || mask[p + 1] || mask[p - N] || mask[p + N])) m2[p] = 1;
      }
      mask = m2;
    }

    await runLama(ctx, lama, cx, cy, side, mask);
    return true;
  }

  // Runs LaMa on a 512 square; only the masked pixels are written back to the page.
  async function runLama(ctx, lama, cx, cy, side, mask) {
    const N = 512;
    const small = canvasOf(N, N), sctx = small.getContext('2d', { willReadFrequently: true });
    sctx.drawImage(ctx.canvas, cx, cy, side, side, 0, 0, N, N);
    const img = sctx.getImageData(0, 0, N, N), sp = img.data, n = N * N, d = new Float32Array(3 * n), m = new Float32Array(n);
    for (let i = 0; i < n; i++) { d[i] = sp[i * 4] / 255; d[n + i] = sp[i * 4 + 1] / 255; d[2 * n + i] = sp[i * 4 + 2] / 255; m[i] = mask[i]; }
    const out = (await lama.run({ image: new ort.Tensor('float32', d, [1, 3, N, N]), mask: new ort.Tensor('float32', m, [1, 1, N, N]) })).output.data;
    const scale = out.some((v) => v > 2) ? 1 : 255;
    for (let i = 0; i < n; i++) {
      sp[i * 4] = out[i] * scale; sp[i * 4 + 1] = out[n + i] * scale; sp[i * 4 + 2] = out[2 * n + i] * scale;
      sp[i * 4 + 3] = mask[i] ? 255 : 0;
    }
    sctx.putImageData(img, 0, 0);
    ctx.drawImage(small, 0, 0, N, N, cx, cy, side, side);
  }

  // Erasing with a hand-painted mask (erase brush). maskCanvas is a page-scale canvas that starts at the [bx,by] corner.
  async function inpaintMask(ctx, W, H, maskCanvas, box, onStatus) {
    const [bx, by, bw, bh] = box, N = 512;
    const side = Math.round(Math.min(Math.max(Math.max(bw, bh) * 1.5, 256), W, H));
    const cx = Math.max(0, Math.min(W - side, Math.round(bx + bw / 2 - side / 2)));
    const cy = Math.max(0, Math.min(H - side, Math.round(by + bh / 2 - side / 2)));
    const lama = await loadLama(onStatus);
    const mc = canvasOf(N, N), mctx = mc.getContext('2d', { willReadFrequently: true });
    mctx.drawImage(maskCanvas, 0, 0, bw, bh, (bx - cx) * N / side, (by - cy) * N / side, bw * N / side, bh * N / side);
    const a = mctx.getImageData(0, 0, N, N).data, mask = new Uint8Array(N * N);
    let count = 0;
    for (let i = 0; i < N * N; i++) if (a[i * 4 + 3] > 40) { mask[i] = 1; count++; }
    if (!count) return false;
    await runLama(ctx, lama, cx, cy, side, mask);
    return true;
  }

  // Read a small crop (for a box marked by hand): lines are joined from top to bottom.
  // Tight bounding box of the text (pixels clearly different from the background) in the crop; a little margin is left.
  function inkBox(canvas) {
    const w = canvas.width, h = canvas.height, d = canvas.getContext('2d', { willReadFrequently: true }).getImageData(0, 0, w, h).data;
    const hist = new Map();
    let top = [0, 0, 0, 0];
    for (let i = 0; i < d.length; i += 4) {
      const k = (d[i] >> 4) << 8 | (d[i + 1] >> 4) << 4 | (d[i + 2] >> 4);
      let e = hist.get(k); if (!e) hist.set(k, e = [0, 0, 0, 0]);
      e[0]++; e[1] += d[i]; e[2] += d[i + 1]; e[3] += d[i + 2];
      if (e[0] > top[0]) top = e;
    }
    const bg = [top[1] / top[0], top[2] / top[0], top[3] / top[0]];
    let x0 = w, y0 = h, x1 = -1, y1 = -1, n = 0;
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4;
      if (Math.max(Math.abs(d[i] - bg[0]), Math.abs(d[i + 1] - bg[1]), Math.abs(d[i + 2] - bg[2])) > 70) {
        n++; if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
      }
    }
    if (n < 20 || x1 - x0 < 4 || y1 - y0 < 4) return null;
    const pad = Math.round((y1 - y0) * 0.2) + 2;
    return { x0: Math.max(0, x0 - pad), y0: Math.max(0, y0 - pad), x1: Math.min(w, x1 + 1 + pad), y1: Math.min(h, y1 + 1 + pad) };
  }

  async function readRegion(canvas, onStatus) {
    // In a Japanese (vertical manga text) chapter the whole box is read with the manga model; in other languages PaddleOCR reads line by line.
    if (lastMode === 'japanese') {
      await load(onStatus);
      return ocr(canvas, { x0: 0, y0: 0, x1: canvas.width, y1: canvas.height });
    }
    const lines = await paddleLines(canvas, canvas.width, canvas.height, onStatus);
    let text = orderLines(lines).map((l) => l.text).join(' ').trim();
    // If no line was found or something very short was read (such as a single syllable), the text inside the box is separated from the
    // background, cropped tightly and read as a single line, so that the surrounding empty space does not spoil the reading. The more confident one is taken.
    if (text.replace(/[^\p{L}\p{N}]/gu, '').length <= 2) {
      const box = inkBox(canvas);
      if (box) {
        const worst = lines.length ? Math.min(...lines.map((l) => l.conf)) : 0;
        let top = { text: '', conf: 0 };
        for (const l of (paddleLang ? [paddleLang, ...['latin', 'korean', 'cjk'].filter((x) => x !== paddleLang)] : ['latin', 'korean', 'cjk'])) {
          const r = await paddleRead(canvas, box, l, onStatus);
          // If the chapter's model read confidently, the others are not tried.
          if (r.text && r.conf > top.conf) top = r;
          if (l === paddleLang && r.text && r.conf >= 0.85) break;
        }
        if (top.conf >= 0.5 && (!text || top.conf > worst)) text = top.text;
      }
    }
    // If the chapter's language is not known yet and the box is tall (it may be vertical text) the manga model is tried too;
    // if it gives a longer reading that contains Japanese letters, that one is used.
    if (lastMode !== 'horizontal' && canvas.height > canvas.width * 1.2) {
      await load(onStatus);
      const ja = await ocr(canvas, { x0: 0, y0: 0, x1: canvas.width, y1: canvas.height });
      if (JA.test(ja) && ja.length > text.replace(/\s/g, '').length) return ja;
    }
    return text;
  }

  // Is the background of the crop a flat color (inside a bubble) or art?
  const flat = (canvas) => isFlat(canvas.getContext('2d', { willReadFrequently: true }), { x0: 0, y0: 0, x1: canvas.width, y1: canvas.height });

  // Tilted / sideways text: the box is rotated to various angles and read; the angle that gives the most confident and longest reading is chosen.
  // First coarse steps (10°), then a fine step (5°) around the best one; ±90° is for text lying on its side.
  async function readTilted(canvas, onStatus) {
    const letters = (t) => t.replace(/[^\p{L}\p{N}]/gu, '').length;
    const px = canvas.getContext('2d', { willReadFrequently: true }).getImageData(0, 0, 1, 1).data;
    const tryAngle = async (deg) => {
      const a = deg * Math.PI / 180, ca = Math.abs(Math.cos(a)), sa = Math.abs(Math.sin(a));
      const w = Math.ceil(canvas.width * ca + canvas.height * sa), h = Math.ceil(canvas.width * sa + canvas.height * ca);
      const c = canvasOf(w, h), x = c.getContext('2d', { willReadFrequently: true });
      x.fillStyle = `rgb(${px[0]},${px[1]},${px[2]})`; x.fillRect(0, 0, w, h);
      x.translate(w / 2, h / 2); x.rotate(-a); x.drawImage(canvas, -canvas.width / 2, -canvas.height / 2);
      const lines = (await paddleLines(c, w, h, onStatus)).filter((l) => l.conf >= 0.5);
      return { deg, text: orderLines(lines).map((l) => l.text).join(' ').trim(), score: lines.reduce((t, l) => t + letters(l.text) * l.conf * l.conf, 0) };
    };
    let best = { deg: 0, text: '', score: 0 };
    const seen = new Set();
    const run = async (list) => { for (const d of list) { if (seen.has(d)) continue; seen.add(d); if (onStatus) onStatus(t('Trying tilted text… {0}°', d)); const r = await tryAngle(d); if (r.score > best.score) best = r; } };
    await run([0, -10, 10, -20, 20, -30, 30, -40, 40, 90, -90]);
    await run([best.deg - 5, best.deg + 5]);
    return best.text;
  }

  return { load, read, readRegion, readTilted, flat, inpaint, inpaintMask, reset: () => { lastMode = null; paddleLang = null; langTally = {}; }, lang: () => paddleLang };
})();
