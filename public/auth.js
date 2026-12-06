// Session token. The local server accepts /api/ requests only with a secret that it stores in a file readable by
// the user who started it (see server.js). The launcher opens the app at  http://localhost:<port>/#token=<secret>;
// the part after # never leaves the browser. It is kept in this origin's storage and added to every request to the
// app's own API. Other pages, other ports of localhost and other user accounts cannot read it.
(function () {
  'use strict';
  const KEY = 'ahdcomic.token';
  let token = '';
  // Takes the token from the address (if it is there), stores it and removes it from the address bar and history.
  function take() {
    const m = /(?:^#|&)token=([A-Za-z0-9_-]{43})(?:&|$)/.exec(location.hash);
    if (!m) return false;
    token = m[1];
    try { localStorage.setItem(KEY, token); } catch (e) { /* storage unavailable: the token lives for this page only */ }
    history.replaceState(null, '', location.pathname + location.search);
    return true;
  }
  if (!take()) { try { token = localStorage.getItem(KEY) || ''; } catch (e) { token = ''; } }
  // The address with the token was opened in a tab that already shows the app: start again with the token.
  addEventListener('hashchange', () => { if (take()) location.reload(); });

  let told = false;
  function notice() {
    if (told) return; told = true;
    const tr = window.t || ((x) => x);
    const box = document.createElement('div');
    box.id = 'authNotice'; box.setAttribute('role', 'alert');
    box.textContent = tr('This browser is not linked to the running AhdComic. Open the address printed in the terminal when it started (it ends with #token=…), or start it with the launcher.');
    document.body.prepend(box);
  }

  const real = window.fetch.bind(window);
  window.fetch = function (input, init) {
    let own = false;
    try { const u = new URL(typeof input === 'string' ? input : input.url, location.href); own = u.origin === location.origin && u.pathname.startsWith('/api/'); } catch (e) { own = false; }
    if (!own) return real(input, init);
    const headers = new Headers((init && init.headers) || {});
    headers.set('x-ahd-token', token);
    return real(input, Object.assign({}, init, { headers })).then((r) => { if (r.status === 401) notice(); return r; });
  };
  if (!token) addEventListener('DOMContentLoaded', notice);
})();
