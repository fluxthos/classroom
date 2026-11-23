// tests/probe-send.test.js — G2 "Send results" pure logic (spec v0.4 AC19–AC24, AC27, AC28) on the v2 export.
// No DOM, no network. The relay round trip runs the real Worker core (worker/relay-core.mjs) with stubbed effects.
const { describe, it, before } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const core = require('../probe/probe-core.js');
const { ProbeStore, BILINGUAL } = core;

function mockStorage() {
  const m = new Map();
  return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k), keys: () => [...m.keys()] };
}
const CODE = 'visit-CODE-s3cret';
const WORKER = 'https://relay.example.com/probe';
const stats = (pen, touch) => core.computePenStats([
  ...Array.from({ length: pen }, (_, i) => ({ kind: i ? 'pointermove' : 'pointerdown', pointerType: 'pen', pointerId: 1, width: 1, height: 1, pressure: 0.5 })),
  ...Array.from({ length: touch }, (_, i) => ({ kind: i ? 'pointermove' : 'pointerdown', pointerType: 'touch', pointerId: 2, width: 30, height: 28, pressure: 0.5 }))
]);

function finishedStore() {
  const s = new ProbeStore(mockStorage());
  s.state.host.classification = 'android-desktop-ua';
  s.state.host.confidence = 0.7;
  s.state.operator.gxModel = 'SBID-GX165-V3';
  s.setScenarioResult('A', 'pass', { x: 1 }, 'n');
  for (const id of ['P1', 'P2', 'P3']) s.setPenTrial(id, { answers: { overlayOpened: 'yes' }, stats: stats(0, 12), recordedAt: '2026-11-23T10:00:00.000Z' });
  s.setPenTrial('P4', { stats: stats(0, 40), recordedAt: '2026-11-23T10:01:00.000Z' });
  s.setPenTrial('P5', { answers: { passedThrough: 'no', overlayDrew: 'yes' }, stats: stats(0, 0), recordedAt: '2026-11-23T10:02:00.000Z' });
  return s;
}

describe('G2 — summary builder (AC22, spec v2 summary)', () => {
  it('a run with zero completed scenarios still yields a valid summary', () => {
    const txt = core.buildSummary(new ProbeStore(mockStorage()).exportPayload());
    assert.equal(typeof txt, 'string');
    assert.ok(txt.length > 0);
    assert.match(txt, /complete=false/);
  });
  it('names classification, evidence.complete, GX model, A, P with P1–P8, H and G lines', () => {
    const s = finishedStore();
    assert.equal(s.state.evidence.complete, true);
    const txt = core.buildSummary(s.exportPayload());
    assert.match(txt, /android-desktop-ua/);
    assert.match(txt, /complete=true/);
    assert.match(txt, /GX model: SBID-GX165-V3/);
    for (const id of ['A', 'P', 'H', 'G']) assert.match(txt, new RegExp(`(^|\\n)${id} `), `line for ${id}`);
    for (const t of core.P_IDS) assert.match(txt, new RegExp(`\\n  ${t}\\b`), `line for ${t}`);
    assert.match(txt, /P1 · Overlay opened=yes · pen 0 touch 12 w×h touch 30×28/);
    assert.match(txt, /P5 · pass-through=no · Overlay drew=yes/);
    assert.match(txt, /P1–P5 5\/5/);
  });
  it('carries H3 / H3b verdicts, H5g and H6', () => {
    const s = finishedStore();
    s.setHTrial('H3', { verdict: 'follows', overlayOn: true, notes: 'ended at row 3' });
    s.setHTrial('H3b', { verdict: 'stays', overlayOn: true, notes: '' });
    s.setH5g('no', 'Ajustes → Lápiz');
    const txt = core.buildSummary(s.exportPayload());
    assert.match(txt, /H3 follows \(ended at row 3\)/);
    assert.match(txt, /H3b stays/);
    assert.match(txt, /H5g no \(Ajustes → Lápiz\)/);
    assert.match(txt, /H6 idle/);
    assert.match(txt, /optional done: .*H3/);
  });
  it('stays ≤ 1500 chars with long notes everywhere', () => {
    const s = finishedStore();
    const long = 'x'.repeat(900);
    s.state.operator.browsers = long;
    for (const id of ['A', 'P', 'G']) s.state.scenarios[id].notes = long;
    for (const id of core.P_IDS) s.state.pen.trials[id].notes = long;
    s.setPenTrial('P7', { answers: { filePath: long }, file: { mime: 'image/png', byteSize: 1, width: 3840, height: 2160, hasAlpha: true, lastModified: null, screenPx: { width: 3840, height: 2160 } } });
    s.setPenTrial('P6', { answers: { overlayOpened: 'unknown' }, fullscreenGranted: true, displayMode: 'standalone', notes: long });
    s.setHTrial('H3', { verdict: 'partial', overlayOn: true, notes: long });
    s.setHTrial('H3b', { verdict: 'n/a', overlayOn: false, notes: long });
    s.setH5g('yes', long);
    const txt = core.buildSummary(s.exportPayload());
    assert.ok(txt.length <= 1500, `summary ${txt.length}`);
  });
  it('never contains a visit code, relay URL or recipient (AC23, AC28)', () => {
    const x = finishedStore().exportPayload();
    x.settings = { recipient: 'me@example.com', relayUrl: WORKER, visitCode: CODE };
    const txt = core.buildSummary(x);
    assert.doesNotMatch(txt, new RegExp(CODE));
    assert.doesNotMatch(txt, /relay\.example\.com/);
    assert.doesNotMatch(txt, /me@example\.com/);
  });
});

