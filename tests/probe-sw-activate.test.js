// tests/probe-sw-activate.test.js — probe/sw.js activate drops only the probe's own older caches.
// probe/ and canvas/ are served from one origin (fluxthos.github.io): a probe SW update must not delete Pizarra's offline shell
// (pizarra-webview-shell AC20/AC21), as canvas/sw.js must not delete the probe's (tests/canvas-sw.test.js).
// sw.js is run in a vm sandbox with a fake CacheStorage; nothing here needs a browser.
const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const SW_PATH = path.join(__dirname, '..', 'probe', 'sw.js');
const SW_URL = 'https://fluxthos.github.io/classroom/probe/sw.js';

function loadSw() {
  const listeners = {};
  const store = new Map(); // cache name -> Map(url -> response)
  const mkCache = (name) => {
    if (!store.has(name)) store.set(name, new Map());
    const m = store.get(name);
    return { async add(r) { m.set(String(r), { fromPrecache: true }); }, async put(r, res) { m.set(String(r), res); } };
  };
  const sandbox = {
    URL, Promise, console, Response, Request,
    caches: { open: async (name) => mkCache(name), keys: async () => [...store.keys()], delete: async (name) => store.delete(name) },
    fetch: async () => ({ ok: true, clone() { return this; } }),
    importScripts() { /* probe-core.js is optional in the sandbox */ },
    addEventListener(type, fn) { listeners[type] = fn; },
    skipWaiting: async () => {},
    clients: { claim: async () => {} },
    registration: { scope: 'https://fluxthos.github.io/classroom/probe/' },
    location: new URL(SW_URL)
  };
  sandbox.self = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(fs.readFileSync(SW_PATH, 'utf8'), sandbox, { filename: 'probe/sw.js' });
  const lifecycle = async (type) => {
    const waits = [];
    assert.equal(typeof listeners[type], 'function', `probe/sw.js registers no ${type} listener`);
    listeners[type]({ waitUntil: (p) => waits.push(p) });
    await Promise.all(waits);
  };
  return { store, install: () => lifecycle('install'), activate: () => lifecycle('activate') };
}

describe('probe/sw.js activate: scoped cache cleanup', () => {
  it('deletes older smart-board-probe-* caches, keeps the current one and the caches of other apps on the origin (Pizarra\'s included)', async () => {
    const sw = loadSw();
    await sw.install();
    const [current] = [...sw.store.keys()];
    assert.match(current, /^smart-board-probe-/);
    sw.store.set('smart-board-probe-v1', new Map());
    sw.store.set('smart-board-probe-v0', new Map());
    sw.store.set('pizarra-a2838a9a', new Map());
    sw.store.set('some-other-app-v1', new Map());
    await sw.activate();
    assert.deepEqual([...sw.store.keys()].sort(), [current, 'pizarra-a2838a9a', 'some-other-app-v1'].sort());
  });
});
