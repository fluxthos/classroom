// tests/probe-twa-config.test.js — probe-apk-twa AC1 (one config, the probe variants plus the canvas), AC3 (keys stay out of git), AC8 (labelled diagnostic).
// Spec: .tlk/features/2026-11-30-probe-apk-twa/spec.md, plan: tech-plan.md (DR-1, DR-2, DR-5).
// Red-first: tools/probe-twa/twa-config.js and twa.config.json are not written yet; the .gitignore entries are not added yet.
// The APK build itself (AC1 output) is manual, see the plan; this file pins only the config that drives it.
const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const ROOT = path.join(__dirname, '..');
const DIR = path.join(ROOT, 'tools', 'probe-twa');
const mod = () => require(path.join(DIR, 'twa-config.js'));
const config = () => JSON.parse(fs.readFileSync(path.join(DIR, 'twa.config.json'), 'utf8'));
const ENV = { env: {}, homedir: path.join(path.parse(ROOT).root, 'home', 'someone') };
const manifests = () => config().variants.map((v) => mod().buildTwaManifest(config(), v.id, ENV));
const probeManifests = () => config().variants.filter((v) => v.id !== 'canvas').map((v) => mod().buildTwaManifest(config(), v.id, ENV));

describe('probe-apk-twa AC1: one config, the probe variants plus the canvas', () => {
  it('twa.config.json has exactly the variants control, lumio-id, lumio-debug (AC9) and canvas', () => {
    assert.deepEqual(config().variants.map((v) => v.id), ['control', 'lumio-id', 'lumio-debug', 'canvas']);
  });

  it('lumio-debug is com.smarttech.lumio.debug, with a launcher label of its own', () => {
    const dbg = manifests().find((m) => m.packageId === 'com.smarttech.lumio.debug');
    assert.ok(dbg);
    assert.equal(dbg.launcherName, 'Probe (diagnostic dbg)');
    assert.equal(new Set(manifests().map((m) => m.launcherName)).size, 4);
  });

  it('package ids differ; lumio-id is exactly com.smarttech.lumio; control is under app.fluxthos', () => {
    const [control, lumio] = manifests();
    assert.notEqual(control.packageId, lumio.packageId);
    assert.equal(lumio.packageId, 'com.smarttech.lumio');
    assert.match(control.packageId, /^app\.fluxthos\.[a-z][a-z0-9_.]*$/);
  });

  it('the probe variants wrap the probe origin and path, and share every field except identity and label', () => {
    const all = probeManifests();
    const [control] = all;
    for (const m of all) {
      assert.equal(m.host, 'fluxthos.github.io');
      assert.equal(m.startUrl, '/classroom/probe/');
    }
    const strip = ({ packageId, name, launcherName, ...rest }) => rest;
    for (const m of all) assert.deepEqual(strip(m), strip(control));
  });

  it('the canvas is its own app under app.fluxthos, wraps the canvas path and has its own published icon', () => {
    const canvas = manifests().find((m) => m.packageId === 'app.fluxthos.canvas');
    assert.ok(canvas);
    assert.equal(canvas.host, 'fluxthos.github.io');
    assert.equal(canvas.startUrl, '/classroom/canvas/');
    assert.equal(canvas.fullScopeUrl, 'https://fluxthos.github.io/classroom/canvas/');
    assert.equal(canvas.iconUrl, 'https://fluxthos.github.io/classroom/canvas/icon-512.png');
    assert.ok(fs.existsSync(path.join(ROOT, 'canvas', 'icon-512.png')), 'canvas/icon-512.png is what iconUrl publishes');
  });

  it('every variant is signed with one keystore and one alias', () => {
    const all = manifests();
    assert.ok(all[0].signingKey.path);
    assert.ok(all[0].signingKey.alias);
    for (const m of all) assert.deepEqual(m.signingKey, all[0].signingKey);
  });

  it('an unknown variant id throws', () => {
    const { buildTwaManifest } = mod(); // resolved outside assert.throws: a missing module must not read as a rejection
    assert.throws(() => buildTwaManifest(config(), 'nope', ENV));
  });

  it('browser fallback is customtabs (a failed verification must be visible as a Custom Tab, AC4)', () => {
    for (const m of manifests()) assert.equal(m.fallbackType, 'customtabs');
  });
});