describe('G2 — mailto builder (AC21)', () => {
  const base = { to: 'you@example.com', summary: 'line one\nline two & more', classification: 'gx-android', date: '2026-11-16', complete: false };
  it('subject is `Probe <classification> <YYYY-MM-DD> complete=<bool>`; body is percent-encoded', () => {
    const r = core.buildMailto(base);
    assert.equal(r.error, undefined);
    const u = new URL(r.url);
    assert.equal(u.protocol, 'mailto:');
    assert.equal(decodeURIComponent(u.pathname), 'you@example.com');
    assert.equal(u.searchParams.get('subject'), 'Probe gx-android 2026-11-16 complete=false');
    assert.equal(u.searchParams.get('body'), base.summary);
    assert.doesNotMatch(r.url, /[\r\n ]/);
  });
  it('body ≤ 1500 chars; truncation is explicit, never silent', () => {
    const r = core.buildMailto({ ...base, summary: 'x'.repeat(4000) });
    const body = new URL(r.url).searchParams.get('body');
    assert.ok(body.length <= 1500, `body ${body.length}`);
    assert.equal(r.truncated, true);
    assert.match(body, /truncated; full JSON in Downloads/);
    assert.equal(core.buildMailto(base).truncated, false);
  });
  it('invalid or injected address → error, no url', () => {
    for (const to of ['', 'nope', 'a@b', 'a@example.com?cc=evil@example.net', 'a@example.com,evil@example.net', 'a@example.com\r\nBcc: evil@example.net', ' you@example.com x']) {
      const r = core.buildMailto({ ...base, to });
      assert.ok(r.error, `should reject ${JSON.stringify(to)}`);
      assert.equal(r.url, undefined);
    }
  });
});

describe('G2 — share file (AC20)', () => {
  it('file is probe-YYYYMMDD-HHMM.json.txt, text/plain, content equals the export JSON byte for byte', () => {
    const json = JSON.stringify(finishedStore().exportPayload(), null, 2);
    const f = core.buildShareFile(json, new Date(2026, 10, 16, 14, 2));
    assert.equal(f.name, 'probe-20261116-1402.json.txt');
    assert.equal(f.type, 'text/plain');
    assert.equal(f.content, json);
  });
  it('export filename uses the same stamp (single source)', () => {
    assert.equal(core.exportFilename(new Date(2026, 10, 16, 14, 2), 'json'), 'probe-20261116-1402.json');
  });
  it('runShare maps the share promise: shared | cancelled (AbortError) | error: <reason>', async () => {
    const run = core.runShare;
    const file = { name: 'f' };
    assert.equal(await run({ share: async () => {} }, { file, text: 't', title: 's' }), 'shared');
    assert.equal(await run({ share: async () => { const e = new Error('x'); e.name = 'AbortError'; throw e; } }, { file, text: 't', title: 's' }), 'cancelled');
    assert.equal(await run({ share: async () => { const e = new Error('x'); e.name = 'NotAllowedError'; throw e; } }, { file, text: 't', title: 's' }), 'error: NotAllowedError');
  });
});

