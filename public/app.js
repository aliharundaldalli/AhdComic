'use strict';
// AhdComic — a manga/manhwa translator that runs in the browser.
// Flow: load the images → (for manhwa, slice the strip) → a model reads the page → translation →
// erase the old text → fit the translation into the bubble → save.

const $ = (id) => document.getElementById(id);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// Placeholder source text of boxes made by hand. New boxes get the English markers; projects saved by older
// versions contain the Turkish ones, so every comparison accepts both.
const MARKED_TEXT = '(marked by hand)', ADDED_TEXT = '(added by hand)';
const LEGACY_MARKED_TEXT = '(elle işaretlendi)', LEGACY_ADDED_TEXT = '(elle eklendi)';
const isMarkedText = (s) => s === MARKED_TEXT || s === LEGACY_MARKED_TEXT;
const isAddedText = (s) => s === ADDED_TEXT || s === LEGACY_ADDED_TEXT;

/* ---------- Settings ---------- */
const DEFAULTS = {
  dir: '', mode: 'auto', baseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai',
  reader: 'local', models: {}, lang: 'English', tr: 'same', notes: '', glossary: '',
  font: '"Comic Relief", "Comic Sans MS", "Chalkboard SE", sans-serif', upper: false, art: true, cleanEmpty: false, project: 'chapter',
};
const S = Object.assign({}, DEFAULTS, JSON.parse(localStorage.getItem('ahdcomic') || '{}'));
delete S.keys; // an older version kept the keys in the browser
let haveKeys = new Set(); // providers whose key is stored in SQLite
const KEY_SAVED = t('saved ✓ (type to replace)');
async function saveKey(id, input) {
  const key = input.value.trim();
  if (!id) return;
  await fetch('/api/key', { method: 'POST', body: JSON.stringify({ id, key }) });
  if (key) haveKeys.add(id); else haveKeys.delete(id);
  input.value = ''; syncForm(); status(key ? t('Key saved.') : t('Key deleted.'));
}
const persist = () => localStorage.setItem('ahdcomic', JSON.stringify(S));

function syncForm() {
  $('reader').value = S.reader; $('apiBox').hidden = false; // the vision model is also used for 'Ask AI'
  $('dir').value = S.dir; $('mode').value = S.mode; $('baseUrl').value = S.baseUrl;
  $('preset').value = [...$('preset').options].some((o) => o.value === S.baseUrl) ? S.baseUrl : '';
  $('apiKey').placeholder = haveKeys.has(S.baseUrl) ? KEY_SAVED : t('paste the key'); $('model').value = S.models[S.baseUrl] || '';
  $('lang').value = S.lang; $('tr').value = S.tr; $('notes').value = S.notes; $('glossary').value = S.glossary;
  $('font').value = S.font; $('upper').checked = S.upper; $('art').checked = S.art; $('cleanEmpty').checked = !!S.cleanEmpty; $('project').value = S.project;
  $('trBox').hidden = S.tr === 'same' || S.tr === 'none'; $('trModelBox').hidden = S.tr === 'deepl';
  $('fetchTrModels').hidden = S.tr === 'deepl';
  $('trKey').placeholder = haveKeys.has(S.tr) ? KEY_SAVED : t('paste the key'); $('trModel').value = S.models[S.tr] || '';
}
function bindForm() {
  const on = (id, fn, ev = 'change') => $(id).addEventListener(ev, () => { fn($(id)); persist(); });
  on('reader', (e) => { S.reader = e.value; syncForm(); });
  on('dir', (e) => { S.dir = e.value.trim(); });
  on('mode', (e) => { S.mode = e.value; });
  on('preset', (e) => { if (e.value) S.baseUrl = e.value; syncForm(); });
  on('baseUrl', (e) => { S.baseUrl = e.value.trim().replace(/\/+$/, ''); syncForm(); });
  on('apiKey', (e) => { if (e.value.trim()) saveKey(S.baseUrl, e); });
  on('model', (e) => { S.models[S.baseUrl] = e.value.trim(); });
  on('lang', (e) => { S.lang = e.value; });
  on('tr', (e) => { S.tr = e.value; syncForm(); });
  on('trKey', (e) => { if (e.value.trim()) saveKey(S.tr, e); });
  on('trModel', (e) => { S.models[S.tr] = e.value.trim(); });
  on('notes', (e) => { S.notes = e.value; });
  on('glossary', (e) => { S.glossary = e.value; });
  on('font', (e) => { S.font = e.value; });
  on('upper', (e) => { S.upper = e.checked; });
  on('art', (e) => { S.art = e.checked; });
  on('cleanEmpty', (e) => { S.cleanEmpty = e.checked; if (selected) scheduleRender(selected); });
  on('project', (e) => { S.project = e.value.trim() || 'chapter'; });
}
// Status line + spinner: while a job is running (messages ending in "…") it is shown at the top of the screen.
const status = (msg) => {
  $('status').textContent = msg;
  const busy = /…/.test(msg || '');
  $('busy').hidden = !busy;
  if (busy) {
    $('busyText').textContent = msg;
    const m = /(\d+(?:[.,]\d+)?)\s*\/\s*(\d+(?:[.,]\d+)?)/.exec(msg); // "12/77" or "34/198 MB" → progress bar
    $('busyBar').hidden = !m;
    if (m) $('busyFill').style.width = Math.min(100, 100 * parseFloat(m[1]) / Math.max(1, parseFloat(m[2]))) + '%';
  }
};

/* ---------- Pages ---------- */
let pages = [];      // {id, w, h, orig: Blob, out: Blob|null, items: [], state, error}
let showOrig = false;
let selected = null;
let stopFlag = false;
const urls = new Map();
const urlOf = (blob) => { if (!urls.has(blob)) urls.set(blob, URL.createObjectURL(blob)); return urls.get(blob); };
function resetPages() {
  for (const u of urls.values()) URL.revokeObjectURL(u);
  urls.clear(); pages = []; selected = null; $('edit').hidden = true; strokeHist = [];
}

/* ---------- Project: the work is written to disk (projects/<name>/) and can be reopened where it was left ---------- */
let projectName = '';
let publicMode = false; // server mode: no page is written to the server, everything stays in this tab's memory
const num = (i) => String(i + 1).padStart(3, '0');
// Browser storage (IndexedDB): in server mode the work is saved in this browser, not on the server; after a reload
// or after the tab is closed and reopened it continues where it left off. No page is sent to the server.
const idb = (() => {
  let dbp;
  const open = () => dbp || (dbp = new Promise((ok, bad) => {
    const r = indexedDB.open('ahdcomic', 1);
    r.onupgradeneeded = () => r.result.createObjectStore('files');
    r.onsuccess = () => ok(r.result); r.onerror = () => bad(r.error);
  }));
  const tx = async (mode, fn) => {
    const db = await open();
    return new Promise((ok, bad) => { const t = db.transaction('files', mode), q = fn(t.objectStore('files')); t.oncomplete = () => ok(q && q.result); t.onerror = () => bad(t.error); t.onabort = () => bad(t.error); });
  };
  return { put: (k, v) => tx('readwrite', (st) => st.put(v, k)), get: (k) => tx('readonly', (st) => st.get(k)), clear: () => tx('readwrite', (st) => st.clear()) };
})();
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])); // file and project names are untrusted
const LOCAL = '@browser'; // name of the single workspace in server mode
const projPut = (name, body) => (publicMode
  ? idb.put(name, body)
  : fetch(`/api/project/put?project=${encodeURIComponent(projectName)}&name=${name}`, { method: 'POST', body }));
let saveChain = Promise.resolve(), stateTimer = null;
const queueSave = (fn) => { saveChain = saveChain.then(fn).catch((e) => console.warn('project save', e)); return saveChain; };
const plainItems = (p) => p.items.map(({ auto, ...it }) => it);
function saveState() {
  if (!projectName) return;
  clearTimeout(stateTimer);
  stateTimer = setTimeout(() => queueSave(() => projPut('state.json', JSON.stringify({
    v: 1, strip: $('pages').classList.contains('strip'), project: S.project,
    pages: pages.map((p) => ({ w: p.w, h: p.h, state: p.state === 'busy' ? 'new' : p.state, items: plainItems(p), erases: p.erases, hasOut: !!p.out })),
  }))), 600);
}
function saveOut(p) {
  if (!projectName || !p.out) return;
  const i = pages.indexOf(p), blob = p.out;
  if (i >= 0) queueSave(() => projPut(`out-${num(i)}.jpg`, blob));
  saveState();
}
async function refreshProjects() {
  if (publicMode) return;
  let list = await (await fetch('/api/projects')).json().catch(() => []);
  if (!Array.isArray(list)) list = [];
  $('projBox').hidden = !list.length;
  $('projects').innerHTML = list.map((x) => `<option value="${encodeURIComponent(x.name)}">${esc(x.name)}</option>`).join('');
}
async function openProject(name) {
  const get = (n) => fetch(`/api/project/get?project=${encodeURIComponent(name)}&name=${n}`);
  const r = await get('state.json');
  if (!r.ok) return status(t('Could not open the project.'));
  const st = await r.json();
  await saveChain; projectName = '';
  resetPages(); LocalReader.reset(); chapters = []; $('chapterBox').hidden = true;
  $('pages').classList.toggle('strip', !!st.strip);
  for (const [i, sp] of st.pages.entries()) {
    status(t('Opening project… {0}/{1}', i + 1, st.pages.length));
    const orig = await (await get(`orig-${num(i)}.png`)).blob();
    const out = sp.hasOut ? await (await get(`out-${num(i)}.jpg`)).blob() : null;
    pages.push({ id: i, w: sp.w, h: sp.h, orig, out, items: sp.items || [], erases: sp.erases || [], clean: null, undo: [], state: sp.state || 'new', error: '' });
  }
  projectName = name; S.project = name; $('project').value = name; persist();
  drawList(); status(t('Opened "{0}": {1} pages.', name, pages.length));
}

// In server mode: restores the work kept in browser storage (when the page is reloaded).
async function restoreLocal() {
  try {
    const raw = await idb.get('state.json');
    if (!raw) return;
    const st = JSON.parse(raw), list = [];
    for (const [i, sp] of st.pages.entries()) {
      status(t('Restoring previous work… {0}/{1}', i + 1, st.pages.length));
      const orig = await idb.get(`orig-${num(i)}.png`);
      if (!orig) return status('');
      const out = sp.hasOut ? (await idb.get(`out-${num(i)}.jpg`)) || null : null;
      list.push({ id: i, w: sp.w, h: sp.h, orig, out, items: sp.items || [], erases: sp.erases || [], clean: null, undo: [], state: sp.state || 'new', error: '' });
    }
    resetPages(); LocalReader.reset();
    pages = list; $('pages').classList.toggle('strip', !!st.strip);
    projectName = LOCAL;
    if (st.project) { S.project = st.project; $('project').value = st.project; persist(); }
    drawList(); status(t('Previous work restored: {0} pages. (Stored in this browser; "Clear work" deletes it.)', pages.length));
  } catch (e) { console.warn('restore', e); status(''); }
}
async function clearLocal() {
  if (!confirm(t('Delete the work stored in this browser (pages, translations, edits)?'))) return;
  await saveChain; projectName = '';
  await idb.clear().catch(() => {});
  resetPages(); drawList(); status(t('Work cleared.'));
}

/* ---------- Undo: per-page operation history ---------- */
function snap(p) {
  (p.undo ||= []).push(JSON.stringify({ items: plainItems(p), erases: p.erases }));
  if (p.undo.length > 60) p.undo.shift();
}
function undo() {
  const p = selected;
  if (!p || !p.undo || !p.undo.length) return status(t('Nothing to undo.'));
  const st = JSON.parse(p.undo.pop());
  p.items = st.items; p.erases = st.erases;
  drawEditor(); scheduleRender(p);
}

const makeCanvas = (w, h) => { const c = document.createElement('canvas'); c.width = w; c.height = h; return c; };
const ctx2d = (c) => c.getContext('2d', { willReadFrequently: true });
const toBlob = (c, type = 'image/png', q) => new Promise((r) => c.toBlob(r, type, q));

async function addPage(canvas) {
  pages.push({ id: pages.length, w: canvas.width, h: canvas.height, orig: await toBlob(canvas), out: null, items: [], erases: [], clean: null, undo: [], state: 'new', error: '' });
  drawList();
}

/* ---------- Manhwa: join the strip and cut at quiet rows ---------- */
// The "energy" of a row: how many sharp horizontal transitions it has. Rows dense with text and line art score
// high; gaps between panels and flat areas score low. The cut is made at a row whose surroundings are quiet too.
function findCut(canvas, lo, hi, target) {
  const w = canvas.width;
  const d = ctx2d(canvas).getImageData(0, lo, w, hi - lo).data;
  const n = hi - lo, energy = new Float32Array(n);
  for (let y = 0; y < n; y++) {
    let e = 0, prev = -1;
    for (let x = 0; x < w; x += 2) {
      const i = (y * w + x) * 4, l = d[i] * 0.3 + d[i + 1] * 0.59 + d[i + 2] * 0.11;
      if (prev >= 0) e += Math.abs(l - prev);
      prev = l;
    }
    energy[y] = e / (w / 2);
  }
  const band = 10;
  let best = -1, bestScore = Infinity;
  for (let y = band; y < n - band; y++) {
    let m = 0;
    for (let k = -band; k <= band; k++) if (energy[y + k] > m) m = energy[y + k];
    const score = m + 0.4 * Math.abs(lo + y - target) / target; // on a tie, the one closer to the target
    if (score < bestScore) { bestScore = score; best = y; }
  }
  return lo + (best < 0 ? Math.floor(n / 2) : best);
}

async function buildStrip(bitmaps) {
  // Strip width: the most common width (the first image may be a cover/banner of a different size).
  const freq = new Map(); for (const b of bitmaps) freq.set(b.width, (freq.get(b.width) || 0) + 1);
  const W = [...freq.entries()].sort((p, q) => q[1] - p[1])[0][0];
  const T = Math.round(W * 2.2), LO = Math.round(T * 0.6), HI = Math.round(T * 1.35);
  let buf = makeCanvas(W, 1), bufH = 0;
  const cutLoop = async (final) => {
    while (bufH > HI) {
      const cut = findCut(buf, LO, Math.min(HI, bufH), T);
      const piece = makeCanvas(W, cut);
      piece.getContext('2d').drawImage(buf, 0, 0);
      await addPage(piece);
      const rest = makeCanvas(W, Math.max(1, bufH - cut));
      rest.getContext('2d').drawImage(buf, 0, -cut);
      buf = rest; bufH -= cut;
    }
    if (final && bufH > 0) { await addPage(buf); bufH = 0; }
  };
  for (const [i, bmp] of bitmaps.entries()) {
    const h = Math.round(bmp.height * W / bmp.width);
    const next = makeCanvas(W, bufH + h);
    const c = next.getContext('2d');
    if (bufH) c.drawImage(buf, 0, 0);
    c.drawImage(bmp, 0, bufH, W, h);
    bmp.close(); buf = next; bufH += h;
    status(t('Slicing strip… {0}/{1}', i + 1, bitmaps.length));
    await cutLoop(false);
  }
  await cutLoop(true);
}

// A webtoon split into short slices? If the bottom row of one image and the top row of the next continue the same
// artwork (artwork, not a flat gap), the slices are parts of a single strip.
function continues(bitmaps) {
  if (bitmaps.length < 3 || bitmaps.some((b) => b.width !== bitmaps[0].width)) return false;
  const W = bitmaps[0].width, c = makeCanvas(W, 2), ctx = ctx2d(c);
  let joined = 0, pairs = 0;
  for (let i = 0; i + 1 < bitmaps.length && pairs < 40; i++, pairs++) {
    ctx.drawImage(bitmaps[i], 0, bitmaps[i].height - 1, W, 1, 0, 0, W, 1);
    ctx.drawImage(bitmaps[i + 1], 0, 0, W, 1, 0, 1, W, 1);
    const d = ctx.getImageData(0, 0, W, 2).data;
    let diff = 0, varied = 0;
    for (let x = 0; x < W; x++) {
      const a = x * 4, b = (W + x) * 4;
      diff += Math.abs(d[a] - d[b]) + Math.abs(d[a + 1] - d[b + 1]) + Math.abs(d[a + 2] - d[b + 2]);
      if (x) varied += Math.abs(d[a] - d[a - 4]) + Math.abs(d[a + 1] - d[a - 3]) + Math.abs(d[a + 2] - d[a - 2]);
    }
    if (varied / W > 6 && diff / W < 45) joined++; // the row is not a flat color and the two sides look alike
  }
  // Images that all have the same height and a page-like ratio (height/width < 1.8) are mostly manga pages; because of border
  // lines and screentones a few pages can look like they "continue". In that case half of the joints must continue to call it a strip.
  const H = bitmaps[0].height, uniform = bitmaps.every((b) => Math.abs(b.height - H) <= H * 0.02) && H / W < 1.8;
  return joined >= 2 && joined >= pairs * (uniform ? 0.5 : 0.15);
}

