// tests/canvas-shell-contract.test.js — pizarra-webview-shell AC5 (one contract file, both sides fail on drift),
// AC8/AC10 (file picker accept filters), AC11/AC13 (policy vectors the shell JVM tests also read).
// Spec: .tlk/features/2026-12-11-pizarra-webview-shell/spec.md, plan: tech-plan.md (DR-2).
// Red-first: the drift tests wait for CanvasCore.ShellBridge (not built yet). The contract-file tests pin the file itself and are green.
const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const core = require('../canvas/canvas-core.js');
const { loadContract, validateShape, referenceNavigation } = require('./helpers/shell-contract.js');

const contract = loadContract();
const CAPS = ['info', 'openAnnotationSettings', 'openExternal', 'saveFile'];

describe('AC5: the contract file is well formed', () => {
  it('declares version 1, the bridge object name and exactly the four capabilities', () => {
    assert.equal(contract.contractVersion, 1);
    assert.equal(contract.bridgeObject, 'PizarraShell');
    assert.deepEqual(Object.keys(contract.capabilities).sort(), CAPS);
    assert.deepEqual([...contract.errors].sort(), ['bad-args', 'denied', 'failed', 'unknown-capability']);
  });

  it('every example matches its own args and returns shape; every invalidArgs entry is rejected', () => {
    for (const [name, cap] of Object.entries(contract.capabilities)) {
      assert.ok(cap.examples.length >= 1, `${name} has no example`);
      for (const ex of cap.examples) {
        assert.deepEqual(validateShape(cap.args, ex.args), [], `${name} example args`);
        assert.deepEqual(validateShape(cap.returns, ex.result), [], `${name} example result`);
      }
      for (const bad of cap.invalidArgs) assert.notDeepEqual(validateShape(cap.args, bad), [], `${name} should reject ${JSON.stringify(bad)}`);
    }
  });

  it('saveFile examples include a renamed file (the shell may append " (1)") and a failure without folder/name', () => {
    const ex = contract.capabilities.saveFile.examples;
    assert.ok(ex.some((e) => e.result.ok && e.result.name !== e.args.name));
    assert.ok(ex.some((e) => e.result.ok === false && !('folder' in e.result)));
  });

  it('openAnnotationSettings result is one of annotation | settings | none (UX §14 item 2)', () => {
    assert.deepEqual(contract.capabilities.openAnnotationSettings.returns.opened.enum, ['annotation', 'settings', 'none']);
  });

  it('info carries shell versionName, versionCode, contract version and the WebView version (AC7, OQ3)', () => {
    assert.deepEqual(Object.keys(contract.capabilities.info.returns).sort(), ['contractVersion', 'shellVersionCode', 'shellVersionName', 'webViewVersion']);
  });
});

describe('AC11/AC13: policy vectors say what the written rule says', () => {
  it('the allowed origin is the origin of the start URL', () => {
    assert.equal(new URL(contract.policy.startUrl).origin, contract.policy.allowedOrigin);
  });

  it('origin vectors: only the exact allowed origin, top frame, passes', () => {
    for (const v of contract.policy.originVectors) {
      assert.equal(v.allowed, v.origin === contract.policy.allowedOrigin && v.isMainFrame === true, JSON.stringify(v));
    }
    assert.ok(contract.policy.originVectors.some((v) => v.allowed) && contract.policy.originVectors.some((v) => !v.allowed));
  });

  it('navigation vectors agree with the reference rule and cover stay, external and block', () => {
    for (const v of contract.policy.navigationVectors) assert.equal(referenceNavigation(v.url, contract), v.decision, v.url);
    const kinds = new Set(contract.policy.navigationVectors.map((v) => v.decision));
    assert.deepEqual([...kinds].sort(), ['block', 'external', 'stay']);
  });
});

describe('AC8/AC10: file picker filters stay in step with the page', () => {
  const html = fs.readFileSync(path.join(__dirname, '..', 'canvas', 'index.html'), 'utf8');
  const pageAccepts = [...html.matchAll(/<input[^>]*type="file"[^>]*accept="([^"]+)"/g)].map((m) => m[1]);

  it('every <input type=file accept> of the page is listed in the contract, and the contract lists nothing else', () => {
    assert.ok(pageAccepts.length >= 3);
    assert.deepEqual([...new Set(pageAccepts)].sort(), [...contract.fileChooser.accepts].sort());
  });
});

describe('AC5 drift: the page adapter is built from the same contract', () => {
  it('ShellBridge exists and exports the contract version, bridge object name and capability list', () => {
    assert.equal(typeof core.ShellBridge, 'function', 'CanvasCore.ShellBridge is not built yet');
    assert.equal(core.ShellBridge.CONTRACT_VERSION, contract.contractVersion);
    assert.equal(core.ShellBridge.OBJECT_NAME, contract.bridgeObject);
    assert.deepEqual([...core.ShellBridge.CAPABILITIES].sort(), Object.keys(contract.capabilities).sort());
  });

  it('the lesson file name leccion-YYYY-MM-DD.json satisfies the saveFile name pattern', () => {
    assert.equal(typeof core.lessonFileName, 'function', 'CanvasCore.lessonFileName is not built yet');
    const name = core.lessonFileName(new Date('2026-12-11T10:00:00Z'));
    assert.equal(name, 'leccion-2026-12-11.json');
    assert.match(name, new RegExp(contract.capabilities.saveFile.args.name.pattern));
  });
});
