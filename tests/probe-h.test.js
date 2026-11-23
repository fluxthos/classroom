// tests/probe-h.test.js — scenario H v2 (H3 retest, H3b canvas, H5g, H6) + the shared trial recorder, surfaces, dock and
// the operator script. Pure functions only; board-only behaviour (real Overlay, real share) stays an operator checklist item.
const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const core = require('../probe/probe-core.js');
const { ProbeStore, BILINGUAL, computeEvidenceComplete } = core;

function mockStorage() {
  const m = new Map();
  return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k) };
}
const read = (...p) => fs.readFileSync(path.join(__dirname, '..', ...p), 'utf8');
const T = (verdict, extra) => ({ verdict, overlayOn: true, notes: '', ...(extra || {}) });

describe('H — verdict gating', () => {
  it('H3 and H3b take follows | stays | partial | n/a; the verdict waits for "Overlay was ON"; n/a needs a reason', () => {
    const v = core.validateTrialVerdict;
    for (const id of ['H3', 'H3b']) {
      assert.equal(v(id, 'follows', { overlayOn: false }).ok, false, id);
      assert.equal(v(id, 'follows', { overlayOn: true }).ok, true, id);
      assert.equal(v(id, 'stays', { overlayOn: true }).ok, true, id);
      assert.equal(v(id, 'partial', { overlayOn: true }).ok, true, id);
      assert.equal(v(id, 'scales', { overlayOn: true }).ok, false, id);
      assert.equal(v(id, 'n/a', { overlayOn: true, notes: '' }).ok, false, id);
      assert.equal(v(id, 'n/a', { overlayOn: false, notes: 'pen dead' }).ok, true, id);
    }
    assert.deepEqual(core.H_IDS, ['H3', 'H3b']);
    assert.equal(v('H9', 'follows', { overlayOn: true }).error, 'unknown-trial');
  });
  it('finalizeTrial stores verdict, notes, timeline, counts and taps, and flags recalled when no events were seen', () => {
    const rec = core.createTrialRecorder({ cap: 2000 });
    const quiet = core.finalizeTrial('H3', { verdict: 'follows', overlayOn: true, notes: 'x', taps: [5] }, rec);
    assert.deepEqual(Object.keys(quiet).sort(), ['counts', 'notes', 'overlayOn', 'recalled', 'taps', 'timeline', 'truncated', 'verdict']);
    assert.equal(quiet.recalled, true);
    assert.deepEqual(quiet.timeline, []);
    assert.deepEqual(quiet.taps, [5]);
    const rec2 = core.createTrialRecorder({ cap: 2000 });
    rec2.add({ kind: 'pointerdown', pointerType: 'touch', t: 1 });
    assert.equal(core.finalizeTrial('H3b', { verdict: 'stays', overlayOn: true, notes: '' }, rec2).recalled, false);
  });
});

