// tests/probe-twa-assetlinks.test.js — probe-apk-twa AC2: assetlinks.json is valid, and the check script says so.
// Spec: .tlk/features/2026-11-30-probe-apk-twa/spec.md (AC2), plan: tech-plan.md (DR-3).
// Red-first: tools/probe-twa/assetlinks.js and tools/probe-twa/check-assetlinks.js are not written yet.
// Offline: HTTP is a fake fetch returning Response objects; the CLI is run with --file, never --url.
const { describe, it, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const LIB = path.join(__dirname, '..', 'tools', 'probe-twa', 'assetlinks.js');
const CLI = path.join(__dirname, '..', 'tools', 'probe-twa', 'check-assetlinks.js');
const lib = () => require(LIB);

// Synthetic fingerprints (not real certificates).
const FP_A = 'AA:BB:CC:DD:EE:FF:00:11:22:33:44:55:66:77:88:99:AA:BB:CC:DD:EE:FF:00:11:22:33:44:55:66:77:88:99';
const FP_A_HEX_LOWER = FP_A.replace(/:/g, '').toLowerCase();
const FP_B = '01:23:45:67:89:AB:CD:EF:01:23:45:67:89:AB:CD:EF:01:23:45:67:89:AB:CD:EF:01:23:45:67:89:AB:CD:EF';
const PKG_CONTROL = 'io.github.fluxthos.probe';
const PKG_LUMIO = 'com.smarttech.lumio';
const HANDLE_ALL = 'delegate_permission/common.handle_all_urls';

const stmt = (pkg, fps) => ({ relation: [HANDLE_ALL], target: { namespace: 'android_app', package_name: pkg, sha256_cert_fingerprints: fps } });
const EXPECTED = [{ package: PKG_CONTROL, sha256: FP_A }, { package: PKG_LUMIO, sha256: FP_A }];
const GOOD = [stmt(PKG_CONTROL, [FP_A]), stmt(PKG_LUMIO, [FP_A])];
const codes = (r) => r.problems.map((p) => p.code).sort();

describe('probe-apk-twa AC2: fingerprints', () => {
  it('normalizeFingerprint: colon-separated upper case from hex, lower case or colon forms', () => {
    assert.equal(lib().normalizeFingerprint(FP_A_HEX_LOWER), FP_A);
    assert.equal(lib().normalizeFingerprint(FP_A.toLowerCase()), FP_A);
    assert.equal(lib().normalizeFingerprint(FP_A), FP_A);
  });

  it('normalizeFingerprint rejects anything that is not 32 bytes of hex', () => {
    const { normalizeFingerprint } = lib(); // resolved outside assert.throws: a missing module must not read as a rejection
    for (const bad of ['', 'AA:BB', FP_A + ':00', 'ZZ' + FP_A.slice(2), null, undefined, 7]) {
      assert.throws(() => normalizeFingerprint(bad), String(bad));
    }
  });

  it('parseApksignerCerts reads every signer SHA-256 from `apksigner verify --print-certs`', () => {
    const out = [
      'Signer #1 certificate DN: CN=Probe, O=Diagnostic',
      `Signer #1 certificate SHA-256 digest: ${FP_A_HEX_LOWER}`,
      'Signer #1 certificate SHA-1 digest: 0123456789abcdef0123456789abcdef01234567',
      'Signer #1 certificate MD5 digest: 0123456789abcdef0123456789abcdef'
    ].join('\r\n');
    assert.deepEqual(lib().parseApksignerCerts(out), [FP_A]);
    assert.deepEqual(lib().parseApksignerCerts('nothing here'), []);
  });

  it('parseKeytoolSha256 reads the SHA256 line of `keytool -list -v`', () => {
    const out = `Certificate fingerprints:\n\t SHA1: 01:02\n\t SHA256: ${FP_B}\nSignature algorithm name: SHA256withRSA`;
    assert.equal(lib().parseKeytoolSha256(out), FP_B);
    assert.equal(lib().parseKeytoolSha256('no fingerprint'), null);
  });
});

describe('probe-apk-twa AC2: buildAssetlinks', () => {
  it('one handle_all_urls statement per package, android_app namespace, normalized fingerprint', () => {
    const doc = lib().buildAssetlinks([{ package: PKG_CONTROL, sha256: FP_A_HEX_LOWER }, { package: PKG_LUMIO, sha256: FP_B }]);
    assert.deepEqual(doc, [stmt(PKG_CONTROL, [FP_A]), stmt(PKG_LUMIO, [FP_B])]);
    assert.equal(doc.length, 2);
  });

  it('accepts several fingerprints for one package inside one statement', () => {
    const doc = lib().buildAssetlinks([{ package: PKG_CONTROL, sha256: [FP_A, FP_B] }]);
    assert.equal(doc.length, 1);
    assert.deepEqual(doc[0].target.sha256_cert_fingerprints, [FP_A, FP_B]);
  });

  it('rejects a duplicate package, a bad package id and a bad fingerprint', () => {
    const { buildAssetlinks } = lib();
    assert.throws(() => buildAssetlinks([{ package: PKG_CONTROL, sha256: FP_A }, { package: PKG_CONTROL, sha256: FP_B }]));
    assert.throws(() => buildAssetlinks([{ package: 'nodots', sha256: FP_A }]));
    assert.throws(() => buildAssetlinks([{ package: PKG_CONTROL, sha256: 'AA:BB' }]));
  });

  it('serializes to JSON that parseAssetlinks accepts', () => {
    const text = JSON.stringify(lib().buildAssetlinks(EXPECTED), null, 2);
    const r = lib().parseAssetlinks(text);
    assert.equal(r.ok, true);
    assert.equal(r.statements.length, 2);
  });
});

describe('probe-apk-twa AC2: parseAssetlinks', () => {
  it('empty body (the 1-byte file observed on the origin) is not valid JSON', () => {
    for (const body of ['', '\n', '   ']) {
      const r = lib().parseAssetlinks(body);
      assert.equal(r.ok, false, JSON.stringify(body));
      assert.ok(r.error);
    }
  });

  it('invalid JSON and JSON that is not an array of statements are rejected', () => {
    assert.equal(lib().parseAssetlinks('{not json').ok, false);
    assert.equal(lib().parseAssetlinks('{}').ok, false);
    assert.equal(lib().parseAssetlinks('"str"').ok, false);
  });

  it('a valid empty array parses (and then fails the comparison, not the parse)', () => {
    const r = lib().parseAssetlinks('[]');
    assert.equal(r.ok, true);
    assert.deepEqual(r.statements, []);
  });
});

describe('probe-apk-twa AC2: compareAssetlinks', () => {
  it('ok when every expected package has one handle_all_urls statement with its fingerprint', () => {
    assert.deepEqual(lib().compareAssetlinks(GOOD, EXPECTED), { ok: true, problems: [] });
  });

  it('fingerprint comparison ignores case and colons; extra packages and extra fingerprints are fine', () => {
    const published = [stmt(PKG_CONTROL, [FP_B, FP_A_HEX_LOWER]), stmt(PKG_LUMIO, [FP_A]), stmt('org.other.app', [FP_B])];
    assert.equal(lib().compareAssetlinks(published, EXPECTED).ok, true);
  });

  it('fingerprint mismatch is a problem naming the package', () => {
    const r = lib().compareAssetlinks([stmt(PKG_CONTROL, [FP_B]), stmt(PKG_LUMIO, [FP_A])], EXPECTED);
    assert.equal(r.ok, false);
    assert.deepEqual(codes(r), ['fingerprint-mismatch']);
    assert.equal(r.problems[0].package, PKG_CONTROL);
  });

  it('missing package is a problem', () => {
    const r = lib().compareAssetlinks([stmt(PKG_CONTROL, [FP_A])], EXPECTED);
    assert.deepEqual(codes(r), ['missing-package']);
    assert.equal(r.problems[0].package, PKG_LUMIO);
  });

  it('a statement without handle_all_urls does not count as a link for the package', () => {
    const noRel = { relation: ['delegate_permission/common.get_login_creds'], target: GOOD[1].target };
    const r = lib().compareAssetlinks([GOOD[0], noRel], EXPECTED);
    assert.equal(r.ok, false);
    assert.deepEqual(codes(r), ['missing-package']);
  });

  it('two handle_all_urls statements for one package is a problem (one statement per package)', () => {
    const r = lib().compareAssetlinks([GOOD[0], GOOD[0], GOOD[1]], EXPECTED);
    assert.deepEqual(codes(r), ['duplicate-statement']);
    assert.equal(r.problems[0].package, PKG_CONTROL);
  });

  it('a non-android_app target is ignored', () => {
    const web = { relation: [HANDLE_ALL], target: { namespace: 'web', site: 'https://example.org' } };
    assert.equal(lib().compareAssetlinks(GOOD.concat([web]), EXPECTED).ok, true);
  });

  it('an empty published list fails every expected package', () => {
    assert.deepEqual(codes(lib().compareAssetlinks([], EXPECTED)), ['missing-package', 'missing-package']);
  });
});

describe('probe-apk-twa AC2: evaluateResponse (status, content type, redirect, body)', () => {
  const ok = { status: 200, contentType: 'application/json', body: JSON.stringify(GOOD) };
  const ev = (over) => lib().evaluateResponse(Object.assign({}, ok, over), EXPECTED);

  it('200 + application/json + valid statements is ok', () => {
    assert.deepEqual(ev({}), { ok: true, problems: [] });
    assert.equal(ev({ contentType: 'application/json; charset=utf-8' }).ok, true);
  });

  it('a non-200 status is a problem', () => {
    assert.ok(codes(ev({ status: 404 })).includes('http-status'));
  });

  it('a redirect is a problem (Chrome does not follow it), reported as redirect', () => {
    for (const status of [301, 302, 307, 308]) assert.ok(codes(ev({ status })).includes('redirect'), String(status));
  });

  it('a wrong content type is a problem', () => {
    assert.ok(codes(ev({ contentType: 'text/html' })).includes('content-type'));
    assert.ok(codes(ev({ contentType: '' })).includes('content-type'));
    assert.ok(codes(ev({ contentType: undefined })).includes('content-type'));
  });

  it('the empty body observed on the origin today fails with invalid-json', () => {
    const r = ev({ body: '' });
    assert.equal(r.ok, false);
    assert.ok(codes(r).includes('invalid-json'));
  });

  it('statement problems are carried through', () => {
    const r = ev({ body: JSON.stringify([stmt(PKG_CONTROL, [FP_B]), GOOD[1]]) });
    assert.deepEqual(codes(r), ['fingerprint-mismatch']);
  });
});

describe('probe-apk-twa AC2: fetchAssetlinks uses an injected fetch, never follows redirects', () => {
  it('requests the URL with redirect: manual and returns status, content type and body', async () => {
    const calls = [];
    const fakeFetch = async (url, opts) => {
      calls.push({ url, opts });
      return new Response(JSON.stringify(GOOD), { status: 200, headers: { 'content-type': 'application/json' } });
    };
    const r = await lib().fetchAssetlinks('https://fluxthos.github.io/.well-known/assetlinks.json', fakeFetch);
    assert.equal(calls.length, 1);
    assert.equal(calls[0].url, 'https://fluxthos.github.io/.well-known/assetlinks.json');
    assert.equal(calls[0].opts.redirect, 'manual');
    assert.equal(r.status, 200);
    assert.equal(r.contentType, 'application/json');
    assert.equal(r.body, JSON.stringify(GOOD));
  });

  it('a 301 response is passed on as status 301 (so evaluateResponse reports a redirect)', async () => {
    const fakeFetch = async () => new Response('', { status: 301, headers: { location: 'https://example.org/x' } });
    const r = await lib().fetchAssetlinks('https://fluxthos.github.io/.well-known/assetlinks.json', fakeFetch);
    assert.equal(r.status, 301);
    assert.ok(codes(lib().evaluateResponse(r, EXPECTED)).includes('redirect'));
  });
});

describe('probe-apk-twa AC2: check-assetlinks CLI (offline, --file)', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'probe-twa-'));
  const write = (name, obj) => { const p = path.join(dir, name); fs.writeFileSync(p, typeof obj === 'string' ? obj : JSON.stringify(obj)); return p; };
  const fpFile = () => write('fingerprints.json', { [PKG_CONTROL]: FP_A, [PKG_LUMIO]: FP_A });
  after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const run = (...args) => spawnSync(process.execPath, [CLI, ...args], { encoding: 'utf8', timeout: 20000 });

  it('exits 0 when the file matches the fingerprints', () => {
    const r = run('--file', write('good.json', GOOD), '--fingerprints', fpFile());
    assert.equal(r.status, 0, r.stdout + r.stderr);
  });

  it('exits 1 on a fingerprint mismatch and names the package', () => {
    const r = run('--file', write('bad.json', [stmt(PKG_CONTROL, [FP_B]), GOOD[1]]), '--fingerprints', fpFile());
    assert.equal(r.status, 1, r.stdout + r.stderr);
    assert.match(r.stdout + r.stderr, new RegExp(PKG_CONTROL.replace(/\./g, '\\.')));
  });

  it('exits 1 on an empty file (not valid JSON)', () => {
    const r = run('--file', write('empty.json', ''), '--fingerprints', fpFile());
    assert.equal(r.status, 1, r.stdout + r.stderr);
    assert.match(r.stdout + r.stderr, /invalid-json/);
  });

  it('exits 2 on usage errors: no source, both sources, unreadable file, bad fingerprints file', () => {
    assert.equal(run('--fingerprints', fpFile()).status, 2);
    assert.equal(run('--file', write('g2.json', GOOD), '--url', 'https://example.invalid/x', '--fingerprints', fpFile()).status, 2);
    assert.equal(run('--file', path.join(dir, 'missing.json'), '--fingerprints', fpFile()).status, 2);
    assert.equal(run('--file', write('g3.json', GOOD), '--fingerprints', write('nofp.json', '{not json')).status, 2);
  });
});
