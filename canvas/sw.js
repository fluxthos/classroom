// canvas/sw.js — offline shell for the lesson board (pizarra-webview-shell D6, AC20–AC24). Same pattern as probe/sw.js: the shell is
// precached on install; same-origin GETs are served network-first and cached, so a start with no network still opens the board.
//
// CACHE is `pizarra-` + the first 8 hex of the content fingerprint of SHELL (tools/canvas-sw-fingerprint.js). Change a file that SHELL
// lists, run `node tools/canvas-sw-fingerprint.js --write`, commit: a new name drops the old shell on activate (AC22). The test suite
// fails when the stamped name is not the fingerprint of the files below. Do not edit the name by hand.
const CACHE = 'pizarra-a2838a9a';

// Everything index.html loads: page, scripts, the pdf.js viewer and its worker, the design-system entry point and what its CSS pulls in
// (tokens, components, fonts, icons). tests/canvas-sw.test.js derives the required set from index.html and the CSS, so a new @import,
// font or icon that is missing here fails a test. Not listed on purpose: sw.js itself, shell-bridge.contract.json (the page never
// fetches it), icon-512.png (the launcher icon).
const SHELL = [
  './', 'index.html', 'styles.css', 'canvas-core.js', 'app.js',
  'vendor/pdfjs/pdf.min.js', 'vendor/pdfjs/pdf.worker.min.js',
  '../design-system/styles.css',
  ...['fonts', 'colors', 'typography', 'spacing', 'radii', 'elevation', 'roles', 'icons', 'base'].map((n) => `../design-system/tokens/${n}.css`),
  ...['primitives', 'forms', 'feedback', 'navigation', 'board', 'course'].map((n) => `../design-system/components/${n}.css`),
  ...['FiraSans-400-italic', 'FiraSans-400', 'FiraSans-500', 'FiraSans-700', 'PatrickHand-400'].map((n) => `../design-system/assets/fonts/${n}.woff2`),
  ...[
    'pen', 'eraser', 'brush-cleaning', 'mouse-pointer-2', 'type', 'zoom-in', 'zoom-out', 'maximize', 'image', 'file-text', 'link', 'undo-2',
    'redo-2', 'rotate-cw', 'save', 'folder-open', 'ellipsis-vertical', 'chevron-left', 'chevron-right', 'chevron-down', 'x', 'check', 'plus',
    'search', 'bell', 'settings', 'book-open', 'users', 'clipboard-list', 'megaphone', 'calendar', 'clock', 'circle-check', 'circle-alert', 'info',
    'triangle-alert', 'external-link', 'trash-2', 'play', 'volume-2', 'grip-vertical', 'menu', 'house', 'graduation-cap', 'hand', 'sticky-note',
    'layout-grid', 'paperclip', 'message-square', 'download', 'upload', 'star', 'eye', 'lock', 'minus', 'file-up', 'arrow-left', 'arrow-right',
    'circle', 'hexagon'
  ].map((n) => `../design-system/assets/icons/${n}.svg`)
];

// reload: the precache must hold what is on the server now, not a copy the HTTP cache may keep for up to 10 minutes (GitHub Pages).
// allSettled: one missing file must not leave the board without a service worker (the test suite makes a missing entry a failure instead).
self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE)
      .then((cache) => Promise.allSettled(SHELL.map((u) => cache.add(new Request(new URL(u, self.location.href).href, { cache: 'reload' })))))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  // Only this app's older shells go. The origin is shared (fluxthos.github.io): other apps' caches, the probe's included, stay.
  event.waitUntil(
    caches.keys().then((keys) => Promise.all(keys.filter((k) => k.startsWith('pizarra-') && k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim())
  );
});

// Network-first, so a deploy shows up on the next online start; `no-cache` makes the network leg revalidate with the server instead of
// accepting Pages' 10-minute HTTP cache (AC22). A failed fetch falls back to the cached copy. Cross-origin requests (web cards, links)
// and non-GET requests are not touched.
self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET' || new URL(req.url).origin !== self.location.origin) return;
  event.respondWith(
    fetch(req, { cache: 'no-cache' })
      .then((res) => {
        if (res && res.ok) { const copy = res.clone(); caches.open(CACHE).then((c) => c.put(req, copy)).catch(() => {}); }
        return res;
      })
      .catch(() => caches.match(req, { ignoreSearch: true }))
  );
});