describe('probe-apk-twa AC3: keys stay out of git', () => {
  it('resolveKeystorePath: PROBE_TWA_KEYSTORE wins, else a fixed file under the home directory', () => {
    const home = ENV.homedir;
    assert.equal(mod().resolveKeystorePath({ env: { PROBE_TWA_KEYSTORE: path.join(home, 'k', 'x.jks') }, homedir: home }), path.join(home, 'k', 'x.jks'));
    const dflt = mod().resolveKeystorePath({ env: {}, homedir: home });
    assert.ok(path.resolve(dflt).startsWith(path.resolve(home) + path.sep), dflt);
    assert.match(path.basename(dflt), /\.(jks|keystore)$/);
  });

  it('the resolved default keystore path is outside the repository', () => {
    for (const m of manifests()) {
      const rel = path.relative(ROOT, path.resolve(m.signingKey.path));
      assert.ok(rel.startsWith('..') || path.isAbsolute(rel), 'keystore inside repo: ' + m.signingKey.path);
    }
  });

  it('twa.config.json holds no password, key material or absolute home path', () => {
    const text = fs.readFileSync(path.join(DIR, 'twa.config.json'), 'utf8');
    assert.doesNotMatch(text, /password|storepass|keypass|BEGIN [A-Z ]*PRIVATE KEY/i);
    assert.doesNotMatch(text, /[A-Za-z]:\\\\Users|\/home\/|\/Users\//);
  });

  it('.gitignore covers keystores, APK/AAB output and the build and out directories', () => {
    const paths = [
      'probe-twa.jks',
      'probe-twa.keystore',
      'keys/upload.p12',
      'tools/probe-twa/build/control/app-release-signed.apk',
      'tools/probe-twa/build/lumio-id/app-release.aab',
      'tools/probe-twa/out/assetlinks.json',
      'tools/probe-twa/anything.apk'
    ];
    const notIgnored = paths.filter((p) => {
      try { execFileSync('git', ['check-ignore', '-q', '--no-index', p], { cwd: ROOT }); return false; } catch (_) { return true; }
    });
    assert.deepEqual(notIgnored, []);
  });

  it('the committed fingerprints file is not ignored (public values, the check reads it)', () => {
    let ignored = true;
    try { execFileSync('git', ['check-ignore', '-q', '--no-index', 'tools/probe-twa/fingerprints.json'], { cwd: ROOT }); } catch (_) { ignored = false; }
    assert.equal(ignored, false);
  });

  it('guard: no tracked file is a keystore, an APK or an AAB', () => {
    const out = execFileSync('git', ['ls-files'], { cwd: ROOT, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
    const bad = out.split('\n').filter((f) => /\.(jks|keystore|p12|pfx|apk|aab)$/i.test(f));
    assert.deepEqual(bad, []);
  });
});

describe('probe-apk-twa AC8: diagnostic labelling', () => {
  it('lumio-id launcher label is exactly "Probe (diagnostic)"', () => {
    const lumio = manifests().find((m) => m.packageId === 'com.smarttech.lumio');
    assert.equal(lumio.launcherName, 'Probe (diagnostic)');
  });

  it('no label, name or icon mentions SMART or Lumio; the icon is ours (same origin as the probe)', () => {
    for (const m of probeManifests()) {
      for (const field of [m.name, m.launcherName, m.iconUrl]) assert.doesNotMatch(String(field), /smart|lumio/i, String(field));
      assert.ok(m.iconUrl.startsWith('https://fluxthos.github.io/classroom/probe/'), m.iconUrl);
    }
  });

  it('the launcher labels differ, so the operator can tell the apps apart on the board', () => {
    const [control, lumio] = manifests();
    assert.notEqual(control.launcherName, lumio.launcherName);
  });

  it('launcher names fit bubblewrap limits (non-empty, at most 30 characters)', () => {
    for (const m of manifests()) {
      assert.ok(m.launcherName.length > 0 && m.launcherName.length <= 30, m.launcherName);
    }
  });
});