async function loadBlobs(blobs) {
  if (!blobs.length) return status(t('No images found.'));
  resetPages(); drawList(); LocalReader.reset();
  const bitmaps = [];
  for (const [i, b] of blobs.entries()) {
    status(t('Opening images… {0}/{1}', i + 1, blobs.length)); // files in iCloud can be slow on first read
    bitmaps.push(await createImageBitmap(b));
  }
  const ratio = bitmaps.reduce((a, b) => a + b.height / b.width, 0) / bitmaps.length;
  const strip = S.mode === 'manhwa' || (S.mode === 'auto' && (ratio > 2.5 || continues(bitmaps)));
  $('pages').classList.toggle('strip', strip);
  if (strip) await buildStrip(bitmaps);
  else for (const bmp of bitmaps) {
    const c = makeCanvas(bmp.width, bmp.height);
    c.getContext('2d').drawImage(bmp, 0, 0); bmp.close();
    await addPage(c);
  }
  // Write the project to disk: the original pages once, the state on every change.
  await saveChain; projectName = window.AHD_NO_SAVE ? '' : publicMode ? LOCAL : S.project; // test hook: project saving is off
  if (projectName === LOCAL) queueSave(() => idb.clear()); // new chapter: the previous work in the browser is deleted
  pages.forEach((p, i) => queueSave(() => projPut(`orig-${num(i)}.png`, p.orig)));
  saveState(); queueSave(refreshProjects);
  status(t('{0} pages ready ({1}).', pages.length, strip ? 'manhwa' : 'manga'));
}

// Load the folder. If the folder contains chapter folders, the chapter list is filled and the first chapter opens.
let chapters = [], chapterRoot = '';
async function listDir(dir) {
  const r = await fetch('/api/list?dir=' + encodeURIComponent(dir));
  const j = await r.json();
  if (!r.ok) throw new Error(t(j.error));
  return j;
}
async function loadFolder(j) {
  const blobs = [];
  for (const [i, f] of j.files.entries()) {
    status(t('Reading images… {0}/{1}', i + 1, j.files.length));
    blobs.push(await (await fetch('/api/file?path=' + encodeURIComponent(j.dir + '/' + f))).blob());
  }
  await loadBlobs(blobs);
}
async function loadDir() {
  if (!S.dir) return status(t('Type the folder path first.'));
  try {
    const j = await listDir(S.dir);
    chapters = j.files.length ? [] : j.dirs; chapterRoot = j.dir;
    const sel = $('chapter');
    $('chapterBox').hidden = !chapters.length;
    sel.innerHTML = chapters.map((c) => `<option value="${encodeURIComponent(c.name)}">${esc(c.name)} (${Number(c.count) || 0})</option>`).join('');
    if (chapters.length) return loadChapter(chapters[0].name);
    if (!j.files.length) return status(t('There are no images in this folder.'));
    S.project = j.dir.split('/').filter(Boolean).pop() || 'chapter'; $('project').value = S.project; persist();
    await loadFolder(j);
  } catch (e) { status(t('Could not read the folder: {0}', e.message)); }
}
async function loadChapter(name) {
  $('chapter').value = encodeURIComponent(name);
  S.project = name; $('project').value = name; persist();
  await loadFolder(await listDir(chapterRoot + '/' + name));
}
// Translates all chapters in order and saves each one under its own name in the output folder.
async function runChapters() {
  if (!chapters.length) return;
  $('runChapters').disabled = true;
  for (const [i, c] of chapters.entries()) {
    await loadChapter(c.name);
    await runAll();
    if (stopFlag) break;
    await saveAll();
    status(t('Chapter {0}/{1} done: {2}', i + 1, chapters.length, c.name));
  }
  $('runChapters').disabled = false;
  if (!stopFlag) status(t('{0} chapters translated and saved.', chapters.length));
}
// Collects the files inside dropped folders.
async function filesFromDrop(dt) {
  const entries = [...dt.items].map((it) => it.webkitGetAsEntry && it.webkitGetAsEntry()).filter(Boolean);
  if (!entries.some((e) => e.isDirectory)) return [...dt.files];
  const out = [];
  const walk = async (e) => {
    if (e.isFile) { out.push(await new Promise((ok, bad) => e.file(ok, bad))); status(t('Collecting dropped files… {0}', out.length)); }
    else if (e.isDirectory) {
      const rd = e.createReader();
      for (;;) { const batch = await new Promise((ok, bad) => rd.readEntries(ok, bad)); if (!batch.length) break; for (const c of batch) await walk(c); }
    }
  };
  for (const e of entries) await walk(e);
  return out;
}
const natural = new Intl.Collator(undefined, { numeric: true });
const loadFiles = (list) => { chapters = []; $('chapterBox').hidden = true; const top = [...list][0] && ([...list][0].webkitRelativePath || '').split('/')[0]; if (top) { S.project = top; $('project').value = top; persist(); } return loadBlobs([...list].filter((f) => f.type.startsWith('image/') || /\.(jpe?g|png|webp|avif|gif|bmp)$/i.test(f.name)).sort((a, b) => natural.compare(a.webkitRelativePath || a.name, b.webkitRelativePath || b.name))); };