describe('Trial recorder (shared by P and H)', () => {
  it('counts per pointerType stay exact and storage is capped at 2000 with truncated:true', () => {
    const rec = core.createTrialRecorder({ cap: 2000 });
    for (let i = 0; i < 5000; i++) rec.add({ kind: 'pointermove', pointerType: i % 2 ? 'pen' : 'touch', t: i });
    const s = rec.snapshot();
    assert.ok(s.entries.length <= 2000, `stored ${s.entries.length}`);
    assert.equal(s.counts.pointermove.pen + s.counts.pointermove.touch, 5000);
    assert.equal(s.truncated, true);
  });
  it('past the cap non-move events stop being stored but are still counted', () => {
    const rec = core.createTrialRecorder({ cap: 10 });
    for (let i = 0; i < 25; i++) rec.add({ kind: 'blur', t: i });
    const s = rec.snapshot();
    assert.equal(s.entries.length, 10);
    assert.equal(s.counts.blur, 25);
    assert.equal(s.truncated, true);
  });
  it('under the cap nothing is truncated; pointermove is sampled so a long drag cannot fill the cap alone', () => {
    const rec = core.createTrialRecorder({ cap: 2000 });
    rec.add({ kind: 'visibilitychange', state: 'hidden', t: 1 });
    assert.equal(rec.snapshot().truncated, false);
    for (let i = 0; i < 1500; i++) rec.add({ kind: 'pointermove', pointerType: 'touch', t: 10 + i });
    assert.ok(rec.snapshot().entries.length < 1500, 'pointermove must be sampled');
  });
  it('visualViewport and view entries keep their fields', () => {
    const rec = core.createTrialRecorder({ cap: 2000 });
    rec.add({ kind: 'vv', scale: 2, offsetLeft: 10, offsetTop: 20, t: 1 });
    rec.add({ kind: 'view', tx: 412, ty: -20, scale: 1, reach: 412, t: 2 });
    const [vv, view] = rec.snapshot().entries;
    assert.equal(vv.scale, 2); assert.equal(vv.offsetLeft, 10); assert.equal(vv.offsetTop, 20);
    assert.equal(view.tx, 412); assert.equal(view.reach, 412);
  });
  it('signals: events from 2 s before to 1 s after each "Overlay is open now" tap; no taps → []', () => {
    const f = core.computeOverlaySignals;
    const entries = [{ kind: 'blur', t: 7999 }, { kind: 'blur', t: 8000 }, { kind: 'focus', t: 10000 }, { kind: 'focus', t: 11000 }, { kind: 'focus', t: 11001 }];
    assert.deepEqual(f([], entries), []);
    const out = f([10000], entries);
    assert.equal(out.length, 1);
    assert.equal(out[0].tapAt, 10000);
    assert.deepEqual(out[0].events.map((e) => e.t), [8000, 10000, 11000]);
  });
});

describe('H — H5g and H6', () => {
  it('H5g takes only yes | no | unknown, with a settings-path note', () => {
    const s = new ProbeStore(mockStorage());
    assert.deepEqual(s.state.overlayFollow.h5g, { answer: null, note: '' });
    s.setH5g('yes', 'Ajustes → Lápiz');
    assert.deepEqual(s.state.overlayFollow.h5g, { answer: 'yes', note: 'Ajustes → Lápiz' });
    assert.throws(() => s.setH5g('maybe', ''));
  });
  it('H6 is pass with files (metadata only) or n/a with a reason', () => {
    const s = new ProbeStore(mockStorage());
    assert.throws(() => s.setH6({ status: 'na', notes: ' ' }));
    s.setH6({ status: 'na', notes: 'no Share in Overlay' });
    assert.ok(s.state.evidence.optional.done.includes('H6'));
    s.setH6({ status: 'pass', notes: '', files: [{ mime: 'image/png', byteSize: 10, width: 3, height: 2, hasAlpha: true }] });
    assert.equal(s.state.overlayFollow.h6.files.length, 1);
  });
});

describe('H — export shape, optional status, isolation', () => {
  it('overlayFollow = { trials: { H3, H3b }, h5g, h6 } — nothing else', () => {
    const x = new ProbeStore(mockStorage()).exportPayload();
    assert.deepEqual(Object.keys(x.overlayFollow).sort(), ['h5g', 'h6', 'trials']);
    assert.deepEqual(Object.keys(x.overlayFollow.trials).sort(), ['H3', 'H3b']);
  });
  it('H items are optional: they never change evidence.complete or its missing list, only optional.done', () => {
    const s = new ProbeStore(mockStorage());
    const before = computeEvidenceComplete(s.state);
    s.setHTrial('H3', T('follows')); s.setHTrial('H3b', T('stays')); s.setH5g('no', '');
    const after = computeEvidenceComplete(s.state);
    assert.equal(after.complete, before.complete);
    assert.deepEqual(after.missing, before.missing);
    for (const id of ['H3', 'H3b', 'H5g']) assert.ok(after.optional.done.includes(id), id);
    assert.ok(after.optional.open.includes('H6'));
  });
  it('H card status: idle → running → pass once H3, H3b, H5g and H6 are done', () => {
    const s = new ProbeStore(mockStorage());
    assert.equal(core.hStatus(s.state), 'idle');
    s.setHTrial('H3', T('follows'));
    assert.equal(core.hStatus(s.state), 'running');
    s.setHTrial('H3b', T('n/a', { overlayOn: false, notes: 'no time' })); s.setH5g('unknown', ''); s.setH6({ status: 'na', notes: 'not installed' });
    assert.equal(core.hStatus(s.state), 'pass');
  });
  it('restore brings back H trials, h5g and h6', () => {
    const st = mockStorage();
    const a = new ProbeStore(st);
    a.setHTrial('H3', T('stays', { notes: 'beside 008' })); a.setH5g('yes', 'X'); a.setH6({ status: 'na', notes: 'n' });
    const b = new ProbeStore(st);
    assert.equal(b.restore(), true);
    assert.equal(b.state.overlayFollow.trials.H3.verdict, 'stays');
    assert.equal(b.state.overlayFollow.h5g.answer, 'yes');
    assert.equal(b.state.overlayFollow.h6.status, 'na');
  });
});

