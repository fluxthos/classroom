// tests/probe-pen.test.js — probe v2 core logic: classifier (AC2), evidence.complete (AC3), P recorder and stats (AC4),
// P answers and P6 fields (AC5), P7 metadata-only import (AC6), older stored runs (AC8).
// Spec: .tlk/features/2026-11-23-probe-analysis/spec.md. Pure functions only; the pad, Overlay and the file picker are board items.
const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const zlib = require('node:zlib');
const core = require('../probe/probe-core.js');
const { ProbeStore, computeEvidenceComplete } = core;

function mockStorage() {
  const m = new Map();
  return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k), keys: () => [...m.keys()] };
}

const ONE_EVENT = core.computePenStats([{ kind: 'pointerdown', pointerType: 'touch', pointerId: 1, width: 20, height: 20, pressure: 0.5 }]);
const ANSWERED = {
  P1: { answers: { overlayOpened: 'yes' } },
  P2: { answers: { overlayOpened: 'no' } },
  P3: { answers: { overlayOpened: 'unknown' } },
  P4: { stats: ONE_EVENT, recordedAt: '2026-11-23T10:00:00.000Z' },
  P5: { answers: { passedThrough: 'no', overlayDrew: 'yes' } }
};

function completeStore(storage) {
  const s = new ProbeStore(storage || mockStorage());
  s.state.operator.boardModel = 'SBID-MX075-V5';
  s.setScenarioResult('A', 'pass', { ua: 'x' });
  for (const [id, t] of Object.entries(ANSWERED)) s.setPenTrial(id, t);
  return s;
}

describe('AC2 — classifier: Android Chrome in desktop-site mode', () => {
  const desktopUa = 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/157.0.0.0 Safari/537.36';
  it('X11 Linux UA + platform "Linux armv81" + 5 touch points → android-desktop-ua', () => {
    const r = core.classifyHost({ userAgent: desktopUa, platform: 'Linux armv81', maxTouchPoints: 5, screenWidth: 1652, screenHeight: 930 });
    assert.equal(r.classification, 'android-desktop-ua');
    assert.ok(r.confidence > 0.5);
  });
  it('aarch64 platform counts too; case does not matter', () => {
    assert.equal(core.classifyHost({ userAgent: desktopUa, platform: 'linux AARCH64', maxTouchPoints: 10 }).classification, 'android-desktop-ua');
  });
  it('a real Android UA is unchanged (android-touch)', () => {
    const r = core.classifyHost({ userAgent: 'Mozilla/5.0 (Linux; Android 13; SBID-MX075) AppleWebKit/537.36 Chrome/157.0.0.0 Safari/537.36', platform: 'Linux armv81', maxTouchPoints: 5, screenWidth: 1920, screenHeight: 1080 });
    assert.equal(r.classification, 'android-touch');
  });
  it('desktop Linux on x86, or an arm platform with no touch, is not android-desktop-ua', () => {
    assert.equal(core.classifyHost({ userAgent: desktopUa, platform: 'Linux x86_64', maxTouchPoints: 5 }).classification, 'other');
    assert.equal(core.classifyHost({ userAgent: desktopUa, platform: 'Linux armv81', maxTouchPoints: 0 }).classification, 'other');
  });
});