describe('G2 — channels offered (AC19, AC27)', () => {
  const file = { name: 'f' };
  it('share needs canShare({files}) true; absent otherwise; mailto always; relay only with URL+code saved', () => {
    const f = core.offeredChannels;
    assert.deepEqual(f({ nav: { canShare: () => true, share: () => {} }, file, settings: {} }), ['share', 'mailto']);
    assert.deepEqual(f({ nav: {}, file, settings: {} }), ['mailto']);
    assert.deepEqual(f({ nav: { canShare: () => false }, file, settings: { relayUrl: WORKER } }), ['mailto']);
    assert.deepEqual(f({ nav: { canShare: () => true, share: () => {} }, file, settings: { relayUrl: WORKER, visitCode: CODE } }), ['share', 'mailto', 'relay']);
  });
  it('first-paint line «canales ofrecidos / channels offered»', () => {
    assert.match(core.channelsLine(['share', 'mailto']), /canales ofrecidos \/ channels offered.*share, mailto/);
  });
  it('listing channels never changes state or storage (AC19)', () => {
    const s = finishedStore(); const before = JSON.stringify(s.state);
    core.offeredChannels({ nav: { canShare: () => true, share: () => {} }, file, settings: {} });
    assert.equal(JSON.stringify(s.state), before);
  });
  it('channels and outcomes are bilingual', () => {
    for (const k of ['share', 'mailto', 'relay']) assert.ok(BILINGUAL.channels[k].es && BILINGUAL.channels[k].en, k);
    for (const k of ['shared', 'cancelled', 'opened', 'sent', 'failed']) assert.ok(BILINGUAL.outcome[k].es && BILINGUAL.outcome[k].en, k);
  });
});

describe('G2 — outcome vocabulary and delivery[] (AC24, AC27)', () => {
  it('only the relay may be called "sent"', () => {
    const w = core.outcomeWord;
    assert.match(w('relay', 'sent').en, /sent/i);
    assert.doesNotMatch(w('share', 'shared').en, /\bsent\b/i);
    assert.doesNotMatch(w('mailto', 'opened').en, /\bsent\b/i);
    assert.match(w('share', 'shared').en, /handed/i);
  });
  it('addDelivery stores { channel, at, outcome, runState }; invalid channel/outcome pairs throw', () => {
    const s = finishedStore();
    const d = s.addDelivery({ channel: 'share', outcome: 'shared' });
    assert.deepEqual(Object.keys(d).sort(), ['at', 'channel', 'outcome', 'runState']);
    assert.equal(d.runState, 'finished');
    assert.throws(() => s.addDelivery({ channel: 'mailto', outcome: 'sent' }));
    assert.throws(() => s.addDelivery({ channel: 'share', outcome: 'opened' }));
    assert.throws(() => s.addDelivery({ channel: 'fax', outcome: 'shared' }));
    assert.doesNotThrow(() => s.addDelivery({ channel: 'relay', outcome: 'failed: timeout' }));
    assert.doesNotThrow(() => s.addDelivery({ channel: 'share', outcome: 'error: NotAllowedError' }));
  });
  it('runState is empty with nothing run, partial mid-run, finished when A and P1–P5 are terminal', () => {
    const s = new ProbeStore(mockStorage());
    assert.equal(s.addDelivery({ channel: 'share', outcome: 'shared' }).runState, 'empty');
    s.setScenarioResult('A', 'pass', {}, '');
    assert.equal(s.addDelivery({ channel: 'share', outcome: 'shared' }).runState, 'partial');
    s.setPenTrial('P1', { answers: { overlayOpened: 'no' } });
    assert.equal(s.state.scenarios.P.status, 'running');
    assert.equal(s.runState(), 'partial');
    assert.equal(finishedStore().runState(), 'finished');
  });
  it('confirmed is set only by the operator tick', () => {
    const s = finishedStore();
    s.addDelivery({ channel: 'share', outcome: 'shared' });
    assert.equal(s.state.delivery[0].confirmed, undefined);
    s.confirmDelivery(0);
    assert.equal(s.state.delivery[0].confirmed, true);
  });
  it('a send never changes scenario results or evidence; delivery[] lands in the next Export and survives restore', () => {
    const st = mockStorage();
    const s = new ProbeStore(st);
    s.state.operator.gxModel = 'SBID-GX165';
    s.setScenarioResult('A', 'pass', {}, '');
    const before = JSON.stringify([s.state.scenarios, s.state.pen, s.state.evidence]);
    s.addDelivery({ channel: 'relay', outcome: 'failed: network' });
    assert.equal(JSON.stringify([s.state.scenarios, s.state.pen, s.state.evidence]), before);
    assert.equal(s.exportPayload().delivery.length, 1);
    const b = new ProbeStore(st); assert.equal(b.restore(), true);
    assert.equal(b.state.delivery.length, 1);
  });
  it('test send (AC27): empty-run summary, complete=false, recorded like any send, state untouched', () => {
    const s = new ProbeStore(mockStorage());
    const before = JSON.stringify(s.state.scenarios);
    const x = s.exportPayload();
    const m = core.buildMailto({ to: 'you@example.com', summary: core.buildSummary(x), classification: x.host.classification, date: '2026-11-16', complete: x.evidence.complete });
    assert.match(new URL(m.url).searchParams.get('subject'), /complete=false/);
    assert.equal(s.addDelivery({ channel: 'mailto', outcome: 'opened' }).runState, 'empty');
    assert.equal(JSON.stringify(s.state.scenarios), before);
  });
});