describe('Surfaces and dock (spec v2 §Keep H, AC7, AC9)', () => {
  it('S-xform moves rows by CSS transform (H3); S-canvas repaints a canvas (H3b); S-pad is the P pad', () => {
    assert.equal(core.surfaceSpec('S-xform').scroll, 'transform');
    assert.equal(core.surfaceSpec('S-canvas').scroll, 'canvas');
    assert.equal(core.surfaceSpec('S-pad').scroll, 'none');
    assert.equal(core.SURFACE_FOR_TRIAL.H3, 'S-xform');
    assert.equal(core.SURFACE_FOR_TRIAL.H3b, 'S-canvas');
    for (const id of core.P_IDS) assert.equal(core.SURFACE_FOR_TRIAL[id], 'S-pad', id);
  });
  it('no surface draws ink; every surface owns its gestures; H surfaces mark target row 008', () => {
    for (const id of ['S-xform', 'S-canvas', 'S-pad']) {
      assert.equal(core.surfaceSpec(id).ink, false, id);
      assert.equal(core.surfaceSpec(id).touchAction, 'none', id);
    }
    assert.equal(core.surfaceSpec('S-xform').targetRow, 8);
    assert.equal(core.surfaceSpec('S-canvas').targetRow, 8);
    assert.equal(core.surfaceSpec('S-nope'), null);
  });
  it('H3b content is repainted on the canvas, never moved with a CSS transform (AC7, source check)', () => {
    const app = read('probe', 'app.js');
    const css = read('probe', 'probe.css');
    const transforms = [...app.matchAll(/(\w+)\.style\.transform\s*=/g)].map((m) => m[1]);
    assert.deepEqual(transforms, ['rows'], 'only the S-xform rows get a CSS transform');
    assert.match(app, /getElementById\('h-xrows'\)/);
    const canvasRule = css.match(/\.probe-h-canvas\s*\{[^}]*\}/)[0];
    assert.doesNotMatch(canvasRule, /transform/);
    assert.match(app, /ctx\.translate\(tx, ty\)/, 'the canvas repaints at the dragged offset');
  });
  it('the page draws no ink: one 2D context in the controller, and it paints the H3b rows only (AC9, source check)', () => {
    const app = read('probe', 'app.js');
    assert.equal((app.match(/getContext\(/g) || []).length, 1);
    const fn = app.slice(app.indexOf('function canvasDraw'), app.indexOf('const canvasRedraw'));
    assert.match(fn, /getContext\('2d'\)/);
    assert.doesNotMatch(fn, /clientX|clientY|pressure/, 'row painting never reads a pointer position');
  });
  it('dock stays reachable when the visual viewport is zoomed: tracked, or a visible "Zoom ≠ 1×" fallback', () => {
    const one = core.dockPlacement({ scale: 1, offsetLeft: 0, offsetTop: 0, width: 1920, height: 1080 });
    assert.equal(one.mode, 'fixed'); assert.equal(one.showZoomBadge, false);
    const two = core.dockPlacement({ scale: 2, offsetLeft: 300, offsetTop: 100, width: 960, height: 540 });
    assert.ok(two.mode === 'tracked' || two.showZoomBadge === true);
  });
});