describe('AC3 — evidence.complete (v2 rule: board model + A + P1–P5)', () => {
  it('all present → true, nothing missing', () => {
    const ev = computeEvidenceComplete(completeStore().state);
    assert.equal(ev.complete, true);
    assert.deepEqual(ev.missing, []);
  });
  it('missing board model → false; a text that is no model does not count', () => {
    const s = completeStore();
    s.state.operator.boardModel = '';
    let ev = computeEvidenceComplete(s.state);
    assert.equal(ev.complete, false);
    assert.deepEqual(ev.missing, ['operator:boardModel']);
    s.state.operator.boardModel = 'iQ 4 board';
    assert.deepEqual(computeEvidenceComplete(s.state).missing, ['operator:boardModel']);
    s.state.operator.boardModel = 'MAX board';
    assert.deepEqual(computeEvidenceComplete(s.state).missing, ['operator:boardModel']);
    for (const ok of ['SBID-MX075-V5', 'SBID-GX165-V3', 'sbid gx 175', 'GX165', 'MX075', 'MX (V5)']) {
      s.state.operator.boardModel = ok;
      assert.equal(computeEvidenceComplete(s.state).complete, true, ok);
    }
  });
  it('the host classification no longer decides: the board is confirmed only by the model', () => {
    const s = completeStore();
    s.state.host.classification = 'windows-desktop';
    assert.equal(computeEvidenceComplete(s.state).complete, true);
  });
  it('A not terminal → false', () => {
    const s = completeStore();
    s.state.scenarios.A.status = 'running';
    assert.deepEqual(computeEvidenceComplete(s.state).missing, ['scenario:A']);
  });
  for (const id of ['P1', 'P2', 'P3', 'P4', 'P5']) {
    it(`${id} missing → false`, () => {
      const s = completeStore();
      s.state.pen.trials[id] = { answers: {}, notes: '', na: false, stats: null };
      const ev = computeEvidenceComplete(s.state);
      assert.equal(ev.complete, false);
      assert.deepEqual(ev.missing, ['trial:' + id]);
    });
  }
  it('P5 needs both answers; P4 needs ≥ 1 recorded event', () => {
    const s = completeStore();
    s.setPenTrial('P5', { answers: { passedThrough: 'yes' } });
    assert.deepEqual(computeEvidenceComplete(s.state).missing, ['trial:P5']);
    s.setPenTrial('P5', ANSWERED.P5);
    s.setPenTrial('P4', { stats: core.computePenStats([]), recordedAt: '2026-11-23T10:00:00.000Z' });
    assert.deepEqual(computeEvidenceComplete(s.state).missing, ['trial:P4']);
  });
  it('n/a without a reason is not terminal; n/a with a reason is', () => {
    const s = completeStore();
    s.state.pen.trials.P2 = { answers: {}, notes: '  ', na: true };
    assert.deepEqual(computeEvidenceComplete(s.state).missing, ['trial:P2']);
    assert.throws(() => s.setPenTrial('P2', { na: true, notes: '' }), /na-needs-reason/);
    s.setPenTrial('P2', { na: true, notes: 'thick nib missing' });
    assert.equal(computeEvidenceComplete(s.state).complete, true);
    s.state.scenarios.A = { status: 'na', notes: '', payload: null };
    assert.deepEqual(computeEvidenceComplete(s.state).missing, ['scenario:A']);
  });
  it('optional items (P6–P8, H3, H3b, H5g, H6) are reported in optional.done, never in missing', () => {
    const s = completeStore();
    let ev = computeEvidenceComplete(s.state);
    assert.deepEqual(ev.optional.done, []);
    assert.deepEqual(ev.optional.open, ['P6', 'P7', 'P8', 'H3', 'H3b', 'H5g', 'H6']);
    s.setPenTrial('P8', { answers: { overlayOpened: 'yes' } });
    s.setPenTrial('P7', { answers: { filePath: '/sdcard/Pictures/Overlay' } });
    ev = computeEvidenceComplete(s.state);
    assert.deepEqual(ev.optional.done, ['P7', 'P8']);
    assert.equal(ev.complete, true);
  });
  it('the store keeps evidence and P status in step', () => {
    const s = completeStore();
    assert.equal(s.state.evidence.complete, true);
    assert.equal(s.state.scenarios.P.status, 'pass');
    for (const id of core.P_REQUIRED) s.setPenTrial(id, { na: true, notes: 'no pen' });
    assert.equal(s.state.scenarios.P.status, 'na');
  });
  it('answers are validated', () => {
    const s = new ProbeStore(mockStorage());
    assert.throws(() => s.setPenTrial('P1', { answers: { overlayOpened: 'maybe' } }));
    assert.throws(() => s.setPenTrial('P1', { answers: { overlayDrew: 'yes' } }));
    assert.throws(() => s.setPenTrial('P9', {}));
  });
});