describe('G2 — settings: Reset keeps, Forget removes, code masked (AC28)', () => {
  const full = { recipient: 'you@example.com', relayUrl: WORKER, visitCode: CODE };
  it('saves and reads recipient, relay URL, visit code; invalid values are refused', () => {
    const S = core.createSettings(mockStorage());
    S.save(full);
    assert.deepEqual(S.load(), full);
    assert.throws(() => S.save({ recipient: 'not-an-email' }));
    assert.throws(() => S.save({ relayUrl: 'http://relay.example.com/x' }), /https/i);
  });
  it('Reset of the run keeps settings; Forget clears all three', () => {
    const st = mockStorage();
    const S = core.createSettings(st); S.save(full);
    const s = new ProbeStore(st);
    s.clearSaved();                                  // Reset
    assert.deepEqual(S.load(), full);
    S.forget();
    assert.deepEqual(S.load(), { recipient: '', relayUrl: '', visitCode: '' });
    assert.equal(st.keys().some((k) => /settings/.test(k)), false);
  });
  it('visit code is masked for display and never appears in export, summary or delivery[]', () => {
    assert.match(core.maskCode(CODE), /^•+$/);
    assert.doesNotMatch(core.maskCode(CODE), /s3cret/);
    const st = mockStorage();
    core.createSettings(st).save(full);
    const s = finishedStore(); s.storage = st;
    s.addDelivery({ channel: 'relay', outcome: 'sent' });
    const json = JSON.stringify(s.exportPayload());
    assert.doesNotMatch(json, new RegExp(CODE));
    assert.doesNotMatch(json, /relay\.example\.com/);
  });
  it('P6 gates Export only, not a send', () => {
    const f = core.needsIncompleteWarning;
    const inc = { complete: false };
    assert.equal(f('export', inc), true);
    for (const a of ['share', 'mailto', 'relay', 'test-send']) assert.equal(f(a, inc), false, a);
    assert.equal(f('export', { complete: true }), false);
  });
});

