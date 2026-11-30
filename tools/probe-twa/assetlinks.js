'use strict';
// tools/probe-twa/assetlinks.js — Digital Asset Links (assetlinks.json) for the probe TWA APKs. Pure library:
// no fs, no network, no process. Every function depends only on its arguments; fetch is injected.
// Used by check-assetlinks.js, make-assetlinks.js and update-fingerprints.js. Tests: tests/probe-twa-assetlinks.test.js.

const HANDLE_ALL_URLS = 'delegate_permission/common.handle_all_urls';
// Android application id: two or more dot-separated segments, each [A-Za-z][A-Za-z0-9_]*.
const PACKAGE_ID = /^[A-Za-z][A-Za-z0-9_]*(\.[A-Za-z][A-Za-z0-9_]*)+$/;
const FP_COLON = /^([0-9A-Fa-f]{2}:){31}[0-9A-Fa-f]{2}$/;
const FP_HEX = /^[0-9A-Fa-f]{64}$/;

// SHA-256 of a certificate: 32 bytes as 64 hex digits or 32 colon-separated pairs, any case. Returns AA:BB:...:FF.
function normalizeFingerprint(value) {
  if (typeof value !== 'string' || !(FP_COLON.test(value) || FP_HEX.test(value))) {
    throw new TypeError('not a SHA-256 fingerprint (need 32 bytes of hex): ' + String(value));
  }
  return value.replace(/:/g, '').toUpperCase().replace(/(..)(?=.)/g, '$1:');
}

// `apksigner verify --print-certs <apk>` prints one "Signer #N certificate SHA-256 digest: <hex>" line per signer.
function parseApksignerCerts(output) {
  const found = [];
  const re = /certificate SHA-256 digest:\s*([0-9A-Fa-f]{64})\b/g;
  let m;
  while ((m = re.exec(String(output))) !== null) found.push(normalizeFingerprint(m[1]));
  return found;
}

// `keytool -list -v -keystore <jks>` prints "SHA256: AA:BB:...". Null when the line is absent.
function parseKeytoolSha256(output) {
  const m = /SHA-?256:\s*((?:[0-9A-Fa-f]{2}:){31}[0-9A-Fa-f]{2})/.exec(String(output));
  return m ? normalizeFingerprint(m[1]) : null;
}

function fingerprintList(sha256) {
  const list = Array.isArray(sha256) ? sha256 : [sha256];
  if (list.length === 0) throw new TypeError('no fingerprint given');
  return list.map(normalizeFingerprint);
}

// entries: [{ package, sha256: string | string[] }] -> the statement array to publish. One statement per package.
function buildAssetlinks(entries) {
  const seen = new Set();
  return entries.map((entry) => {
    if (!entry || !PACKAGE_ID.test(entry.package)) throw new TypeError('not a package id: ' + (entry && entry.package));
    if (seen.has(entry.package)) throw new TypeError('duplicate package: ' + entry.package);
    seen.add(entry.package);
    return {
      relation: [HANDLE_ALL_URLS],
      target: { namespace: 'android_app', package_name: entry.package, sha256_cert_fingerprints: fingerprintList(entry.sha256) }
    };
  });
}

// text -> { ok: true, statements } | { ok: false, error }. A valid empty array parses; the comparison then fails it.
function parseAssetlinks(text) {
  if (typeof text !== 'string' || text.trim() === '') return { ok: false, error: 'empty body, not valid JSON' };
  let data;
  try { data = JSON.parse(text); } catch (e) { return { ok: false, error: e.message }; }
  if (!Array.isArray(data)) return { ok: false, error: 'top level is not an array of statements' };
  const bad = data.findIndex((s) => s === null || typeof s !== 'object' || Array.isArray(s));
  if (bad !== -1) return { ok: false, error: 'statement ' + bad + ' is not an object' };
  return { ok: true, statements: data };
}

const isHandleAll = (s) => Array.isArray(s.relation) && s.relation.includes(HANDLE_ALL_URLS);
const isAppTarget = (s, pkg) => !!s.target && s.target.namespace === 'android_app' && s.target.package_name === pkg;

function publishedFingerprints(statements) {
  const out = new Set();
  for (const s of statements) {
    const list = s.target && Array.isArray(s.target.sha256_cert_fingerprints) ? s.target.sha256_cert_fingerprints : [];
    for (const fp of list) { try { out.add(normalizeFingerprint(fp)); } catch (_) { /* malformed entry: counts as absent */ } }
  }
  return out;
}

// expected: [{ package, sha256: string | string[] }]. Extra packages and extra fingerprints in the published list are fine.
// Problems: missing-package, duplicate-statement, fingerprint-mismatch. Each names the package.
function compareAssetlinks(statements, expected) {
  const problems = [];
  for (const want of expected) {
    const wantFps = fingerprintList(want.sha256);
    const mine = statements.filter((s) => s && isHandleAll(s) && isAppTarget(s, want.package));
    if (mine.length === 0) {
      problems.push({ code: 'missing-package', package: want.package, message: `no handle_all_urls statement for ${want.package}` });
      continue;
    }
    if (mine.length > 1) {
      problems.push({ code: 'duplicate-statement', package: want.package, message: `${mine.length} handle_all_urls statements for ${want.package}, expected one` });
    }
    const have = publishedFingerprints(mine);
    const absent = wantFps.filter((fp) => !have.has(fp));
    if (absent.length > 0) {
      problems.push({
        code: 'fingerprint-mismatch', package: want.package, expected: absent, published: [...have],
        message: `${want.package}: published fingerprints do not include ${absent.join(', ')}`
      });
    }
  }
  return { ok: problems.length === 0, problems };
}

const isRedirect = (status) => status >= 300 && status < 400;

// One HTTP result { status, contentType, body } -> { ok, problems }. Chrome follows no redirect for this file, so a 3xx is a problem.
function evaluateResponse(res, expected) {
  if (isRedirect(res.status)) return { ok: false, problems: [{ code: 'redirect', message: `HTTP ${res.status}: Chrome does not follow a redirect for assetlinks.json` }] };
  if (res.status !== 200) return { ok: false, problems: [{ code: 'http-status', message: `HTTP ${res.status}, expected 200` }] };
  const problems = [];
  const mediaType = String(res.contentType || '').split(';')[0].trim().toLowerCase();
  if (mediaType !== 'application/json') problems.push({ code: 'content-type', message: `content type "${res.contentType || ''}", expected application/json` });
  const parsed = parseAssetlinks(res.body);
  if (!parsed.ok) problems.push({ code: 'invalid-json', message: parsed.error });
  else problems.push(...compareAssetlinks(parsed.statements, expected).problems);
  return { ok: problems.length === 0, problems };
}

// fetchImpl is the WHATWG fetch (or a fake). redirect: 'manual' so a 3xx is reported, not followed.
async function fetchAssetlinks(url, fetchImpl) {
  if (typeof fetchImpl !== 'function') throw new TypeError('fetchAssetlinks needs a fetch function');
  const res = await fetchImpl(url, { redirect: 'manual' });
  return { status: res.status, contentType: res.headers.get('content-type') || '', body: await res.text() };
}

module.exports = {
  HANDLE_ALL_URLS,
  PACKAGE_ID,
  normalizeFingerprint,
  parseApksignerCerts,
  parseKeytoolSha256,
  buildAssetlinks,
  parseAssetlinks,
  compareAssetlinks,
  evaluateResponse,
  fetchAssetlinks
};