describe('AC4 — P recorder fields and stats', () => {
  const timeline = [
    { kind: 'pointerdown', pointerType: 'pen', pointerId: 1, width: 1, height: 1, pressure: 0.2, tiltX: 0, tiltY: 0 },
    { kind: 'pointermove', pointerType: 'pen', pointerId: 1, width: 1, height: 1, pressure: 0.6, tiltX: 50, tiltY: 0 },
    { kind: 'pointermove', pointerType: 'pen', pointerId: 1, width: 3, height: 3, pressure: 0.9 },
    { kind: 'pointerup', pointerType: 'pen', pointerId: 1, width: 1, height: 1, pressure: 0 },
    { kind: 'pointerdown', pointerType: 'touch', pointerId: 7, width: 20, height: 30, pressure: 0.5 },
    { kind: 'pointermove', pointerType: 'touch', pointerId: 7, width: 24, height: 28, pressure: 0.5 },
    { kind: 'pointercancel', pointerType: 'touch', pointerId: 7, width: 40, height: 50, pressure: 0 },
    { kind: 'blur' },
    { kind: 'pointerdown', pointerType: 'touch', pointerId: 8, width: 10, height: 12, pressure: 0.5 },
    { kind: 'pointerup', pointerType: 'touch', pointerId: 8, width: 10, height: 12, pressure: 0 }
  ];
  it('stats on a synthetic mixed pen / touch timeline', () => {
    const s = core.computePenStats(timeline);
    assert.equal(s.events, 9);
    assert.equal(s.byType.pen.events, 4);
    assert.equal(s.byType.touch.events, 5);
    assert.deepEqual(s.byType.pen.width, { median: 1, max: 3 });
    assert.deepEqual(s.byType.pen.height, { median: 1, max: 3 });
    assert.deepEqual(s.byType.touch.width, { median: 20, max: 40 });
    assert.deepEqual(s.byType.touch.height, { median: 28, max: 50 });
    assert.equal(s.byType.pen.maxPressure, 0.9);
    assert.equal(s.byType.touch.maxPressure, 0.5);
    assert.equal(s.maxPressure, 0.9);
    assert.equal(s.byType.pen.tilt, true);
    assert.equal(s.byType.touch.tilt, false);
    assert.equal(s.tiltReported, true);
    assert.equal(s.byType.pen.strokes, 1);
    assert.deepEqual(s.byType.pen.eventsPerStroke, { median: 4, max: 4 });
    assert.equal(s.byType.touch.strokes, 2);
    assert.deepEqual(s.byType.touch.eventsPerStroke, { median: 2.5, max: 3 });
    assert.equal(s.strokes, 3);
    assert.deepEqual(s.eventsPerStroke, { median: 3, max: 4 });
  });
  it('a stroke still open at the end counts with the events it has', () => {
    const s = core.computePenStats(timeline.slice(0, 3));
    assert.equal(s.strokes, 1);
    assert.deepEqual(s.eventsPerStroke, { median: 3, max: 3 });
  });
  it('the recorder keeps every listed field, caps the timeline at 2000 and still counts every event in stats', () => {
    const rec = core.createPenRecorder({ cap: 2000 });
    const evt = { kind: 'pointerdown', pointerType: 'pen', pointerId: 3, isPrimary: true, x: 10, y: 20, width: 2, height: 3, pressure: 0.4, tiltX: 12, tiltY: -8, twist: 90, t: 1 };
    rec.add(evt);
    for (let i = 0; i < 6000; i++) rec.add({ kind: 'pointermove', pointerType: 'pen', pointerId: 3, width: 2, height: 3, pressure: 0.5, tiltX: 0, tiltY: 0, twist: 0, isPrimary: true, t: 2 + i });
    rec.add({ kind: 'focus', t: 9000 });
    const snap = rec.snapshot();
    assert.deepEqual(snap.entries[0], evt);
    for (const k of ['pointerType', 'width', 'height', 'pressure', 'tiltX', 'tiltY', 'twist', 'isPrimary']) assert.ok(k in snap.entries[0], k);
    assert.ok(snap.entries.length <= 2000);
    assert.equal(snap.truncated, true);
    assert.equal(snap.stats.events, 6001);
    assert.equal(snap.counts.pointermove.pen, 6000);
  });
  it('finalizePenTrial stores answers, notes, timeline, counts, stats and taps; readout names pen, touch and w×h per type', () => {
    const rec = core.createPenRecorder({ cap: 2000 });
    for (const e of timeline) rec.add(e);
    const t = core.finalizePenTrial('P1', { answers: { overlayOpened: 'no' }, notes: 'n', taps: [42] }, rec);
    for (const k of ['answers', 'notes', 'na', 'timeline', 'truncated', 'counts', 'stats', 'taps', 'recordedAt']) assert.ok(k in t, k);
    assert.equal(t.timeline.length, timeline.length - 1, 'the 2nd of 3 pointermoves is sampled out of the timeline');
    assert.equal(t.stats.events, 9, 'stats still count every pointer event');
    assert.deepEqual(t.taps, [42]);
    const r = core.penReadout(t.stats);
    assert.equal(r.en, 'pen events: 4 · touch: 5 · median contact w×h: pen 1×1, touch 20×28');
    assert.match(r.es, /eventos de lápiz: 4 · táctil: 5/);
    assert.equal(core.penReadout(null).en, 'pen events: 0 · touch: 0 · median contact w×h: —');
  });
});

