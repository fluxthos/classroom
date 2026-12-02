#!/usr/bin/env node
'use strict';
// tools/probe-twa/update-fingerprints.js — records the SHA-256 of the signing certificate in fingerprints.json.
// fingerprints.json is the one committed, public record. Never a key, a keystore or a password.

const fs = require('node:fs');
const path = require('node:path');
const { parseArgs } = require('node:util');
const config = require('./twa.config.json');
const { resolveKeystorePath } = require('./twa-config.js');
const AL = require('./assetlinks.js');
const TC = require('./toolchain.js');

const FILE = path.join(__dirname, 'fingerprints.json');

const HELP = `Usage: node update-fingerprints.js [--apk <package>=<apk> ...] [--out <json>]

Writes { "<package>": "<SHA-256>" } for every variant in twa.config.json (default file: fingerprints.json next to this script).
Every variant is signed with one key, so every package gets the same value.

Source of the fingerprint:
  default                the keystore (PROBE_TWA_KEYSTORE, else <home>/.classroom-probe-keys/probe-twa.jks), alias from the config.
                         The keystore password must be in BUBBLEWRAP_KEYSTORE_PASSWORD (never read from a file). Needs keytool (JDK).
  --apk <package>=<apk>  read it from the signed APK with apksigner (what Chrome compares); give one per variant. Needs the JDK and build-tools.

Exit: 0 written | 2 usage or IO error | 3 toolchain missing
After a new keystore, re-run make-assetlinks.js, publish the file, and clear Chrome data on the phone (the build guide).
`;

function fromApks(specs, packages) {
  const out = {};
  for (const spec of specs) {
    const eq = spec.indexOf('=');
    const pkg = spec.slice(0, eq);
    const apk = spec.slice(eq + 1);
    if (!packages.includes(pkg)) throw new Error(`--apk ${spec}: ${pkg} is not a variant package (${packages.join(', ')})`);
    if (!apk || !fs.existsSync(apk)) throw new Error(`APK not found: ${apk}`);
    const fps = TC.apkCertFingerprints(apk);
    out[pkg] = fps.length === 1 ? fps[0] : fps;
  }
  const missing = packages.filter((p) => !(p in out));
  if (missing.length) throw new Error(`--apk is needed for every variant, missing: ${missing.join(', ')}`);
  return out;
}

function fromKeystore(packages) {
  const keystore = resolveKeystorePath();
  if (!fs.existsSync(keystore)) throw new Error(`keystore not found: ${keystore} (bash build.sh --init-keystore creates it)`);
  const fp = TC.keystoreFingerprint(keystore, config.signingKeyAlias, 'BUBBLEWRAP_KEYSTORE_PASSWORD');
  return Object.fromEntries(packages.map((p) => [p, fp]));
}

function main(argv) {
  const { values: args } = parseArgs({
    args: argv,
    options: { apk: { type: 'string', multiple: true }, out: { type: 'string' }, help: { type: 'boolean', short: 'h' } },
    allowPositionals: false
  });
  if (args.help) { process.stdout.write(HELP); return 0; }
  const packages = config.variants.map((v) => v.packageId);
  const found = args.apk ? fromApks(args.apk, packages) : fromKeystore(packages);
  const record = {};
  for (const p of packages) record[p] = Array.isArray(found[p]) ? found[p].map(AL.normalizeFingerprint) : AL.normalizeFingerprint(found[p]);
  const file = args.out || FILE;
  fs.writeFileSync(file, JSON.stringify(record, null, 2) + '\n');
  process.stdout.write(`wrote ${path.relative(process.cwd(), file)}\n${JSON.stringify(record, null, 2)}\n`);
  return 0;
}

try {
  process.exitCode = main(process.argv.slice(2));
} catch (err) {
  process.stderr.write(err.message + '\n');
  process.exitCode = err instanceof TC.ToolMissing ? 3 : 2;
}
