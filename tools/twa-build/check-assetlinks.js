#!/usr/bin/env node
'use strict';
// tools/twa-build/check-assetlinks.js — checks an assetlinks.json against the signing certificates of the probe APKs.
// The only IO here: read a file or fetch a URL, read the expected fingerprints, run apksigner. The logic is in assetlinks.js.

const fs = require('node:fs');
const path = require('node:path');
const { parseArgs } = require('node:util');
const AL = require('./assetlinks.js');
const TC = require('./toolchain.js');

const DEFAULT_FINGERPRINTS = path.join(__dirname, 'fingerprints.json');

const HELP = `Usage: node check-assetlinks.js (--url <url> | --file <path>) [--fingerprints <json> | --apk <package>=<apk> ...]

Checks an assetlinks.json (Digital Asset Links) for the probe TWA APKs. Exactly one source:
  --url <url>            fetch it (no redirect is followed; Chrome does not follow one either):
                         200, content type application/json, valid JSON
  --file <path>          read a local file (offline, for the generated out/assetlinks.json and for tests)

Expected certificates (default: --fingerprints with the fingerprints.json next to this script):
  --fingerprints <json>  { "<package>": "<SHA-256>" | ["<SHA-256>", ...] }, the committed public record
  --apk <package>=<apk>  read the signer certificate from the APK with apksigner (authoritative); repeat per APK.
                         Needs the JDK and Android build-tools (see toolchain.js)

Passes when every expected package has exactly one handle_all_urls statement carrying its SHA-256.
Extra packages and extra fingerprints in the published file are accepted.

Exit: 0 ok | 1 invalid or mismatch (one "FAIL <code> ..." line per problem) | 2 usage or IO error | 3 toolchain missing (--apk)
Problem codes: http-status, redirect, content-type, invalid-json, missing-package, duplicate-statement, fingerprint-mismatch
`;

class Usage extends Error {}

function readFingerprintsFile(file) {
  let data;
  try { data = JSON.parse(fs.readFileSync(file, 'utf8')); } catch (e) { throw new Usage(`cannot read fingerprints ${file}: ${e.message}`); }
  if (data === null || typeof data !== 'object' || Array.isArray(data)) throw new Usage(`${file}: expected an object { package: SHA-256 }`);
  const expected = Object.entries(data).map(([pkg, sha256]) => ({ package: pkg, sha256 }));
  if (expected.length === 0) {
    throw new Usage(`${file} has no fingerprints yet: build the APKs, then run update-fingerprints.js`);
  }
  for (const e of expected) {
    try { AL.buildAssetlinks([e]); } catch (err) { throw new Usage(`${file}: ${err.message}`); }
  }
  return expected;
}

function readApkFingerprints(specs) {
  return specs.map((spec) => {
    const eq = spec.indexOf('=');
    const pkg = spec.slice(0, eq);
    const apk = spec.slice(eq + 1);
    if (eq < 1 || !AL.PACKAGE_ID.test(pkg) || !apk) throw new Usage(`--apk expects <package>=<path>, got "${spec}"`);
    if (!fs.existsSync(apk)) throw new Usage(`APK not found: ${apk}`);
    return { package: pkg, sha256: TC.apkCertFingerprints(apk) };
  });
}

async function load(args) {
  if (args.file !== undefined) {
    let body;
    try { body = fs.readFileSync(args.file, 'utf8'); } catch (e) { throw new Usage(`cannot read ${args.file}: ${e.message}`); }
    return { status: 200, contentType: 'application/json', body, label: args.file };
  }
  let url;
  try { url = new URL(args.url); } catch (_) { throw new Usage(`not a URL: ${args.url}`); }
  const withTimeout = (u, opts) => fetch(u, Object.assign({}, opts, { signal: AbortSignal.timeout(15000) }));
  try {
    return Object.assign(await AL.fetchAssetlinks(url.href, withTimeout), { label: url.href });
  } catch (e) {
    throw new Usage(`cannot fetch ${url.href}: ${e.message}`);
  }
}

async function main(argv) {
  let args;
  try {
    args = parseArgs({
      args: argv,
      options: {
        url: { type: 'string' }, file: { type: 'string' }, fingerprints: { type: 'string' },
        apk: { type: 'string', multiple: true }, help: { type: 'boolean', short: 'h' }
      },
      allowPositionals: false
    }).values;
  } catch (e) { throw new Usage(e.message); }
  if (args.help) { process.stdout.write(HELP); return 0; }
  if ((args.url === undefined) === (args.file === undefined)) throw new Usage('give exactly one of --url or --file');
  if (args.fingerprints !== undefined && args.apk) throw new Usage('give --fingerprints or --apk, not both');

  const expected = args.apk ? readApkFingerprints(args.apk) : readFingerprintsFile(args.fingerprints || DEFAULT_FINGERPRINTS);
  const res = await load(args);
  const result = AL.evaluateResponse(res, expected);
  if (result.ok) {
    process.stdout.write(`ok: ${res.label} lists ${expected.map((e) => e.package).join(', ')} with the expected SHA-256\n`);
    return 0;
  }
  for (const p of result.problems) process.stdout.write(`FAIL ${p.code}${p.package ? ' ' + p.package : ''}: ${p.message}\n`);
  return 1;
}

main(process.argv.slice(2)).then(
  (code) => { process.exitCode = code; },
  (err) => {
    process.stderr.write(err.message + '\n');
    process.exitCode = err instanceof TC.ToolMissing ? 3 : 2;
  }
);