describe('AC5 — P answers and P6 fields are stored and exported', () => {
  it('P1/P2/P3/P5/P6 answers, P6 fullscreenGranted and displayMode reach the export', () => {
    const s = completeStore();
    const p6 = core.finalizePenTrial('P6', { answers: { overlayOpened: 'yes' }, fullscreenGranted: true, displayMode: 'standalone' }, core.createPenRecorder({}));
    s.setPenTrial('P6', p6);
    const x = s.exportPayload();
    assert.equal(x.pen.trials.P1.answers.overlayOpened, 'yes');
    assert.equal(x.pen.trials.P2.answers.overlayOpened, 'no');
    assert.equal(x.pen.trials.P3.answers.overlayOpened, 'unknown');
    assert.deepEqual(x.pen.trials.P5.answers, { passedThrough: 'no', overlayDrew: 'yes' });
    assert.equal(x.pen.trials.P6.answers.overlayOpened, 'yes');
    assert.equal(x.pen.trials.P6.fullscreenGranted, true);
    assert.equal(x.pen.trials.P6.displayMode, 'standalone');
    const refused = core.finalizePenTrial('P6', { fullscreenGranted: false, displayMode: 'browser' }, null);
    assert.equal(refused.fullscreenGranted, false);
    assert.equal(refused.displayMode, 'browser');
  });
});

