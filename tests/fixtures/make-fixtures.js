// Synthetic test pages for AhdComic. Everything here is drawn by this script: simple original stick figures, panel
// frames, speech bubbles and sentences written for the tests. No page of any published comic is used.
//
// Run it in the browser on the running app (developer console, or the test harness):
//     const pages = await makeFixtures();   // -> [{ name, blob, expect: [strings that OCR should find] }]
// The PNG files next to this script were produced by it and saved through the app's own /api/save endpoint.
/* eslint-disable no-unused-vars */
async function makeFixtures() {
  const SANS = '"Comic Sans MS", "Chalkboard SE", "Helvetica Neue", Arial, sans-serif';
  const KO = '"Apple SD Gothic Neo", "Malgun Gothic", "Noto Sans KR", sans-serif';
  const JA = '"Hiragino Sans", "Hiragino Kaku Gothic ProN", "Yu Gothic", "Noto Sans JP", sans-serif';
  const ZH = '"PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", "Noto Sans SC", sans-serif';

  const canvas = (w, h) => { const c = document.createElement('canvas'); c.width = w; c.height = h; const g = c.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, w, h); return [c, g]; };
  const panel = (g, x, y, w, h, fill = '#f4f4f4') => { g.fillStyle = fill; g.fillRect(x, y, w, h); g.lineWidth = 5; g.strokeStyle = '#111'; g.strokeRect(x, y, w, h); };
  // An original stick figure: head, body, arms, legs and a simple face.
  const figure = (g, x, y, s = 1, hair = false) => {
    g.save(); g.translate(x, y); g.scale(s, s); g.lineWidth = 5; g.strokeStyle = '#111'; g.fillStyle = '#fff'; g.lineCap = 'round';
    g.beginPath(); g.arc(0, 0, 34, 0, 7); g.fill(); g.stroke();
    if (hair) { g.beginPath(); g.moveTo(-34, -6); g.quadraticCurveTo(0, -70, 34, -6); g.stroke(); }
    g.fillStyle = '#111'; g.beginPath(); g.arc(-12, -4, 4, 0, 7); g.arc(12, -4, 4, 0, 7); g.fill();
    g.beginPath(); g.arc(0, 8, 12, 0.15 * Math.PI, 0.85 * Math.PI); g.stroke();
    g.beginPath(); g.moveTo(0, 34); g.lineTo(0, 130); g.moveTo(-50, 70); g.lineTo(0, 56); g.lineTo(50, 78); g.moveTo(0, 130); g.lineTo(-34, 200); g.moveTo(0, 130); g.lineTo(34, 200); g.stroke();
    g.restore();
  };
  const hatch = (g, x, y, w, h, step = 14) => { g.save(); g.beginPath(); g.rect(x, y, w, h); g.clip(); g.strokeStyle = '#9a9a9a'; g.lineWidth = 2; for (let i = -h; i < w; i += step) { g.beginPath(); g.moveTo(x + i, y); g.lineTo(x + i + h, y + h); g.stroke(); } g.restore(); };
  // A speech bubble with horizontal text (lines given explicitly).
  const bubble = (g, cx, cy, rx, ry, lines, font, size, opts = {}) => {
    g.save(); g.fillStyle = opts.fill || '#fff'; g.strokeStyle = '#111'; g.lineWidth = 4;
    g.beginPath(); if (opts.box) g.rect(cx - rx, cy - ry, 2 * rx, 2 * ry); else g.ellipse(cx, cy, rx, ry, 0, 0, 7); g.fill(); g.stroke();
    g.fillStyle = opts.color || '#111'; g.font = `${opts.weight || 'bold'} ${size}px ${font}`; g.textAlign = 'center'; g.textBaseline = 'middle';
    const lh = size * 1.25; lines.forEach((t, i) => g.fillText(t, cx, cy + (i - (lines.length - 1) / 2) * lh)); g.restore();
  };
  // A bubble with vertical text: columns from right to left, characters from top to bottom.
  const vbubble = (g, cx, cy, rx, ry, cols, font, size) => {
    g.save(); g.fillStyle = '#fff'; g.strokeStyle = '#111'; g.lineWidth = 4; g.beginPath(); g.ellipse(cx, cy, rx, ry, 0, 0, 7); g.fill(); g.stroke();
    g.fillStyle = '#111'; g.font = `bold ${size}px ${font}`; g.textAlign = 'center'; g.textBaseline = 'middle';
    const cw = size * 1.35; cols.forEach((col, k) => { const x = cx + ((cols.length - 1) / 2 - k) * cw; [...col].forEach((ch, i) => g.fillText(ch, x, cy + (i - (col.length - 1) / 2) * size * 1.08)); }); g.restore();
  };
  const tilted = (g, x, y, deg, text, font, size, color = '#111', stroke = '') => {
    g.save(); g.translate(x, y); g.rotate(deg * Math.PI / 180); g.font = `bold ${size}px ${font}`; g.textAlign = 'center'; g.textBaseline = 'middle';
    if (stroke) { g.lineWidth = size * 0.16; g.strokeStyle = stroke; g.lineJoin = 'round'; g.strokeText(text, 0, 0); }
    g.fillStyle = color; g.fillText(text, 0, 0); g.restore();
  };
  const blob = (c) => new Promise((ok) => c.toBlob(ok, 'image/png'));
  const out = [];

  { // 1 — Latin script, ordinary page with four panels
    const [c, g] = canvas(900, 1300);
    panel(g, 30, 30, 840, 400); panel(g, 30, 460, 405, 380); panel(g, 465, 460, 405, 380); panel(g, 30, 870, 840, 400);
    figure(g, 180, 190, 1, true); figure(g, 700, 200, 1);
    bubble(g, 440, 130, 190, 72, ['GOOD MORNING!', 'DID YOU SLEEP WELL?'], SANS, 28);
    bubble(g, 660, 350, 170, 56, ['NOT REALLY...'], SANS, 28);
    figure(g, 130, 620, 0.9, true); bubble(g, 290, 560, 130, 74, ['THE TEST', 'STARTS', 'AT NINE.'], SANS, 26);
    figure(g, 770, 640, 0.9); bubble(g, 610, 560, 125, 62, ['I FORGOT', 'MY PENCIL!'], SANS, 26);
    figure(g, 450, 1020, 1.05, true); bubble(g, 220, 960, 170, 60, ['TAKE MINE.'], SANS, 30); bubble(g, 690, 1150, 165, 60, ['THANK YOU!'], SANS, 30);
    out.push({ name: '01-latin-page.png', blob: await blob(c), expect: ['GOOD MORNING', 'SLEEP WELL', 'NOT REALLY', 'STARTS', 'PENCIL', 'TAKE MINE', 'THANK YOU'] });
  }
  { // 2 — Korean
    const [c, g] = canvas(800, 1200);
    panel(g, 30, 30, 740, 540); panel(g, 30, 610, 740, 560);
    figure(g, 170, 330, 1.1, true); bubble(g, 500, 170, 200, 80, ['오늘 날씨가', '정말 좋네요.'], KO, 36);
    bubble(g, 540, 440, 180, 62, ['산책하러 갈까요?'], KO, 32);
    figure(g, 620, 880, 1.1); bubble(g, 270, 760, 200, 78, ['좋아요, 지금', '바로 나가요!'], KO, 36);
    bubble(g, 280, 1050, 170, 58, ['우산은 필요 없어요.'], KO, 28, { box: true });
    out.push({ name: '02-korean-page.png', blob: await blob(c), expect: ['날씨', '산책', '좋아요', '우산'] });
  }
  { // 3 — Japanese, vertical writing (manga style)
    const [c, g] = canvas(900, 1300);
    panel(g, 30, 30, 840, 600); panel(g, 30, 670, 840, 600);
    figure(g, 300, 330, 1.2, true); vbubble(g, 660, 250, 120, 190, ['今日はいい', '天気ですね'], JA, 40);
    vbubble(g, 130, 440, 90, 150, ['そうですね'], JA, 38);
    figure(g, 620, 960, 1.2); vbubble(g, 250, 900, 130, 200, ['一緒に公園へ', '行きましょう'], JA, 40);
    vbubble(g, 760, 1120, 80, 120, ['はい！'], JA, 40);
    out.push({ name: '03-japanese-vertical.png', blob: await blob(c), expect: ['今日', '天気', 'そうですね', '公園', '行きましょう'] });
  }
  { // 4 — Chinese, horizontal
    const [c, g] = canvas(800, 1100);
    panel(g, 30, 30, 740, 500); panel(g, 30, 570, 740, 500);
    figure(g, 180, 300, 1.1, true); bubble(g, 510, 170, 200, 76, ['今天我们去', '图书馆吧。'], ZH, 38);
    bubble(g, 540, 420, 170, 60, ['好的，几点见？'], ZH, 32);
    figure(g, 610, 830, 1.1); bubble(g, 270, 720, 190, 70, ['下午三点，', '不要迟到。'], ZH, 36);
    out.push({ name: '04-chinese-page.png', blob: await blob(c), expect: ['今天', '图书馆', '几点', '下午三点', '迟到'] });
  }
  { // 5 — Tilted text and sound effects drawn over artwork (not inside a bubble)
    const [c, g] = canvas(900, 1200);
    panel(g, 30, 30, 840, 560, '#e9e9e9'); hatch(g, 30, 30, 840, 560);
    figure(g, 450, 250, 1.2, true);
    tilted(g, 220, 150, -18, 'CRASH!', SANS, 86, '#111', '#fff'); tilted(g, 690, 440, 14, 'WHOOSH', SANS, 70, '#fff', '#111');
    panel(g, 30, 630, 840, 540); figure(g, 200, 850, 1.1);
    g.save(); g.translate(560, 800); g.rotate(-12 * Math.PI / 180); bubble(g, 0, 0, 210, 80, ['WATCH OUT FOR', 'THE LADDER!'], SANS, 30); g.restore();
    g.save(); g.translate(600, 1040); g.rotate(20 * Math.PI / 180); bubble(g, 0, 0, 180, 60, ['TOO LATE...'], SANS, 30); g.restore();
    out.push({ name: '05-tilted-and-sfx.png', blob: await blob(c), expect: ['CRASH', 'WHOOSH', 'WATCH OUT', 'LADDER', 'TOO LATE'] });
  }
  { // 6 — Long strip (webtoon layout): one tall image with scenes far apart
    const [c, g] = canvas(800, 5200);
    const grad = g.createLinearGradient(0, 0, 0, 5200); grad.addColorStop(0, '#dfe9f5'); grad.addColorStop(0.5, '#fff'); grad.addColorStop(1, '#f1e6da'); g.fillStyle = grad; g.fillRect(0, 0, 800, 5200);
    const scenes = [[300, ['THE TRAIN LEAVES', 'IN TEN MINUTES.']], [1150, ['WE CAN STILL', 'MAKE IT!']], [2050, ['RUN FASTER!']], [2950, ['I DROPPED', 'MY TICKET...']], [3850, ['HERE, I FOUND IT.']], [4750, ['WE MADE IT', 'JUST IN TIME.']]];
    scenes.forEach(([y, lines], i) => { panel(g, 60, y - 220, 680, 560, i % 2 ? '#fbfbfb' : '#f0f0f0'); figure(g, i % 2 ? 580 : 220, y + 40, 1.1, i % 2 === 0); bubble(g, i % 2 ? 300 : 510, y - 90, 200, 76, lines, SANS, 30); });
    out.push({ name: '06-long-strip.png', blob: await blob(c), expect: ['TRAIN LEAVES', 'TEN MINUTES', 'MAKE IT', 'RUN FASTER', 'TICKET', 'FOUND IT', 'JUST IN TIME'] });
  }
  return out;
}
