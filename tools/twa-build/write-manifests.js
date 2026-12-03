#!/usr/bin/env node
'use strict';
// tools/twa-build/write-manifests.js — writes build/<variant>/twa-manifest.json for every variant in twa.config.json.
// The manifests are generated (gitignored). build.sh runs this, then bubblewrap, per variant.

const fs = require('node:fs');
const path = require('node:path');
const { parseArgs } = require('node:util');
const config = require('./twa.config.json');
const { buildTwaManifest, resolveKeystorePath } = require('./twa-config.js');

const BUILD_DIR = path.join(__dirname, 'build');

const HELP = `Usage: node write-manifests.js [--print keystore|alias|variants]

Without options: writes tools/twa-build/build/<variant>/twa-manifest.json for each variant in twa.config.json
(control, lumio-id, lumio-debug, canvas). The probe manifests differ only in packageId, name and launcherName; the canvas
manifest also has its own start URL, scope, icon and colours. The signing key is the same for all.
The keystore path is PROBE_TWA_KEYSTORE if set, else <home>/.classroom-probe-keys/probe-twa.jks (outside the repository).
No password is written anywhere: bubblewrap reads BUBBLEWRAP_KEYSTORE_PASSWORD and BUBBLEWRAP_KEY_PASSWORD from the shell or asks.

  --print keystore   print the keystore path and exit
  --print alias      print the key alias and exit
  --print variants   print the variant ids, space-separated, and exit
  --print icon       print the icon URL of --variant <id> and exit
`;

function main(argv) {
  let args;
  try {
    args = parseArgs({ args: argv, options: { print: { type: 'string' }, variant: { type: 'string' }, help: { type: 'boolean', short: 'h' } }, allowPositionals: false }).values;
  } catch (e) { process.stderr.write(e.message + '\n'); return 2; }
  if (args.help) { process.stdout.write(HELP); return 0; }
  if (args.print !== undefined) {
    const values = { keystore: () => resolveKeystorePath(), alias: () => config.signingKeyAlias, variants: () => config.variants.map((v) => v.id).join(' '), icon: () => buildTwaManifest(config, args.variant).iconUrl };
    if (!values[args.print]) { process.stderr.write('--print takes keystore, alias, variants or icon\n'); return 2; }
    if (args.print === 'icon' && !args.variant) { process.stderr.write('--print icon needs --variant <id>\n'); return 2; }
    process.stdout.write(values[args.print]() + '\n');
    return 0;
  }
  for (const v of config.variants) {
    const dir = path.join(BUILD_DIR, v.id);
    fs.mkdirSync(dir, { recursive: true });
    const manifest = buildTwaManifest(config, v.id);
    fs.writeFileSync(path.join(dir, 'twa-manifest.json'), JSON.stringify(manifest, null, 2) + '\n');
    process.stdout.write(`wrote ${path.relative(process.cwd(), path.join(dir, 'twa-manifest.json'))}  ${manifest.packageId}  "${manifest.launcherName}"\n`);
  }
  return 0;
}

process.exitCode = main(process.argv.slice(2));
