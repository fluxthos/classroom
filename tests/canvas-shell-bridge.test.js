// tests/canvas-shell-bridge.test.js — pizarra-webview-shell AC5 (page adapter against the contract), AC6 (bridge present / absent).
// Spec: .tlk/features/2026-12-11-pizarra-webview-shell/spec.md, plan: tech-plan.md (DR-1, DR-2, §4 page adapter).
// Red-first: CanvasCore.ShellBridge is not built yet. The adapter talks to a MessagePort-like object (androidx.webkit
// addWebMessageListener exposes window.PizarraShell with postMessage(string) and addEventListener('message')); tests use a fake port.
const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const core = require('../canvas/canvas-core.js');
const { loadContract, validateShape, fakePort, okReply, failReply } = require('./helpers/shell-contract.js');

const contract = loadContract();
const SB = () => { assert.equal(typeof core.ShellBridge, 'function', 'CanvasCore.ShellBridge is not built yet'); return core.ShellBridge; };
const exampleFor = (cap, i = 0) => contract.capabilities[cap].examples[i];

describe('AC6: the page detects the shell only through the bridge object', () => {
  it('no bridge (Chrome, desktop, TWA): detect returns null', () => {
    const { detect } = SB();
    assert.equal(detect({}), null);
    assert.equal(detect({ PizarraShell: undefined }), null);
    assert.equal(detect(null), null);
  });

  it('an object that is not a message port (no postMessage / addEventListener) is not a bridge', () => {
    const { detect } = SB();
    assert.equal(detect({ PizarraShell: {} }), null);
    assert.equal(detect({ PizarraShell: { postMessage() {} } }), null);
    assert.equal(detect({ PizarraShell: 'yes' }), null);
  });

  it('a window carrying PizarraShell with postMessage and addEventListener yields a bridge', () => {
    const { detect } = SB();
    assert.ok(detect({ PizarraShell: fakePort() }));
  });

  it('other window properties never count as a bridge (no sniffing of the user agent or of Android globals)', () => {
    const { detect } = SB();
    assert.equal(detect({ Android: { postMessage() {}, addEventListener() {} }, navigator: { userAgent: 'wv' } }), null);
  });
});

describe('AC5: requests and typed results follow the contract', () => {
  it('every capability posts {v, id, cap, args}, with args and v taken from the contract', async () => {
    const SBc = SB();
    for (const cap of Object.keys(contract.capabilities)) {
      const ex = exampleFor(cap);
      const port = fakePort((req) => okReply(req, ex.result));
      const bridge = new SBc(port);
      await bridge.call(cap, ex.args);
      assert.equal(port.sent.length, 1, cap);
      const req = port.sent[0];
      assert.equal(req.v, contract.contractVersion);
      assert.equal(typeof req.id, 'string');
      assert.ok(req.id.length > 0);
      assert.equal(req.cap, cap);
      assert.deepEqual(validateShape(contract.capabilities[cap].args, req.args), [], cap);
    }
  });

  it('typed methods send the contract args and resolve with the contract result', async () => {
    const SBc = SB();
    const mk = (cap, i) => { const ex = exampleFor(cap, i); const port = fakePort((r) => okReply(r, ex.result)); return { ex, port, bridge: new SBc(port) }; };

    let t = mk('info');
    assert.deepEqual(await t.bridge.info(), t.ex.result);
    assert.deepEqual(t.port.sent[0].args, {});

    t = mk('saveFile');
    assert.deepEqual(await t.bridge.saveFile({ name: t.ex.args.name, mime: 'application/json', text: t.ex.args.text }), t.ex.result);
    assert.deepEqual(t.port.sent[0].args, t.ex.args);

    t = mk('openExternal');
    assert.deepEqual(await t.bridge.openExternal(t.ex.args.url), { ok: true });
    assert.deepEqual(t.port.sent[0].args, { url: t.ex.args.url });

    t = mk('openAnnotationSettings');
    const r = await t.bridge.openAnnotationSettings();
    assert.equal(r.opened, 'annotation');
    assert.deepEqual(t.port.sent[0].args, {});
  });

  it('the file the shell really wrote is what the page gets back (" (1)" rename passes through)', async () => {
    const SBc = SB();
    const renamed = exampleFor('saveFile', 1);
    const bridge = new SBc(fakePort((r) => okReply(r, renamed.result)));
    const out = await bridge.saveFile({ name: renamed.args.name, mime: 'application/json', text: '{}' });
    assert.deepEqual(out, { ok: true, folder: 'Download', name: 'leccion-2026-12-11 (1).json' });
  });
});