describe('G2 — relay client (AC23) and the v2 compact payload (AC10)', () => {
  let relay;
  before(async () => {
    relay = await import(pathToFileURL(path.join(__dirname, '..', 'worker', 'relay-core.mjs')).href);
  });
  const x = () => finishedStore().exportPayload();
  function richStore() {
    const s = finishedStore();
    s.setHTrial('H3', { verdict: 'follows', overlayOn: true, notes: '' });
    s.state.overlayFollow.trials.H3.timeline = Array.from({ length: 500 }, (_, i) => ({ kind: 'blur', t: i }));
    s.state.pen.trials.P1.timeline = Array.from({ length: 1500 }, (_, i) => ({ kind: 'pointermove', pointerType: 'pen', t: i }));
    s.setH5g('unknown', 'path');
    for (let i = 0; i < 300; i++) s.log('noise ' + i);
    return s;
  }
  it('compact payload: no timelines, no log, no settings, no visit code; far smaller than the full export', () => {
    const full = richStore().exportPayload();
    full.settings = { visitCode: CODE };
    const c = core.compactRelayPayload(full);
    const json = JSON.stringify(c);
    assert.doesNotMatch(json, /"timeline"/);
    assert.doesNotMatch(json, /"log"/);
    assert.doesNotMatch(json, new RegExp(CODE));
    assert.ok(json.length < JSON.stringify(full).length / 2);
    assert.ok(json.length < 100 * 1024, 'must fit the Worker cap');
    assert.equal(c.overlayFollow.trials.H3.verdict, 'follows');
    assert.equal(c.overlayFollow.h5g.answer, 'unknown');
    assert.ok(Array.isArray(c.scenarios) && c.scenarios.every((sc) => 'id' in sc && 'status' in sc));
  });
  it('P answers and stats ride inside scenarios[] (entry P); top-level keys stay within the Worker whitelist', () => {
    const c = core.compactRelayPayload(richStore().exportPayload());
    const p = c.scenarios.find((sc) => sc.id === 'P');
    assert.equal(p.status, 'pass');
    assert.deepEqual(Object.keys(p.trials), core.P_IDS);
    assert.equal(p.trials.P1.answers.overlayOpened, 'yes');
    assert.equal(p.trials.P1.byType.touch.events, 12);
    assert.equal(p.trials.P5.answers.overlayDrew, 'yes');
    assert.equal(c.hostClassification, 'android-desktop-ua');
    assert.equal(c.fingerprint.operator.gxModel, 'SBID-GX165-V3');
    const whitelist = ['v', 'runId', 'startedAt', 'finishedAt', 'runState', 'complete', 'hostClassification', 'fingerprint', 'scenarios', 'overlayFollow', 'delivery', 'summary'];
    for (const k of Object.keys(c)) assert.ok(whitelist.includes(k), k);
  });
  it('the Worker accepts the v2 compact payload end to end (AC10)', async () => {
    const env = { VISIT_CODE: CODE, ALLOWED_ORIGIN: 'https://probe.example.com', RELAY_TO: 'owner@example.com', RELAY_FROM: 'probe@example.com' };
    const body = JSON.stringify(core.compactRelayPayload(richStore().exportPayload()));
    const h = new Map([['origin', env.ALLOWED_ORIGIN], ['content-type', 'application/json'], ['x-visit-code', CODE]]);
    const sent = [];
    const res = await relay.handleRelay({ method: 'POST', headers: { get: (k) => h.get(k.toLowerCase()) || null }, text: async () => body }, env, { send: async (m) => { sent.push(m); }, log: () => {}, now: () => 1_800_000_000_000 });
    assert.equal(res.status, 200);
    assert.equal(sent.length, 1);
    assert.match(sent[0].text, /P1–P5 5\/5/);
  });
  it('delivery[] is capped at the newest 50, the Worker limit', () => {
    const s = finishedStore();
    for (let i = 0; i < 60; i++) s.addDelivery({ channel: 'relay', outcome: i === 59 ? 'sent' : 'failed: network' });
    const c = core.compactRelayPayload(s.exportPayload());
    assert.equal(c.delivery.length, 50);
    assert.equal(c.delivery[49].outcome, 'sent');
  });
  it('request: POST JSON, visit code in a header, 15 s timeout; non-https refused', () => {
    const r = core.buildRelayRequest({ relayUrl: WORKER, visitCode: CODE, payload: core.compactRelayPayload(x()) });
    assert.equal(r.url, WORKER);
    assert.equal(r.init.method, 'POST');
    assert.equal(r.init.headers['Content-Type'], 'application/json');
    assert.equal(r.init.headers['X-Visit-Code'], CODE);
    assert.doesNotMatch(r.init.body, new RegExp(CODE));
    assert.equal(r.timeoutMs, 15000);
    assert.throws(() => core.buildRelayRequest({ relayUrl: 'http://relay.example.com/x', visitCode: CODE, payload: {} }));
  });
  it('confirm dialog data: host and payload size, never the code', () => {
    const d = core.describeRelayConfirm({ relayUrl: WORKER, visitCode: CODE, payload: core.compactRelayPayload(x()) });
    assert.equal(d.host, 'relay.example.com');
    assert.ok(d.bytes > 0);
    assert.doesNotMatch(JSON.stringify(d), new RegExp(CODE));
  });
  const reasons = [
    [401, 'failed: wrong-code'], [413, 'failed: too-large'], [400, 'failed: bad-format'],
    [500, 'failed: relay-5xx'], [503, 'failed: relay-5xx']
  ];
  for (const [status, want] of reasons) {
    it(`HTTP ${status} → ${want}`, async () => {
      const out = await core.sendRelay({ fetchImpl: async () => ({ ok: false, status }), relayUrl: WORKER, visitCode: CODE, payload: {} });
      assert.equal(out, want);
    });
  }
  it('2xx → sent; TypeError → failed: network; no answer in the timeout → failed: timeout (no retry)', async () => {
    const f = core.sendRelay;
    assert.equal(await f({ fetchImpl: async () => ({ ok: true, status: 200 }), relayUrl: WORKER, visitCode: CODE, payload: {} }), 'sent');
    assert.equal(await f({ fetchImpl: async () => { throw new TypeError('Failed to fetch'); }, relayUrl: WORKER, visitCode: CODE, payload: {} }), 'failed: network');
    let calls = 0;
    const hang = (url, init) => { calls++; return new Promise((_, rej) => init.signal.addEventListener('abort', () => { const e = new Error('a'); e.name = 'AbortError'; rej(e); })); };
    assert.equal(await f({ fetchImpl: hang, relayUrl: WORKER, visitCode: CODE, payload: {}, timeoutMs: 20 }), 'failed: timeout');
    assert.equal(calls, 1);
  });
  it('failure text never echoes the visit code', async () => {
    const out = await core.sendRelay({ fetchImpl: async () => { throw new Error('bad ' + CODE); }, relayUrl: WORKER, visitCode: CODE, payload: {} });
    assert.doesNotMatch(out, new RegExp(CODE));
  });
});