/* ---------- Model calls ---------- */
async function api(base, path, body) {
  const r = await fetch('/api/llm' + path, {
    method: body ? 'POST' : 'GET',
    headers: { 'content-type': 'application/json', 'x-base-url': base },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await r.text();
  let j; try { j = JSON.parse(text); } catch { j = null; }
  if (!r.ok) {
    const e = j && (Array.isArray(j) ? j[0] : j);
    throw new Error(`${r.status}: ${t((e && (e.error?.message || e.message || e.error)) || text.slice(0, 200))}`);
  }
  return j;
}
async function chat(base, model, messages, extra = null) {
  if (window.AHD_CHAT_MOCK) return window.AHD_CHAT_MOCK(messages); // test hook
  if (!haveKeys.has(base)) throw new Error(t('No API key entered'));
  if (!model) throw new Error(t('No model selected'));
  // Tried in order: with the extra settings, without them, and finally without response_format (not every provider knows all of them).
  const variants = [];
  if (extra) variants.push({ model, messages, response_format: { type: 'json_object' }, ...extra });
  variants.push({ model, messages, response_format: { type: 'json_object' } }, { model, messages });
  let j, last;
  for (const body of variants) {
    try { j = await api(base, '/chat/completions', body); break; }
    catch (e) { last = e; if (!/^400/.test(e.message)) throw e; }
  }
  if (!j) throw last;
  const c = j.choices?.[0]?.message?.content;
  return typeof c === 'string' ? c : (c || []).map((p) => p.text || '').join('');
}
// JSON copied from chat interfaces often arrives damaged: backslashes at line ends, HTML spaces such as "&#x20;",
// Markdown escapes such as "\~", code-fence markers, curly quotes. It is first tried as is; if that fails
// these are cleaned up and it is tried again.
function parseJSON(text) {
  const slice = (s) => { // (not named t: that would hide the translator t() used for the message below)
    s = s.replace(/```(?:json)?/g, '');
    const a = s.search(/[[{]/), b = Math.max(s.lastIndexOf('}'), s.lastIndexOf(']'));
    if (a < 0 || b < a) throw new Error(t('No JSON found'));
    return s.slice(a, b + 1);
  };
  const clean = (s) => s
    .replace(/&#x20;|&#32;|&nbsp;|&#160;|&#xa0;/gi, ' ')
    .replace(/&quot;|&#34;/g, '"').replace(/&#39;|&apos;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&')
    .replace(/\\[ \t]*$/gm, '')                 // backslash at the end of a line
    .replace(/\\([^"\\\/bfnrtu])/g, '$1');      // escapes that are invalid in JSON: \~ \[ \_ \* ...
  const curly = (s) => s.replace(/[“”„«»]/g, '"');
  let last;
  for (const fix of [(s) => s, clean, (s) => curly(clean(s))]) {
    try { return JSON.parse(slice(fix(text))); } catch (e) { last = e; }
  }
  throw new Error(last && last.message ? last.message : t('Could not read the JSON'));
}
async function fetchModels(base, listId) {
  try {
    const j = await api(base, '/models');
    const ids = (j.data || j.models || []).map((m) => String(m.id || m.name).replace(/^models\//, '')).sort();
    { const dl = $(listId); dl.textContent = ''; for (const i of ids) { const o = document.createElement('option'); o.value = String(i); dl.appendChild(o); } }
    // If no model is selected, pick a suitable one automatically (a fast general model that can read images); the user can change it.
    const inputId = listId === 'models' ? 'model' : 'trModel';
    if (!S.models[base] && ids.length) {
      const usable = ids.filter((i) => !/embed|tts|audio|image|imagen|veo|aqa|live|whisper|dall|moderation|realtime|transcribe|rerank|guard/i.test(i));
      // Order of preference: the "…flash-latest" alias, then the newest plain "flash", then other providers' small/fast models.
      const plain = (re) => usable.filter((i) => re.test(i) && !/lite|preview|exp|8b|omni|nano|custom/i.test(i)).sort();
      const pick = usable.find((i) => /(^|-)flash-latest$/.test(i)) || plain(/flash/i).pop() || plain(/(^|-)mini(-|$)|haiku|4v/i).pop()
        || plain(/sonnet|4o|glm-4/i).pop() || usable.sort().pop() || ids[0];
      S.models[base] = pick; persist(); $(inputId).value = pick;
      status(t('{0} models found; "{1}" selected (you can change it in the model box).', ids.length, pick));
    } else status(t('{0} models found; selected model: {1}.', ids.length, S.models[base] || t('none')));
  } catch (e) { status(t('Could not fetch the models: {0}', e.message)); }
}

const READ_PROMPT = (lang, translate) => `You read comic pages (manga, manhwa, manhua, webtoons). The source may be Korean, Japanese, Chinese, English, Spanish or Indonesian.
Find every piece of text drawn in the image: speech bubbles, thought bubbles, narration boxes, signs and sound effects. Ignore scanlation credits, site watermarks and page numbers.
Return JSON only: {"items":[{"box_2d":[ymin,xmin,ymax,xmax],"text":"...",${translate ? '"tr":"...",' : ''}"kind":"bubble"}]}
- box_2d: integers 0-1000, normalized to the image height (y) and width (x), tightly enclosing the lettering itself, not the whole bubble.
- One item per bubble or caption, in reading order. text: the source text exactly as written, lines joined with a space.
- kind: "bubble" for text inside a bubble or caption box with a plain background, "art" for text drawn directly over the artwork (including sound effects).${translate ? `
- tr: a natural, fluent ${lang} translation that fits the speaker's tone. Keep names consistent with the notes and earlier lines. Keep it about as short as the source so it fits the bubble.` : ''}
If there is no text return {"items":[]}.`;

async function pageDataUrl(page) {
  const bmp = await createImageBitmap(page.orig);
  const s = Math.min(1, 2000 / Math.max(page.w, page.h), 1400 / Math.min(page.w, page.h));
  const c = makeCanvas(Math.round(page.w * s), Math.round(page.h * s));
  c.getContext('2d').drawImage(bmp, 0, 0, c.width, c.height); bmp.close();
  return c.toDataURL('image/jpeg', 0.88);
}
// Target language. The stored value 'Türkçe' is kept for compatibility with earlier projects and caches.
const LANGS = { 'Türkçe': ['Turkish', 'TR', 'tr'], English: ['English', 'EN-US', 'en'], Spanish: ['Spanish', 'ES', 'es'], Portuguese: ['Brazilian Portuguese', 'PT-BR', 'pt'],
  French: ['French', 'FR', 'fr'], German: ['German', 'DE', 'de'], Italian: ['Italian', 'IT', 'it'], Indonesian: ['Indonesian', 'ID', 'id'], Polish: ['Polish', 'PL', 'pl'] };
const dstLang = () => LANGS[S.lang] || LANGS.English;
const dstName = () => dstLang()[0];
function contextText() {
  const prev = pages.flatMap((p) => p.items).filter((i) => i.tr).slice(-14).map((i) => `- ${i.tr}`).join('\n');
  const gl = glossaryPairs().map(([a, b]) => `${a} → ${b}`).join('\n');
  return (gl ? `Glossary (always use these renderings):\n${gl}\n\n` : '') + (S.notes.trim() ? `Notes from the user:\n${S.notes.trim()}\n\n` : '') + (prev ? `Earlier lines already translated (context only):\n${prev}\n\n` : '');
}

async function readPage(page) {
  if (window.AHD_MOCK) return window.AHD_MOCK(page); // test hook
  if (S.reader !== 'api') return LocalReader.read(page, status, S.reader === 'vision' ? 'vision' : 'paddle');
  const same = S.tr === 'same';
  const raw = await chat(S.baseUrl, S.models[S.baseUrl], [
    { role: 'system', content: READ_PROMPT(dstName(), same) },
    { role: 'user', content: [
      { type: 'text', text: (same ? contextText() : '') + 'Read this page.' },
      { type: 'image_url', image_url: { url: await pageDataUrl(page) } },
    ] },
  ]);
  const j = parseJSON(raw);
  return Array.isArray(j) ? j : (j.items || []);
}

// Converts lines written in ALL CAPS to sentence case; translation engines understand them much better that way.
// Name glossary: "source = translation" lines. A name found in the source text is replaced with its target form before
// translation; since translation engines leave an unknown proper name as is, the name stays the same across chapters.
function glossaryPairs() {
  return S.glossary.split('\n').map((l) => l.split('=').map((x) => x.trim())).filter((x) => x.length === 2 && x[0] && x[1]);
}
function applyGlossary(t) {
  for (const [src, dst] of glossaryPairs()) {
    const esc = src.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    t = t.replace(new RegExp(`(?<![\\p{L}\\p{N}])${esc}(?![\\p{L}\\p{N}])`, 'giu'), dst);
  }
  return t;
}
function sentenceCase(t) {
  if (/\p{Ll}/u.test(t) || !/\p{Lu}/u.test(t)) return t;
  return t.toLowerCase().replace(/(^|[.!?…]\s+)(\P{L}*)(\p{L})/gu, (m, a, b, c) => a + b + c.toUpperCase()).replace(/\bi\b(?=$|[\s'’,.!?])/g, 'I');
}
const post = (url, body) => fetch(url, { method: 'POST', body: JSON.stringify(body) }).then((r) => r.json());
// Translation: the local cache is checked first; only lines not translated before go to the API.
// AI models often wrap sound effects and emphasis in *asterisks* or **double asterisks** (a Markdown / chat
// habit). These marks are unwanted in text printed on the page: pairs and leading / trailing asterisks are removed.
const plainTr = (t) => String(t ?? '').replace(/\*{1,3}([^*\n]+?)\*{1,3}/g, '$1').replace(/^[*\s]+|[*\s]+$/g, '').replace(/^_+([^_]+)_+$/, '$1');
async function translateTexts(texts, o = {}) { // o.fresh: skip the cache and translate again (the result is still written to the cache)
  if (!texts.length) return [];
  texts = texts.map((t) => applyGlossary(sentenceCase(t)));
  const provider = S.tr === 'deepl' ? 'deepl' : `${S.tr}|${S.models[S.tr] || ''}`;
  const { hits } = o.fresh ? { hits: texts.map(() => null) } : await post('/api/cache/get', { provider, lang: S.lang, texts });
  const miss = texts.filter((t, i) => hits[i] == null);
  if (miss.length) {
    const fresh = await translateRemote(miss, texts);
    await post('/api/cache/put', { provider, lang: S.lang, pairs: miss.map((t, i) => [t, fresh[i]]) });
    let k = 0;
    texts.forEach((t, i) => { if (hits[i] == null) hits[i] = fresh[k++]; });
  }
  return hits.map(plainTr); // old translations coming from the cache are cleaned too
}
async function translateRemote(texts, pageTexts) {
  if (!haveKeys.has(S.tr)) throw new Error(t('No translation API key entered'));
  if (S.tr === 'deepl') {
    const j = await api('deepl', '/translate', { text: texts, target_lang: dstLang()[1], context: pageTexts.join(' ') });
    return j.translations.map((t) => t.text);
  }
  const raw = await chat(S.tr, S.models[S.tr], [
    { role: 'system', content: `You translate comic dialogue into natural, fluent ${dstName()}. Match each speaker's tone, keep names consistent, and keep lines about as short as the source. The lines come from OCR: silently correct obvious OCR mistakes (wrong letters, missing or merged words) from context before translating. If a line's meaning cannot be recovered reliably, do not invent one; return an empty string for that line. Write plain text only: never wrap sound effects or emphasis in asterisks, underscores or any other markup. Return JSON only: {"tr":["..."]} with exactly one translation per input line, in the same order.` },
    { role: 'user', content: contextText() + 'Lines:\n' + JSON.stringify(texts) },
  ]);
  const j = parseJSON(raw);
  const out = Array.isArray(j) ? j : j.tr;
  if (!Array.isArray(out) || out.length !== texts.length) throw new Error(t('The number of translated lines did not match'));
  return out.map(String);
}

// Average stroke width (pixels) of the text in a box: ink area / edge length. Meant for boxes with a flat background.
// Text that comes out clearly thicker than the other boxes in the chapter is emphasised (bold font or shouting) and is printed bold.
let strokeHist = [];
async function strokeWidth(p, box) {
  const [x, y, w, h] = box.map(Math.round);
  if (w < 8 || h < 8) return 0;
  const bmp = await createImageBitmap(p.orig, Math.max(0, x), Math.max(0, y), Math.min(w, p.w - x), Math.min(h, p.h - y)), c = makeCanvas(bmp.width, bmp.height), g = ctx2d(c);
  g.drawImage(bmp, 0, 0); const W = bmp.width, H = bmp.height; bmp.close();
  const d = g.getImageData(0, 0, W, H).data, hist = new Map();
  let top = [0, 0, 0, 0];
  for (let i = 0; i < d.length; i += 4) { const k = (d[i] >> 4) << 8 | (d[i + 1] >> 4) << 4 | (d[i + 2] >> 4); let e = hist.get(k); if (!e) hist.set(k, e = [0, 0, 0, 0]); e[0]++; e[1] += d[i]; e[2] += d[i + 1]; e[3] += d[i + 2]; if (e[0] > top[0]) top = e; }
  const bg = [top[1] / top[0], top[2] / top[0], top[3] / top[0]], ink = new Uint8Array(W * H);
  let area = 0;
  for (let i = 0; i < W * H; i++) if (Math.max(Math.abs(d[i * 4] - bg[0]), Math.abs(d[i * 4 + 1] - bg[1]), Math.abs(d[i * 4 + 2] - bg[2])) > 90) { ink[i] = 1; area++; }
  if (area < 40 || area > W * H * 0.6) return 0;
  let edge = 0;
  for (let yy = 0; yy < H; yy++) for (let xx = 0; xx < W; xx++) {
    const i = yy * W + xx; if (!ink[i]) continue;
    if (xx === 0 || yy === 0 || xx === W - 1 || yy === H - 1 || !ink[i - 1] || !ink[i + 1] || !ink[i - W] || !ink[i + W]) edge++;
  }
  return edge ? 2 * area / edge : 0;
}
// Title: a box marked by the user (cover title, chapter name, large effect). It is printed in the bold title font, sized to fill
// the box and in the text's own color; the old text is erased completely. There is no auto-detection, it is only marked by hand.
// When switched off, the automatically assigned font, color and kind are reverted; what the user chose by hand is kept.
async function setTitle(p, it, on) {
  if (on) {
    if (!it.kind0) it.kind0 = it.kind;
    it.kind = 'art'; it.big = true;
    if (!it.font) { it.font = '"Bangers", "Impact", sans-serif'; it.fontAuto = true; }
    if (!it.color) { const ink = await inkColor(p, it.box).catch(() => null); if (ink) { it.color = ink; it.colorAuto = true; if (it.sw === undefined || it.sw === null) { it.sw = 0.18; it.swAuto = true; } } }
  } else {
    it.big = false;
    if (it.kind0) { it.kind = it.kind0; delete it.kind0; }
    if (it.fontAuto) { it.font = ''; delete it.fontAuto; }
    if (it.colorAuto) { it.color = ''; delete it.colorAuto; }
    if (it.swAuto) { delete it.sw; delete it.swAuto; }
  }
}
let noTranslate = false; // "Clean only": pages are read and erased but not translated
async function processPage(page) {
  page.state = 'busy'; page.error = ''; drawList();
  try {
    const raw = await readPage(page);
    const items = [];
    for (const r of raw) {
      if (r.px) { const it = { box: r.px, text: r.text, tr: '', kind: r.kind, skip: false, conf: r.conf }; if (r.parts) it.parts = r.parts; items.push(it); continue; }
      const b = r.box_2d || r.box;
      if (!Array.isArray(b) || b.length !== 4 || !r.text) continue;
      const y0 = Math.min(b[0], b[2]) / 1000 * page.h, y1 = Math.max(b[0], b[2]) / 1000 * page.h;
      const x0 = Math.min(b[1], b[3]) / 1000 * page.w, x1 = Math.max(b[1], b[3]) / 1000 * page.w;
      if (x1 - x0 < 4 || y1 - y0 < 4) continue;
      items.push({ box: [x0, y0, x1 - x0, y1 - y0].map(Math.round), text: String(r.text), tr: String(r.tr || ''), kind: r.kind || 'bubble', skip: false });
    }
    if (!noTranslate && S.reader !== 'api' && S.tr === 'same') throw new Error(t('With local reading, choose a provider as "Translator"'));
    if (!noTranslate && S.tr !== 'same' && S.tr !== 'none' && !window.AHD_NO_TR) {
      const tr = await translateTexts(items.map((i) => i.text));
      items.forEach((it, k) => { it.tr = tr[k]; });
    }
    // Text on art: if the text's own color can be found clearly, it is printed in that color.
    for (const it of items) {
      if (it.kind !== 'art' || it.color) continue;
      const ink = await inkColor(page, it.box, 0.08).catch(() => null);
      if (ink) { it.color = ink; it.sw = 0.18; }
    }
    // Emphasised text: if the stroke width in a bubble is clearly larger than the chapter's median, the box is printed bold.
    const widths = [];
    for (const it of items) { const sw = it.kind === 'bubble' ? await strokeWidth(page, it.box).catch(() => 0) : 0; widths.push(sw); if (sw) strokeHist.push(sw); }
    if (strokeHist.length > 80) strokeHist = strokeHist.slice(-80);
    if (strokeHist.length >= 6) {
      const med = strokeHist.slice().sort((p1, q1) => p1 - q1)[strokeHist.length >> 1];
      items.forEach((it, k) => { if (widths[k] >= med * 1.45) it.bold = true; });
    }
    page.items = items;
    await renderPage(page);
    page.state = 'done';
  } catch (e) {
    page.state = 'error'; page.error = e.message;
  }
  drawList(); saveState();
  if (selected === page) drawEditor();
}

/* ---------- Cleaning and text placement ---------- */
// If the inside of the bubble is a flat color: find the background color, mark the pixels inside the box that differ from
// the background and are not connected to the artwork outside (i.e. the text), and fill them with the surrounding colors.
// If it is not flat (text on art), put a semi-transparent plate and write on top of it.
function cleanItem(ctx, W, H, it) {
  const [bx, by, bw, bh] = it.box;
  const pad = Math.max(8, Math.min(70, Math.round(0.4 * Math.min(bw, bh))));
  const x0 = Math.max(0, bx - pad), y0 = Math.max(0, by - pad);
  const x1 = Math.min(W, bx + bw + pad), y1 = Math.min(H, by + bh + pad);
  const rw = x1 - x0, rh = y1 - y0;
  if (rw < 4 || rh < 4) return null;
  const img = ctx.getImageData(x0, y0, rw, rh), d = img.data;
  const ix0 = Math.max(0, bx - x0), iy0 = Math.max(0, by - y0), ix1 = Math.min(rw, bx + bw - x0), iy1 = Math.min(rh, by + bh - y0);

  // Dominant color in the box = bubble background
  const hist = new Map();
  let total = 0, ar = 0, ag = 0, ab = 0;
  for (let y = iy0; y < iy1; y++) for (let x = ix0; x < ix1; x++) {
    const i = (y * rw + x) * 4, k = (d[i] >> 4) << 8 | (d[i + 1] >> 4) << 4 | (d[i + 2] >> 4);
    let h = hist.get(k); if (!h) hist.set(k, h = [0, 0, 0, 0]);
    h[0]++; h[1] += d[i]; h[2] += d[i + 1]; h[3] += d[i + 2];
    total++; ar += d[i]; ag += d[i + 1]; ab += d[i + 2];
  }
  let top = [0, 0, 0, 0];
  for (const h of hist.values()) if (h[0] > top[0]) top = h;
  const bg = [top[1] / top[0], top[2] / top[0], top[3] / top[0]];
  const diff = (i) => Math.max(Math.abs(d[i] - bg[0]), Math.abs(d[i + 1] - bg[1]), Math.abs(d[i + 2] - bg[2]));
  let near = 0;
  for (let y = iy0; y < iy1; y++) for (let x = ix0; x < ix1; x++) if (diff((y * rw + x) * 4) <= 42) near++;

  // Not a flat background: text on art. renderPage does the erasing with the inpaint model.
  const plate = () => {
    const avg = [ar / total, ag / total, ab / total];
    return { art: true, avg, rect: [bx, by, bw, bh] };
  };
  if (it.kind !== 'bubble' || near / total < 0.3) return plate();
  if (it.ai) { // If the box spills halfway onto the art (a large part of its border is not background), flat filling would cut the art: leave it to inpaint.
    let edge = 0, edgeBg = 0;
    const probe = (x, y) => { edge++; if (diff((y * rw + x) * 4) <= 42) edgeBg++; };
    for (let x = ix0; x < ix1; x++) { probe(x, iy0); probe(x, iy1 - 1); }
    for (let y = iy0; y < iy1; y++) { probe(ix0, y); probe(ix1 - 1, y); }
    if (edgeBg / edge < 0.8) return plate();
  }

  const n = rw * rh, nonbg = new Uint8Array(n), outer = new Uint8Array(n);
  for (let p = 0; p < n; p++) nonbg[p] = diff(p * 4) > 42 ? 1 : 0;
  // Start from the border and spread through non-background pixels: these are the bubble outline / artwork.
  const stack = [];
  const seed = (p) => { if (nonbg[p] && !outer[p]) { outer[p] = 1; stack.push(p); } };
  // A box read by AI (mostly large effect lettering) can spill out of the box; pieces touching the border are text too,
  // so they are not protected: everything non-background inside the box is erased.
  if (!it.ai) {
    for (let x = 0; x < rw; x++) { seed(x); seed((rh - 1) * rw + x); }
    for (let y = 0; y < rh; y++) { seed(y * rw); seed(y * rw + rw - 1); }
  }
  while (stack.length) {
    const p = stack.pop(), x = p % rw, y = (p - x) / rw;
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
      const nx = x + dx, ny = y + dy;
      if (nx >= 0 && ny >= 0 && nx < rw && ny < rh) seed(ny * rw + nx);
    }
  }
  const e = Math.max(4, Math.round(0.08 * Math.min(bw, bh)));
  let mask = new Uint8Array(n), count = 0, tr = 0, tg = 0, tb = 0, tc = 0;
  let mx0 = rw, my0 = rh, mx1 = -1, my1 = -1;
  for (let y = Math.max(0, iy0 - e); y < Math.min(rh, iy1 + e); y++) for (let x = Math.max(0, ix0 - e); x < Math.min(rw, ix1 + e); x++) {
    const p = y * rw + x;
    if (!nonbg[p] || outer[p]) continue;
    mask[p] = 1; count++;
    if (x < mx0) mx0 = x; if (x > mx1) mx1 = x; if (y < my0) my0 = y; if (y > my1) my1 = y;
    if (diff(p * 4) > 90) { tr += d[p * 4]; tg += d[p * 4 + 1]; tb += d[p * 4 + 2]; tc++; }
  }
  if (count < 8) return plate();

  for (let pass = 0; pass < 2; pass++) { // grow the mask by 2 pixels for the JPEG halo
    const m2 = mask.slice();
    for (let y = 1; y < rh - 1; y++) for (let x = 1; x < rw - 1; x++) {
      const p = y * rw + x;
      if (!mask[p] && !outer[p] && (mask[p - 1] || mask[p + 1] || mask[p - rw] || mask[p + rw])) m2[p] = 1;
    }
    mask = m2;
  }
  // Onion-peel fill: close the mask from the outside in, using the average of the known neighbours.
  let todo = [];
  for (let p = 0; p < n; p++) if (mask[p]) todo.push(p);
  const hole = mask.slice();
  while (todo.length) {
    const next = [], fill = [];
    for (const p of todo) {
      const x = p % rw, y = (p - x) / rw;
      let r = 0, g = 0, b = 0, c = 0;
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
        const nx = x + dx, ny = y + dy;
        if (nx < 0 || ny < 0 || nx >= rw || ny >= rh) continue;
        const q = ny * rw + nx;
        if (hole[q] || outer[q]) continue;
        r += d[q * 4]; g += d[q * 4 + 1]; b += d[q * 4 + 2]; c++;
      }
      if (c) fill.push(p, r / c, g / c, b / c); else next.push(p);
    }
    if (!fill.length) { for (const p of next) { d[p * 4] = bg[0]; d[p * 4 + 1] = bg[1]; d[p * 4 + 2] = bg[2]; } break; }
    for (let k = 0; k < fill.length; k += 4) {
      const p = fill[k]; d[p * 4] = fill[k + 1]; d[p * 4 + 1] = fill[k + 2]; d[p * 4 + 2] = fill[k + 3]; hole[p] = 0;
    }
    todo = next;
  }
  ctx.putImageData(img, x0, y0);

  // Text area: start from the box the old text covered and grow it until the bubble's free background ends.
  const free = (p) => !nonbg[p] || mask[p];
  let [l, t, r, b] = [mx0, my0, mx1, my1], grew = true;
  const lineFree = (ax, ay, bx2, by2) => {
    let ok = 0, tot = 0;
    for (let y = ay; y <= by2; y++) for (let x = ax; x <= bx2; x++) { tot++; if (free(y * rw + x)) ok++; }
    return ok >= tot * 0.98;
  };
  while (grew) {
    grew = false;
    if (l > 0 && lineFree(l - 1, t, l - 1, b)) { l--; grew = true; }
    if (r < rw - 1 && lineFree(r + 1, t, r + 1, b)) { r++; grew = true; }
    if (t > 0 && lineFree(l, t - 1, r, t - 1)) { t--; grew = true; }
    if (b < rh - 1 && lineFree(l, b + 1, r, b + 1)) { b++; grew = true; }
  }
  const m = Math.max(3, Math.round(0.07 * Math.min(r - l, b - t)));
  l = Math.min(l + m, mx0); t = Math.min(t + m, my0); r = Math.max(r - m, mx1); b = Math.max(b - m, my1);
  const lum = bg[0] * 0.3 + bg[1] * 0.59 + bg[2] * 0.11;
  const color = tc ? `rgb(${Math.round(tr / tc)},${Math.round(tg / tc)},${Math.round(tb / tc)})` : (lum > 128 ? '#000' : '#fff');
  // Bubble shape: for each row, how much free background there is to the right and left of the old text's middle column.
  // The text is fitted to this shape, not to a rectangle; in round bubbles the middle lines can be wider.
  const scx = Math.round((mx0 + mx1) / 2), left = new Array(rh).fill(null), right = new Array(rh).fill(null);
  for (let yy = 0; yy < rh; yy++) {
    if (!free(yy * rw + scx)) continue;
    let a = scx, c2 = scx;
    while (a > 0 && free(yy * rw + a - 1)) a--;
    while (c2 < rw - 1 && free(yy * rw + c2 + 1)) c2++;
    left[yy] = x0 + a; right[yy] = x0 + c2;
  }
  const shape = { y0, cx: x0 + scx, cy: y0 + (my0 + my1) / 2, left, right };
  return { rect: [x0 + l, y0 + t, r - l + 1, b - t + 1], color, stroke: null, shape };
}

// Fonts that have a single weight get faux-bolded by the browser if bold is requested; they are printed at normal weight.
const weightOf = (font) => (/^"?(Bangers|Patrick Hand)/.test(font) ? 400 : 700);

// Fits the text into the box (or the bubble shape) and prints it.
// o: { fixed, font, rot, sw, align: ''|'left'|'right', lh, vertical, shape }
function drawText(ctx, text, rect, color, stroke, pageW, o = {}) {
  const font = o.font || S.font, weight = weightOf(font), lhRatio = o.lh || 1.16;
  let [x, y, w, h] = rect;
  let words = text.trim().split(/\s+/);
  if (!words[0]) return;
  const setFont = (size) => { ctx.font = `${weight} ${size}px ${font}`; };
  // The first half of a split word ends with an invisible mark (SHY): if both halves land on the same line they are rejoined,
  // if it stays at the end of a line it is drawn as a hyphen.
  const SHY = '\u00ad', glue = (cur, word) => (cur.endsWith(SHY) ? cur.slice(0, -1) + word : cur + ' ' + word), shown = (ln) => ln.replace(/\u00ad$/, '-').replace(/\u00ad/g, '');
  // Narrow and tall box (such as a vertical narration strip): a margin is left on both sides so the text does not spill over the edges;
  // long words are split at a syllable so the text does not end up tiny because of one long word.
  const narrow = !o.vertical && !o.fixed && h >= w * 2;
  if (narrow) {
    x += w * 0.1; w *= 0.8;
    const V = /[aeıioöuüAEIİOÖUÜ]/;
    const cut = (wd) => { // syllable boundary closest to the middle: just before the consonant that precedes a vowel
      if (wd.length < 8 || !/^[\p{L}'’]+[.,!?…]*$/u.test(wd)) return [wd];
      let best = -1;
      for (let i = 3; i <= wd.length - 3; i++) if (!V.test(wd[i]) && V.test(wd[i + 1] || '') && /\p{L}/u.test(wd[i]) && (best < 0 || Math.abs(i - wd.length / 2) < Math.abs(best - wd.length / 2))) best = i;
      return best < 0 ? [wd] : [wd.slice(0, best) + SHY, wd.slice(best)];
    };
    const widest = (list, size) => { setFont(size); return Math.max(...list.map((t) => ctx.measureText(shown(t)).width)); };
    const split = words.flatMap(cut);
    if (split.length > words.length && widest(words, 20) > widest(split, 20) * 1.25) words = split;
  }
  if (o.vertical) { // vertical: each word is a column, letters stacked (for short sound effects)
    const cols = words.map((wd) => [...wd]), maxLen = Math.max(...cols.map((c) => c.length)), vlh = o.lh || 1.05, colW = 1.15;
    let size = o.fixed || Math.max(6, Math.floor(Math.min(h / (maxLen * vlh), w / (cols.length * colW), pageW * 0.09, 120)));
    ctx.save(); setFont(size);
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillStyle = color;
    ctx.translate(x + w / 2, y + h / 2);
    if (o.rot) ctx.rotate(o.rot * Math.PI / 180);
    cols.forEach((col, ci) => {
      const cxm = (ci - (cols.length - 1) / 2) * size * colW, top = -(col.length - 1) * size * vlh / 2;
      col.forEach((ch, i) => {
        if (stroke) { ctx.lineWidth = Math.max(1.5, size * (o.sw > 0 ? o.sw : 0.2)); ctx.lineJoin = 'round'; ctx.strokeStyle = stroke; ctx.strokeText(ch, cxm, top + i * size * vlh); }
        ctx.fillText(ch, cxm, top + i * size * vlh);
      });
    });
    ctx.restore();
    return;
  }
  // Fitting to a rectangle: lines have the same width.
  const layoutRect = (size) => {
    setFont(size);
    const lines = []; let cur = '', maxW = 0;
    {
      for (const word of words) {
        const tryLine = cur ? glue(cur, word) : word;
        if (cur && ctx.measureText(shown(tryLine)).width > w) { lines.push(cur); cur = word; } else cur = tryLine;
      }
      lines.push(cur);
    }
    for (const ln of lines) maxW = Math.max(maxW, ctx.measureText(shown(ln)).width);
    return { lines, fits: maxW <= w && lines.length * size * lhRatio <= h };
  };
  // Fitting to the bubble shape: each line is as wide as the bubble allows at that height.
  const sh = o.shape, rows = sh ? sh.left.length : 0;
  const widthAt = (ya, yb) => {
    if (ya < 0 || yb > rows) return 0;
    let half = Infinity;
    for (let r = Math.floor(ya); r < Math.ceil(yb); r++) {
      if (sh.left[r] == null) return 0;
      half = Math.min(half, sh.cx - sh.left[r], sh.right[r] - sh.cx);
    }
    return half === Infinity ? 0 : half * 2;
  };
  const layoutShape = (size) => {
    setFont(size);
    const lh = size * lhRatio, margin = size * 0.9, c0 = sh.cy - sh.y0;
    for (let n = 1; n <= 14; n++) {
      const top = c0 - n * lh / 2;
      if (top < 0 || top + n * lh > rows) break;
      const lines = []; let wi = 0, ok = true;
      for (let i = 0; i < n && wi < words.length; i++) {
        const avail = widthAt(top + i * lh, top + (i + 1) * lh) - margin;
        let cur = '';
        while (wi < words.length) { const t = cur ? glue(cur, words[wi]) : words[wi]; if (ctx.measureText(shown(t)).width <= avail) { cur = t; wi++; } else break; }
        if (!cur) { ok = false; break; }
        lines.push(cur);
      }
      if (ok && wi === words.length) return { lines, fits: true, n };
    }
    return { lines: [], fits: false };
  };
  const useShape = sh && !o.vertical && !o.rot && !o.align;
  const layout = useShape ? layoutShape : layoutRect;
  // o.big: effect lettering read by AI. It is not kept small like bubble text; it can grow to fill the box.
  const capK = o.big ? 0.2 : 0.045, capPx = o.big ? 260 : 80;
  let lo = 6, hi = Math.max(6, Math.floor(Math.min(useShape ? rows : h, pageW * (useShape ? 0.052 : capK), capPx)));
  let best = null, size = lo;
  if (o.fixed) { size = o.fixed; best = layout(o.fixed); if (!best.fits) best = layoutRect(o.fixed); lo = hi + 1; }
  while (lo <= hi) {
    const mid = (lo + hi) >> 1, L = layout(mid);
    if (L.fits) { best = L; size = mid; lo = mid + 1; } else hi = mid - 1;
  }
  let shaped = useShape && best && best.fits;
  if (!best || !best.fits) { // if it did not fit the shape, fit it to the rectangle (old method)
    shaped = false; lo = 6; hi = Math.max(6, Math.floor(Math.min(h, pageW * capK, capPx))); best = layoutRect(lo); size = lo;
    if (o.fixed) { size = o.fixed; best = layoutRect(size); lo = hi + 1; }
    while (lo <= hi) { const mid = (lo + hi) >> 1, L = layoutRect(mid); if (L.fits) { best = L; size = mid; lo = mid + 1; } else hi = mid - 1; }
  }
  ctx.save();
  setFont(size);
  ctx.textBaseline = 'middle'; ctx.fillStyle = color;
  const lh = size * lhRatio, n = best.lines.length;
  // Around the centre of the box (or the bubble shape); rotation is done about the centre.
  const cx = shaped ? sh.cx : x + w / 2, cy = shaped ? sh.cy : y + h / 2;
  ctx.translate(cx, cy);
  if (o.rot) ctx.rotate(o.rot * Math.PI / 180);
  const align = shaped ? '' : (o.align || '');
  ctx.textAlign = align === 'left' ? 'left' : align === 'right' ? 'right' : 'center';
  const ax = align === 'left' ? -w / 2 : align === 'right' ? w / 2 : 0, top = -(n - 1) * lh / 2;
  best.lines.map(shown).forEach((ln, k) => {
    if (o.bold && !stroke) { ctx.lineWidth = Math.max(1, size * 0.07); ctx.lineJoin = 'round'; ctx.strokeStyle = color; ctx.strokeText(ln, ax, top + k * lh); } // faux bold: the letter is thickened with its own color
    if (stroke) { ctx.lineWidth = Math.max(1.5, size * (o.sw > 0 ? o.sw : 0.2)); ctx.lineJoin = 'round'; ctx.strokeStyle = stroke; ctx.strokeText(ln, ax, top + k * lh); }
    ctx.fillText(ln, ax, top + k * lh);
  });
  ctx.restore();
}

// Color for a hand-added text box: text + contrasting outline according to the background brightness.
function manualStyle(ctx, rect) {
  const [x, y, w, h] = rect.map(Math.round);
  const d = ctx.getImageData(x, y, Math.max(1, w), Math.max(1, h)).data;
  let lum = 0; for (let i = 0; i < d.length; i += 16) lum += d[i] * 0.3 + d[i + 1] * 0.59 + d[i + 2] * 0.11;
  lum /= d.length / 16;
  return { rect, color: lum > 110 ? '#111' : '#fff', stroke: lum > 110 ? '#fff' : '#000' };
}

// Brush / lasso operation: draws the mask. Operation types: 'erase' (erase with inpaint), 'paint' (paint with a flat color),
// 'restore' (bring back the original page). If e.poly is set, the points are filled as a closed area (lasso).
function opMask(page, e) {
  const xs = e.pts.map((p) => p[0]), ys = e.pts.map((p) => p[1]), r = e.poly ? 2 : e.r;
  const bx = Math.max(0, Math.floor(Math.min(...xs) - r)), by = Math.max(0, Math.floor(Math.min(...ys) - r));
  const bw = Math.min(page.w, Math.ceil(Math.max(...xs) + r)) - bx, bh = Math.min(page.h, Math.ceil(Math.max(...ys) + r)) - by;
  if (bw < 2 || bh < 2) return null;
  const m = makeCanvas(bw, bh), mc = m.getContext('2d');
  mc.strokeStyle = '#fff'; mc.fillStyle = '#fff'; mc.lineCap = 'round'; mc.lineJoin = 'round';
  mc.beginPath(); e.pts.forEach((p, i) => (i ? mc.lineTo(p[0] - bx, p[1] - by) : mc.moveTo(p[0] - bx, p[1] - by)));
  if (e.poly) { mc.closePath(); mc.fill(); }
  else { mc.lineWidth = e.r * 2; mc.stroke(); mc.beginPath(); mc.arc(e.pts[0][0] - bx, e.pts[0][1] - by, e.r, 0, 7); mc.fill(); }
  return { m, box: [bx, by, bw, bh] };
}
async function applyOp(ctx, page, e, origBmp) {
  if (e.type === 'bubble') { // added bubble: a filled, outlined oval or a box with rounded corners
    const [x, y, w, h] = e.rect, lw = Math.max(2, Math.round(page.w * 0.004));
    ctx.save(); ctx.beginPath();
    if (e.shape === 'box') ctx.roundRect(x, y, w, h, Math.min(w, h) * 0.12); else ctx.ellipse(x + w / 2, y + h / 2, w / 2, h / 2, 0, 0, Math.PI * 2);
    ctx.fillStyle = e.color || '#ffffff'; ctx.fill();
    ctx.lineWidth = lw; ctx.strokeStyle = e.stroke || '#000000'; ctx.stroke();
    ctx.restore(); return;
  }
  const got = opMask(page, e);
  if (!got) return;
  const { m, box } = got, [bx, by, bw, bh] = box, type = e.type || 'erase';
  if (type === 'erase') return LocalReader.inpaintMask(ctx, page.w, page.h, m, box, status);
  // Fill the mask with the color or the original page and print it onto the page.
  const t = makeCanvas(bw, bh), tc = t.getContext('2d');
  if (type === 'paint') { tc.fillStyle = e.color || '#ffffff'; tc.fillRect(0, 0, bw, bh); }
  else tc.drawImage(origBmp, bx, by, bw, bh, 0, 0, bw, bh);
  tc.globalCompositeOperation = 'destination-in'; tc.drawImage(m, 0, 0);
  ctx.drawImage(t, bx, by);
}

// The two steps of a stepped box: derived from the row-by-row left/right limits of the bubble shape. If the limits of the top rows
// and of the bottom rows differ clearly, the shape is stepped; the region in between (where the two steps overlap)
// is split down the middle. If it is not stepped, null is returned and the text is printed in one piece.
function stepRects(sh) {
  if (!sh) return null;
  // Only rows that run uninterrupted up and down from the middle of the text are inside the box; empty space beyond the
  // box outline (page edge, neighbouring box) does not count.
  let r0 = Math.max(0, Math.min(sh.left.length - 1, Math.round(sh.cy - sh.y0)));
  if (sh.left[r0] == null) return null;
  let ra0 = r0, rb0 = r0;
  while (ra0 > 0 && sh.left[ra0 - 1] != null) ra0--;
  while (rb0 < sh.left.length - 1 && sh.left[rb0 + 1] != null) rb0++;
  const rows = [];
  for (let r = ra0; r <= rb0; r++) rows.push(r);
  if (rows.length < 40) return null;
  const med = (list) => list.slice().sort((p, q) => p - q)[list.length >> 1];
  const n = Math.max(4, Math.round(rows.length * 0.15)), top = rows.slice(0, n), bot = rows.slice(-n);
  const Lt = med(top.map((r) => sh.left[r])), Rt = med(top.map((r) => sh.right[r])), Lb = med(bot.map((r) => sh.left[r])), Rb = med(bot.map((r) => sh.right[r]));
  const W = Math.max(Rt, Rb) - Math.min(Lt, Lb);
  if (Math.abs(Lt - Lb) < W * 0.12 && Math.abs(Rt - Rb) < W * 0.12) return null;
  const tol = Math.max(4, W * 0.06), like = (r, L, R) => Math.abs(sh.left[r] - L) < tol && Math.abs(sh.right[r] - R) < tol;
  let a = 0; while (a < rows.length && like(rows[a], Lt, Rt)) a++;            // rows where only the top step runs
  let b = rows.length - 1; while (b >= 0 && like(rows[b], Lb, Rb)) b--;        // rows where only the bottom step runs
  // Each step must run alone for at least a fifth of the box height (so a bubble tail or a rounded edge is not counted as a step).
  const need = Math.max(8, rows.length * 0.2);
  if (a < need || rows.length - 1 - b < need) return null;
  const first = rows[0], last = rows[rows.length - 1], mid = Math.round((rows[Math.min(a, rows.length - 1)] + rows[Math.max(b, 0)]) / 2);
  const ra = [Lt, sh.y0 + first, Rt - Lt, mid - first], rb = [Lb, sh.y0 + mid, Rb - Lb, last - mid];
  return ra[2] >= 30 && ra[3] >= 30 && rb[2] >= 30 && rb[3] >= 30 ? [ra, rb] : null;
}

// Draws the page. Cleaning (erase + inpaint) is expensive, so its result is kept; if only the text or a
// box position changed, the clean background is reused and only the texts are printed.
async function renderPage(page) {
  // Before printing to the canvas, wait for the fonts in use to load (otherwise the fallback font is used).
  await Promise.all([...new Set([S.font, ...page.items.map((i) => i.font).filter(Boolean)])].map((f) => document.fonts.load(`${weightOf(f)} 20px ${f}`).catch(() => {})));
  // Whether a box's old text is erased: if it has a translation, or if "also erase boxes without a translation" is on (a clean page to letter yourself).
  const use = (it) => !it.skip && (it.tr.trim() || (S.cleanEmpty && !it.manual)) && (it.kind === 'bubble' || S.art);
  const sig = JSON.stringify([page.items.map((i) => [i.box, i.kind, use(i), !!i.manual, !!i.ai, !!i.big, i.cleanm || '']), page.erases, S.art]);
  const c = makeCanvas(page.w, page.h), ctx = ctx2d(c);
  let layouts;
  if (page.clean && page.clean.sig === sig) {
    const bmp = await createImageBitmap(page.clean.blob); ctx.drawImage(bmp, 0, 0); bmp.close();
    layouts = page.clean.layouts;
  } else {
    const bmp = await createImageBitmap(page.orig); ctx.drawImage(bmp, 0, 0);
    // Erase and paint operations are applied before the boxes, "restore" operations after the boxes are cleaned.
    for (const e of page.erases) if ((e.type || 'erase') !== 'restore') await applyOp(ctx, page, e, bmp).catch((err) => console.warn('brush', err));
    layouts = [];
    for (const [k, it] of page.items.entries()) {
      if (!use(it)) continue;
      if (it.manual) { layouts[k] = { manual: true }; continue; }
      // Cleaning chosen by hand: 'none' writes on top without erasing, 'fill' covers the box with the background color, 'lama' regenerates the whole box.
      if (it.cleanm === 'none') { layouts[k] = manualStyle(ctx, it.box); continue; }
      if (it.cleanm === 'fill' || it.cleanm === 'lama') {
        const [bx, by, bw, bh] = it.box;
        if (it.cleanm === 'fill') {
          const d = ctx.getImageData(bx, by, Math.max(1, bw), Math.max(1, bh)).data, hist = new Map();
          let top = [0, 0, 0, 0];
          for (let i = 0; i < d.length; i += 4) { const kk = (d[i] >> 4) << 8 | (d[i + 1] >> 4) << 4 | (d[i + 2] >> 4); let e = hist.get(kk); if (!e) hist.set(kk, e = [0, 0, 0, 0]); e[0]++; e[1] += d[i]; e[2] += d[i + 1]; e[3] += d[i + 2]; if (e[0] > top[0]) top = e; }
          ctx.save(); ctx.fillStyle = `rgb(${Math.round(top[1] / top[0])},${Math.round(top[2] / top[0])},${Math.round(top[3] / top[0])})`;
          ctx.beginPath(); ctx.roundRect(bx, by, bw, bh, Math.min(bw, bh) * 0.1); ctx.fill(); ctx.restore();
        } else {
          const m = makeCanvas(bw, bh), mc = m.getContext('2d'); mc.fillStyle = '#fff'; mc.fillRect(0, 0, bw, bh);
          await LocalReader.inpaintMask(ctx, page.w, page.h, m, it.box, status).catch((e) => console.warn('inpaint', e));
        }
        layouts[k] = manualStyle(ctx, it.box); if (it.kind === 'bubble') layouts[k].stroke = null;
        continue;
      }
      const res = cleanItem(ctx, page.w, page.h, it);
      if (!res) continue;
      if (res.art) {
        const [bx, by, bw, bh] = it.box;
        // Effect read by AI: the letter mask usually catches fancy lettering only partly, so the whole box is erased.
        const ok = !it.ai && !it.big && await LocalReader.inpaint(ctx, page.w, page.h, it.box, status).catch((e) => { console.warn('inpaint', e); return false; });
        if (!ok && (it.marked || it.ai || it.big)) { // hand-marked SFX: if no letter mask came out, erase the whole box
          const m = makeCanvas(bw, bh), mc = m.getContext('2d'); mc.fillStyle = '#fff'; mc.fillRect(0, 0, bw, bh);
          await LocalReader.inpaintMask(ctx, page.w, page.h, m, it.box, status).catch((e) => console.warn('inpaint', e));
        } else if (!ok) { // fallback: semi-transparent plate
          ctx.save(); ctx.fillStyle = `rgba(${res.avg.map(Math.round).join(',')},0.9)`;
          ctx.beginPath(); ctx.roundRect(bx, by, bw, bh, Math.min(bw, bh) * 0.18); ctx.fill(); ctx.restore();
        }
        Object.assign(res, manualStyle(ctx, it.box));
      }
      layouts[k] = { rect: res.rect, color: res.color, stroke: res.stroke, shape: res.shape };
    }
    for (const e of page.erases) if (e.type === 'restore') await applyOp(ctx, page, e, bmp).catch((err) => console.warn('brush', err));
    bmp.close();
    page.clean = { sig, blob: await toBlob(c), layouts };
  }
  for (const [k, it] of page.items.entries()) {
    let res = layouts[k];
    if (!res || !use(it)) continue;
    if (res.manual) res = manualStyle(ctx, it.rect || it.box);
    it.auto = res.rect;
    const text = S.upper ? it.tr.toLocaleUpperCase(dstLang()[2]) : it.tr;
    // If a color was chosen by hand, the outline is picked to contrast with it (only for outlined text).
    let color = res.color, stroke = res.stroke;
    if (it.color) {
      const v = parseInt(it.color.slice(1), 16), lum = (v >> 16) * 0.3 + ((v >> 8) & 255) * 0.59 + (v & 255) * 0.11;
      color = it.color; if (stroke) stroke = lum > 128 ? '#000' : '#fff';
    }
    // Outline: automatic (present on art, absent in bubbles), off, or a thickness/color chosen by hand.
    const contrast = (hex) => { const v = parseInt(hex.slice(1), 16); return ((v >> 16) * 0.3 + ((v >> 8) & 255) * 0.59 + (v & 255) * 0.11) > 128 ? '#000000' : '#ffffff'; };
    const hexOf = (col) => (col && col[0] === '#' ? (col.length === 4 ? '#' + [...col.slice(1)].map((ch) => ch + ch).join('') : col) : '#000000');
    if (it.sw === 0) stroke = null;
    else if (it.sw > 0) stroke = it.strokeColor || stroke || contrast(hexOf(color));
    else if (stroke && it.strokeColor) stroke = it.strokeColor;
    // In a box moved/resized by hand the text is fitted to the box, not to the shape.
    // Stepped box: the translation is split into two parts (at a sentence boundary if possible, in proportion to the areas) and written into each step separately.
    // If the box was moved by hand, the size was set by hand or the box is on art, it is written in one piece.
    const steps = !it.rect && !it.size && !it.vertical && !it.ai && !it.big && it.kind === 'bubble' ? stepRects(res.shape) : null;
    if (steps) {
      const [ra, rb] = steps, share = ra[2] * ra[3] / (ra[2] * ra[3] + rb[2] * rb[3]), t = text.trim(), target = t.length * share;
      const cuts = (re) => [...t.matchAll(re)].map((mm) => mm.index + mm[0].length).filter((c) => c > 2 && c < t.length - 2);
      const near = (list) => list.sort((p, q) => Math.abs(p - target) - Math.abs(q - target))[0];
      let cut = near(cuts(/[.!?…]+["'’”)]*\s+/g));
      if (cut === undefined || Math.abs(cut - target) > t.length * 0.3) cut = near(cuts(/\s+/g));
      if (cut !== undefined) {
        const inset = (r) => [r[0] + r[2] * 0.08, r[1] + r[3] * 0.05, r[2] * 0.84, r[3] * 0.9];
        const opt = { font: it.font, rot: it.rot || 0, sw: it.sw, align: it.align, lh: it.lh, bold: !!it.bold };
        drawText(ctx, t.slice(0, cut).trim(), inset(ra), color, stroke, page.w, opt);
        drawText(ctx, t.slice(cut).trim(), inset(rb), color, stroke, page.w, opt);
        continue;
      }
    }
    // Effect read by AI: printed large into the box itself (leaving a small margin at the edges).
    const [ax, ay, aw, ah] = it.box, aiRect = [ax + aw * 0.06, ay + ah * 0.06, aw * 0.88, ah * 0.88];
    drawText(ctx, text, it.rect || (it.ai || it.big ? aiRect : res.rect), color, stroke, page.w, { fixed: it.size || 0, font: it.font, rot: it.rot || 0, sw: it.sw, align: it.align, lh: it.lh, vertical: it.vertical, shape: it.rect || it.ai || it.big ? null : res.shape, big: !!(it.ai || it.big), bold: !!it.bold });
  }
  if (page.out) { URL.revokeObjectURL(urls.get(page.out)); urls.delete(page.out); }
  page.out = await toBlob(c, 'image/jpeg', 0.93);
  saveOut(page);
}

/* ---------- Interface ---------- */
const LABEL = { new: '', busy: t('translating…'), done: t('translated'), error: t('error') };
function drawList() {
  $('empty').hidden = pages.length > 0;
  const root = $('pages');
  while (root.children.length > pages.length) root.lastChild.remove();
  pages.forEach((p, i) => {
    let el = root.children[i];
    if (!el) {
      el = document.createElement('div'); el.className = 'page';
      el.innerHTML = '<img alt=""><span class="badge"></span>';
      el.addEventListener('click', () => { if (selected === pages[i] || document.body.classList.contains('reading')) return; selected = pages[i]; drawList(); drawEditor(); });
      root.appendChild(el);
    }
    const src = urlOf(showOrig || !p.out ? p.orig : p.out);
    const img = el.firstChild, badge = el.lastChild;
    if (img.src !== src) img.src = src;
    // Zoom: the page is shown at a fixed scale; 0 means fit to the window.
    img.style.width = zoom ? Math.round(p.w * zoom) + 'px' : ''; img.style.maxWidth = img.style.maxHeight = zoom ? 'none' : '';
    el.style.maxWidth = zoom ? 'none' : '';
    el.classList.toggle('sel', selected === p);
    badge.className = 'badge ' + p.state; badge.hidden = p.state === 'new';
    badge.textContent = `${i + 1} · ${LABEL[p.state]}`; badge.title = p.error;
  });
}
/* ---------- Manual editing: moving/resizing boxes, new text, erase brush ---------- */
let tool = 'move', renderTimer = null;
let pickFor = null; // where the eyedropper writes the color: {it, field} or {brush: true}
let zoom = 0;        // 0 = fit to the window; otherwise screen pixels per page pixel
function scheduleRender(page) {
  clearTimeout(renderTimer);
  renderTimer = setTimeout(async () => { status(t('Drawing…')); await renderPage(page); status(''); drawList(); if (selected === page && !$('edit').hidden) drawOverlay(); }, 150); // when the list is rebuilt, bring the box layer back too
}
function drawOverlay() {
  document.querySelectorAll('.ov').forEach((n) => n.remove());
  const p = selected;
  if (!p) return;
  const el = $('pages').children[pages.indexOf(p)];
  if (!el) return;
  const ov = document.createElement('div'); ov.className = 'ov tool-' + tool;
  const scale = () => el.firstChild.clientWidth / p.w; // screen pixels / page pixels
  const pos = (e) => { const r = ov.getBoundingClientRect(); return [(e.clientX - r.left) / scale(), (e.clientY - r.top) / scale()]; };
  const place = (node, r) => { node.style.left = r[0] / p.w * 100 + '%'; node.style.top = r[1] / p.h * 100 + '%'; node.style.width = r[2] / p.w * 100 + '%'; node.style.height = r[3] / p.h * 100 + '%'; };
  const drag = (e, move, up) => {
    e.preventDefault(); e.stopPropagation();
    const mm = (ev) => move(ev), uu = (ev) => { window.removeEventListener('pointermove', mm); window.removeEventListener('pointerup', uu); up(ev); };
    window.addEventListener('pointermove', mm); window.addEventListener('pointerup', uu);
  };
  p.items.forEach((it, k) => {
    if (it.skip) return;
    const box = document.createElement('div'); box.className = 'box'; box.dataset.n = k + 1;
    const grip = document.createElement('i'); box.appendChild(grip);
    const rect = () => (it.rect || it.auto || it.box).slice();
    place(box, rect());
    const start = (e, size) => {
      if (tool !== 'move') return;
      const r0 = rect(), [sx, sy] = pos(e); let r = r0;
      drag(e, (ev) => {
        const [x, y] = pos(ev), dx = x - sx, dy = y - sy;
        r = size ? [r0[0], r0[1], Math.max(20, r0[2] + dx), Math.max(14, r0[3] + dy)] : [r0[0] + dx, r0[1] + dy, r0[2], r0[3]];
        r[0] = Math.max(0, Math.min(p.w - r[2], r[0])); r[1] = Math.max(0, Math.min(p.h - r[3], r[1]));
        place(box, r);
      }, () => { snap(p); it.rect = r.map(Math.round); scheduleRender(p); });
    };
    box.addEventListener('pointerdown', (e) => start(e, false));
    grip.addEventListener('pointerdown', (e) => start(e, true));
    ov.appendChild(box);
  });
  ov.addEventListener('pointerdown', (e) => {
    if (tool === 'balloon') { // drag to add a bubble: a bubble is drawn on the page and an empty text box is put inside
      const [sx, sy] = pos(e), ghost = document.createElement('div'); ghost.className = 'box ghost'; ov.appendChild(ghost);
      if ($('balloonShape').value !== 'box') ghost.style.borderRadius = '50%';
      let r = [sx, sy, 0, 0];
      drag(e, (ev) => { const [x, y] = pos(ev); r = [Math.min(sx, x), Math.min(sy, y), Math.abs(x - sx), Math.abs(y - sy)]; place(ghost, r); }, () => {
        if (r[2] > 30 && r[3] > 24) {
          r = r.map(Math.round); snap(p);
          const shape = $('balloonShape').value === 'box' ? 'box' : 'oval', k = shape === 'box' ? 0.08 : 0.17;
          p.erases.push({ type: 'bubble', rect: r, shape, color: $('brushColor').value, stroke: '#000000' });
          const inner = [r[0] + r[2] * k, r[1] + r[3] * k, r[2] * (1 - 2 * k), r[3] * (1 - 2 * k)].map(Math.round);
          p.items.push({ box: inner, rect: inner, text: ADDED_TEXT, tr: '', kind: 'bubble', skip: false, manual: true, color: '#000000' });
          setTool('move'); drawEditor(); scheduleRender(p);
          const ta = $('items').querySelector('.item:last-child .trt'); if (ta) ta.focus();
        } else ghost.remove();
      });
    } else if (tool === 'new' || tool === 'mark' || tool === 'title') { // drag for a new text box / marking an SFX or a title
      const [sx, sy] = pos(e), ghost = document.createElement('div'); ghost.className = 'box ghost'; ov.appendChild(ghost);
      let r = [sx, sy, 0, 0];
      drag(e, (ev) => { const [x, y] = pos(ev); r = [Math.min(sx, x), Math.min(sy, y), Math.abs(x - sx), Math.abs(y - sy)]; place(ghost, r); }, () => {
        if (r[2] > 15 && r[3] > 10) {
          r = r.map(Math.round); snap(p);
          // New text: only writes on top. Mark SFX: the text in the box is erased (inpaint) and the translation is printed in its place.
          if (tool === 'mark' || tool === 'title') {
            const it = { box: r, text: MARKED_TEXT, tr: '', kind: 'art', skip: false, marked: true }, asTitle = tool === 'title'; p.items.push(it);
            readMarked(p, it).then(async () => { if (asTitle) { await setTitle(p, it, true); if (selected === p) { drawEditor(); scheduleRender(p); } } });
          }
          else p.items.push({ box: r, rect: r, text: ADDED_TEXT, tr: '', kind: 'bubble', skip: false, manual: true });
          setTool('move'); drawEditor();
          const ta = $('items').querySelector('.item:last-child .trt'); if (ta) ta.focus();
        } else ghost.remove();
      });
    } else if (tool === 'erase' || tool === 'restore' || tool === 'paint') { // brush: erase / restore / flat color
      const rad = Number($('brush').value), pts = [pos(e)], type = tool;
      const cv = document.createElement('canvas'); cv.width = ov.clientWidth; cv.height = ov.clientHeight; cv.className = 'paint'; ov.appendChild(cv);
      const g = cv.getContext('2d'), k = scale();
      g.strokeStyle = g.fillStyle = type === 'paint' ? $('brushColor').value : type === 'restore' ? 'rgba(60,200,120,.5)' : 'rgba(255,60,60,.55)';
      g.lineWidth = rad * 2 * k; g.lineCap = g.lineJoin = 'round';
      g.beginPath(); g.arc(pts[0][0] * k, pts[0][1] * k, rad * k, 0, 7); g.fill();
      drag(e, (ev) => {
        const q = pos(ev), l = pts[pts.length - 1];
        g.beginPath(); g.moveTo(l[0] * k, l[1] * k); g.lineTo(q[0] * k, q[1] * k); g.stroke(); pts.push(q);
      }, () => {
        snap(p);
        const op = { type, r: rad, pts: pts.map((q) => q.map(Math.round)) };
        if (type === 'paint') op.color = $('brushColor').value;
        p.erases.push(op); scheduleRender(p);
      });
    } else if (tool === 'lasso') { // lasso: outline an area, its inside is erased with inpaint
      const pts = [pos(e)];
      const cv = document.createElement('canvas'); cv.width = ov.clientWidth; cv.height = ov.clientHeight; cv.className = 'paint'; ov.appendChild(cv);
      const g = cv.getContext('2d'), k = scale();
      g.strokeStyle = 'rgba(255,60,60,.9)'; g.lineWidth = 2; g.setLineDash([6, 4]);
      drag(e, (ev) => {
        const q = pos(ev), l = pts[pts.length - 1];
        if (Math.hypot(q[0] - l[0], q[1] - l[1]) < 2) return;
        g.beginPath(); g.moveTo(l[0] * k, l[1] * k); g.lineTo(q[0] * k, q[1] * k); g.stroke(); pts.push(q);
      }, () => {
        if (pts.length < 6) { cv.remove(); return; }
        snap(p); p.erases.push({ type: 'erase', poly: true, pts: pts.map((q) => q.map(Math.round)) }); scheduleRender(p);
      });
    } else if (tool === 'pick' && pickFor) { // eyedropper: take the color of the clicked pixel
      e.preventDefault(); e.stopPropagation();
      const [x, y] = pos(e).map(Math.floor), target = pickFor; pickFor = null;
      createImageBitmap(showOrig || !p.out ? p.orig : p.out, Math.max(0, Math.min(p.w - 1, x)), Math.max(0, Math.min(p.h - 1, y)), 1, 1).then((bmp) => {
        const c1 = makeCanvas(1, 1), g1 = ctx2d(c1); g1.drawImage(bmp, 0, 0); bmp.close();
        const d = g1.getImageData(0, 0, 1, 1).data, hex = '#' + [d[0], d[1], d[2]].map((v) => v.toString(16).padStart(2, '0')).join('');
        if (target.brush) $('brushColor').value = hex;
        else { snap(p); target.it[target.field] = hex; scheduleRender(p); }
        setTool(target.back || 'move'); drawEditor();
      });
    }
  });
  // Brush cursor: a circle showing the area the brush covers.
  if (tool === 'erase' || tool === 'restore' || tool === 'paint') {
    const cur = document.createElement('div'); cur.className = 'cursor'; ov.appendChild(cur);
    ov.addEventListener('pointermove', (e) => {
      const r = ov.getBoundingClientRect(), d = Number($('brush').value) * 2 * scale();
      cur.style.width = cur.style.height = d + 'px'; cur.style.left = e.clientX - r.left - d / 2 + 'px'; cur.style.top = e.clientY - r.top - d / 2 + 'px'; cur.style.display = 'block';
    });
    ov.addEventListener('pointerleave', () => { cur.style.display = 'none'; });
  }
  el.appendChild(ov);
}
// Read the marked box (macOS OCR) and translate it; if it cannot be read the text is typed by hand.
async function readMarked(p, it, tilted = false) { // tilted: the box is read rotated at several angles
  try {
    status(t('Reading the marked area…'));
    const [x, y, w, h] = it.box, pad = 6;
    const bmp = await createImageBitmap(p.orig, Math.max(0, x - pad), Math.max(0, y - pad), Math.min(p.w, w + 2 * pad), Math.min(p.h, h + 2 * pad));
    // The crop is enlarged so small text reads better.
    const k = Math.max(1, Math.min(4, 400 / Math.max(bmp.width, bmp.height)));
    const c = makeCanvas(Math.round(bmp.width * k), Math.round(bmp.height * k));
    c.getContext('2d').drawImage(bmp, 0, 0, c.width, c.height); bmp.close();
    // If the box is inside a flat-background bubble it is cleaned like a bubble; if it is on art, with inpaint.
    it.kind = LocalReader.flat(c) ? 'bubble' : 'art';
    let text;
    if (S.reader === 'vision' && !tilted) {
      const r = await fetch('/api/ocr', { method: 'POST', body: await toBlob(c) });
      const lines = r.ok ? await r.json() : [];
      text = lines.sort((a, b) => a.y - b.y).map((l) => l.text).join(' ').trim();
    } else text = tilted ? await LocalReader.readTilted(c, status) : await LocalReader.readRegion(c, status);
    if (!text) return status(t('Could not read it; type the translation by hand.'));
    it.text = text;
    if (S.tr !== 'same' && S.tr !== 'none') it.tr = (await translateTexts([text]))[0] || '';
    status('');
    if (selected === p) { drawEditor(); scheduleRender(p); }
  } catch (e) { status(t('Could not read it: {0}', e.message)); }
}
// Asks the vision model about a hard box (hand-drawn sound effect, handwriting): it reads and translates.
// Only the small crop around the box is sent, not the whole page.
// Finds the effect lettering's own color: a color that is frequent inside the box and rare in the band around the box belongs
// to the text (the background appears on both sides in the same proportion). Returns null if none is found.
async function inkColor(p, box, min = 0.03) { // min: how much "extra" of the color the box must hold compared with its surroundings, at least
  const [bx, by, bw, bh] = box.map(Math.round), pad = Math.round(Math.max(bw, bh) * 0.25) + 8;
  const x0 = Math.max(0, bx - pad), y0 = Math.max(0, by - pad), x1 = Math.min(p.w, bx + bw + pad), y1 = Math.min(p.h, by + bh + pad);
  const rw = x1 - x0, rh = y1 - y0;
  if (bw < 4 || bh < 4) return null;
  const bmp = await createImageBitmap(p.orig, x0, y0, rw, rh), c = makeCanvas(rw, rh), cx = c.getContext('2d', { willReadFrequently: true });
  cx.drawImage(bmp, 0, 0); bmp.close();
  const d = cx.getImageData(0, 0, rw, rh).data, inB = new Map(), outB = new Map();
  let nIn = 0, nOut = 0;
  for (let y = 0; y < rh; y += 2) for (let x = 0; x < rw; x += 2) {
    const i = (y * rw + x) * 4, k = (d[i] >> 5) << 6 | (d[i + 1] >> 5) << 3 | (d[i + 2] >> 5);
    const inside = x + x0 >= bx && x + x0 < bx + bw && y + y0 >= by && y + y0 < by + bh;
    if (inside) { let h = inB.get(k); if (!h) inB.set(k, h = [0, 0, 0, 0]); h[0]++; h[1] += d[i]; h[2] += d[i + 1]; h[3] += d[i + 2]; nIn++; }
    else { outB.set(k, (outB.get(k) || 0) + 1); nOut++; }
  }
  if (!nIn) return null;
  let best = null, bestScore = min; // weighted by saturation
  for (const [k, h] of inB) {
    // Saturated colors are preferred: for a glowing effect, pick the letter's own tone rather than the pale halo.
    const cr = h[1] / h[0], cg = h[2] / h[0], cb = h[3] / h[0], sat = (Math.max(cr, cg, cb) - Math.min(cr, cg, cb)) / 255;
    const score = (h[0] / nIn - (nOut ? (outB.get(k) || 0) / nOut : 0)) * (0.6 + 1.6 * sat);
    if (score > bestScore) { bestScore = score; best = h; }
  }
  if (!best) return null;
  return '#' + [1, 2, 3].map((j) => Math.round(best[j] / best[0]).toString(16).padStart(2, '0')).join('');
}
async function askAI(p, it) {
  const base = S.baseUrl, model = S.models[base];
  if (!window.AHD_CHAT_MOCK && (!haveKeys.has(base) || !model)) {
    const msg = !haveKeys.has(base) ? t('To ask the AI, first enter the API key of the vision model under "Reading the page" in the left panel.')
      : t('The API key is saved but no model is selected. Press "Fetch models" in the left panel and choose a model from the model box.');
    status(msg); alert(msg); return;
  }
  try {
    status(t('Asking the AI…'));
    const [x, y, w, h] = it.rect && it.manual ? it.rect : it.box, pad = Math.round(Math.max(w, h) * 0.25) + 8;
    const sx = Math.max(0, x - pad), sy = Math.max(0, y - pad), sw = Math.min(p.w, x + w + pad) - sx, sh = Math.min(p.h, y + h + pad) - sy;
    const bmp = await createImageBitmap(p.orig, sx, sy, sw, sh);
    const k = Math.max(1, Math.min(4, 768 / Math.max(sw, sh)));
    const c = makeCanvas(Math.round(sw * k), Math.round(sh * k));
    c.getContext('2d').drawImage(bmp, 0, 0, c.width, c.height); bmp.close();
    const raw = await chat(base, model, [
      { role: 'system', content: `You read text in a cropped region of a comic page (manga, manhwa, manhua). The text may be a stylised sound effect, handwriting or small side text, in Korean, Japanese, Chinese, English, Spanish or Indonesian. Read only the text around the centre of the crop and ignore partial text at the edges. Return JSON only: {"text":"<source text as written>","tr":"<natural ${dstName()} translation; for a sound effect give a short equivalent ${dstName()} onomatopoeia>"}. If there is no text, or it is too faint, blurred or cut off to read with confidence, return {"text":"","tr":""}. Never guess or invent text. Plain text only: no asterisks or other markup around the translation.` },
      { role: 'user', content: [{ type: 'text', text: contextText() + 'Read and translate the text in this crop.' }, { type: 'image_url', image_url: { url: c.toDataURL('image/jpeg', 0.9) } }] },
    ], { reasoning_effort: 'low' }); // a short reading job: no need for long thinking, so the answer comes faster
    const j = parseJSON(raw);
    if (!j.text && !j.tr) return status(t('The AI found no text in this box.'));
    snap(p);
    if (it.manual) { it.box = (it.rect || it.box).slice(); it.rect = null; it.manual = false; it.marked = true; }
    const bb = await createImageBitmap(p.orig, it.box[0], it.box[1], Math.max(1, it.box[2]), Math.max(1, it.box[3]));
    const bc = makeCanvas(bb.width, bb.height); bc.getContext('2d').drawImage(bb, 0, 0); bb.close();
    it.kind = LocalReader.flat(bc) ? 'bubble' : 'art';
    it.text = String(j.text || ''); it.tr = plainTr(j.tr || ''); it.ai = true; // ai: the effect is erased too when the page is drawn
    if (!it.color) { // if no color was chosen by hand, take the effect's own color; make the outline contrasting and on so it reads on any background
      const ink = await inkColor(p, it.box).catch(() => null);
      if (ink) { it.color = ink; if (it.sw === undefined || it.sw === null) it.sw = 0.18; }
    }
    status('');
    if (selected === p) { drawEditor(); scheduleRender(p); }
  } catch (e) { status(t('The AI could not read it: {0}', e.message)); }
}
function setTool(t) {
  tool = t;
  for (const b of document.querySelectorAll('#tools button[data-tool]')) b.classList.toggle('on', b.dataset.tool === t);
  drawOverlay();
}

function drawEditor() {
  const p = selected;
  $('edit').hidden = !p;
  drawOverlay();
  if (!p) return;
  $('editTitle').textContent = t('Page {0} / {1}', pages.indexOf(p) + 1, pages.length) + (p.error ? ` — ${p.error}` : '');
  const root = $('items'); root.innerHTML = '';
  if (!p.items.length) root.innerHTML = `<p class="hint">${p.state === 'done' ? t('No text was found on this page. You can add some by hand with "New text".') : t('Not translated yet.')}</p>`;
  p.items.forEach((it, k) => {
    const el = document.createElement('div'); el.className = 'item' + (it.skip ? ' off' : '');
    el.innerHTML = `<div class="meta"><b>${k + 1}</b>
      <select class="kind"><option value="bubble">${t('bubble')}</option><option value="art">${t('on art')}</option></select>
      <select class="cleanm" title="${t('How the old text is cleaned')}"><option value="">${t('clean: auto')}</option><option value="fill">${t('cover with flat color')}</option><option value="lama">${t('regenerate the box')}</option><option value="none">${t('do not erase, write on top')}</option></select>
      <label>${t('size')} <input class="size" type="number" min="6" max="120" placeholder="${t('auto')}"></label>
      <label><input class="skip" type="checkbox"> ${t('skip')}</label></div>
      <div class="meta"><label>${t('color')} <input class="color" type="color"></label><button class="ghost pickc" title="${t('Pick the text color from the page')}">⌖</button>
      <select class="font"><option value="">${t('general font')}</option></select></div>
      <div class="meta"><label>${t('angle')} <input class="rot size" type="number" step="5" min="-180" max="180" placeholder="0"></label>
      <label>${t('outline')} <select class="sw"><option value="">${t('auto')}</option><option value="0">${t('none')}</option><option value="0.12">${t('thin')}</option><option value="0.22">${t('medium')}</option><option value="0.34">${t('thick')}</option></select></label>
      <input class="scolor" type="color" title="${t('Outline color')}"><button class="ghost picks" title="${t('Pick the outline color from the page')}">⌖</button></div>
      <div class="meta"><label>${t('align')} <select class="align sw"><option value="">${t('center')}</option><option value="left">${t('left')}</option><option value="right">${t('right')}</option></select></label>
      <label>${t('line spacing')} <input class="lh size" type="number" step="0.05" min="0.8" max="2.5" placeholder="1.16"></label>
      <label><input class="vert" type="checkbox"> ${t('vertical')}</label><label title="${t('Emphasised text: letters are printed bold')}"><input class="boldc" type="checkbox"> ${t('bold')}</label><label title="${t('Title: printed in the bold title font, sized to fill the box and in the color of the text itself; the old text is erased completely')}"><input class="titlec" type="checkbox"> ${t('title')}</label></div>
      <textarea class="src" rows="2" spellcheck="false" title="${t('Source text as read; if it was misread, fix it and press Translate')}"></textarea>
      <textarea class="trt" rows="2"></textarea>
      <div class="meta"><button class="ghost ocr" title="${t('Read the text under the box with OCR (and translate it with the selected translation engine)')}">${t('Read')}</button><button class="ghost tilt" title="${t('For tilted or sideways text: reads the box rotated at several angles (takes a while)')}">${t('Read tilted')}</button><button class="ghost ai" title="${t('For hard text (sound effect, handwriting): ask the vision AI about the box; it reads and translates')}">AI</button><button class="ghost one" title="${t('Retranslate the source text (its new form if you corrected it)')}">${t('Translate')}</button><button class="ghost auto" title="${t('Reset position, size, color and font to automatic')}">${t('Reset')}</button><button class="ghost del">${t('Delete box')}</button></div>
      <div class="meta"><button class="ghost merge" title="${t('Merge this box with the previous one (if OCR split one bubble in two)')}">${t('Merge with previous')}</button><button class="ghost split" title="${t('Split the box into two boxes')}">${t('Split')}</button><button class="ghost all" title="${t('Apply the font, color, outline, alignment and line spacing of this box to every box in the chapter')}">${t('Apply style to all')}</button></div>`;
    const src = el.querySelector('.src');
    src.value = it.text;
    const ta = el.querySelector('.trt'), cb = el.querySelector('.skip'), kind = el.querySelector('.kind'), size = el.querySelector('.size');
    ta.value = it.tr; cb.checked = it.skip; kind.value = it.kind === 'bubble' ? 'bubble' : 'art'; size.value = it.size || '';
    kind.disabled = !!it.manual;
    const cleanm = el.querySelector('.cleanm'); cleanm.value = it.cleanm || ''; cleanm.disabled = !!it.manual;
    cleanm.addEventListener('change', () => { snap(p); if (cleanm.value) it.cleanm = cleanm.value; else delete it.cleanm; scheduleRender(p); });
    const color = el.querySelector('.color'), font = el.querySelector('.font');
    for (const o of $('font').options) font.add(new Option(o.text, o.value));
    font.value = it.font || '';
    color.value = it.color || '#000000'; color.classList.toggle('unset', !it.color);
    let picked = false;
    color.addEventListener('input', () => { if (!picked) { snap(p); picked = true; } it.color = color.value; color.classList.remove('unset'); scheduleRender(p); });
    font.addEventListener('change', () => { snap(p); it.font = font.value; scheduleRender(p); });
    let typed = false; // one undo step per focus
    ta.addEventListener('focus', () => { typed = false; });
    ta.addEventListener('input', () => { if (!typed) { snap(p); typed = true; } it.tr = ta.value; scheduleRender(p); });
    cb.addEventListener('change', () => { snap(p); it.skip = cb.checked; el.classList.toggle('off', it.skip); drawOverlay(); scheduleRender(p); });
    kind.addEventListener('change', () => { snap(p); it.kind = kind.value; scheduleRender(p); });
    size.addEventListener('change', () => { snap(p); it.size = Number(size.value) || 0; scheduleRender(p); });
    // The source text can be corrected; "Translate" retranslates only this box with the selected translation engine.
    let fixed = false;
    src.addEventListener('focus', () => { fixed = false; });
    src.addEventListener('input', () => { if (!fixed) { snap(p); fixed = true; } it.text = src.value; saveState(); });
    // "Read": sends the text under the box to OCR. A hand-added ("New text") box turns into a marked box so that
    // the text under it is erased as well.
    el.querySelector('.ocr').addEventListener('click', async (e) => {
      e.target.disabled = true; snap(p);
      if (it.manual) { it.box = (it.rect || it.box).slice(); it.rect = null; it.manual = false; it.marked = true; it.kind = 'art'; }
      await readMarked(p, it);
      if (selected === p) drawEditor();
    });
    el.querySelector('.tilt').addEventListener('click', async (e) => {
      e.target.disabled = true; snap(p);
      if (it.manual) { it.box = (it.rect || it.box).slice(); it.rect = null; it.manual = false; it.marked = true; it.kind = 'art'; }
      await readMarked(p, it, true);
      if (selected === p) drawEditor();
    });
    const align = el.querySelector('.align'), lhIn = el.querySelector('.lh'), vert = el.querySelector('.vert');
    align.value = it.align || ''; lhIn.value = it.lh || ''; vert.checked = !!it.vertical;
    align.addEventListener('change', () => { snap(p); it.align = align.value; scheduleRender(p); });
    lhIn.addEventListener('change', () => { snap(p); it.lh = Number(lhIn.value) || 0; scheduleRender(p); });
    vert.addEventListener('change', () => { snap(p); it.vertical = vert.checked; scheduleRender(p); });
    const boldc = el.querySelector('.boldc'); boldc.checked = !!it.bold;
    boldc.addEventListener('change', () => { snap(p); it.bold = boldc.checked; scheduleRender(p); });
    const titlec = el.querySelector('.titlec'); titlec.checked = !!it.big;
    titlec.addEventListener('change', async () => { snap(p); await setTitle(p, it, titlec.checked); drawEditor(); scheduleRender(p); });
    // Merge: becomes a single box with the previous one (boxes and texts are joined).
    el.querySelector('.merge').disabled = k === 0;
    el.querySelector('.merge').addEventListener('click', () => {
      const prev = p.items[k - 1]; if (!prev) return;
      snap(p);
      const a = prev.box, b2 = it.box, x0 = Math.min(a[0], b2[0]), y0 = Math.min(a[1], b2[1]);
      prev.box = [x0, y0, Math.max(a[0] + a[2], b2[0] + b2[2]) - x0, Math.max(a[1] + a[3], b2[1] + b2[3]) - y0];
      prev.text = (prev.text + ' ' + it.text).trim(); prev.tr = (prev.tr + ' ' + it.tr).trim(); prev.rect = null; prev.manual = false;
      p.items.splice(k, 1); drawEditor(); scheduleRender(p);
    });
    // Split: the box is halved along its long side, the texts are split at the middle word.
    el.querySelector('.split').addEventListener('click', () => {
      snap(p);
      const [bx, by, bw, bh] = it.box, tall = bh > bw * 1.1;
      const half = (t) => { const ws = t.trim().split(/\s+/), m = Math.ceil(ws.length / 2); return [ws.slice(0, m).join(' '), ws.slice(m).join(' ')]; };
      const [t1, t2] = half(it.text), [r1, r2] = half(it.tr);
      const second = { ...it, box: tall ? [bx, by + Math.round(bh / 2), bw, bh - Math.round(bh / 2)] : [bx + Math.round(bw / 2), by, bw - Math.round(bw / 2), bh], text: t2, tr: r2, rect: null };
      it.box = tall ? [bx, by, bw, Math.round(bh / 2)] : [bx, by, Math.round(bw / 2), bh]; it.text = t1; it.tr = r1; it.rect = null;
      delete second.auto; p.items.splice(k + 1, 0, second); drawEditor(); scheduleRender(p);
    });
    // Apply style to all: font, color, outline, alignment and line spacing are copied to every box in the chapter.
    el.querySelector('.all').addEventListener('click', async (e) => {
      e.target.disabled = true;
      const touched = [];
      for (const q of pages) {
        if (!q.items.length) continue;
        snap(q);
        for (const o of q.items) { if (o === it) continue; for (const f of ['font', 'color', 'sw', 'strokeColor', 'align', 'lh']) { if (it[f] === undefined || it[f] === '' || it[f] === null) delete o[f]; else o[f] = it[f]; } }
        if (q.out) touched.push(q);
      }
      let n = 0;
      for (const q of touched) { status(t('Applying style… {0}/{1}', ++n, touched.length)); await renderPage(q); }
      status(t('Style applied to {0} pages.', touched.length)); drawList(); e.target.disabled = false;
    });
    el.querySelector('.ai').addEventListener('click', async (e) => { e.target.disabled = true; await askAI(p, it); e.target.disabled = false; });
    // Style: angle, outline thickness and color; the ⌖ buttons pick the color from the page.
    const rot = el.querySelector('.rot'), sw = el.querySelector('.sw'), scolor = el.querySelector('.scolor');
    rot.value = it.rot || ''; sw.value = it.sw === undefined || it.sw === null ? '' : String(it.sw);
    scolor.value = it.strokeColor || '#ffffff'; scolor.classList.toggle('unset', !it.strokeColor);
    rot.addEventListener('change', () => { snap(p); it.rot = Number(rot.value) || 0; scheduleRender(p); });
    sw.addEventListener('change', () => { snap(p); if (sw.value === '') delete it.sw; else it.sw = Number(sw.value); scheduleRender(p); });
    let spicked = false;
    scolor.addEventListener('input', () => { if (!spicked) { snap(p); spicked = true; } it.strokeColor = scolor.value; scolor.classList.remove('unset'); if (!(it.sw > 0)) { it.sw = 0.22; sw.value = '0.22'; } scheduleRender(p); });
    el.querySelector('.pickc').addEventListener('click', () => { pickFor = { it, field: 'color' }; setTool('pick'); status(t('Click somewhere on the page to pick the color.')); });
    el.querySelector('.picks').addEventListener('click', () => { pickFor = { it, field: 'strokeColor' }; if (!(it.sw > 0)) it.sw = 0.22; setTool('pick'); status(t('Click somewhere on the page to pick the outline color.')); });
    el.querySelector('.one').addEventListener('click', async (e) => {
      if (S.tr === 'none' || S.tr === 'same') return status(t('To translate a single box, choose a provider as "Translator".'));
      if (!it.text.trim()) return;
      e.target.disabled = true; status(t('Translating…'));
      try { snap(p); it.tr = (await translateTexts([it.text]))[0] || ''; ta.value = it.tr; status(''); scheduleRender(p); }
      catch (err) { status(t('Could not translate: {0}', err.message)); }
      e.target.disabled = false;
    });
    el.querySelector('.auto').addEventListener('click', () => { snap(p); it.rect = it.manual ? it.box : null; it.size = 0; size.value = ''; it.color = ''; it.font = ''; font.value = ''; color.classList.add('unset'); it.rot = 0; delete it.sw; it.strokeColor = ''; it.align = ''; it.lh = 0; it.vertical = false; scheduleRender(p); setTimeout(drawOverlay, 400); });
    el.querySelector('.del').addEventListener('click', () => { snap(p); p.items.splice(k, 1); drawEditor(); scheduleRender(p); });
    root.appendChild(el);
  });
}

async function runAll() {
  stopFlag = false; $('run').disabled = true; $('stop').disabled = false;
  const todo = pages.filter((p) => p.state !== 'done');
  let k = 0;
  for (const p of todo) {
    if (stopFlag) break;
    status(t('Translating… {0}/{1}', ++k, todo.length));
    await processPage(p);
    await sleep(0);
  }
  // Try the pages that failed once more (transient OCR / network errors).
  for (const p of pages.filter((q) => q.state === 'error')) {
    if (stopFlag) break;
    status(t('Retrying failed page… {0}', p.id + 1));
    await processPage(p);
  }
  // Site watermark: short readings that repeat at the same horizontal position on at least three pages and are parts of
  // one another (the watermark is read only partly on most pages) are skipped.
  const letters = (t) => t.toUpperCase().replace(/[^\p{L}\p{N}]/gu, '');
  const within = (a, b) => { // are the letters of a inside b in order (one missed letter is allowed)
    if (a.length > b.length) [a, b] = [b, a];
    if (a.length < 3) return false;
    let j = 0, miss = 0;
    for (const ch of a) { const k = b.indexOf(ch, j); if (k < 0) { if (++miss > 1) return false; } else j = k + 1; }
    return true;
  };
  const buckets = new Map();
  for (const p of pages) for (const it of p.items) {
    if (it.manual || it.marked || it.text.length > 24) continue;
    const key = Math.round((it.box[0] + it.box[2] / 2) / 40);
    if (!buckets.has(key)) buckets.set(key, []);
    buckets.get(key).push([p, it, letters(it.text)]);
  }
  // Short text on art that looks like a site name (…TOON, …SCANS, …COMICS) counts as a watermark even on a single page.
  const SITE = /toon|scans?\b|comics?\b|manhwa|manhua|\bmanga\b/i;
  const siteLetters = [];
  for (const p of pages) for (const it of p.items) {
    if (it.manual || it.marked || it.text.length > 30 || it.text.trim().split(/\s+/).length > 4 || !SITE.test(it.text)) continue;
    siteLetters.push(letters(it.text));
    if (!it.skip) { it.skip = true; p.dirty = true; }
  }
  // Incompletely read forms of the same watermark ("TOO …") are skipped too.
  for (const p of pages) for (const it of p.items) {
    if (it.skip || it.manual || it.marked || it.text.length > 30) continue;
    const t = letters(it.text);
    if (t.length >= 4 && siteLetters.some((u) => u !== t && within(t, u) && t.length >= u.length * 0.6)) { it.skip = true; p.dirty = true; }
  }
  for (const group of buckets.values()) for (const [p, it, t] of group) {
    // On art: readings that are parts of one another are a watermark if they repeat on three pages.
    // Inside a bubble: so that a real line is not skipped, only if identical and long enough text repeats on four pages.
    const art = it.kind !== 'bubble';
    const like = group.filter(([, , u]) => u === t || (art && within(t, u)));
    const need = art ? 2 : 4; // on art, repeating on two pages is enough (short chapters)
    if ((art || t.length >= 6) && new Set(like.map(([q]) => q)).size >= need && !it.skip) { it.skip = true; p.dirty = true; }
  }
  for (const p of pages.filter((q) => q.dirty)) { p.dirty = false; await renderPage(p); }
  drawList();
  const bad = pages.filter((p) => p.state === 'error').length;
  status(stopFlag ? t('Stopped.') : bad ? t('Done; {0} pages have errors (click the page).', bad) : S.tr === 'none' ? t('Reading done. Get the texts with "Export texts".') : t('Done.'));
  $('run').disabled = false; $('stop').disabled = true;
}
async function saveAll() {
  if (!pages.length) return '';
  let dir = '', done = 0, failed = '';
  const one = async (p, i) => {
    let blob = p.out;
    if (!blob) { // an untranslated page is written as JPEG too
      const bmp = await createImageBitmap(p.orig), c = makeCanvas(p.w, p.h);
      c.getContext('2d').drawImage(bmp, 0, 0); bmp.close(); blob = await toBlob(c, 'image/jpeg', 0.93);
    }
    const r = await fetch(`/api/save?project=${encodeURIComponent(S.project)}&name=${num(i)}.jpg`, { method: 'POST', body: blob });
    const j = await r.json();
    if (!r.ok) failed = j.error; else dir = j.dir;
    status(t('Saving… {0}/{1}', ++done, pages.length));
  };
  // Four pages are written at the same time.
  const todo = pages.map((p, i) => [p, i]);
  await Promise.all([0, 1, 2, 3].map(async () => { for (let job; (job = todo.shift());) await one(...job); }));
  status(failed ? t('Could not save: {0}', t(failed)) : t('Saved: {0}', dir));
  return failed ? '' : dir;
}
// Builds a zip (uncompressed) in the browser: in server mode the CBZ is downloaded directly.
const CRC = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
const crc32 = (u8) => { let c = 0xffffffff; for (let i = 0; i < u8.length; i++) c = CRC[(c ^ u8[i]) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
function zipBlob(files) { // [{name, data: Uint8Array}]
  const enc = new TextEncoder(), parts = [], central = [];
  let offset = 0;
  for (const f of files) {
    const name = enc.encode(f.name), crc = crc32(f.data), n = f.data.length;
    const head = new DataView(new ArrayBuffer(30));
    head.setUint32(0, 0x04034b50, true); head.setUint16(4, 20, true); head.setUint16(6, 0x0800, true);
    head.setUint32(10, 0x00210000, true); head.setUint32(14, crc, true); head.setUint32(18, n, true); head.setUint32(22, n, true); head.setUint16(26, name.length, true);
    const cen = new DataView(new ArrayBuffer(46));
    cen.setUint32(0, 0x02014b50, true); cen.setUint16(4, 20, true); cen.setUint16(6, 20, true); cen.setUint16(8, 0x0800, true);
    cen.setUint32(12, 0x00210000, true); cen.setUint32(16, crc, true); cen.setUint32(20, n, true); cen.setUint32(24, n, true); cen.setUint16(28, name.length, true); cen.setUint32(42, offset, true);
    parts.push(head, name, f.data); central.push(cen, name);
    offset += 30 + name.length + n;
  }
  const size = central.reduce((a, c) => a + c.byteLength, 0), end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true); end.setUint16(8, files.length, true); end.setUint16(10, files.length, true); end.setUint32(12, size, true); end.setUint32(16, offset, true);
  return new Blob([...parts, ...central, end], { type: 'application/vnd.comicbook+zip' });
}
// The translated (or, failing that, original) version of the page, in the requested format.
// The clean version of the page: old text erased, translation not printed (PNG). For a page with no boxes and no brush operations the original page is returned.
async function cleanBlob(p) {
  if (!p.items.length && !p.erases.length) return p.orig;
  await renderPage(p); // if the cached clean background is up to date, nothing is erased again
  return p.clean ? p.clean.blob : p.orig;
}
async function pageBlob(p, type) {
  if (type === 'image/jpeg' && p.out) return p.out;
  if (type === 'image/png' && !p.out) return p.orig;
  const bmp = await createImageBitmap(p.out || p.orig), c = makeCanvas(p.w, p.h);
  c.getContext('2d').drawImage(bmp, 0, 0); bmp.close();
  return toBlob(c, type, 0.93);
}
function saveBlob(blob, name) {
  const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name; a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 60000);
}
// PDF: each page is a single image with the JPEG embedded as is (no recompression).
async function pdfBlob() {
  const enc = new TextEncoder(), parts = [], offsets = [];
  let pos = 0;
  const push = (x) => { const u = typeof x === 'string' ? enc.encode(x) : x; parts.push(u); pos += u.length; };
  const obj = (n, body, stream) => { offsets[n] = pos; push(`${n} 0 obj\n${body}\n`); if (stream) { push('stream\n'); push(stream); push('\nendstream\n'); } push('endobj\n'); };
  push('%PDF-1.4\n');
  const kids = [];
  for (const [i, p] of pages.entries()) {
    status(t('Preparing PDF… {0}/{1}', i + 1, pages.length));
    const jpg = new Uint8Array(await (await pageBlob(p, 'image/jpeg')).arrayBuffer());
    const P = 3 + 3 * i, C = P + 1, I = P + 2, W = +(p.w * 0.75).toFixed(2), H = +(p.h * 0.75).toFixed(2); // 96 dpi → points
    kids.push(`${P} 0 R`);
    obj(P, `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${W} ${H}] /Resources << /XObject << /Im0 ${I} 0 R >> >> /Contents ${C} 0 R >>`);
    const content = enc.encode(`q ${W} 0 0 ${H} 0 0 cm /Im0 Do Q`);
    obj(C, `<< /Length ${content.length} >>`, content);
    obj(I, `<< /Type /XObject /Subtype /Image /Width ${p.w} /Height ${p.h} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${jpg.length} >>`, jpg);
  }
  obj(1, '<< /Type /Catalog /Pages 2 0 R >>');
  obj(2, `<< /Type /Pages /Count ${pages.length} /Kids [${kids.join(' ')}] >>`);
  const count = 3 + 3 * pages.length, xref = pos;
  let table = `xref\n0 ${count}\n0000000000 65535 f \n`;
  for (let n = 1; n < count; n++) table += String(offsets[n]).padStart(10, '0') + ' 00000 n \n';
  push(table + `trailer\n<< /Size ${count} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`);
  return new Blob(parts, { type: 'application/pdf' });
}
// Download: cbz | zip-jpg | zip-png | pdf
async function downloadAs(kind) {
  if (!pages.length) return status(t('Load a chapter first.'));
  const base = S.project || 'chapter';
  if (kind === 'pdf') { saveBlob(await pdfBlob(), base + '.pdf'); return status(t('PDF downloaded ({0} pages).', pages.length)); }
  const clean = kind === 'zip-clean', png = kind === 'zip-png' || clean, files = [];
  for (const [i, p] of pages.entries()) {
    status(t('Preparing download… {0}/{1}', i + 1, pages.length));
    const blob = clean ? await cleanBlob(p) : await pageBlob(p, png ? 'image/png' : 'image/jpeg');
    files.push({ name: num(i) + (png ? '.png' : '.jpg'), data: new Uint8Array(await blob.arrayBuffer()) });
  }
  saveBlob(zipBlob(files), base + (clean ? '-clean' : '') + (kind === 'cbz' ? '.cbz' : '.zip'));
  status(t('{0} downloaded ({1} pages).', kind === 'cbz' ? 'CBZ' : 'ZIP', files.length));
}
const downloadCbz = () => downloadAs('cbz');
async function saveCbz() {
  if (publicMode) return downloadCbz();
  if (!(await saveAll())) return;
  const r = await fetch('/api/cbz?project=' + encodeURIComponent(S.project), { method: 'POST' }), j = await r.json();
  status(r.ok ? t('CBZ written ({0} pages): {1}', j.pages, j.file) : t('Could not write the CBZ: {0}', t(j.error)));
}

/* ---------- Manual translation: export the texts as JSON, import the filled-in version ---------- */
// The id has the form "page.order" (e.g. "12.2"). Boxes must not be deleted/added after exporting.
function exportTexts(onlyEmpty) {
  const rows = [];
  pages.forEach((p, i) => p.items.forEach((it, k) => {
    if (it.skip || it.manual || (onlyEmpty && it.tr.trim())) return;
    rows.push({ id: `${i + 1}.${k + 1}`, text: sentenceCase(it.text), tr: it.tr });
  }));
  return rows;
}
const AI_PROMPT = () => `Below are the lines of a comic, given as JSON. Translate the "text" value of each row into natural, fluent ${dstName()} and write it into the "tr" field of the same row. Do not change the "id" and "text" fields, and do not add or remove rows. Keep each speaker's tone and translate names consistently. The texts were read with OCR: correct OCR mistakes (wrong letters, missing or merged words) from context as you translate. For texts whose meaning cannot be recovered reliably, do not invent a meaning; leave the "tr" field of that row empty. Write the translation as plain text: do not wrap sound effects or emphasis in asterisks (*), underscores or any other markup. Return JSON only.\n\n`;
function openExport() {
  if (!pages.some((p) => p.items.length)) return status(t('Have the pages read first ("Translate all").'));
  const fill = () => { $('ioText').value = ($('ioPrompt').checked ? AI_PROMPT() : '') + JSON.stringify(exportTexts($('ioEmpty').checked), null, 1); };
  $('ioTitle').textContent = t('Export texts');
  $('ioExport').hidden = false; $('ioApply').hidden = true; $('ioHint').textContent = t('Copy it and give it to an AI or a translator; load the filled-in JSON back with "Import translations".');
  $('ioPrompt').onchange = $('ioEmpty').onchange = fill; fill();
  $('io').showModal();
}
function openImport() {
  $('ioTitle').textContent = t('Import translations');
  $('ioExport').hidden = true; $('ioApply').hidden = false; $('ioText').value = '';
  $('ioHint').textContent = t('Paste the filled-in JSON here (explanatory text before or after it is not a problem).');
  $('io').showModal(); $('ioText').focus();
}
async function applyImport() {
  let data;
  try { data = parseJSON($('ioText').value); } catch (e) { return ($('ioHint').textContent = t('Could not read the JSON: {0}', e.message)); }
  // The pasted JSON is untrusted (it comes from a chat window or a file): anything that is not a row object is dropped.
  const list = Array.isArray(data) ? data : (Array.isArray(data.rows) ? data.rows : Array.isArray(data.satirlar) ? data.satirlar : Object.entries(data).map(([id, tr]) => ({ id, tr })));
  const rows = list.filter((r) => r && typeof r === 'object' && !Array.isArray(r));
  // The ids ("page.order") depend on the order at export time. If the row also has the source text and the text of the box
  // with that id does not match (a box was added/deleted, the chapter was read again), a box with the same text is looked up.
  const norm = (t) => sentenceCase(String(t || '')).toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
  const index = new Map();
  pages.forEach((p, pi) => p.items.forEach((it) => { const key = norm(it.text); if (!key) return; if (!index.has(key)) index.set(key, []); index.get(key).push([pi, it]); }));
  const touched = new Set(), used = new Set(); let n = 0, missing = 0, moved = 0, unsure = 0;
  const apply = (pi, it, tr) => { used.add(it); if (!touched.has(pages[pi])) snap(pages[pi]); it.tr = plainTr(tr); touched.add(pages[pi]); n++; };
  const todo = [];
  // Pass 1: boxes whose text matches (first at its own id, otherwise the box with the same text on the nearest page).
  for (const r of rows) {
    const tr = r.tr ?? r.ceviri ?? r.translation;
    if (typeof tr !== 'string' || !tr.trim()) continue;
    const m = /^(\d+)\.(\d+)$/.exec(String(r.id ?? '').trim());
    const pi = m ? m[1] - 1 : -1, at = m && pages[pi] ? pages[pi].items[m[2] - 1] : null;
    const key = r.text != null ? norm(r.text) : '';
    if (!key) { todo.push([pi, at, tr, false]); continue; }            // no source text in the row: id only
    if (at && !used.has(at) && norm(at.text) === key) { apply(pi, at, tr); continue; }
    const pick = (index.get(key) || []).filter(([, c]) => !used.has(c)).sort((a, b2) => Math.abs(a[0] - pi) - Math.abs(b2[0] - pi))[0];
    if (pick) { apply(pick[0], pick[1], tr); moved++; } else todo.push([pi, at, tr, true]);
  }
  // Pass 2: rows whose text matches no box. If the box at its id is still free (its source text may have been corrected
  // by hand) it is applied there; if another row took that box, the row's box was deleted and it is skipped.
  for (const [pi, at, tr, hadText] of todo) {
    if (!at || used.has(at)) { missing++; continue; }
    apply(pi, at, tr); if (hadText) unsure++;
  }
  $('io').close();
  let k = 0;
  for (const p of touched) { status(t('Drawing… {0}/{1}', ++k, touched.size)); await renderPage(p); p.state = 'done'; drawList(); }
  status(t('{0} translations applied', n) + (moved ? t('; {0} rows were matched by their text because their id had shifted', moved) : '') + (unsure ? t('; the text of {0} rows did not match, they were applied by id (check them)', unsure) : '') + (missing ? t('; {0} rows did not match', missing) : '') + '.');
  if (selected) drawEditor();
}

function setOrig(v) { showOrig = v; $('toggle').textContent = v ? t('Show translation') : t('Show original'); drawList(); }

syncForm(); bindForm();
fetch('/api/keys').then((r) => r.json()).then((j) => { haveKeys = new Set(j.ids); syncForm(); });
$('loadDir').onclick = loadDir;
// When the picker closes, keep the spinner going while the browser prepares the files (can take long in iCloud).
for (const id of ['files', 'dirFiles']) $(id).addEventListener('cancel', () => status(''));
$('pick').onclick = () => { status(t('Waiting for the selected files…')); $('files').click(); };
$('files').onchange = (e) => loadFiles(e.target.files);
$('pickDir').onclick = () => { status(t('Reading the selected folder… (can take a while for large folders or folders in iCloud)')); $('dirFiles').click(); };
$('dirFiles').onchange = (e) => loadFiles(e.target.files);
$('chapter').onchange = (e) => loadChapter(decodeURIComponent(e.target.value));
$('runChapters').onclick = runChapters;
// Reading mode: the panels are hidden, the pages flow one under another without a break. Shortcut: R, exit: Esc.
const setReading = (v) => { document.body.classList.toggle('reading', v); if (v) { selected = null; drawList(); drawEditor(); } };
$('read').onclick = () => setReading(true);
$('readExit').onclick = () => setReading(false);
$('fetchModels').onclick = () => fetchModels(S.baseUrl, 'models');
$('fetchTrModels').onclick = () => fetchModels(S.tr, 'trModels');
$('run').onclick = runAll;
$('exportBtn').onclick = openExport;
$('importBtn').onclick = openImport;
$('ioApply').onclick = applyImport;
$('ioClose').onclick = () => $('io').close();
$('ioCopy').onclick = async () => { await navigator.clipboard.writeText($('ioText').value).catch(() => { $('ioText').select(); document.execCommand('copy'); }); $('ioHint').textContent = t('Copied to the clipboard.'); };
$('ioSave').onclick = () => { const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([$('ioText').value], { type: 'application/json' })); a.download = S.project + '-texts.json'; a.click(); };
$('stop').onclick = () => { stopFlag = true; };
$('save').onclick = saveAll;
$('dl').onclick = () => downloadAs($('dlKind').value);
$('openProj').onclick = () => $('projects').value && openProject(decodeURIComponent($('projects').value));
$('delProj').onclick = async () => { const n = decodeURIComponent($('projects').value || ''); if (n && confirm(t('Delete the project "{0}"? (pages saved to the output folder are kept)', n))) { await fetch('/api/project/delete?project=' + encodeURIComponent(n), { method: 'POST' }); if (projectName === n) projectName = ''; refreshProjects(); } };
// In server mode the folder path and the macOS OCR options are hidden, the exit button is shown.
fetch('/api/info').then((r) => r.json()).then((info) => {
  if (info.public || !info.mac) { const o = $('reader').querySelector('option[value=vision]'); if (o) o.remove(); if (S.reader === 'vision') { S.reader = 'local'; persist(); syncForm(); } }
}).catch(() => {});
fetch('/api/info').then((r) => r.json()).then((info) => { if (!info.public) refreshProjects(); }).catch(() => {});
$('toggle').onclick = () => setOrig(!showOrig);
$('editClose').onclick = () => { selected = null; drawList(); drawEditor(); };
// Working page by page: go to the previous / next page (left / right arrow on the keyboard).
function stepPage(d) {
  if (!pages.length) return;
  const i = Math.max(0, Math.min(pages.length - 1, (selected ? pages.indexOf(selected) : -1) + d));
  if (pages[i] === selected) return;
  selected = pages[i]; setTool('move'); drawList(); drawEditor();
  const el = $('pages').children[i]; if (el) el.scrollIntoView({ block: 'start', behavior: 'smooth' });
}
$('prevPage').onclick = () => stepPage(-1);
$('nextPage').onclick = () => stepPage(1);
$('redraw').onclick = async () => { if (selected) { selected.clean = null; await renderPage(selected); drawList(); drawOverlay(); } };
for (const b of document.querySelectorAll('#tools button[data-tool]')) b.onclick = () => setTool(b.dataset.tool);
$('pickBrush').onclick = () => { pickFor = { brush: true, back: 'paint' }; setTool('pick'); status(t('Click somewhere on the page to pick the brush color.')); };
function setZoom(z) {
  zoom = z ? Math.max(0.2, Math.min(4, z)) : 0;
  $('pages').classList.toggle('zoomed', !!zoom);
  $('zoomLabel').textContent = zoom ? Math.round(zoom * 100) + '%' : t('fit');
  drawList(); drawOverlay();
}
const currentScale = () => { const el = $('pages').firstElementChild; return el && pages[0] ? el.firstChild.clientWidth / pages[0].w : 1; };
$('zoomIn').onclick = () => setZoom((zoom || currentScale()) * 1.25);
$('zoomOut').onclick = () => setZoom((zoom || currentScale()) / 1.25);
$('zoomFit').onclick = () => setZoom(0);
$('main').addEventListener('wheel', (e) => { if (!(e.ctrlKey || e.metaKey) || !pages.length) return; e.preventDefault(); setZoom((zoom || currentScale()) * (e.deltaY < 0 ? 1.1 : 1 / 1.1)); }, { passive: false });
$('undoBtn').onclick = undo;
// Page buttons: rescan (read + translate), retranslate (translation only), reset page (back to its original state).
// Opens the clean (text-free) version of the selected page in a new tab; it can be saved from there.
$('openClean').onclick = async () => {
  const p = selected; if (!p) return;
  const tab = window.open('', '_blank'); // must open at click time, otherwise the browser blocks it
  status(t('Preparing the clean page…'));
  const url = URL.createObjectURL(await cleanBlob(p));
  status('');
  if (tab) tab.location.href = url; else { const a = document.createElement('a'); a.href = url; a.download = `${S.project || 'chapter'}-${num(pages.indexOf(p))}-temiz.png`; a.click(); status(t('The new tab was blocked; the clean page was downloaded as a file.')); }
};
$('rescan').onclick = async () => {
  const p = selected; if (!p || p.state === 'busy') return;
  snap(p); p.erases = []; p.clean = null;
  status(t('Rescanning the page…')); await processPage(p);
  status(p.state === 'error' ? t('Could not scan: {0}', p.error) : ''); drawOverlay();
};
$('retranslate').onclick = async () => {
  const p = selected; if (!p) return;
  if (S.tr === 'none' || S.tr === 'same') return status(t('To retranslate, choose a provider as "Translator".'));
  const list = p.items.filter((it) => !it.manual && it.text.trim() && !isMarkedText(it.text));
  if (!list.length) return status(t('There is no text to translate on this page.'));
  try {
    status(t('Retranslating…')); snap(p);
    const tr = await translateTexts(list.map((it) => it.text), { fresh: true });
    list.forEach((it, k) => { it.tr = tr[k] || ''; });
    status(''); drawEditor(); scheduleRender(p); saveState();
  } catch (e) { status(t('Could not translate: {0}', e.message)); }
};
$('wipePage').onclick = async () => {
  const p = selected; if (!p || p.state === 'busy') return;
  snap(p); p.items = []; p.erases = []; p.clean = null;
  await renderPage(p); drawList(); drawEditor(); drawOverlay(); saveState(); status(t('Page reset. You can go back with Undo.'));
};
// Clean only: pages are read, the old text is erased and the boxes are left empty; the user writes the text themselves.
$('runClean').onclick = async () => {
  if (!pages.length) return status(t('Load a chapter first.'));
  if ($('run').disabled) return;
  const done = pages.filter((p) => p.state === 'done' && p.items.some((it) => !it.manual && it.tr.trim()));
  if (done.length && !confirm(t('{0} pages have translations. Remove the translations and leave the boxes empty? (You can go back with "Undo" on each page.)', done.length))) return;
  S.cleanEmpty = true; $('cleanEmpty').checked = true; persist();
  for (const p of done) { snap(p); p.items.forEach((it) => { if (!it.manual) it.tr = ''; }); p.clean = null; }
  noTranslate = true;
  try {
    await runAll(); // pages not read yet: read + erase
    for (const [i, p] of done.entries()) { status(t('Cleaning pages… {0}/{1}', i + 1, done.length)); await renderPage(p); }
  } finally { noTranslate = false; }
  drawList(); if (selected) { drawEditor(); drawOverlay(); } saveState();
  status(t('Pages cleaned. Click a page and type your own text into the translation field of the boxes.'));
};
$('dlClean').onclick = () => downloadAs('zip-clean');
// On a phone the left panel is a drawer that opens and closes.
$('sideToggle').onclick = () => document.body.classList.toggle('side-open');
$('sideClose').onclick = () => document.body.classList.remove('side-open');
if (matchMedia('(max-width: 760px)').matches) document.body.classList.add('side-open');
$('rerunAll').onclick = async () => {
  if (!pages.length || $('run').disabled) return;
  if (!confirm(t('All pages will be read and translated from scratch; the current boxes and edits will be lost. Continue?'))) return;
  for (const p of pages) { snap(p); p.items = []; p.erases = []; p.clean = null; p.state = 'new'; }
  await runAll();
};
document.addEventListener('keydown', (e) => {
  if (/INPUT|TEXTAREA|SELECT/.test(e.target.tagName) || $('io').open) return;
  if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'z') { e.preventDefault(); return undo(); }
  const k = e.key.toLowerCase();
  if (k === 'o') setOrig(!showOrig);
  else if (k === 'r' && pages.length) setReading(!document.body.classList.contains('reading'));
  else if (e.key === 'Escape') setReading(false);
  else if (selected && !document.body.classList.contains('reading') && (e.key === 'ArrowLeft' || e.key === 'ArrowRight')) { e.preventDefault(); stepPage(e.key === 'ArrowLeft' ? -1 : 1); }
});
const main = $('main');
main.addEventListener('dragover', (e) => { e.preventDefault(); main.classList.add('drag'); });
main.addEventListener('dragleave', () => main.classList.remove('drag'));
main.addEventListener('drop', async (e) => { e.preventDefault(); main.classList.remove('drag'); status(t('Reading dropped files…')); loadFiles(await filesFromDrop(e.dataTransfer)); });