describe('AC5: concurrency and noise', () => {
  it('replies are matched by id, in any order; ids are unique', async () => {
    const SBc = SB();
    const pending = [];
    const port = fakePort((req) => { pending.push(req); return null; });
    const bridge = new SBc(port);
    const a = bridge.call('openExternal', { url: 'https://a.example/' });
    const b = bridge.call('openExternal', { url: 'https://b.example/' });
    assert.equal(pending.length, 2);
    assert.notEqual(pending[0].id, pending[1].id);
    port.emit(JSON.stringify(okReply(pending[1], { ok: true })));
    port.emit(JSON.stringify(okReply(pending[0], { ok: false })));
    assert.deepEqual(await a, { ok: false });
    assert.deepEqual(await b, { ok: true });
  });

  it('ignores non-string data, invalid JSON, unknown ids and wrong contract versions', async () => {
    const SBc = SB();
    let req;
    const port = fakePort((r) => { req = r; return null; });
    const bridge = new SBc(port, { timeoutMs: 200 });
    const p = bridge.call('info', {});
    port.emit({ not: 'a string' });
    port.emit('not json');
    port.emit(JSON.stringify({ v: 1, id: 'other', ok: true, result: { shellVersionName: 'x', shellVersionCode: 1, contractVersion: 1 } }));
    port.emit(JSON.stringify({ v: 999, id: req.id, ok: true, result: { shellVersionName: 'x', shellVersionCode: 1, contractVersion: 1 } }));
    port.emit(JSON.stringify(okReply(req, exampleFor('info').result)));
    assert.deepEqual(await p, exampleFor('info').result);
  });
});

describe('AC6: failures degrade to the web behaviour, never throw out of the typed methods', () => {
  it('call rejects with the contract error code on ok:false and for an unknown capability (nothing is posted)', async () => {
    const SBc = SB();
    const port = fakePort((r) => failReply(r, 'denied'));
    const bridge = new SBc(port);
    await assert.rejects(bridge.call('saveFile', exampleFor('saveFile').args), (e) => e.code === 'denied');
    await assert.rejects(bridge.call('rm-rf', {}), (e) => e.code === 'unknown-capability');
    assert.equal(port.sent.length, 1);
  });

  it('shell replies with an error: info -> null, saveFile -> {ok:false}, openExternal -> {ok:false}, openAnnotationSettings -> {opened:"none"}', async () => {
    const SBc = SB();
    const bridge = new SBc(fakePort((r) => failReply(r, 'failed')));
    assert.equal(await bridge.info(), null);
    assert.deepEqual(await bridge.saveFile({ name: 'a.json', mime: 'application/json', text: '{}' }), { ok: false });
    assert.deepEqual(await bridge.openExternal('https://example.com/'), { ok: false });
    assert.deepEqual(await bridge.openAnnotationSettings(), { opened: 'none' });
  });

  it('shell never answers: call rejects with timeout, typed methods fall back', async () => {
    const SBc = SB();
    const bridge = new SBc(fakePort(() => null), { timeoutMs: 20 });
    await assert.rejects(bridge.call('info', {}), (e) => e.code === 'timeout');
    assert.equal(await bridge.info(), null);
    assert.deepEqual(await bridge.openAnnotationSettings(), { opened: 'none' });
  });

  it('postMessage throws (port closed): typed methods fall back', async () => {
    const SBc = SB();
    const port = fakePort();
    port.postMessage = () => { throw new Error('closed'); };
    const bridge = new SBc(port);
    assert.deepEqual(await bridge.saveFile({ name: 'a.json', mime: 'application/json', text: '{}' }), { ok: false });
    assert.deepEqual(await bridge.openExternal('https://example.com/'), { ok: false });
  });

  it('a reply that breaks the contract shape is treated as failure (opened:"banana", saveFile ok without folder/name, info without versions)', async () => {
    const SBc = SB();
    const bridge = new SBc(fakePort((r) => okReply(r,
      r.cap === 'openAnnotationSettings' ? { opened: 'banana' }
        : r.cap === 'saveFile' ? { ok: true }
          : r.cap === 'openExternal' ? { ok: 'yes' }
            : { contractVersion: 1 })));
    assert.deepEqual(await bridge.openAnnotationSettings(), { opened: 'none' });
    assert.deepEqual(await bridge.saveFile({ name: 'a.json', mime: 'application/json', text: '{}' }), { ok: false });
    assert.deepEqual(await bridge.openExternal('https://example.com/'), { ok: false });
    assert.equal(await bridge.info(), null);
  });

  it('a shell built for a newer contract still answers info with both numbers; the adapter does not judge the mismatch (UX §4)', async () => {
    const SBc = SB();
    const info = { shellVersionName: '9.0.0', shellVersionCode: 90, contractVersion: 7, webViewVersion: '140.0.0.0' };
    const bridge = new SBc(fakePort((r) => okReply(r, info)));
    assert.deepEqual(await bridge.info(), info);
  });
});
