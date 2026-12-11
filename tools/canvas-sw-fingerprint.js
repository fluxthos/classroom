#!/usr/bin/env node
'use strict';
// tools/canvas-sw-fingerprint.js — the content fingerprint behind the cache name of canvas/sw.js (pizarra-webview-shell AC22).
//
// The cache name is `pizarra-<first 8 hex of the fingerprint of the files sw.js precaches>`. A deploy that changes one of those files
// therefore changes the name, and the next activate drops the old shell. The name is stamped into sw.js because the repo is served as
// it is (GitHub Pages, no build step); tests/canvas-sw.test.js fails when the stamp is stale.
//
// Release step:  change files -> node tools/canvas-sw-fingerprint.js --write -> commit.
//
// Usage: node tools/canvas-sw-fingerprint.js [--check | --write]
//   --check   (default) exit 0 when the name in sw.js is the fingerprint of its files, 1 when it is stale
//   --write   stamp the current fingerprint into canvas/sw.js
// Module: shellFingerprint(root, entries), readShell(swSource?) -> { cacheName, entries }.

const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const ROOT = path.join(__dirname, '..');
const SW_PATH = path.join(ROOT, 'canvas', 'sw.js');
const ORIGIN = 'https://fluxthos.github.io';
const SW_URL = `${ORIGIN}/classroom/canvas/sw.js`; // where the published page serves sw.js: SHELL entries are relative to it
const TEXT_EXT = new Set(['.html', '.css', '.js', '.json', '.svg', '.txt']);
const CACHE_DECL = /^const CACHE = 'pizarra-[0-9a-f]{8}';$/m;

// sha256 over `path NUL bytes NUL` of every entry (repo-relative POSIX paths, de-duplicated, sorted), first 8 hex.
// Text files are hashed with LF line endings so a Windows and a Linux checkout agree. A missing entry throws.
function shellFingerprint(root, entries) {
  const hash = crypto.createHash('sha256');
  for (const rel of [...new Set(entries)].sort()) {
    let bytes;
    try { bytes = fs.readFileSync(path.join(root, rel)); } catch (e) { throw new Error(`shell entry missing in the repo: ${rel}`); }
    if (TEXT_EXT.has(path.extname(rel).toLowerCase())) bytes = Buffer.from(bytes.toString('latin1').replace(/\r\n/g, '\n'), 'latin1');
    hash.update(rel).update(Buffer.from([0])).update(bytes).update(Buffer.from([0]));
  }
  return hash.digest('hex').slice(0, 8);
}

// URL on the published site -> path in the repo (the site serves the repo root under /classroom/; a trailing / is index.html).
function repoPath(url) {
  const u = new URL(url);
  if (u.origin !== ORIGIN) throw new Error(`precache entry outside the site: ${url}`);
  const p = decodeURIComponent(u.pathname).replace(/^\/classroom\//, '');
  return p.endsWith('/') ? `${p}index.html` : p;
}

// Runs sw.js's install handler against a recording CacheStorage: what it would precache, and under which cache name.
async function readShell(swSource = fs.readFileSync(SW_PATH, 'utf8')) {
  const listeners = {};
  const urls = [];
  const names = [];
  const sandbox = {
    URL, Promise, Request,
    caches: {
      open: async (name) => { names.push(name); return { add: async (r) => { urls.push(new URL(typeof r === 'string' ? r : r.url, SW_URL).href); } }; },
      keys: async () => [],
      delete: async () => true
    },
    addEventListener(type, fn) { listeners[type] = fn; },
    skipWaiting: async () => {},
    clients: { claim: async () => {} },
    location: new URL(SW_URL)
  };
  sandbox.self = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(swSource, sandbox, { filename: 'canvas/sw.js' });
  if (typeof listeners.install !== 'function') throw new Error('canvas/sw.js registers no install listener');
  const waits = [];
  listeners.install({ waitUntil: (p) => waits.push(p) });
  await Promise.all(waits);
  if (names.length !== 1) throw new Error(`canvas/sw.js opens ${names.length} caches on install, expected 1`);
  return { cacheName: names[0], entries: urls.map(repoPath) };
}

async function main(argv) {
  const mode = argv[0] || '--check';
  if (!['--check', '--write'].includes(mode) || argv.length > 1) { process.stderr.write('usage: node tools/canvas-sw-fingerprint.js [--check | --write]\n'); return 2; }
  const source = fs.readFileSync(SW_PATH, 'utf8');
  if (!CACHE_DECL.test(source)) { process.stderr.write("canvas/sw.js has no line `const CACHE = 'pizarra-<8 hex>';`\n"); return 2; }
  const { cacheName, entries } = await readShell(source);
  const want = `pizarra-${shellFingerprint(ROOT, entries)}`;
  if (cacheName === want) { process.stdout.write(`${want} (${new Set(entries).size} files): up to date\n`); return 0; }
  if (mode === '--check') {
    process.stderr.write(`canvas/sw.js names its cache ${cacheName}, the files it precaches give ${want}. Run: node tools/canvas-sw-fingerprint.js --write\n`);
    return 1;
  }
  fs.writeFileSync(SW_PATH, source.replace(CACHE_DECL, `const CACHE = '${want}';`));
  process.stdout.write(`stamped ${want} into canvas/sw.js (was ${cacheName})\n`);
  return 0;
}

module.exports = { shellFingerprint, readShell };

if (require.main === module) main(process.argv.slice(2)).then((code) => { process.exitCode = code; }, (e) => { process.stderr.write(`${e.message}\n`); process.exitCode = 1; });
