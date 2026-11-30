// tests/probe-hygiene.test.js — the repo is public; no deployment value is ever tracked under probe/.
// Scans tracked files under probe/ for email literals, *.workers.dev and account_id.
// CI runs this file via `node --test tests/*.test.js` (see .github/workflows/pages.yml).
const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const ROOT = path.join(__dirname, '..');
const TEXT_EXT = /\.(js|mjs|cjs|json|html|css|md|toml|txt|yml|yaml|svg|webmanifest)$/i;

// Exported-by-copy so the self-test below proves the scanner would catch a leak.
function scan(text) {
  const hits = [];
  for (const m of text.matchAll(/[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+/g)) hits.push('email:' + m[0]);
  for (const m of text.matchAll(/(?:[A-Za-z0-9-]+\.)+workers\.dev/g)) hits.push('workers.dev:' + m[0]);
  for (const m of text.matchAll(/account_id\s*[=:]\s*["']?[0-9a-f]{8,}/gi)) hits.push('account_id:' + m[0]);
  return hits;
}

function trackedFiles(dir) {
  try {
    const out = execFileSync('git', ['ls-files', '--', dir], { cwd: ROOT, encoding: 'utf8' });
    const files = out.split('\n').filter(Boolean);
    if (files.length) return files.map((f) => path.join(ROOT, f));
  } catch (_) { /* not a git checkout: fall through */ }
  const walk = (d) => (fs.existsSync(d) ? fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(d, e.name)) : [path.join(d, e.name)])) : []);
  return walk(path.join(ROOT, dir));
}

describe('public-repo hygiene', () => {
  it('scanner self-test: catches an address, a workers.dev host and an account id', () => {
    assert.deepEqual(scan('mail me@example.org'), ['email:me@example.org']);
    assert.deepEqual(scan('https://relay-x.alex.workers.dev/p'), ['workers.dev:relay-x.alex.workers.dev']);
    assert.equal(scan('account_id = "0123456789abcdef0123456789abcdef"').length, 1);
    assert.deepEqual(scan('nothing to see here'), []);
  });
  it('no tracked file under probe/ contains a deployment value', () => {
    const bad = [];
    for (const f of trackedFiles('probe').filter((x) => TEXT_EXT.test(x))) {
      for (const h of scan(fs.readFileSync(f, 'utf8'))) bad.push(`${path.relative(ROOT, f)}: ${h}`);
    }
    assert.deepEqual(bad, []);
  });
});
