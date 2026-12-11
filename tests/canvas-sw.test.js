// tests/canvas-sw.test.js — pizarra-webview-shell AC20 (SW pattern), AC22 (cache name follows the files), AC24 (every SHELL entry exists).
// Spec: .tlk/features/2026-12-11-pizarra-webview-shell/spec.md (D6); plan: tech-plan.md (DR-4, §6 service worker).
// Red-first: canvas/sw.js and tools/canvas-sw-fingerprint.js are not written yet.
// sw.js is run in a vm sandbox with a fake CacheStorage and fetch; nothing here needs a browser. Registration in a real browser
// and the airplane-mode cold start (AC21) are field / E2E checks, see the tech plan.
const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');

const ROOT = path.join(__dirname, '..');
const SW_PATH = path.join(ROOT, 'canvas', 'sw.js');
const FP_PATH = path.join(ROOT, 'tools', 'canvas-sw-fingerprint.js');
const ORIGIN = 'https://fluxthos.github.io';
const SW_URL = `${ORIGIN}/classroom/canvas/sw.js`;
const PAGE_URL = `${ORIGIN}/classroom/canvas/`;

// URL on the published site -> path in the repo (the site serves the repo root under /classroom/).
function repoPath(url) {
  const u = new URL(url);
  assert.equal(u.origin, ORIGIN, `precache entry outside the site: ${url}`);
  let p = decodeURIComponent(u.pathname).replace(/^\/classroom\//, '');
  if (p.endsWith('/')) p += 'index.html';
  return p;
}

function loadSw({ network } = {}) {
  assert.ok(fs.existsSync(SW_PATH), 'canvas/sw.js is not built yet');
  const listeners = {};
  const store = new Map(); // cache name -> Map(url -> response)
  const abs = (r) => new URL(typeof r === 'string' ? r : r.url, SW_URL).href;
  const mkCache = (name) => {
    if (!store.has(name)) store.set(name, new Map());
    const m = store.get(name);
    return {
      async add(r) { m.set(abs(r), { fromPrecache: true }); },
      async addAll(rs) { for (const r of rs) m.set(abs(r), { fromPrecache: true }); },
      async put(r, res) { m.set(abs(r), res); },
      async match(r) { return m.get(abs(r)); }
    };
  };
  const fetchCalls = [];
  const sandbox = {
    URL, Promise, console, Response, Request,
    caches: {
      open: async (name) => mkCache(name),
      keys: async () => [...store.keys()],
      delete: async (name) => store.delete(name),
      async match(req, opts = {}) {
        const want = new URL(abs(req));
        for (const m of store.values()) {
          for (const [k, v] of m) {
            const u = new URL(k);
            if (u.origin === want.origin && u.pathname === want.pathname && (opts.ignoreSearch || u.search === want.search)) return v;
          }
        }
        return undefined;
      }
    },
    fetch: async (req, init) => { fetchCalls.push({ req, init }); return network(req, init); },
    importScripts() { /* none expected */ },
    addEventListener(type, fn) { listeners[type] = fn; },
    skipWaiting: async () => {},
    clients: { claim: async () => {} },
    registration: { scope: PAGE_URL },
    location: new URL(SW_URL)
  };
  sandbox.self = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(fs.readFileSync(SW_PATH, 'utf8'), sandbox, { filename: 'canvas/sw.js' });

  const lifecycle = async (type) => {
    const waits = [];
    assert.equal(typeof listeners[type], 'function', `sw.js registers no ${type} listener`);
    listeners[type]({ waitUntil: (p) => waits.push(p) });
    await Promise.all(waits);
  };
  const fetchEvent = (url, method = 'GET') => {
    const ev = { request: { url, method, mode: 'navigate' }, responded: null, respondWith(p) { this.responded = Promise.resolve(p); } };
    assert.equal(typeof listeners.fetch, 'function', 'sw.js registers no fetch listener');
    listeners.fetch(ev);
    return ev;
  };
  return { store, listeners, fetchCalls, install: () => lifecycle('install'), activate: () => lifecycle('activate'), fetchEvent };
}

const okRes = (tag) => ({ ok: true, tag, clone() { return this; } });

async function installed() {
  const sw = loadSw({ network: async () => okRes('net') });
  await sw.install();
  const [name] = [...sw.store.keys()];
  return { sw, name, urls: [...sw.store.get(name).keys()] };
}

describe('AC20: install precaches the shell into one versioned cache', () => {
  it('precaches into a single cache named pizarra-<8 hex>', async () => {
    const { sw, name } = await installed();
    assert.equal(sw.store.size, 1);
    assert.match(name, /^pizarra-[0-9a-f]{8}$/);
  });

  it('the shell has the page, scripts, styles, the pdf.js viewer and its worker, and the design-system entry point', async () => {
    const { urls } = await installed();
    const paths = new Set(urls.map(repoPath));
    for (const need of ['canvas/index.html', 'canvas/canvas-core.js', 'canvas/app.js', 'canvas/styles.css',
      'canvas/vendor/pdfjs/pdf.min.js', 'canvas/vendor/pdfjs/pdf.worker.min.js', 'design-system/styles.css']) {
      assert.ok(paths.has(need), `${need} is not precached`);
    }
    assert.ok(urls.includes(PAGE_URL), 'the directory URL itself must be precached so the bare start URL works offline');
  });

  it('every stylesheet, font and icon the page pulls in through CSS is precached (closure of index.html)', async () => {
    const { urls } = await installed();
    const have = new Set(urls.map(repoPath));
    const html = fs.readFileSync(path.join(ROOT, 'canvas', 'index.html'), 'utf8');
    const roots = [
      ...[...html.matchAll(/<link[^>]+rel="stylesheet"[^>]+href="([^"]+)"/g)].map((m) => m[1]),
      ...[...html.matchAll(/<script[^>]+src="([^"]+)"/g)].map((m) => m[1])
    ].map((rel) => path.posix.normalize(path.posix.join('canvas', rel)));
    const seen = new Set();
    const queue = [...roots];
    while (queue.length) {
      const file = queue.shift();
      if (seen.has(file)) continue;
      seen.add(file);
      assert.ok(fs.existsSync(path.join(ROOT, file)), `referenced file missing in repo: ${file}`);
      if (!file.endsWith('.css')) continue;
      const css = fs.readFileSync(path.join(ROOT, file), 'utf8');
      for (const m of css.matchAll(/url\(\s*['"]?([^'")]+)['"]?\s*\)/g)) {
        if (/^(data:|#|https?:)/.test(m[1])) continue;
        queue.push(path.posix.normalize(path.posix.join(path.posix.dirname(file), m[1].split(/[?#]/)[0])));
      }
    }
    const missing = [...seen].filter((f) => !have.has(f));
    assert.deepEqual(missing, [], 'loaded by the page but not precached');
  });

  it('install waits for the precache and then activates at once', async () => {
    const sw = loadSw({ network: async () => okRes('net') });
    await sw.install(); // resolves only when every waitUntil promise did
    assert.ok(sw.store.size === 1 && [...sw.store.values()][0].size > 20);
  });
});

describe('AC20: activate deletes old caches', () => {
  it('deletes its own older pizarra-* caches, keeps the current one and every other app\'s cache of the same origin (the probe\'s included)', async () => {
    const sw = loadSw({ network: async () => okRes('net') });
    await sw.install();
    const [current] = [...sw.store.keys()];
    sw.store.set('pizarra-00000000', new Map());
    sw.store.set('smart-board-probe-v4', new Map());
    await sw.activate();
    assert.deepEqual([...sw.store.keys()].sort(), [current, 'smart-board-probe-v4'].sort());
  });
});

describe('AC20/AC22: same-origin GETs are network-first with cache fallback', () => {
  it('online: answers with the network response, asks the network to revalidate (no 10-minute stale Pages copy), and stores a copy', async () => {
    const sw = loadSw({ network: async () => okRes('fresh') });
    await sw.install();
    const url = `${ORIGIN}/classroom/canvas/app.js`;
    const ev = sw.fetchEvent(url);
    assert.ok(ev.responded, 'same-origin GET must be answered by the SW');
    assert.equal((await ev.responded).tag, 'fresh');
    const call = sw.fetchCalls.at(-1);
    assert.equal(call.init && call.init.cache, 'no-cache', 'network leg must revalidate: a deploy has to show up on the next online start (AC22)');
    await new Promise((r) => setImmediate(r));
    const cache = sw.store.get([...sw.store.keys()][0]);
    assert.equal(cache.get(url).tag, 'fresh');
  });

  it('offline: the cached copy answers, also for the bare start URL with a query string', async () => {
    let online = true;
    const sw = loadSw({ network: async () => { if (!online) throw new TypeError('Failed to fetch'); return okRes('fresh'); } });
    await sw.install();
    online = false;
    const app = sw.fetchEvent(`${ORIGIN}/classroom/canvas/app.js`);
    assert.ok((await app.responded).fromPrecache);
    const nav = sw.fetchEvent(`${PAGE_URL}?utm=1`);
    assert.ok((await nav.responded).fromPrecache);
  });

  it('a non-ok network answer is passed through, not cached over the good copy', async () => {
    const bad = { ok: false, status: 500, clone() { return this; } };
    const sw = loadSw({ network: async () => bad });
    await sw.install();
    const url = `${ORIGIN}/classroom/canvas/app.js`;
    const ev = sw.fetchEvent(url);
    assert.equal(await ev.responded, bad);
    await new Promise((r) => setImmediate(r));
    assert.ok(sw.store.get([...sw.store.keys()][0]).get(url).fromPrecache);
  });

  it('cross-origin GETs (web cards, external links, fonts elsewhere) are not touched', async () => {
    const sw = loadSw({ network: async () => okRes('net') });
    await sw.install();
    for (const url of ['https://www.blinklearning.com/', 'https://example.com/x.js', `${ORIGIN.replace('https', 'http')}/classroom/canvas/app.js`]) {
      assert.equal(sw.fetchEvent(url).responded, null, url);
    }
  });

  it('non-GET requests are not touched', async () => {
    const sw = loadSw({ network: async () => okRes('net') });
    await sw.install();
    for (const method of ['POST', 'PUT', 'DELETE']) assert.equal(sw.fetchEvent(`${ORIGIN}/classroom/canvas/app.js`, method).responded, null, method);
  });
});

describe('AC24: every SHELL entry exists in the repo', () => {
  it('each precached URL resolves to a real file (a renamed file cannot leave a broken precache)', async () => {
    const { urls } = await installed();
    assert.ok(urls.length > 20);
    const missing = urls.map(repoPath).filter((p) => !fs.existsSync(path.join(ROOT, p)));
    assert.deepEqual(missing, []);
  });

  it('no entry is listed twice', async () => {
    const { urls } = await installed();
    assert.equal(new Set(urls).size, urls.length);
  });
});

describe('AC22: the cache name follows the files', () => {
  const fpModule = () => { assert.ok(fs.existsSync(FP_PATH), 'tools/canvas-sw-fingerprint.js is not built yet'); return require(FP_PATH); };
  const tmp = (files) => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pizarra-fp-'));
    for (const [rel, body] of Object.entries(files)) { fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true }); fs.writeFileSync(path.join(dir, rel), body); }
    return dir;
  };

  it('shellFingerprint is 8 hex chars and changes when any one entry changes by one byte', () => {
    const { shellFingerprint } = fpModule();
    const files = { 'a.js': 'one', 'b.css': 'two', 'fonts/f.woff2': Buffer.from([1, 2, 3, 4]) };
    const dir = tmp(files);
    const entries = Object.keys(files);
    const base = shellFingerprint(dir, entries);
    assert.match(base, /^[0-9a-f]{8}$/);
    assert.equal(shellFingerprint(dir, entries), base, 'deterministic');
    for (const rel of entries) {
      const before = fs.readFileSync(path.join(dir, rel));
      fs.writeFileSync(path.join(dir, rel), Buffer.concat([before, Buffer.from('x')]));
      assert.notEqual(shellFingerprint(dir, entries), base, `changing ${rel} must change the fingerprint`);
      fs.writeFileSync(path.join(dir, rel), before);
    }
    assert.equal(shellFingerprint(dir, entries), base);
  });

  it('adding, removing or renaming an entry changes the fingerprint; entry order does not', () => {
    const { shellFingerprint } = fpModule();
    const dir = tmp({ 'a.js': 'one', 'b.css': 'two', 'c.css': 'two' });
    const base = shellFingerprint(dir, ['a.js', 'b.css']);
    assert.notEqual(shellFingerprint(dir, ['a.js', 'b.css', 'c.css']), base);
    assert.notEqual(shellFingerprint(dir, ['a.js']), base);
    assert.notEqual(shellFingerprint(dir, ['a.js', 'c.css']), base, 'same bytes under another name');
    assert.equal(shellFingerprint(dir, ['b.css', 'a.js']), base);
  });

  it('line endings of text files do not matter (a Windows checkout and a Linux checkout agree)', () => {
    const { shellFingerprint } = fpModule();
    const lf = tmp({ 'a.js': 'x\ny\n', 'b.css': 'p\nq\n' });
    const crlf = tmp({ 'a.js': 'x\r\ny\r\n', 'b.css': 'p\r\nq\r\n' });
    assert.equal(shellFingerprint(lf, ['a.js', 'b.css']), shellFingerprint(crlf, ['a.js', 'b.css']));
  });

  it('a missing entry is an error, never a silent skip', () => {
    const { shellFingerprint } = fpModule();
    const dir = tmp({ 'a.js': 'one' });
    assert.throws(() => shellFingerprint(dir, ['a.js', 'gone.css']), /gone\.css/);
  });

  it('the cache name in sw.js is pizarra- + the fingerprint of the files it precaches, so a release cannot ship a stale name', async () => {
    const { shellFingerprint } = fpModule();
    const { name, urls } = await installed();
    const entries = urls.map(repoPath);
    assert.equal(name, `pizarra-${shellFingerprint(ROOT, entries)}`,
      'a precached file changed without re-stamping: run node tools/canvas-sw-fingerprint.js --write');
  });
});
