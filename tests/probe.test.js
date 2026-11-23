// tests/probe.test.js — smart-board-probe v2 base suite: export shape, classifier, restore, bilingual script, offline.
// Spec: .tlk/features/2026-11-23-probe-analysis/spec.md (v2 "pen path").
const { describe, it, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const {
  classifyHost,
  ProbeStore,
  BILINGUAL
} = require('../probe/probe-core.js');

// Mock localStorage
function createMockStorage() {
  const store = new Map();
  return {
    getItem: (k) => store.get(k) || null,
    setItem: (k, v) => store.set(k, String(v)),
    removeItem: (k) => store.delete(k),
    clear: () => store.clear()
  };
}

describe('smart-board-probe v2 base suite', () => {

  let mockStorage;
  let probeStore;

  beforeEach(() => {
    mockStorage = createMockStorage();
    probeStore = new ProbeStore(mockStorage);
  });

  it('Export: version 0.2.0 with host, operator, evidence, scenarios (A, G, P), pen, overlayFollow, delivery, log', () => {
    probeStore.log('Initial setup');
    const exported = probeStore.exportPayload();

    assert.equal(exported.version, '0.2.0');
    assert.ok(exported.runId.startsWith('probe_'));
    assert.ok(exported.startedAt);
    assert.ok(exported.exportedAt);
    assert.ok(exported.finishedAt);
    assert.equal(typeof exported.durationSeconds, 'number');
    for (const key of ['host', 'operator', 'evidence', 'scenarios', 'pen', 'overlayFollow', 'delivery', 'log']) assert.ok(key in exported, key);
    assert.equal(typeof exported.operator.gxModel, 'string');
    assert.equal(exported.log.length, 1);
    assert.equal(exported.log[0].message, 'Initial setup');
    assert.deepEqual(exported.scenarios.map((s) => s.id).sort(), ['A', 'G', 'P']);
    for (const sc of exported.scenarios) for (const key of ['id', 'status', 'notes', 'raw']) assert.ok(key in sc, sc.id + '.' + key);
    assert.deepEqual(Object.keys(exported.pen.trials), ['P1', 'P2', 'P3', 'P4', 'P5', 'P6', 'P7', 'P8']);
    assert.equal(typeof exported.evidence.complete, 'boolean');
    assert.ok(Array.isArray(exported.evidence.optional.done));
    JSON.parse(JSON.stringify(exported));
  });

  it('Export top-level keys are exactly the v2 set', () => {
    assert.deepEqual(Object.keys(probeStore.exportPayload()).sort(), [
      'activeSeconds', 'delivery', 'durationSeconds', 'evidence', 'exportedAt', 'finishedAt', 'host', 'log', 'operator',
      'overlayFollow', 'pen', 'runId', 'scenarios', 'startedAt', 'version'
    ]);
    assert.deepEqual(Object.keys(probeStore.exportPayload().operator).sort(), ['browsers', 'gxModel']);
  });

  it('Fingerprint identifies gx-android, desktop and iQ hints with a confidence', () => {
    const gxHost = classifyHost({
      userAgent: 'Mozilla/5.0 (Linux; Android 11; SMART Board GX) AppleWebKit/537.36 Chrome/118.0.0.0 Mobile Safari/537.36',
      maxTouchPoints: 20,
      platform: 'Linux armv8l',
      screenWidth: 1920,
      screenHeight: 1080
    });
    assert.equal(gxHost.classification, 'gx-android');
    assert.ok(gxHost.confidence >= 0.8);

    const winHost = classifyHost({
      userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/120.0.0.0 Safari/537.36',
      maxTouchPoints: 0,
      platform: 'Win32'
    });
    assert.equal(winHost.classification, 'windows-desktop');

    const iqHost = classifyHost({
      userAgent: 'Mozilla/5.0 (Linux; Android 9; am30-smartemb Build/PPR1) Chrome/90.0.0.0',
      maxTouchPoints: 10,
      platform: 'Linux'
    });
    assert.equal(iqHost.classification, 'iq3');
  });

  it('Restore: a saved v2 run comes back from localStorage', () => {
    probeStore.setScenarioResult('A', 'pass', { test: 'done' });
    probeStore.log('Saved before restart');

    const newStore = new ProbeStore(mockStorage);
    assert.equal(newStore.restore(), true);
    assert.equal(newStore.state.scenarios.A.status, 'pass');
    assert.equal(newStore.state.log.some((l) => l.message === 'Saved before restart'), true);
  });

  it('Bilingual dictionary covers the operator script, scenarios and every P trial', () => {
    assert.ok(BILINGUAL.title.es);
    assert.ok(BILINGUAL.title.en);
    assert.equal(BILINGUAL.steps.length, 8); // 1, 1b, 2..7
    for (const step of BILINGUAL.steps) {
      assert.ok(step.num);
      assert.ok(step.es.length > 5);
      assert.ok(step.en.length > 5);
    }
    for (const s of BILINGUAL.scenarios) assert.ok(s.es && s.en, s.id);
    for (const [id, t] of Object.entries(BILINGUAL.penTrials)) {
      for (const k of ['es', 'en', 'doEs', 'doEn']) assert.ok(t[k] && t[k].length > 3, `${id}.${k}`);
      for (const q of t.ask) assert.ok(q.es && q.en, `${id}.${q.key}`);
    }
    for (const k of ['oldVisitTitle', 'oldVisitExport']) assert.ok(BILINGUAL[k].es && BILINGUAL[k].en, k);
  });

  it('Probe works offline with zero mandatory server dependencies', () => {
    const store = new ProbeStore(null);
    store.log('Offline session');
    const payload = store.exportPayload();
    assert.ok(payload);
    assert.equal(payload.log[0].message, 'Offline session');
  });
});
