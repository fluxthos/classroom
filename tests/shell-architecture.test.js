// tests/shell-architecture.test.js — pizarra-webview-shell AC4 (no web assets in the shell, one start URL), AC17 (clean cutover of the
// canvas TWA variant), AC18 (update-in-place: same id, same key, higher versionCode — static part; the install itself is a field check).
// Spec: .tlk/features/2026-12-11-pizarra-webview-shell/spec.md; plan: tech-plan.md (DR-5, DR-6, §3 layout, §7 security, §8 release).
// Red-first: tools/android-shell/ does not exist yet and twa.config.json still has the canvas variant.
// The scanner is exercised on synthetic trees first (green now), then pointed at the real tree (red until the shell is built).
const { describe, it, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { loadContract } = require('./helpers/shell-contract.js');

const ROOT = path.join(__dirname, '..');
const SHELL = path.join(ROOT, 'tools', 'android-shell');
const TWA = path.join(ROOT, 'tools', 'twa-build');
const contract = loadContract();
const LAST_TWA_CANVAS_VERSION_CODE = 1; // twa.config.json manifest.appVersionCode when the canvas TWA was cut over (2026-12-11)

const WEB_EXT = new Set(['.html', '.htm', '.css', '.js', '.mjs', '.cjs', '.ts', '.tsx', '.jsx', '.map', '.woff', '.woff2', '.ttf', '.otf', '.svg', '.wasm']);
const SKIP_DIRS = new Set(['build', '.gradle', '.idea', 'out']);
const FORBIDDEN_CALLS = [
  [/\bloadData(WithBaseURL)?\s*\(/, 'loadData*: the shell loads no inline page'],
  [/\bevaluateJavascript\s*\(/, 'evaluateJavascript: the page is not scripted from native; replies go through the message port'],
  [/\baddJavascriptInterface\s*\(/, 'addJavascriptInterface: reaches every frame regardless of origin (DR-1)'],
  [/file:\/\/\/android_(asset|res)/, 'file:///android_asset: web assets inside the APK'],
  [/setAllow(File|Content)Access\s*\(\s*true/, 'file/content access must stay off'],
  [/setAllow(Universal|FileAccessFrom)\w*\s*\(\s*true/, 'universal file access must stay off'],
  [/MIXED_CONTENT_ALWAYS_ALLOW|MIXED_CONTENT_COMPATIBILITY_MODE/, 'mixed content must stay blocked']
];
const ALLOWED_HOSTS = new Set([new URL(contract.policy.startUrl).hostname]);

function walk(dir, out = []) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (e.isDirectory()) { if (!SKIP_DIRS.has(e.name)) walk(path.join(dir, e.name), out); } else out.push(path.join(dir, e.name));
  }
  return out;
}

// -> list of violations (strings). Empty = the shell project carries no page and loads only the start URL.
function scanShell(root) {
  const bad = [];
  const rel = (f) => path.relative(root, f).split(path.sep).join('/');
  for (const f of walk(root)) {
    const r = rel(f);
    if (WEB_EXT.has(path.extname(f).toLowerCase())) bad.push(`web asset: ${r}`);
    if (/(^|\/)src\/main\/assets\//.test(r)) bad.push(`asset directory content: ${r}`);
    if (!/(^|\/)src\/main\//.test(r) || !/\.(java|kt)$/.test(f)) continue;
    const text = fs.readFileSync(f, 'utf8');
    for (const m of text.matchAll(/\bloadUrl\s*\(([^)]*)\)/g)) {
      if (m[1].trim() !== 'BuildConfig.START_URL') bad.push(`loadUrl(${m[1].trim()}) in ${r}: only BuildConfig.START_URL may be loaded`);
    }
    for (const [re, why] of FORBIDDEN_CALLS) if (re.test(text)) bad.push(`${why} (${r})`);
    for (const m of text.matchAll(/https?:\/\/([a-z0-9-]+(?:\.[a-z0-9-]+)+)/gi)) {
      if (!ALLOWED_HOSTS.has(m[1].toLowerCase())) bad.push(`URL literal ${m[0]} in ${r}`);
    }
  }
  return bad;
}

const made = [];
function tree(files) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pizarra-shell-'));
  made.push(dir);
  for (const [rel, body] of Object.entries(files)) { fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true }); fs.writeFileSync(path.join(dir, rel), body); }
  return dir;
}
after(() => { for (const d of made) fs.rmSync(d, { recursive: true, force: true }); });

describe('AC4: the architecture scanner catches what it is meant to catch (synthetic trees)', () => {
  const GOOD = { 'app/src/main/java/a/Main.java': 'class Main { void go(WebView w){ w.loadUrl(BuildConfig.START_URL); } }', 'app/src/main/AndroidManifest.xml': '<manifest xmlns:android="http://schemas.android.com/apk/res/android"/>', 'build.sh': '#!/bin/sh' };

  it('a clean shell tree has no violations (xml namespaces and the start URL host are fine)', () => {
    assert.deepEqual(scanShell(tree({ ...GOOD, 'app/src/main/java/a/Policy.java': 'String H = "https://fluxthos.github.io/classroom/canvas/";' })), []);
  });

  it('flags HTML, CSS, JS and fonts anywhere in the project, and anything under src/main/assets', () => {
    for (const f of ['app/src/main/assets/index.html', 'web/app.js', 'x/styles.css', 'f/a.woff2', 'tools/read.mjs', 'app/src/main/assets/data.bin']) {
      assert.notDeepEqual(scanShell(tree({ ...GOOD, [f]: 'x' })), [], f);
    }
  });

  it('flags a loadUrl that is not the start URL, inline pages, JS interfaces and a second host', () => {
    const cases = [
      'w.loadUrl("https://fluxthos.github.io/classroom/canvas/");',
      'w.loadUrl(url);',
      'w.loadDataWithBaseURL(null, h, "text/html", "utf-8", null);',
      'w.evaluateJavascript("1", null);',
      'w.addJavascriptInterface(o, "x");',
      'w.loadUrl("file:///android_asset/x");',
      's.setAllowFileAccess(true);',
      's.setMixedContentMode(WebSettings.MIXED_CONTENT_ALWAYS_ALLOW);',
      'String u = "https://evil.example/x";'
    ];
    for (const c of cases) assert.notDeepEqual(scanShell(tree({ ...GOOD, 'app/src/main/java/a/Bad.java': `class Bad { void f(){ ${c} } }` })), [], c);
  });

  it('ignores build output directories (build/, .gradle/, out/)', () => {
    assert.deepEqual(scanShell(tree({ ...GOOD, 'app/build/intermediates/x.js': 'x', '.gradle/cache/y.html': 'x', 'out/z.css': 'x' })), []);
  });
});

describe('AC4: the real shell project', () => {
  const need = () => assert.ok(fs.existsSync(path.join(SHELL, 'shell.config.json')), 'tools/android-shell/ is not built yet');

  it('carries no HTML, CSS or JS for the page and loads only BuildConfig.START_URL in its main frame', () => {
    need();
    assert.deepEqual(scanShell(SHELL), []);
  });

  it('shell.config.json is the one place with the start URL; it equals the contract start URL and build.gradle turns it into BuildConfig.START_URL', () => {
    need();
    const cfg = JSON.parse(fs.readFileSync(path.join(SHELL, 'shell.config.json'), 'utf8'));
    assert.equal(cfg.startUrl, contract.policy.startUrl);
    const gradle = fs.readFileSync(path.join(SHELL, 'app', 'build.gradle'), 'utf8');
    assert.match(gradle, /shell\.config\.json/);
    assert.match(gradle, /buildConfigField\s*\(?\s*['"]String['"]\s*,\s*['"]START_URL['"]/);
  });

  it('the manifest asks for INTERNET, forbids cleartext traffic and has a launcher activity', () => {
    need();
    const xml = fs.readFileSync(path.join(SHELL, 'app', 'src', 'main', 'AndroidManifest.xml'), 'utf8');
    assert.match(xml, /android\.permission\.INTERNET/);
    assert.match(xml, /android:usesCleartextTraffic="false"/);
    assert.match(xml, /android\.intent\.category\.LAUNCHER/);
  });
});

describe('AC17: clean cutover of the canvas TWA variant', () => {
  const config = () => JSON.parse(fs.readFileSync(path.join(TWA, 'twa.config.json'), 'utf8'));

  it('twa.config.json keeps only the probe variants', () => {
    assert.deepEqual(config().variants.map((v) => v.id), ['control', 'lumio-id', 'lumio-debug']);
    assert.ok(!config().variants.some((v) => v.packageId === 'app.fluxthos.canvas'));
  });

  it('fingerprints.json has no entry for app.fluxthos.canvas (make-assetlinks would otherwise publish a dead statement)', () => {
    const fp = JSON.parse(fs.readFileSync(path.join(TWA, 'fingerprints.json'), 'utf8'));
    assert.ok(!('app.fluxthos.canvas' in fp));
    const pkgs = new Set(config().variants.map((v) => v.packageId));
    for (const k of Object.keys(fp)) assert.ok(pkgs.has(k), `fingerprint for a package with no variant: ${k}`);
  });

  it('build.sh no longer builds, names or installs the canvas TWA', () => {
    const sh = fs.readFileSync(path.join(TWA, 'build.sh'), 'utf8');
    assert.doesNotMatch(sh, /app\.fluxthos\.canvas|canvas\.apk|canvas\/icon-512/);
  });

  it('the shell has its own build script that signs with the TWA keystore and alias (resolved by the existing helpers), and its output is gitignored', () => {
    assert.ok(fs.existsSync(path.join(SHELL, 'build.sh')), 'tools/android-shell/build.sh is not built yet');
    const sh = fs.readFileSync(path.join(SHELL, 'build.sh'), 'utf8');
    assert.match(sh, /write-manifests\.js --print keystore/);
    assert.match(sh, /write-manifests\.js --print alias/);
    const ignore = fs.readFileSync(path.join(ROOT, '.gitignore'), 'utf8');
    for (const p of ['tools/android-shell/build/', 'tools/android-shell/out/', 'tools/android-shell/.gradle/', 'tools/android-shell/local.properties']) {
      assert.ok(ignore.split(/\r?\n/).includes(p), `.gitignore lacks ${p}`);
    }
  });
});

describe('AC18: the shell installs over the canvas TWA as an update (static checks; the install is a field check)', () => {
  const cfg = () => { assert.ok(fs.existsSync(path.join(SHELL, 'shell.config.json')), 'tools/android-shell/ is not built yet'); return JSON.parse(fs.readFileSync(path.join(SHELL, 'shell.config.json'), 'utf8')); };

  it('same package id as the TWA it replaces', () => {
    assert.equal(cfg().packageId, 'app.fluxthos.canvas');
  });

  it('versionCode is an integer above the last TWA canvas versionCode, versionName is semver', () => {
    const c = cfg();
    assert.ok(Number.isInteger(c.versionCode) && c.versionCode > LAST_TWA_CANVAS_VERSION_CODE, `versionCode ${c.versionCode}`);
    assert.match(c.versionName, /^\d+\.\d+\.\d+$/);
  });

  it('the shell config holds no signing material (key, alias or password): signing comes from twa-build', () => {
    cfg();
    const text = fs.readFileSync(path.join(SHELL, 'shell.config.json'), 'utf8');
    assert.doesNotMatch(text, /keystore|alias|password|storepass|keypass|\.jks/i);
  });
});
