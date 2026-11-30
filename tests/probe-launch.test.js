// tests/probe-launch.test.js — probe-apk-twa AC4: the probe export says which app launched it.
// Spec: .tlk/features/2026-11-30-probe-apk-twa/spec.md (AC4), plan: tech-plan.md (DR-4).
// Red-first: parseAndroidAppReferrer and classifyLaunch do not exist in probe/probe-core.js yet.
// The pure parsing lives in probe-core.js (UMD, importable here); app.js only calls it from fingerprint().
const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const Core = require('../probe/probe-core.js');

const DM_BROWSER = { standalone: false, fullscreen: false, minimalUi: false, browser: true };
const DM_STANDALONE = { standalone: true, fullscreen: false, minimalUi: false, browser: false };
const DM_FULLSCREEN = { standalone: false, fullscreen: true, minimalUi: false, browser: false };
const DM_UNKNOWN = { standalone: null, fullscreen: null, minimalUi: null, browser: null };

describe('probe-apk-twa AC4: referrer package id', () => {
  it('exports parseAndroidAppReferrer and classifyLaunch', () => {
    assert.equal(typeof Core.parseAndroidAppReferrer, 'function');
    assert.equal(typeof Core.classifyLaunch, 'function');
  });

  it('parses android-app://<package> to the package id', () => {
    assert.deepEqual(Core.parseAndroidAppReferrer('android-app://com.smarttech.lumio'),
      { isAndroidApp: true, package: 'com.smarttech.lumio', malformed: false });
    assert.deepEqual(Core.parseAndroidAppReferrer('android-app://io.github.fluxthos.probe'),
      { isAndroidApp: true, package: 'io.github.fluxthos.probe', malformed: false });
  });

  it('ignores a trailing slash, a scheme/host path (Google app style), a query and a fragment', () => {
    for (const ref of [
      'android-app://com.example.app/',
      'android-app://com.example.app/https/www.google.com',
      'android-app://com.example.app?x=1',
      'android-app://com.example.app#frag'
    ]) {
      assert.deepEqual(Core.parseAndroidAppReferrer(ref), { isAndroidApp: true, package: 'com.example.app', malformed: false }, ref);
    }
  });

  it('matches the scheme case-insensitively and keeps the package case', () => {
    assert.deepEqual(Core.parseAndroidAppReferrer('ANDROID-APP://Com.Example.App'),
      { isAndroidApp: true, package: 'Com.Example.App', malformed: false });
  });

  it('a web referrer, an empty one and non-strings are not an Android app', () => {
    const none = { isAndroidApp: false, package: null, malformed: false };
    for (const ref of ['', 'https://fluxthos.github.io/classroom/', 'http://example.org/a?b', undefined, null, 42, {}]) {
      assert.deepEqual(Core.parseAndroidAppReferrer(ref), none, String(ref));
    }
  });

  it('android-app with a missing or invalid package is malformed: app launch, no package', () => {
    const bad = { isAndroidApp: true, package: null, malformed: true };
    for (const ref of [
      'android-app://',
      'android-app:///path',
      'android-app://singlesegment',
      'android-app://com..double',
      'android-app://1com.example',
      'android-app://com.exa mple.app',
      'android-app://com.example.'
    ]) {
      assert.deepEqual(Core.parseAndroidAppReferrer(ref), bad, ref);
    }
  });
});

describe('probe-apk-twa AC4: launch classification', () => {
  const classify = (referrer, displayMode) => Core.classifyLaunch({ referrer, displayMode });

  it('browser tab: web or empty referrer, display-mode browser, no package', () => {
    for (const ref of ['', 'https://example.org/']) {
      assert.deepEqual(classify(ref, DM_BROWSER), { kind: 'browser-tab', package: null, referrerMalformed: false });
    }
  });

  it('verified TWA: android-app referrer and standalone or fullscreen display mode', () => {
    assert.deepEqual(classify('android-app://io.github.fluxthos.probe', DM_STANDALONE),
      { kind: 'twa', package: 'io.github.fluxthos.probe', referrerMalformed: false });
    assert.deepEqual(classify('android-app://com.smarttech.lumio', DM_FULLSCREEN),
      { kind: 'twa', package: 'com.smarttech.lumio', referrerMalformed: false });
  });

  it('Custom Tab (or an unverified TWA that fell back): android-app referrer but display-mode browser', () => {
    assert.deepEqual(classify('android-app://io.github.fluxthos.probe', DM_BROWSER),
      { kind: 'custom-tab', package: 'io.github.fluxthos.probe', referrerMalformed: false });
  });

  it('installed PWA: standalone display mode without an android-app referrer', () => {
    assert.deepEqual(classify('', DM_STANDALONE), { kind: 'pwa-standalone', package: null, referrerMalformed: false });
  });

  it('a malformed android-app referrer still counts as an app launch and flags it', () => {
    assert.deepEqual(classify('android-app://', DM_STANDALONE), { kind: 'twa', package: null, referrerMalformed: true });
    assert.deepEqual(classify('android-app://x', DM_BROWSER), { kind: 'custom-tab', package: null, referrerMalformed: true });
  });

  it('display mode unreadable (all null or absent): kind is unknown, the package is still reported', () => {
    assert.deepEqual(classify('android-app://com.example.app', DM_UNKNOWN), { kind: 'unknown', package: 'com.example.app', referrerMalformed: false });
    assert.deepEqual(classify('android-app://com.example.app', undefined), { kind: 'unknown', package: 'com.example.app', referrerMalformed: false });
    assert.deepEqual(classify('', undefined), { kind: 'unknown', package: null, referrerMalformed: false });
  });

  it('the result is JSON-safe (it goes into the export as-is)', () => {
    const r = classify('android-app://com.example.app', DM_STANDALONE);
    assert.deepEqual(JSON.parse(JSON.stringify(r)), r);
  });
});

describe('probe-apk-twa AC4: wiring and evidence rules', () => {
  it('app.js fingerprint() records launch next to twa and displayMode, via ProbeCore.classifyLaunch', () => {
    const src = fs.readFileSync(path.join(__dirname, '..', 'probe', 'app.js'), 'utf8');
    const fp = src.slice(src.indexOf('async function fingerprint()'), src.indexOf('function confidenceWord'));
    assert.ok(fp.includes('twa:'), 'existing twa flag is kept');
    assert.ok(fp.includes('displayMode:'), 'existing displayMode is kept');
    assert.match(fp, /launch:\s*Core\.classifyLaunch\(/);
    assert.match(fp, /document\.referrer/);
  });

  it('guard: a launch field in scenario A raw does not change evidence.complete or its reasons', () => {
    const mk = () => new Core.ProbeStore(null);
    const plain = mk().exportPayload().evidence;
    const withLaunch = mk();
    withLaunch.state.scenarios.A.payload = { twa: true, launch: { kind: 'twa', package: 'com.example.app', referrerMalformed: false } };
    const after = withLaunch.exportPayload().evidence;
    assert.equal(after.complete, plain.complete);
    assert.deepEqual(after.missing, plain.missing);
  });

  it('guard: SCHEMA_VERSION stays 0.3.0 (additive field, spec Architecture implications)', () => {
    assert.equal(Core.SCHEMA_VERSION, '0.3.0');
  });
});
