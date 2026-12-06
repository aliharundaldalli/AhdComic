// Interface language. English is the source language: every visible string in the code and in index.html is English.
// Other languages are dictionaries keyed by the exact English string (see public/lang/). The interface language is
// independent of the translation target language chosen in the "Translation" section.
//
//   t('Translating… {0}/{1}', k, n)   -> translated string with {0}, {1} filled in
//   I18N.apply(root)                  -> translates static text, title and placeholder attributes under root
//   I18N.set('tr')                    -> stores the choice and reloads
(function () {
  'use strict';
  const KEY = 'ahdcomic.ui';
  const DICTS = { tr: () => window.AHD_TR || {} };
  let lang = 'en';
  try { const saved = localStorage.getItem(KEY); if (saved && (saved === 'en' || DICTS[saved])) lang = saved; } catch (e) { /* storage unavailable: stay English */ }
  const dict = lang === 'en' ? null : DICTS[lang]();
  const fill = (s, args) => (args.length ? s.replace(/\{(\d+)\}/g, (m, i) => (args[i] !== undefined ? String(args[i]) : m)) : s);
  const norm = (s) => s.replace(/\s+/g, ' ').trim();

  function t(s, ...args) {
    if (typeof s !== 'string') return s;
    const hit = dict && Object.prototype.hasOwnProperty.call(dict, s) ? dict[s] : s;
    return fill(hit, args);
  }

  // Static markup: text nodes are matched by their whitespace-normalised content; surrounding whitespace is kept.
  function apply(root) {
    if (!dict) return;
    root = root || document;
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    const nodes = []; while (walker.nextNode()) nodes.push(walker.currentNode);
    for (const n of nodes) {
      const p = n.parentNode && n.parentNode.nodeName;
      if (p === 'SCRIPT' || p === 'STYLE' || p === 'TEXTAREA') continue;
      const key = norm(n.nodeValue); if (!key) continue;
      if (Object.prototype.hasOwnProperty.call(dict, key)) n.nodeValue = n.nodeValue.replace(n.nodeValue.trim(), dict[key]);
    }
    const scope = root.querySelectorAll ? root : document;
    for (const el of scope.querySelectorAll('[title], [placeholder], [aria-label]')) {
      for (const a of ['title', 'placeholder', 'aria-label']) {
        const v = el.getAttribute(a); if (!v) continue;
        const key = norm(v); if (Object.prototype.hasOwnProperty.call(dict, key)) el.setAttribute(a, dict[key]);
      }
    }
  }

  function set(next) {
    try { localStorage.setItem(KEY, next); } catch (e) { /* ignore */ }
    location.reload();
  }

  window.I18N = { lang, t, apply, set };
  window.t = t;
  document.documentElement.lang = lang;
  // This script is loaded at the end of <body>, so the static markup is already parsed.
  apply(document);
  const sel = document.getElementById('uiLang');
  if (sel) { sel.value = lang; sel.addEventListener('change', () => set(sel.value)); }
})();