describe('H6 — share target (should-have)', () => {
  const manifest = JSON.parse(read('probe', 'manifest.json'));
  it('manifest declares a POST multipart share_target for image/* and application/pdf', () => {
    const st = manifest.share_target;
    assert.ok(st, 'share_target missing');
    assert.equal(st.method, 'POST');
    assert.equal(st.enctype, 'multipart/form-data');
    const accept = st.params.files.flatMap((f) => f.accept);
    assert.ok(accept.includes('image/*') && accept.includes('application/pdf'));
  });
  function png(width, height, colorType) {
    const zlib = require('node:zlib');
    const crcT = []; for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; crcT[n] = c >>> 0; }
    const crc = (b) => { let c = 0xffffffff; for (const x of b) c = crcT[(c ^ x) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
    const chunk = (type, data) => { const t = Buffer.from(type); const l = Buffer.alloc(4); l.writeUInt32BE(data.length); const c = Buffer.alloc(4); c.writeUInt32BE(crc(Buffer.concat([t, data]))); return Buffer.concat([l, t, data, c]); };
    const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(width, 0); ihdr.writeUInt32BE(height, 4); ihdr[8] = 8; ihdr[9] = colorType;
    const bpp = colorType === 6 ? 4 : 3;
    const raw = Buffer.alloc((width * bpp + 1) * height);
    return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
  }
  it('describeSharedFile returns metadata only: mime, byteSize, width, height, hasAlpha — never the content', () => {
    const f = core.describeSharedFile;
    const rgba = png(3, 2, 6), rgb = png(3, 2, 2);
    const a = f(new Uint8Array(rgba), 'image/png');
    assert.deepEqual({ ...a }, { mime: 'image/png', byteSize: rgba.length, width: 3, height: 2, hasAlpha: true });
    assert.equal(f(new Uint8Array(rgb), 'image/png').hasAlpha, false);
    const pdf = f(new Uint8Array([37, 80, 68, 70]), 'application/pdf');
    assert.equal(pdf.byteSize, 4);
    assert.deepEqual(Object.keys(a).sort(), ['byteSize', 'hasAlpha', 'height', 'mime', 'width']);
  });
});

describe('Script and scenario list (spec v2)', () => {
  const by = (n) => BILINGUAL.steps.find((s) => s.num === n);
  it('steps are 1, 1b, 2..7: A, test send, P1–P3, P4, P5, optional P6–P8, optional H, export + send', () => {
    assert.deepEqual(BILINGUAL.steps.map((s) => s.num), [1, '1b', 2, 3, 4, 5, 6, 7]);
    assert.deepEqual(by(1).targets, ['A']);
    assert.match(by(1).en, /GX model/);
    assert.deepEqual(by('1b').targets, ['G2']);
    for (const n of [2, 3, 4, 5]) assert.deepEqual(by(n).targets, ['P'], `step ${n}`);
    assert.deepEqual(by(6).targets, ['H']);
    assert.match(by(6).en, /400 px/);
    assert.match(by(6).en, /do not press Reset/i);
    assert.ok(by(7).targets.includes('G') && by(7).targets.includes('G2'));
  });
  it('every step is bilingual, and no step tells the operator to turn Overlay off to start', () => {
    for (const s of BILINGUAL.steps) {
      assert.ok(s.es && s.en, `step ${s.num}`);
      assert.doesNotMatch(s.es + s.en, /(apaga|desactiva|turn off|dismiss|close)[^.]*overlay/i);
    }
  });
  it('the export + send step names the honest outcome words: handed/entregado for share+mail, sent/enviado for relay only', () => {
    const s = by(7);
    assert.match(s.en, /handed/i); assert.match(s.en, /sent/i); assert.match(s.en, /arrived/i);
    assert.match(s.es, /entregado/i); assert.match(s.es, /enviado/i); assert.match(s.es, /lleg/i);
  });
  it('scenario list is A, P, G, G2, H: A and P required; H optional and listed under "If time"', () => {
    const ids = BILINGUAL.scenarios.map((s) => s.id);
    assert.deepEqual(ids.slice().sort(), ['A', 'G', 'G2', 'H', 'P']);
    const m = (id) => BILINGUAL.scenarios.find((s) => s.id === id);
    assert.equal(m('A').required, true);
    assert.equal(m('P').required, true);
    assert.equal(m('H').required, false);
    assert.equal(m('H').optional, true);
    assert.equal(m('G2').card, false);
  });
});
