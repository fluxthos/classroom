#!/usr/bin/env node
'use strict';
// tools/twa-build/make-assetlinks.js — generates the assetlinks.json to publish, from the committed fingerprints.json.
// The output (out/assetlinks.json) is gitignored: the published copy lives in fluxthos/fluxthos.github.io, not here.

const fs = require('node:fs');
const path = require('node:path');
const { parseArgs } = require('node:util');
const config = require('./twa.config.json');
const AL = require('./assetlinks.js');

const HELP = `Usage: node make-assetlinks.js [--fingerprints <json>] [--out <path>]

Builds the Digital Asset Links file: one delegate_permission/common.handle_all_urls statement per variant package in
twa.config.json (control, lumio-id, lumio-debug, canvas), each with its SHA-256 from fingerprints.json.
  --fingerprints <json>  default: fingerprints.json next to this script (run update-fingerprints.js first)
  --out <path>           default: out/assetlinks.json next to this script (gitignored)

Publish: someone with rights to fluxthos/fluxthos.github.io commits the file as .well-known/assetlinks.json there
(merge the statements into the file if the org site already lists other apps). Pages caches for 10 minutes.
Then: node check-assetlinks.js --url https://fluxthos.github.io/.well-known/assetlinks.json --apk <package>=<apk> ...

Exit: 0 written | 2 usage or IO error
`;

function main(argv) {
  const { values: args } = parseArgs({
    args: argv,
    options: { fingerprints: { type: 'string' }, out: { type: 'string' }, help: { type: 'boolean', short: 'h' } },
    allowPositionals: false
  });
  if (args.help) { process.stdout.write(HELP); return 0; }
  const source = args.fingerprints || path.join(__dirname, 'fingerprints.json');
  const record = JSON.parse(fs.readFileSync(source, 'utf8'));
  const missing = config.variants.map((v) => v.packageId).filter((p) => !(p in record));
  if (missing.length) throw new Error(`${source} has no fingerprint for ${missing.join(', ')}: build the APKs and run update-fingerprints.js`);
  const doc = AL.buildAssetlinks(config.variants.map((v) => ({ package: v.packageId, sha256: record[v.packageId] })));
  const out = args.out || path.join(__dirname, 'out', 'assetlinks.json');
  fs.mkdirSync(path.dirname(out), { recursive: true });
  fs.writeFileSync(out, JSON.stringify(doc, null, 2) + '\n');
  process.stdout.write(`wrote ${path.relative(process.cwd(), out)} (${doc.length} statements)\n`);
  return 0;
}

try {
  process.exitCode = main(process.argv.slice(2));
} catch (err) {
  process.stderr.write(err.message + '\n');
  process.exitCode = 2;
}