describe('AC6 — P7 import keeps metadata only', () => {
  function png(width, height) {
    const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(width, 0); ihdr.writeUInt32BE(height, 4); ihdr[8] = 8; ihdr[9] = 6;
    const chunk = (type, data) => { const l = Buffer.alloc(4); l.writeUInt32BE(data.length); return Buffer.concat([l, Buffer.from(type), data, Buffer.alloc(4)]); };
    return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(Buffer.alloc((width * 4 + 1) * height))), chunk('IEND', Buffer.alloc(0))]);
  }
  const bytes = new Uint8Array(png(40, 30));
  const meta = core.describeOverlayImport(bytes, { mime: 'image/png', lastModified: Date.UTC(2026, 10, 23, 10, 5), screenWidth: 1652, screenHeight: 930, dpr: 2.325 });
  it('records MIME, byte size, pixel size, transparency, lastModified and the screen in device px — nothing else', () => {
    assert.deepEqual(Object.keys(meta).sort(), ['byteSize', 'hasAlpha', 'height', 'lastModified', 'mime', 'screenPx', 'width']);
    assert.equal(meta.mime, 'image/png');
    assert.equal(meta.byteSize, bytes.length);
    assert.equal(meta.width, 40);
    assert.equal(meta.height, 30);
    assert.equal(meta.hasAlpha, true);
    assert.equal(meta.lastModified, '2026-11-23T10:05:00.000Z');
    assert.deepEqual(meta.screenPx, { width: 3841, height: 2162 });
  });
  it('a format without a parsed header takes the decoded size; transparency stays unknown', () => {
    const webp = core.describeOverlayImport(new Uint8Array([82, 73, 70, 70, 0, 0, 0, 0]), { mime: 'image/webp', width: 1920, height: 1080, screenWidth: 1920, screenHeight: 1080 });
    assert.equal(webp.width, 1920);
    assert.equal(webp.height, 1080);
    assert.equal(webp.hasAlpha, null);
    assert.equal(webp.lastModified, null);
  });
  it('no image bytes in state, export, log or storage', () => {
    const st = mockStorage();
    const s = completeStore(st);
    s.setPenFile(Object.assign({ bytes: Array.from(bytes), dataUrl: 'data:image/png;base64,' + Buffer.from(bytes).toString('base64') }, meta));
    s.setPenTrial('P7', { answers: { filePath: '/sdcard/Pictures' } });
    s.log('P7: imported image/png 40×30 (metadata only)');
    assert.deepEqual(Object.keys(s.state.pen.trials.P7.file).sort(), Object.keys(meta).sort());
    const b64 = Buffer.from(bytes).toString('base64').slice(0, 16);
    for (const text of [JSON.stringify(s.state), JSON.stringify(s.exportPayload()), JSON.stringify(s.state.log), ...st.keys().map((k) => st.getItem(k))]) {
      assert.doesNotMatch(text, /IHDR|"bytes"|dataUrl|data:image/);
      assert.ok(!text.includes(b64), 'base64 of the image');
    }
    assert.equal(s.exportPayload().pen.trials.P7.file.width, 40);
  });
  it('saving P7 again keeps the import', () => {
    const s = completeStore();
    s.setPenFile(meta);
    s.setPenTrial('P7', { answers: { filePath: '/sdcard/Pictures' } });
    assert.equal(s.state.pen.trials.P7.file.byteSize, bytes.length);
    assert.throws(() => s.setPenFile({ width: 3 }));
  });
});

describe('AC8 — an older stored run is exported or discarded, never restored', () => {
  const KEY = 'smart-board-probe:last';
  const v1 = '{"version":"0.1.0","runId":"probe_old_v1","startedAt":"2026-11-23T07:58:00.000Z","scenarios":{"A":{"status":"pass"}},"log":[]}';
  it('a v1 (0.1.x) run is classified old and not restored; the stored text stays untouched', () => {
    const st = mockStorage();
    st.setItem(KEY, v1);
    assert.deepEqual(core.inspectSavedRun(v1), { kind: 'old', version: '0.1.0', startedAt: '2026-11-23T07:58:00.000Z' });
    const s = new ProbeStore(st);
    const fresh = JSON.stringify(s.state);
    assert.equal(s.restore(), false);
    assert.equal(JSON.stringify(s.state), fresh);
    assert.equal(st.getItem(KEY), v1);
  });
  it('"Export old visit" yields the stored text byte for byte as JSON', () => {
    const f = core.oldVisitFile(v1, core.inspectSavedRun(v1));
    assert.equal(f.content, v1);
    assert.equal(f.type, 'application/json');
    assert.match(f.name, /^probe-v0\.1\.0-\d{8}-\d{4}\.json$/);
  });
  it('"Discard" clears it', () => {
    const st = mockStorage();
    st.setItem(KEY, v1);
    new ProbeStore(st).clearSaved();
    assert.equal(st.getItem(KEY), null);
  });
  it('a v2 run is current and restores; unreadable text is invalid', () => {
    const st = mockStorage();
    completeStore(st);
    assert.equal(core.inspectSavedRun(st.getItem(KEY)).kind, 'current');
    const b = new ProbeStore(st);
    assert.equal(b.restore(), true);
    assert.equal(b.state.pen.trials.P1.answers.overlayOpened, 'yes');
    assert.equal(core.inspectSavedRun('{not json').kind, 'invalid');
    assert.equal(core.inspectSavedRun('[1,2]').kind, 'invalid');
  });
});
