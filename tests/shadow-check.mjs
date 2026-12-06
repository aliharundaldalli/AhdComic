// Finds places where a local variable or parameter named `t` hides the global translator t() and t('...') is then
// called inside that scope (which would throw "t is not a function"). Heuristic brace matching; used by i18n.test.mjs.
import fs from 'node:fs';
export function shadowedCalls(file) {
  const src = fs.readFileSync(file, 'utf8'); const hits = [];
  const lineOf = (i) => src.slice(0, i).split('\n').length;
  // end of the block that starts at (or encloses) position i
  const blockEnd = (i, enclosing) => { let d = enclosing ? 1 : 0, started = enclosing; for (let k = i; k < src.length; k++) { const c = src[k]; if (c === '{') { d++; started = true; } else if (c === '}') { d--; if (started && d === 0) return k; } } return src.length; };
  const call = /(?<![\w$.])t\(\s*['"]/g;
  const check = (from, to, at) => { call.lastIndex = from; const m = call.exec(src); if (m && m.index < to) hits.push(`${file}:${lineOf(at)} hides t(); t('…') is called at line ${lineOf(m.index)}`); };
  // parameters: (t) =>, (t, x) =>, (x, t) =>, t =>, function f(t ...)
  for (const m of src.matchAll(/(?:\(([^()]*)\)|\b(t))\s*=>\s*(\{)?|function\s*\w*\s*\(([^()]*)\)\s*\{/g)) {
    const params = (m[1] ?? m[2] ?? m[4] ?? '').split(',').map((s) => s.trim().replace(/\s*=.*$/, '').replace(/^\.\.\./, ''));
    if (!params.includes('t') && !/[[{,\s]t[\]},\s]/.test(' ' + (m[1] ?? m[4] ?? '') + ' ')) continue;
    const open = m.index + m[0].length - 1;
    if (src[open] === '{') check(open, blockEnd(open, false), m.index);
    else { const eol = src.indexOf('\n', m.index + m[0].length); check(m.index + m[0].length, eol < 0 ? src.length : eol, m.index); }
  }
  // declarations: const t = …, let [l, t, r, b] = …, for (const t of …)
  for (const m of src.matchAll(/\b(?:const|let|var)\s+(?:t\b|[[{][^=;\n\]}]*\bt\b[^=;\n\]}]*[\]}])/g)) {
    // declared in a for (...) header: the scope is the loop body; otherwise the rest of the enclosing block
    const inFor = /for\s*\(\s*$/.test(src.slice(Math.max(0, m.index - 12), m.index));
    const open = inFor ? src.indexOf('{', m.index) : -1;
    check(m.index + m[0].length, inFor && open > 0 ? blockEnd(open, false) : blockEnd(m.index, true), m.index);
  }
  return hits;
}
if (process.argv[1] && process.argv[1].endsWith('shadow-check.mjs')) for (const f of process.argv.slice(2)) console.log(shadowedCalls(f).join('\n') || `${f}: none`);