describe('G2 — private-link #fragment import (AC23, OQ12)', () => {
  it('parses relay URL + code, returns the URL with the fragment removed', () => {
    const r = core.importFragment(`#relay=${encodeURIComponent(WORKER)}&code=${encodeURIComponent('v1.1900000000.abc')}`, 'https://probe.example.com/probe/index.html');
    assert.equal(r.relayUrl, WORKER);
    assert.equal(r.visitCode, 'v1.1900000000.abc');
    assert.equal(r.cleanedUrl, 'https://probe.example.com/probe/index.html');
  });
  it('malformed, http, or missing parts → null (no partial import)', () => {
    for (const h of ['', '#', '#foo=bar', '#relay=http%3A%2F%2Fx.example.com&code=c', `#relay=${encodeURIComponent(WORKER)}`, '#code=abc']) {
      assert.equal(core.importFragment(h, 'https://probe.example.com/'), null, h);
    }
  });
});

describe('G2 — service worker never touches the relay POST (AC23)', () => {
  const sw = fs.readFileSync(path.join(__dirname, '..', 'probe', 'sw.js'), 'utf8');
  it('fetch handler returns early for non-GET and cross-origin requests', () => {
    assert.match(sw, /req\.method\s*!==\s*'GET'/);
    assert.match(sw, /url\.origin\s*!==\s*self\.location\.origin/);
  });
});
